import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Html, Line } from '@react-three/drei';
import { Lamp3, LineEquipment } from './Mbf1Scene';
import { FitView, Restyle, SceneShell, inReach, lineSpanX, lineStages, makeRestyle, matteRecolor } from './sceneStyle';
import { SHOW_WEIGHT } from '../integrated/charge';
import { useCompactView } from '../integrated/compactView';
import { tempAt } from './mbf1Data';
import './mbf1Heat.css';

/*
 * 1호기 설비 그림 — '제품 온도 경로' 시안. 설비 형상은 공용(LineEquipment), 보이는 방식만 바꾼다:
 *  - 설비는 흰 점토 모형(무광 흰색 + 부드러운 그림자) — 조용하게 두고, 색은 열에만 쓴다(로 안 빛 · 달아오른 제품)
 *  - 라인 아래에 제품이 지나가며 겪는 온도를 같은 가로 자리에 그린다: 상온 → 소입로(가열) → 유조(급랭) → 소려로(뜨임) → 식음.
 *    값은 화면의 존 온도(소입 · 소려)와 유조 · 세정 설정, 존 사이는 직선으로 잇는다
 *  - 램프(신호)는 1호기 아이콘 타일 그대로
 */

const BG = '#ffffff';
const AMBIENT = 25; // 상온
const RUST_T = 40; // 방청조(설정 예시)
const OUT_T = 30; // 배출

/* ── 점토 모형: 흰 무광(액체만 색을 조금 남김), 옅은 윤곽선, 그림자는 바닥에만 옅게 ── */
const clayRecolor = (hsl, m) => new THREE.Color().setHSL(hsl.h, hsl.s * (m.transparent ? 0.5 : 0.06), m.transparent ? 0.45 + hsl.l * 0.4 : 0.62 + hsl.l * 0.3);
const clayInk = new THREE.LineBasicMaterial({ color: '#6f7983', transparent: true, opacity: 0.42 });
const styleTree = makeRestyle({
  recolor: clayRecolor,
  ink: clayInk,
  // 바닥 — 바탕색 불투명(지하 유조 · 구덩이 속이 바닥 밖으로 비치지 않게) + 그림자만 받는 겹 판
  floor: new THREE.MeshBasicMaterial({ color: BG }),
  floorShadow: new THREE.ShadowMaterial({ color: '#1d2a36', opacity: 0.09 }), // 바닥 그림자 — 흰 바탕에서 연하게(0.18 → 0.09)
  shadows: true,
  roughness: 0.95,
  zones: { accent: matteRecolor }, // 유조 · 세정기(스프레이 펌프 포함)만 5호기 무광 도장색
});

/* ── 온도 → 색: 한 계열(차가운 강철 회색 → 호박 → 주황 → 붉은 주황), 무지개 없이 ── */
const HEAT = [[25, '#8e99a4'], [150, '#b5a185'], [350, '#d9a352'], [550, '#e5862e'], [750, '#df5c27'], [900, '#c4341d']]
  .map(([t, c]) => [t, new THREE.Color(c)]);
export const HEAT_CSS = 'linear-gradient(90deg, #8e99a4, #b5a185 15%, #d9a352 37%, #e5862e 59%, #df5c27 81%, #c4341d)';
function heatColor(T) {
  if (T <= HEAT[0][0]) return HEAT[0][1].clone();
  for (let i = 1; i < HEAT.length; i += 1) {
    if (T <= HEAT[i][0]) {
      const [t0, c0] = HEAT[i - 1];
      const [t1, c1] = HEAT[i];
      return c0.clone().lerp(c1, (T - t0) / (t1 - t0));
    }
  }
  return HEAT[HEAT.length - 1][1].clone();
}

