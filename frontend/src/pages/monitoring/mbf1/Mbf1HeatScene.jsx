import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Html, Line } from '@react-three/drei';
import { Lamp3, LineEquipment } from './Mbf1Scene';
import { FitView, Restyle, SceneShell, lineSpanX, lineStages, makeRestyle, matteRecolor } from './sceneStyle';
import { SHOW_WEIGHT, WEIGH_STATE } from '../integrated/charge';
import { useCompactView } from '../integrated/compactView';
import './mbf1Heat.css';

/*
 * 1호기 설비 그림 — '제품 온도 경로' 시안. 설비 형상은 공용(LineEquipment), 보이는 방식만 바꾼다:
 *  - 설비는 흰 점토 모형(무광 흰색 + 부드러운 그림자) — 조용하게 두고, 색은 열에만 쓴다(로 안 빛 · 달아오른 제품)
 *  - 라인 아래에 제품이 지나가며 겪는 온도를 같은 가로 자리에 그린다: 상온 → 소입로(가열) → 유조(급랭) → 소려로(뜨임) → 식음.
 *    값은 화면의 존 온도(소입 · 소려)와 유조 · 세정 설정, 존 사이는 직선으로 잇는다
 *  - 램프(신호)는 1호기 아이콘 타일 그대로
 */

const BG = '#eef1f3';
const AMBIENT = 25; // 상온
const RUST_T = 40; // 방청조(설정 예시)
const OUT_T = 30; // 배출

/* ── 점토 모형: 흰 무광(액체만 색을 조금 남김), 옅은 윤곽선, 그림자는 바닥에만 옅게 ── */
const styleTree = makeRestyle({
  recolor: (hsl, m) => new THREE.Color().setHSL(hsl.h, hsl.s * (m.transparent ? 0.5 : 0.06), m.transparent ? 0.45 + hsl.l * 0.4 : 0.62 + hsl.l * 0.3),
  ink: new THREE.LineBasicMaterial({ color: '#6f7983', transparent: true, opacity: 0.42 }),
  // 바닥 — 바탕색 불투명(지하 유조 · 구덩이 속이 바닥 밖으로 비치지 않게) + 그림자만 받는 겹 판
  floor: new THREE.MeshBasicMaterial({ color: BG }),
  floorShadow: new THREE.ShadowMaterial({ color: '#1d2a36', opacity: 0.18 }),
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
      <ChargeWeight position={[stages[0].x, yOf(AMBIENT) + 30 / pxu, z]} on={feedOn} phase={charge?.phase} weight={charge?.weight} />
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
      <hemisphereLight args={['#ffffff', '#98a2ac', 1.6]} />
      <directionalLight
        position={[-16, 30, 22]}
        intensity={2.6}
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

/**
 * 재료 투입 계량값 — 아래 온도 경로 그래프의 '재료 투입' 구간에 소입 · 유조 · 소려 온도 값처럼 띄운다.
 * 무게 신호를 받은 뒤(계량 완료 ~ 복귀)만 값, 그 밖엔 ---. PLC 무게 신호 연결 전에는 예시 순서기(integrated/charge.js useChargeDemo)가 정한 값
 */
function ChargeWeight({ position, on, phase, weight }) {
  const show = on && SHOW_WEIGHT.includes(phase) && weight != null;
  const [stText, stCls] = (on && WEIGH_STATE[phase]) || ['', ''];
  return (
    <Html position={position} center zIndexRange={[30, 5]}>
      <div className={`m1h-kg ${stCls}`}>
        <span>투입</span>
        <b>{show ? Math.round(weight).toLocaleString() : '---'}</b><small>kg</small>
        {stText && <em>{stText}</em>}
      </div>
    </Html>
  );
}

function Scene({ look, layout, state, feedOn, temps, charge, controls, compact }) {
  const { width, height } = useThree((s) => s.size);
  // 기본 시점의 1단위(m)당 화면 px — 아래 램프 이름과 온도 경로가 겹치지 않게 띄우는 거리
  // 가로로 맞출 때(66m) · 세로로 맞출 때(설비 ≈9.5m + 램프 · 경로 · 구간 이름 여백 162px) 중 작은 쪽 — 세로가 낮은 화면에서 아래 구간 이름이 잘리지 않게
  // 간단 보기(모바일) — 아래 온도 경로 없이 설비만 꽉 차게
  const pxu = compact
    ? Math.max(6, Math.min((width * 0.98) / 66, (height * 0.92 - 40) / 9.5))
    : Math.max(6, Math.min((width * 0.98) / 66, (height * 0.86 - 162) / 9.5));
  const h = 3.6; // 그래프 높이 — 꼭대기 = 지금 최고 온도
  const y0 = 0.05 - 84 / pxu - h; // 아래 줄 램프 이름과 온도 경로 사이 여유(px)
  const box = useMemo(() => new THREE.Box3(
    new THREE.Vector3(lineSpanX(layout.EQ)[0], compact ? -0.2 - 30 / pxu : y0 - 26 / pxu, -1.8),
    new THREE.Vector3(lineSpanX(layout.EQ)[1], 5.9 + (compact ? 20 : 52) / pxu, compact ? 2.4 : 3.4),
  ), [layout, y0, pxu, compact]);
  return (
    <group>
      <color attach="background" args={[look.bg]} />
      {look.lights}
      {look.extras?.(layout)}
      <Restyle styleTree={look.restyle}>
        <LineEquipment layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} />
      </Restyle>
      {layout.LAMPS.map((l) => <Lamp3 key={l.id} lamp={l} state={state[l.id] ?? 'stop'} pos={layout.lampPos(l)} lift={layout.LIFT} all={state} />)}
      {!compact && <HeatProfile layout={layout} temps={temps} y0={y0} h={h} z={3.4} pxu={pxu} charge={charge} feedOn={feedOn} />}
      <FitView controls={controls} box={box} dir={look.dir} stepsOut={compact ? 0 : (look.stepsOut ?? 1)} />
    </group>
  );
}

export default function Mbf1HeatScene({ look = CLAY, layout, state, feedOn, title, note, temps, charge }) {
  const compact = useCompactView(); // Canvas 밖에서 읽어 넘긴다
  return (
    <SceneShell
      className={`m1h-wrap ${look.className}`}
      layout={layout}
      state={state}
      title={title}
      note={note}
      canvas={{ flat: true, shadows: look.shadows, camera: { position: [0, 30, 120], fov: 20, near: 1, far: 3000 } }}
      orbit={{ minDistance: 18, maxDistance: 700 }}
      render={(controls) => <Scene look={look} layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} controls={controls} compact={compact} />}
    />
  );
}