/** 제품 온도 경로 — [x, ℃] 꺾은선(라인 가로 자리) + 이름 붙일 점 */
function profileOf(layout, temps) {
  const { EQ, TEMP_CFG } = layout;
  const aux = Object.fromEntries((TEMP_CFG.aux ?? []).map((a) => [a.key, a.target]));
  const wash = aux.fwash ?? 60;
  const oil = aux.oil ?? 80;
  const mwash = aux.mwash ?? 60;
  const q = temps?.quench ?? [];
  const t = temps?.temper ?? [];
  const qw = (EQ.quench.x1 - EQ.quench.x0) / EQ.quench.zones;
  const tw = (EQ.temper.x1 - EQ.temper.x0) / EQ.temper.zones;
  const qPts = q.map((T, i) => [EQ.quench.x0 + qw * (i + 0.5), T]);
  const tPts = t.map((T, i) => [EQ.temper.x0 + tw * (i + 0.5), T]);
  const pts = [
    [EQ.hoist.x - 4.0, AMBIENT], [EQ.fwash.x0, AMBIENT], [EQ.fwash.x0 + 0.8, wash], [EQ.quench.x0, wash],
    ...qPts, [EQ.quench.x1, q.at(-1) ?? wash],
    [Math.max(EQ.quench.x1 + 0.4, EQ.oil.x0 + 0.8), oil], [EQ.mwash.x0 + 0.6, oil], [EQ.mwash.x0 + 1.2, mwash], [EQ.temper.x0, mwash],
    ...tPts, [EQ.temper.x1, t.at(-1) ?? mwash],
    [EQ.rust.x0 + 0.6, RUST_T], [EQ.bin.x + 0.2, OUT_T],
  ];
  const peak = (list) => list.reduce((a, b) => (b[1] > a[1] ? b : a), list[0]);
  const marks = [
    qPts.length && { key: 'q', name: '소입', at: peak(qPts) },
    { key: 'o', name: '유조', at: [(Math.max(EQ.quench.x1, EQ.oil.x0) + EQ.oil.x1) / 2, oil] },
    tPts.length && { key: 't', name: '소려', at: peak(tPts) },
  ].filter(Boolean);
  return { pts, marks };
}

const FILL = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.16, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
const AXIS = new THREE.LineBasicMaterial({ color: '#9aa3ab', depthTest: false });

/**
 * 온도 경로 — y0: 0℃ 줄, h: 그래프 높이(지금 최고 온도까지), z: 앞쪽 자리. 꺾은선(온도 색) + 아래 옅은 면 + 바닥 줄 · 구간 이름
 * 세로 눈금은 고정(1000℃)이 아니라 지금 경로의 최고 온도 = 그래프 꼭대기 — 온도가 바뀌면 그래프도 따라 늘고 준다.
 * charge · feedOn: 재료 투입 구간 계량값(kg)
 */
function HeatProfile({ layout, temps, y0, h, z, pxu, charge, feedOn }) {
  const { pts, marks } = useMemo(() => profileOf(layout, temps), [layout, temps]);
  const peakT = Math.max(100, ...pts.map(([, T]) => T));
  const yOf = (T) => y0 + (T / peakT) * h;
  // 구간마다 잘게 나눠 색이 부드럽게 바뀌게
  const dense = useMemo(() => {
    const out = [];
    pts.forEach(([x, T], i) => {
      if (i === 0) { out.push([x, T]); return; }
      const [px, pT] = pts[i - 1];
      for (let k = 1; k <= 8; k += 1) out.push([px + ((x - px) * k) / 8, pT + ((T - pT) * k) / 8]);
    });
    return out;
  }, [pts]);
  const line = useMemo(() => dense.map(([x, T]) => [x, yOf(T), z]), [dense, y0, h, z, peakT]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = useMemo(() => dense.map(([, T]) => heatColor(T)), [dense]);
  const fill = useMemo(() => {
    const pos = [];
    const col = [];
    for (let i = 1; i < dense.length; i += 1) {
      const [x0, T0] = dense[i - 1];
      const [x1, T1] = dense[i];
      const c0 = heatColor(T0);
      const c1 = heatColor(T1);
      pos.push(x0, y0, z, x1, y0, z, x1, yOf(T1), z, x0, y0, z, x1, yOf(T1), z, x0, yOf(T0), z);
      [c0, c1, c1, c0, c1, c0].forEach((c) => col.push(c.r, c.g, c.b));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
  }, [dense, y0, h, z, peakT]); // eslint-disable-line react-hooks/exhaustive-deps
  const { bounds, stages } = useMemo(() => lineStages(layout.EQ), [layout]);
  const axis = useMemo(() => {
    const t = 0.16;
    const p = [bounds[0], y0, z, bounds[bounds.length - 1], y0, z, ...bounds.flatMap((x) => [x, y0 - t, z, x, y0, z])];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    return g;
  }, [bounds, y0, z]);
  useEffect(() => () => fill.dispose(), [fill]);
  useEffect(() => () => axis.dispose(), [axis]);
  return (
    <group renderOrder={10}>
      <mesh geometry={fill} material={FILL} renderOrder={9} />
      <lineSegments geometry={axis} material={AXIS} renderOrder={10} />
      <ChargeWeight position={[stages[0].x, yOf(AMBIENT) + 30 / pxu, z]} alignTo={[stages[0].x, y0 - 13 / pxu, z]} on={feedOn} phase={charge?.phase} weight={charge?.weight} />
      <Line points={line} vertexColors={colors} lineWidth={3} depthTest={false} renderOrder={11} />
      {marks.map((m) => (
        <Html key={m.key} position={[m.at[0], yOf(m.at[1]) + 24 / pxu, z]} center zIndexRange={[30, 5]}>
          <div className="m1h-val" style={{ '--heat': `#${heatColor(m.at[1]).getHexString()}` }}>
            <span>{m.name}</span><b>{Math.round(m.at[1])}</b><small>℃</small>
          </div>
        </Html>
      ))}
      {stages.map((s) => (
        <Html key={s.name} position={[s.x, y0 - 13 / pxu, z]} center zIndexRange={[30, 5]}>
          <div className="m1h-stage">{s.name}</div>
        </Html>
      ))}
    </group>
  );
}

/*
 * 보이는 방식(look) — 설비 스타일 · 조명 · 바탕만 다르고 램프 · 온도 경로 · 틀은 같다.
 * 1호기 = 흰 점토 모형(CLAY), 4 · 5호기는 mbf4/BoardScene의 밝은 현장 · 어두운 제어실 look
 */
export const CLAY = {
  className: 'm1h-clay',
  bg: BG,
  restyle: styleTree,
  dir: new THREE.Vector3(0, 0.36, 1).normalize(), // 조금 더 내려다봐서 그림자가 보이게
  stepsOut: -1, // 처음 시점 — 꼭 맞춘 자리에서 휠 한 칸 더 확대(이전 기본보다 두 칸 확대)
  shadows: true,
  lights: (
    <>
      <hemisphereLight args={['#ffffff', '#a9b2bb', 2.0]} />{/* 주변광을 올려 설비 몸체 그림자도 연하게 */}
      <directionalLight
        position={[-16, 30, 22]}
        intensity={2.3}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-42}
        shadow-camera-right={36}
        shadow-camera-top={18}
        shadow-camera-bottom={-18}
        shadow-bias={-0.0004}
        shadow-radius={4}
      />
      <directionalLight position={[22, 10, -14]} intensity={0.6} />
    </>
  ),
};

/*
 * 단정한 점토(통합모니터링 1~6호기 공통) — 점토 모형(CLAY)에서 색을 더 뺀다:
 *  - 유조 · 세정기 도장색(accent) 없이 모두 흰 점토
 *  - 로 안 열 빛 · 달아오른 제품 빛을 약하게(heat 0.45 + 채도 낮춤) — 주황이 화면을 덮지 않게
 *  - 램프는 먹색 · 회색(알람만 빨강) — mbf1Heat.css .m1h-tidy
 *  - 아래는 색 온도 경로 대신 공정 구간 띠(StageStrip): 구간마다 지금 값
 */
const tidyTree = makeRestyle({
  recolor: clayRecolor,
  ink: clayInk,
  floor: new THREE.MeshBasicMaterial({ color: BG }),
  floorShadow: new THREE.ShadowMaterial({ color: '#1d2a36', opacity: 0.08 }),
  shadows: true,
  roughness: 0.95,
  heat: 0.45,
  // 로 안 · 달아오른 제품 — 주황을 채도 낮은 회갈색으로(가열 중인지는 보이되 화면을 물들이지 않게)
  hotTone: (m) => {
    const c = {};
    m.color.getHSL(c); m.color.setHSL(c.h, c.s * 0.18, Math.min(0.8, c.l * 0.9 + 0.12));
    m.emissive.getHSL(c); m.emissive.setHSL(c.h, c.s * 0.3, c.l);
  },
});
export const TIDY = { ...CLAY, className: 'm1h-clay m1h-tidy', restyle: tidyTree, bottom: 'strip' };

/**
 * 공정 구간 띠 — 라인 아래, 구간(재료 투입 · 전세척 · 소입로 · 유조 · 중간세척 · 소려로 · 방청)마다 지금 값.
 * 소입로 · 소려로는 존 평균과 최저 ~ 최고(존별 값은 로 앞면 온도판에 있으니 여기선 요약), 나머지는 그 설비 온도 · 투입 kg.
 * 글자는 먹색 · 회색, 소입로 존이 관리 범위를 벗어나면 그 값만 빨강.
 */
function StageStrip({ layout, temps, data, charge, feedOn, y0, z, pxu }) {
  const { bounds, stages } = useMemo(() => lineStages(layout.EQ), [layout]);
  const axis = useMemo(() => {
    const t = 0.16;
    const p = [bounds[0], y0, z, bounds[bounds.length - 1], y0, z, ...bounds.flatMap((x) => [x, y0 - t, z, x, y0 + t, z])];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    return g;
  }, [bounds, y0, z]);
  useEffect(() => () => axis.dispose(), [axis]);
  const aux = Object.fromEntries((data?.groups?.aux?.channels ?? []).map((c) => [c.key, tempAt(c.target, c.seed, data.now)]));
  const one = (v) => (v == null || Number.isNaN(v) ? '---' : v.toFixed(1));
  const summary = (list, chans) => {
    const vs = (list ?? []).filter((v) => v != null);
    if (!vs.length) return { main: '---' };
    const avg = vs.reduce((a, b) => a + b, 0) / vs.length;
    const bad = (chans ?? []).some((c, i) => c.range && list[i] != null && (list[i] < c.range.min || list[i] > c.range.max));
    return { label: '평균', main: one(avg), unit: '℃', sub: `${vs.length}존 ${Math.round(Math.min(...vs))} ~ ${Math.round(Math.max(...vs))}`, bad };
  };
  const kgOn = feedOn && SHOW_WEIGHT.includes(charge?.phase) && charge?.weight != null;
  const vals = [
    { label: '투입', main: kgOn ? Math.round(charge.weight).toLocaleString() : '---', unit: 'kg' },
    { main: one(aux.fwash), unit: '℃' },
    summary(temps?.quench, data?.groups?.quench?.channels),
    { label: '유조', main: one(aux.oil), unit: '℃' },
    { main: one(aux.mwash), unit: '℃' },
    summary(temps?.temper, data?.groups?.temper?.channels),
    { label: '방청', main: one(aux.rust ?? RUST_T), unit: '℃' },
  ];
  return (
    <group renderOrder={10}>
      <lineSegments geometry={axis} material={AXIS} renderOrder={10} />
      {stages.map((s, i) => {
        const v = vals[i] ?? {};
        return (
          <Html key={s.name} position={[s.x, y0 - 10 / pxu, z]} zIndexRange={[30, 5]}>
            <div className="m2s-cell">
              <span className="m2s-name">{s.name}</span>
              <span className={`m2s-val${v.bad ? ' is-bad' : ''}`}>
                {v.label && <small>{v.label}</small>}<b>{v.main}</b>{v.unit && <small>{v.unit}</small>}
              </span>
              {v.sub && <span className="m2s-sub">{v.sub}</span>}
            </div>
          </Html>
        );
      })}
    </group>
  );
}

/**
 * 재료 투입 계량값 — 아래 온도 경로 그래프의 '재료 투입' 구간에 소입 · 유조 · 소려 온도 값처럼 띄운다.
 * 무게 신호를 받은 뒤(계량 완료 ~ 복귀)만 값, 그 밖엔 ---. PLC 무게 신호 연결 전에는 예시 순서기(integrated/charge.js useChargeDemo)가 정한 값
 */
const KG_A = new THREE.Vector3();
const KG_B = new THREE.Vector3();
function ChargeWeight({ position, alignTo, on, phase, weight }) {
  const show = on && SHOW_WEIGHT.includes(phase) && weight != null;
  // 아래 '재료 투입' 이름과 같은 세로줄에 — 내려다보는 원근 때문에 같은 x라도 높이가 다르면 화면에서 몇 px 옆으로 비껴 보인다.
  // 매 프레임 두 자리를 화면에 비춰 그 차이만큼 옆으로 민다(돌리거나 확대해도 맞음)
  const box = useRef(null);
  const shift = useRef(0);
  const size = useThree((s) => s.size);
  useFrame(({ camera }) => {
    if (!box.current || !alignTo) return;
    KG_A.set(...alignTo).project(camera);
    KG_B.set(...position).project(camera);
    const dx = Math.round(((KG_A.x - KG_B.x) * size.width) / 2);
    if (dx !== shift.current) { shift.current = dx; box.current.style.transform = `translateX(${dx}px)`; }
  });
  return (
    <Html position={position} center zIndexRange={[30, 5]}>
      {/* 무게만 — 투입 중 · 복귀 중 같은 상태 글씨는 쓰지 않는다(옆에 붙으면 판이 한쪽으로 쏠려 보여서) */}
      <div ref={box} className="m1h-kg">
        <span>투입</span>
        <b>{show ? Math.round(weight).toLocaleString() : '---'}</b><small>kg</small>
      </div>
    </Html>
  );
}

// 모바일(간단 보기)도 PC와 같은 시점(조금 내려다봄) — 정면 시점은 밝은 윗면이 안 보여 PC보다 어둡게 보였다
// 같은 줄 램프끼리 화면에서 띄울 최소 간격(px) — 작은 그림은 칸만, 전체 보기는 이름까지 보이니 넓게
const LAMP_GAP_PX = { small: 24, fold: 30, full: 62 };
/**
 * 두 줄 접기 — 공정 구간 경계 가운데 두 줄 길이가 가장 비슷해지는 곳에서 자른다(호기마다 설비 길이가 달라서).
 * 돌려주는 값: { at: 자를 경계 번호, labels: [윗줄 이름, 아랫줄 이름] }
 */
function foldOf(EQ) {
  const [l, r] = lineSpanX(EQ);
  const { bounds, stages } = lineStages(EQ);
  let at = 4;
  let best = Infinity;
  for (let i = 2; i <= 5; i += 1) {
    const len = Math.max(bounds[i] - l, r - bounds[i]);
    if (len < best) { best = len; at = i; }
  }
  // 아랫줄 이름은 그 구간 이름의 끝 낱말부터(예: '유조 · 유절' → '유절 ~ 방청 · 배출')
  const head = stages[at].name.split(' · ').pop();
  return { at, labels: [`${stages[0].name} ~ ${stages[at - 1].name}`, `${head} ~ ${stages[stages.length - 1].name}`] };
}

/**
 * 폰처럼 작은 화면에서는 이웃 램프가 겹친다 — 위 줄 · 아래 줄은 그대로 한 줄로 두고, 가까운 램프끼리 묶어
 * 묶음 가운데(원래 자리 평균)를 중심으로 gap 간격으로 옆으로 벌린다. 벌린 묶음이 이웃 묶음과 닿으면 합쳐 다시 벌린다.
 * 돌려주는 값: Map(id → [x, y, z]). lamps: 벌릴 램프(기본 전부 — 두 줄 접기는 그 줄 램프만)
 * within: [왼끝, 오른끝] — 두 줄 접기에서 램프가 그 줄 밖(다른 줄 설비 자리)으로 나가지 않게 묶음을 안으로 민다
 */
function spreadLamps(layout, gapPx, pxu, lamps = layout.LAMPS, within = null) {
  const gap = gapPx / pxu;
  const pos = new Map();
  ['top', 'bottom'].forEach((row) => {
    const list = lamps.filter((l) => (l.row === 'bottom' ? 'bottom' : 'top') === row)
      .map((l) => ({ l, p: layout.lampPos(l) }))
      .sort((a, b) => a.p[0] - b.p[0]);
    const groups = [];
    list.forEach((it) => {
      groups.push({ items: [it], sum: it.p[0] });
      // 마지막 묶음이 앞 묶음과 겹치는 동안 합친다
      for (;;) {
        const n = groups.length;
        if (n < 2) break;
        const b = groups[n - 1];
        const a = groups[n - 2];
        const aEnd = a.sum / a.items.length + ((a.items.length - 1) * gap) / 2;
        const bStart = b.sum / b.items.length - ((b.items.length - 1) * gap) / 2;
        if (bStart - aEnd >= gap) break;
        groups.splice(n - 2, 2, { items: [...a.items, ...b.items], sum: a.sum + b.sum });
      }
    });
    const starts = groups.map((g) => g.sum / g.items.length - ((g.items.length - 1) * gap) / 2);
    if (within) {
      const half = gap / 2;
      const span = (k) => (groups[k].items.length - 1) * gap;
      // 왼쪽부터 — 줄 왼끝 안으로, 앞 묶음과 gap 이상
      for (let k = 0; k < groups.length; k += 1) {
        const min = k ? starts[k - 1] + span(k - 1) + gap : within[0] + half;
        if (starts[k] < min) starts[k] = min;
      }
      // 오른쪽부터 — 줄 오른끝 안으로, 뒤 묶음과 gap 이상
      for (let k = groups.length - 1; k >= 0; k -= 1) {
        const max = (k < groups.length - 1 ? starts[k + 1] - gap : within[1] - half) - span(k);
        if (starts[k] > max) starts[k] = max;
      }
    }
    groups.forEach((g, k) => {
      g.items.forEach(({ l, p }, i) => pos.set(l.id, [starts[k] + i * gap, p[1], p[2]]));
    });
  });
  return pos;
}

/**
 * 눈에 보이는 설비 끝(높이 0.3m 넘는 것 — 승강기 왼쪽 3.0 · 제품 상자 오른쪽 0.6, 6개 호기 측정값).
 * 그 밖은 바닥에 깔린 얇은 받침판뿐이라 잘려도 티가 안 난다 — 모바일에서 램프를 끈 기본 보기를 꽉 차게
 */
const visibleSpanX = (EQ) => [EQ.hoist.x - (EQ.hoist.lIn ? inReach(EQ.hoist) + 0.1 : 3.1), EQ.bin.spanR != null ? EQ.bin.spanR - 0.95 : EQ.bin.x + 0.65];
const FOLD_EDGE = 0.6; // 두 줄 접기 — 램프를 띄울 때 줄 바깥 끝(윗줄 왼끝 · 아랫줄 오른끝) 램프 자리
// 간단 보기(모바일)에서 맞출 설비 깊이(z) — 실제 설비 앞뒤 끝. 넉넉한 상자(-1.8 ~ 2.4)로 맞추면 원근 때문에 그림이 10%쯤 작아졌다
const COMPACT_Z = [-1.3, 1.5];
// 간단 보기(모바일) 시점 — PC(look.dir, 약 20° 내려다봄)보다 정면에 가깝게(약 11°). 윗면이 조금 보여 PC와 색감이 비슷하다
const COMPACT_DIR = new THREE.Vector3(0, 0.2, 1).normalize();
// 유조 · 유절 앞에서 접을 때 자르는 선의 한계 — 소입로 출구에서 최소 이만큼 뒤(윗줄 끝에 유조가 꼭 보이게),
// 유조 오른끝에서 최소 OIL_KEEP 앞(아랫줄 시작에도 유조가 남게)
const OIL_SPLIT = 0.6;
const OIL_KEEP = 1.2;

/**
 * 두 줄 접기 — 두 줄이 같은 선(split)에서 정확히 이어지게 자른다: 윗줄은 x ≤ split, 아랫줄은 x ≥ split 만 그린다.
 * 유조 · 유절 앞에서 접을 때 split은 소입로 출구에서 조금 뒤(유조 안) — 윗줄 끝에 유조 앞부분이 보이고
 * 아랫줄이 바로 그 자리부터 유조 나머지를 이어 그린다(두 줄을 합치면 유조 하나, 겹침 없음)
 */
function FoldClip({ part, split }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    gl.clippingPlanes = [part === 0 ? new THREE.Plane(new THREE.Vector3(-1, 0, 0), split) : new THREE.Plane(new THREE.Vector3(1, 0, 0), -split)];
    return () => { gl.clippingPlanes = []; };
  }, [gl, part, split]);
  return null;
}

/**
 * 간단 보기(모바일) 정리 — PC와 같은 색감 · 깔끔한 그림을 위해 이 캔버스 장면에서만:
 *  - 바닥판 윤곽선(폭 180m, 뒤 끝이 라인 30m 뒤) 숨김 — 내려다보는 시점에서 그림 위쪽에 가로선으로 보였다
 *  - 설비 윤곽선을 조금 옅게(불투명도 × 0.7) — 선 굵기는 1px 그대로인데 그림이 작아 선이 차지하는 비율이 커져 PC보다 어두워 보였다
 * 재질은 PC와 공유하므로 옅은 복제본으로 바꿔 끼운다(이 장면 물체만). 새로 붙는 부품이 있어 30프레임마다 다시 본다
 */
const LIGHT_INK = new WeakMap();
const TIDY_BOX = new THREE.Box3();
function CompactTidy() {
  const scene = useThree((s) => s.scene);
  const tick = useRef(0);
  useFrame(() => {
    tick.current = (tick.current + 1) % 30;
    if (tick.current !== 1) return;
    scene.traverse((o) => {
      if (!o.isLineSegments || o.userData.tidied) return;
      o.userData.tidied = true;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      TIDY_BOX.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      if (TIDY_BOX.max.x - TIDY_BOX.min.x > 100) { o.visible = false; return; } // 바닥판 윤곽선
      const m = o.material;
      if (!m?.isLineBasicMaterial || !m.transparent) return;
      let light = LIGHT_INK.get(m);
      if (!light) { light = m.clone(); light.opacity = m.opacity * 0.7; LIGHT_INK.set(m, light); }
      o.material = light;
    });
  });
  return null;
}

function Scene({ look, layout, state, feedOn, temps, charge, data, controls, compact, full, part, foldAt, onHeight, lamps: lampsOn = true }) {
  const { width, height } = useThree((s) => s.size);
  // 램프를 띄우는지(모바일 '램프' 버튼) — 끄면 램프 자리 여백 없이 설비만 꽉 차게
  const showLamps = !compact || lampsOn;
  const dir = compact ? COMPACT_DIR : look.dir;
  // 두 줄 접기(part 0 · 1) — 자른 선(cut)에서 정확히 나눠 두 줄이 겹치지 않게.
  // 두 줄이 같은 축척이 되게 긴 쪽 길이로 맞추고, 각 줄은 왼쪽부터 채운다(윗줄: 라인 왼끝부터, 아랫줄: 자른 선부터)
  const fold = part != null;
  const rows = useMemo(() => {
    const { EQ } = layout;
    const [l, r] = showLamps ? lineSpanX(EQ) : visibleSpanX(EQ);
    const at = foldAt ?? 4;
    const cut = lineStages(EQ).bounds[at]; // 램프를 나누는 선(공정 구간 경계)
    const edge = showLamps ? FOLD_EDGE : 0;
    // 두 줄이 이어지는 선 — 유조 · 유절 앞이면 유조 안에서, 두 줄 길이가 같아지는 곳(라인 가운데)
    // 두 줄이 같은 축척 · 같은 길이라 어느 줄도 오른쪽이 비지 않고, 윗줄 끝에 유조 앞쪽 → 아랫줄이 그 자리부터 나머지
    const mid = (l - edge + r + edge) / 2;
    const split = at === 3
      ? Math.min(Math.max(mid, Math.max(EQ.quench.x1, EQ.oil.x0) + OIL_SPLIT), EQ.oil.x1 - OIL_KEEP)
      : cut;
    const a = [l - edge, split];
    const b = [split, r + edge];
    const len = Math.max(a[1] - a[0], b[1] - b[0]);
    return { cut, split, len, x0: [a[0], b[0]], within: [a, b] };
  }, [layout, foldAt, showLamps]);
  const lamps = useMemo(() => {
    if (!showLamps) return [];
    return fold ? layout.LAMPS.filter((l) => (layout.lampPos(l)[0] < rows.cut) === (part === 0)) : layout.LAMPS;
  }, [layout, fold, part, rows, showLamps]);
  // 기본 시점의 1단위(m)당 화면 px — 아래 램프 이름과 온도 경로가 겹치지 않게 띄우는 거리
  // 가로로 맞출 때(66m) · 세로로 맞출 때(설비 ≈9.5m + 램프 · 경로 · 구간 이름 여백 162px) 중 작은 쪽 — 세로가 낮은 화면에서 아래 구간 이름이 잘리지 않게
  // 간단 보기(모바일) — 아래 온도 경로 없이 설비만 꽉 차게
  const pxu = fold
    ? Math.max(6, (width * 0.98) / rows.len)
    : compact
    ? Math.max(6, Math.min((width * 0.98) / 66, (height * 0.92 - (showLamps ? 40 : 8)) / 9.5))
    : Math.max(6, Math.min((width * 0.98) / 66, (height * 0.86 - 162) / 9.5));
  const strip = look.bottom === 'strip'; // 아래를 온도 경로 대신 공정 구간 띠로(TIDY)
  const h = strip ? 0 : 3.6; // 그래프 높이 — 꼭대기 = 지금 최고 온도
  const y0 = 0.05 - (strip ? 58 : 84) / pxu - h; // 아래 줄 램프 이름과 온도 경로(띠) 사이 여유(px)
  const gapKey = full ? 'full' : fold ? 'fold' : 'small';
  const spread = useMemo(
    () => (compact && showLamps ? spreadLamps(layout, LAMP_GAP_PX[gapKey], pxu, lamps, fold ? rows.within[part] : null) : null),
    [layout, pxu, compact, gapKey, lamps, fold, rows, part, showLamps],
  );
  // 벌린 램프가 라인 끝 밖으로 나가면 그만큼 맞출 폭을 넓힌다(끝 램프가 잘리지 않게)
  const [spanL, spanR] = useMemo(() => {
    if (fold) { const x0 = rows.x0[part]; return [x0, x0 + rows.len]; } // 램프는 spreadLamps가 줄 안으로 넣어 둠
    const [l, r] = compact && !showLamps ? visibleSpanX(layout.EQ) : lineSpanX(layout.EQ);
    if (!spread) return [l, r];
    const xs = [...spread.values()].map((q) => q[0]);
    const half = LAMP_GAP_PX[gapKey] / 2 / pxu;
    return [Math.min(l, Math.min(...xs) - half), Math.max(r, Math.max(...xs) + half)];
  }, [layout, spread, gapKey, pxu, fold, part, rows, compact, showLamps]);
  // 위아래 여백(px) — 램프를 띄울 때만 램프 자리(위 줄 · 아래 줄), 끄면 설비에 붙여서
  const padB = !compact ? (strip ? 70 : 26) : showLamps ? (fold ? 18 : 30) : 3; // 내려다보는 시점이라 앞쪽 아래 줄 램프가 조금 더 아래로 비친다
  const padT = !compact ? 52 : showLamps ? (fold ? 12 : 20) : 4;
  const box = useMemo(() => new THREE.Box3(
    new THREE.Vector3(spanL, compact ? -0.2 - padB / pxu : y0 - padB / pxu, compact ? COMPACT_Z[0] : -1.8),
    new THREE.Vector3(spanR, 5.9 + padT / pxu, compact ? COMPACT_Z[1] : 3.4),
  ), [y0, pxu, compact, spanL, spanR, padB, padT]);
  // 두 줄 접기 — 그 줄 그림에 꼭 맞는 캔버스 높이를 틀(SceneShell)에 알려 준다(폭만으로 정해져 되돌아 바뀌지 않음).
  // 조금 내려다보는 시점이라 설비 깊이도 위아래로 비친다(높이 × cos + 깊이 × sin)
  // 시점 맞추기(fitCamera)가 폭으로 맞춘 뒤 위아래가 넘치면 한 칸씩 물러나 좌우가 비므로, 캔버스 높이를 실제 투영 높이로 잡는다:
  // 상자 모서리를 이 시점 방향 · 원근으로 비춘 세로 폭 ÷ 가로 폭 × 캔버스 폭
  const camFov = useThree((s) => s.camera.fov);
  const foldH = useMemo(() => {
    if (!fold) return 0;
    const cam = new THREE.PerspectiveCamera(camFov, 4, 0.1, 3000);
    const c = box.getCenter(new THREE.Vector3());
    const span = box.max.x - box.min.x;
    const dist = span / 2 / (Math.tan(THREE.MathUtils.degToRad(camFov / 2)) * 4);
    cam.position.copy(c).addScaledVector(dir, dist);
    cam.lookAt(c);
    cam.updateMatrixWorld();
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i += 1) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(cam);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    // 투영 좌표는 가로 · 세로 모두 -1 ~ 1, 화면비 4 → 세로 / 가로 비 = (dy / dx) / 4
    return Math.ceil(width * ((y1 - y0) / (x1 - x0)) / 4 * 1.03) + 2;
  }, [fold, box, dir, camFov, width]);
  useEffect(() => { if (fold && foldH > 0) onHeight?.(foldH); }, [fold, foldH, onHeight]);
  return (
    <group>
      <color attach="background" args={[look.bg]} />
      {compact && <CompactTidy />}
      {fold && <FoldClip part={part} split={rows.split} />}
      {look.lights}
      {look.extras?.(layout)}
      <Restyle styleTree={look.restyle}>
        <LineEquipment layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} />
      </Restyle>
      {lamps.map((l) => <Lamp3 key={l.id} lamp={l} state={state[l.id] ?? 'stop'} pos={spread?.get(l.id) ?? layout.lampPos(l)} lift={layout.LIFT} all={state} />)}
      {!compact && (strip
        ? <StageStrip layout={layout} temps={temps} data={data} charge={charge} feedOn={feedOn} y0={y0} z={3.4} pxu={pxu} />
        : <HeatProfile layout={layout} temps={temps} y0={y0} h={h} z={3.4} pxu={pxu} charge={charge} feedOn={feedOn} />)}
      {/* 모바일에서 램프를 끄면(두 줄 접기 포함) 설비 끝에 꼭 맞춘 범위라 휠 한 칸 확대(기본)를 되돌린다(끝 설비가 잘리지 않게) */}
      <FitView controls={controls} box={box} dir={dir} stepsOut={fold || (compact && !showLamps) ? 1 : compact ? 0 : (look.stepsOut ?? 1)} />
    </group>
  );
}

export default function Mbf1HeatScene({ look = CLAY, layout, state, feedOn, title, note, counts = true, temps, charge, data }) {
  const compact = useCompactView(); // Canvas 밖에서 읽어 넘긴다
  const fold = useMemo(() => foldOf(layout.EQ), [layout]);
  return (
    <SceneShell
      className={`m1h-wrap ${look.className}`}
      layout={layout}
      state={state}
      title={title}
      note={note}
      showCounts={counts}
      canvas={{ flat: true, shadows: look.shadows, camera: { position: [0, 30, 120], fov: 20, near: 1, far: 3000 } }}
      orbit={{ minDistance: 18, maxDistance: 700 }}
      fold={compact ? fold : undefined}
      render={(controls, full, f) => <Scene look={look} layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} data={data} controls={controls} compact={compact} full={full} part={f?.part} foldAt={fold.at} onHeight={f?.onHeight} lamps={f?.lamps} />}
    />
  );
}
