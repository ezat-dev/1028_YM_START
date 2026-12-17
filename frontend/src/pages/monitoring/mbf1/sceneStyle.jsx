import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFullscreen } from '../../../utils/fullscreen';
import '../../../styles/fullscreen.css';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { IconMaximize, IconMinimize, IconRefresh } from '@tabler/icons-react';
import * as THREE from 'three';
import { VEST } from '../mbf3/layout3d';
import { GLBoundary, fitCamera } from './Mbf1Scene';
import './sceneStyle.css';
import { useSceneToolSlot } from '../integrated/compactView';

/*
 * 설비 그림 스타일 바꾸기 — 공용 설비(LineEquipment)의 형상은 그대로 두고 재질 · 윤곽선만 바꾼다.
 * 2호기(도면: 무광 회색 + 먹선) · 1호기(점토 모형: 흰색 + 그림자)가 같이 쓴다. 다른 호기 그림은 영향 없음(재질을 새로 만들어 씀).
 */

/**
 * 5호기 무광 도장색 — 채도는 낮추되 안전 노랑(구덩이 테두리 · 난간)은 살린다. 5호기 전체 · 1호기 유조 · 세정기(zones.accent)가 같이 쓴다
 */
export function matteRecolor(hsl, m) {
  const safety = hsl.h > 0.1 && hsl.h < 0.17 && hsl.s > 0.6;
  return new THREE.Color().setHSL(hsl.h, hsl.s * (safety ? 0.85 : m.transparent ? 0.45 : 0.25), m.transparent ? 0.45 + hsl.l * 0.35 : safety ? 0.5 : 0.5 + hsl.l * 0.36);
}

/**
 * recolor(hsl, material) → 새 색. 빛나는(emissive) 재질(로 안 열 · 달아오른 제품)은 정보라 그대로 둔다.
 * ink: 윤곽선 재질(없으면 선 없음), floor: 바닥판 재질, shadows: 그림자 주고받기
 * heat: 로 안 열 빛 세기 배율(빛나는 재질 색 · 로 안 조명) — 1이면 그대로
 * make(material, hsl): 재질을 직접 만들 때(실사형 등) — 새 재질을 돌려주면 그걸 쓰고, undefined면 기본(recolor) 방식
 * floorShadow: 바닥판 위에 겹쳐 그림자만 받는 재질 — 바닥은 불투명(지하가 안 비침)하게 두고 그림자는 따로 받을 때
 * zones: { 이름: recolor } — 설비 쪽에서 group userData.tint = 이름으로 묶은 부분만 다른 색 규칙(예: 1호기 유조 · 세정기만 5호기 색)
 */
export function makeRestyle({ recolor, ink, floor, floorShadow, shadows = false, edgeAngle = 28, roughness = 0.92, heat = 1, hotTone, make, zones = {} }) {
  const caches = new Map(); // 구역 이름 → (원래 재질 → 새 재질)
  const done = new WeakSet();
  const edges = new WeakMap();
  const hsl = {};

  const flatOf = (m, zone) => {
    if (done.has(m)) return m;
    const rc = (zone && zones[zone]) || recolor;
    const key = rc === recolor ? '' : zone;
    if (!caches.has(key)) caches.set(key, new Map());
    const cache = caches.get(key);
    if (cache.has(m)) return cache.get(m);
    let out = m;
    const hot = m.emissive && m.emissive.getHex() !== 0;
    // 빛나는 재질은 그 그림 전용(로 · 제품 흐름마다 따로 만듦)이라 색만 한 번 줄인다 — 세기(intensity)는 설비가 매 프레임 바꾼다
    if (hot && heat !== 1) m.emissive.multiplyScalar(heat);
    if (hot && hotTone) hotTone(m); // 빛나는 재질 색도 바꿀 때(2호기 단정한 점토 — 주황을 옅은 회갈색으로)
    if (m.isMeshStandardMaterial && !hot && make && !key) {
      m.color.getHSL(hsl);
      out = make(m, hsl) ?? m;
    } else if (m.isMeshStandardMaterial && !hot) {
      if (m.map) {
        out = m.clone(); // 메시 벨트 — 무늬(흐름)는 두고 광택만 뺀다
        out.metalness = 0.1;
        out.roughness = roughness;
      } else {
        m.color.getHSL(hsl);
        out = new THREE.MeshStandardMaterial({
          color: rc(hsl, m),
          metalness: 0.05,
          roughness,
          transparent: m.transparent,
          opacity: m.opacity,
          depthWrite: m.depthWrite,
          side: m.side,
        });
      }
    }
    cache.set(m, out);
    done.add(out);
    return out;
  };

  return function styleTree(root) {
    root.traverse((o) => {
      // 로 안 조명 — 설비가 세기를 바꾸면(가열 시작 · 정지) 그 값에 다시 배율
      if (o.isPointLight && heat !== 1) {
        if (o.intensity !== o.userData.heatSet) {
          o.intensity *= heat;
          o.userData.heatSet = o.intensity;
        }
        return;
      }
      if (!o.isMesh) return;
      if (!o.userData.restyled) {
        o.userData.restyled = true;
        // 색 구역 — 위로 올라가며 처음 만나는 userData.tint
        for (let p = o.parent; p; p = p.parent) { if (p.userData.tint) { o.userData.zone = p.userData.tint; break; } }
        o.castShadow = shadows && !o.material.transparent;
        o.receiveShadow = shadows;
        if (o.geometry.type === 'ShapeGeometry' && o.material.map) { // 바닥판
          o.material = floor;
          o.receiveShadow = shadows && !floorShadow;
          if (floorShadow) {
            const sh = new THREE.Mesh(o.geometry, floorShadow);
            sh.position.z = 0.003; // 바닥판은 눕혀 있어 로컬 Z = 위
            sh.receiveShadow = true;
            sh.raycast = () => {};
            o.add(sh);
          }
          return;
        }
        const g = o.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        // 볼트 더미 · 가는 관 · 벨트 면은 선이 지저분해서 뺀다
        if (ink && g.boundingSphere.radius >= 0.14 && g.type !== 'TubeGeometry' && g.type !== 'PlaneGeometry') {
          let e = edges.get(g);
          if (!e) { e = new THREE.EdgesGeometry(g, edgeAngle); edges.set(g, e); }
          const ls = new THREE.LineSegments(e, ink);
          ls.raycast = () => {};
          o.add(ls);
        }
      }
      if (o.material === floor) return;
      // 운전 상태로 재질이 바뀌는 부품이 있어 매번 확인
      const z = o.userData.zone;
      if (Array.isArray(o.material)) o.material = o.material.map((m) => flatOf(m, z));
      else if (!done.has(o.material)) o.material = flatOf(o.material, z);
    });
  };
}

/** 감싼 설비에 스타일 적용 — 그릴 때 한 번 + 0.4초마다(새로 생긴 부품 · 상태로 바뀐 재질) */
export function Restyle({ styleTree, children }) {
  const ref = useRef();
  const acc = useRef(0);
  useLayoutEffect(() => { if (ref.current) styleTree(ref.current); });
  useFrame((_, d) => {
    acc.current += d;
    if (acc.current > 0.4 && ref.current) { acc.current = 0; styleTree(ref.current); }
  });
  return <group ref={ref}>{children}</group>;
}

/**
 * 처음 시점에 담을 가로 범위 — 실제 설비 끝(왼쪽: 재료 투입 철통 도착 자리 ≈ 승강기 - 4.7, 오른쪽: 제품 상자 ≈ 상자 + 0.6)에
 * 양쪽 같은 여백. 이 범위가 화면 가운데에 오도록 시점을 맞춘다
 */
// binIn: 철통이 들어오는 롤러 길 길이(없으면 3.9). lIn(2호기 ㄱ자 롤러): 곡선 + 앞쪽 곧은 길 + 대기 통 자리까지
export const inReach = (hoist) => {
  const l = hoist.lIn;
  if (!l) return hoist.binIn ?? 3.9;
  const arc = (Math.PI / 2) * l.r;
  return l.r + (l.len - (l.zf - l.r) - arc) + (l.queue ?? 0) * (l.gap ?? 1.0) + 0.3;
};
export const lineSpanX = (EQ) => [EQ.hoist.x - inReach(EQ.hoist) - 1.5, EQ.bin.spanR ?? EQ.bin.x + 1.6];

/**
 * 라인 공정 구간 — [경계 X 목록, 구간(이름 · 가운데 X)]. 1 · 2호기 그림 아래 띠가 같이 쓴다.
 * 양 끝 = 처음 시점 범위(lineSpanX)에서 양쪽 같은 1.4 안쪽(왼쪽 승강기 - 4.0, 오른쪽 상자 + 0.2) — 화면 끝에 붙지 않게
 */
export function lineStages(EQ) {
  const b = [EQ.hoist.x - inReach(EQ.hoist) - 0.1, EQ.fwash.x0 - 0.3, EQ.quench.x0 - VEST - 0.15, Math.max(EQ.oil.x0 - 0.15, EQ.quench.x1 + 0.15),
    EQ.mwash.x0 - 0.2, EQ.temper.x0 - VEST - 0.15, EQ.temper.x1 + VEST + 0.2, EQ.bin.x + 0.2];
  const names = ['투입', '전세척', '소입로', '유조 · 유절', '중간세척', '소려로', '방청 · 배출'];
  return { bounds: b, stages: names.map((name, i) => ({ name, x: (b[i] + b[i + 1]) / 2, x0: b[i], x1: b[i + 1] })) };
}

const CORNER = new THREE.Vector3();
const WHEEL_STEP = 0.95; // OrbitControls 휠 한 칸(0.95배 거리) — Mbf1Scene과 같은 값

/**
 * 시점 맞추기 — box가 꼭 맞게(dir: 보는 방향). 공용 fitCamera는 꼭 맞춘 자리에서 휠 한 칸 확대한 시점이라 stepsOut칸만큼 뒤로.
 * 조작기(OrbitControls)가 그림보다 늦게 붙으므로 프레임에서 — 크기 · 범위가 바뀔 때만 한 번
 */
export function FitView({ controls, box, dir, stepsOut = 1 }) {
  const { camera, size } = useThree();
  const pending = useRef(true);
  useLayoutEffect(() => { pending.current = true; }, [size.width, size.height, box]);
  useFrame(() => {
    const c = controls.current;
    if (!pending.current || !c) return;
    pending.current = false;
    camera.aspect = size.width / Math.max(1, size.height);
    camera.updateProjectionMatrix();
    const target = fitCamera(camera, box, dir);
    camera.position.sub(target).divideScalar(WHEEL_STEP ** stepsOut).add(target);
    // 세로가 낮은 화면 — 확대한 시점에서 위아래(램프 · 아래 구간 이름)가 잘리면 휠 한 칸씩 물러난다(좌우는 조금 잘려도 됨)
    for (let n = 0; n < 6; n += 1) {
      camera.updateMatrixWorld();
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < 8; i += 1) {
        CORNER.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
        y0 = Math.min(y0, CORNER.y);
        y1 = Math.max(y1, CORNER.y);
      }
      if (y1 <= 0.99 && y0 >= -0.99) break;
      camera.position.sub(target).divideScalar(WHEEL_STEP).add(target);
    }
    c.target.copy(target);
    c.update();
    c.saveState();
  });
  return null;
}

/**
 * 더블클릭 다가가기 — 그림에서 두 번 누른 설비 자리를 가운데로, 보는 방향은 그대로 두고 거리만 줄여 부드럽게 다가간다(약 0.8초).
 * 거듭 누르면 더 다가가고(조작기 최소 거리까지), 빈 곳(배경)을 두 번 누르면 처음 시점으로. 움직이는 중 마우스로 돌리면 그 자리에서 멈춤
 */
const FOCUS_MS = 800;
const FOCUS_ZOOM = 0.45; // 한 번에 줄이는 거리 비율
const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
function FocusOnDoubleClick({ controls }) {
  const { camera, gl, scene } = useThree();
  const anim = useRef(null);
  useEffect(() => {
    const el = gl.domElement;
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const onDbl = (e) => {
      const c = controls.current;
      if (!c) return;
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      // 보이는 불투명 설비만 — 불빛 · 연기 같은 반투명 판, 윤곽선은 건너뛴다
      const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
      const hit = ray.intersectObjects(scene.children, true).find(({ object: o }) => o.isMesh && shown(o)
        && !(o.material?.transparent && (o.material.opacity ?? 1) < 0.5));
      if (!hit) { anim.current = null; c.reset(); return; }
      const t0 = c.target.clone();
      const p0 = camera.position.clone();
      const off = p0.clone().sub(t0);
      const dist = Math.max(c.minDistance || 1, off.length() * FOCUS_ZOOM);
      // 조작기는 그림보다 늦게 붙어 — 처음 누를 때 「손으로 돌리기 시작하면 멈춤」을 건다
      if (bound !== c) { bound?.removeEventListener('start', stop); c.addEventListener('start', stop); bound = c; }
      anim.current = { start: performance.now(), t0, p0, t1: hit.point.clone(), p1: hit.point.clone().add(off.setLength(dist)) };
    };
    const stop = () => { anim.current = null; };
    let bound = null;
    el.addEventListener('dblclick', onDbl);
    return () => { el.removeEventListener('dblclick', onDbl); bound?.removeEventListener('start', stop); };
  }, [camera, gl, scene, controls]);
  useFrame(() => {
    const a = anim.current;
    const c = controls.current;
    if (!a || !c) return;
    const u = Math.min(1, (performance.now() - a.start) / FOCUS_MS);
    const k = ease(u);
    c.target.lerpVectors(a.t0, a.t1, k);
    camera.position.lerpVectors(a.p0, a.p1, k);
    c.update();
    if (u >= 1) anim.current = null;
  });
  return null;
}

/**
 * 설비 그림 틀 — 위 줄(호기 이름 · 램프 개수 · 시점 초기화 · 전체 보기 · 안내) + 3D 캔버스.
 * render(controls, full): 캔버스 안 내용(full = 전체 보기 중), canvas: <Canvas> 설정, orbit: OrbitControls 설정, legendExtra: 위 줄에 더 넣을 것
 * legendKeys(counts): 운전 · 정지 · 알람 표시를 그 그림의 기호로 바꿀 때(없으면 램프 타일 모양)
 * fold: { labels: [윗줄 이름, 아랫줄 이름] } — 폰 세로(간단 보기)에서 라인을 두 줄로 접어 크게. 전체 보기는 한 줄 그대로.
 *   접은 동안 render(controls, false, { part: 0 | 1, onHeight, lamps })로 줄마다 캔버스를 하나씩 그린다(onHeight: 그 줄에 맞는 높이 px)
 *   접지 않을 때는 render(controls, full, { lamps }) — lamps: 램프를 띄우는지(모바일 '램프' 버튼, PC는 늘 true)
 */
// 이 폭(px)보다 좁으면 두 줄로 접는다 — 폰 세로는 약 340~400, 폴더블을 편 화면 · 태블릿은 600 이상
const FOLD_MAX_W = 560;

export function SceneShell({ className, layout, state, title, note, showCounts = true, legendExtra, legendKeys, canvas, orbit, render, fold }) {
  const controls = useRef();
  const controls2 = useRef();
  const wrap = useRef();
  const [foldH, setFoldH] = useState(0);
  // 전체 보기 — 그림 칸만 화면 가득. 폰은 가로로 고정, 아이폰은 화면 고정 + 세로면 돌려서(utils/fullscreen)
  const { full, pseudo, toggle: toggleFull } = useFullscreen(wrap);
  const slot = useSceneToolSlot();
  // 그림 칸 폭이 좁을 때(폰 세로 · 폴더블 접은 화면)만 접는다. 폴더블을 펴거나 태블릿이면 한 줄 — 펴고 접는 순간 바로 바뀐다
  const [wrapW, setWrapW] = useState(() => (typeof window === 'undefined' ? 0 : window.innerWidth));
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el || !fold) return undefined;
    setWrapW(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWrapW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fold]);
  const folded = !!fold && !(full || pseudo) && wrapW < FOLD_MAX_W;
  // 램프 보기(모바일만 — 위 줄 호기 선택이 있는 화면) — 처음엔 설비 그림만, 누르면 램프를 띄운다. PC는 늘 보임
  const [lampsOn, setLampsOn] = useState(false);
  const lampOff = !!slot && !lampsOn;
  const counts = useMemo(() => {
    const c = { run: 0, stop: 0, alarm: 0 };
    // 리프트 상승 · 하강은 '운전'으로 센다
    layout.LAMPS.forEach((l) => { const s = state[l.id] ?? 'stop'; c[s === 'up' || s === 'down' ? 'run' : s] += 1; });
    return c;
  }, [layout, state]);
  return (
    <div className={`mb-wrap m3-wrap ${className}${full ? ' is-full' : ''}${pseudo ? ' is-pseudo-full' : ''}${folded ? ' is-fold' : ''}${lampOff ? ' is-lamp-off' : ''}`} ref={wrap}>
      <div className="mb-legend">
        {title && <b className="mb-legend-title">{title}</b>}
        {showCounts && layout.LAMPS.length > 0 && (legendKeys ? legendKeys(counts) : (
          <>
            <span className="m3-legend-item is-run"><i />운전 <b>{counts.run}</b></span>
            <span className="m3-legend-item is-stop"><i />정지 <b>{counts.stop}</b></span>
            <span className="m3-legend-item is-alarm"><i />알람 <b>{counts.alarm}</b></span>
          </>
        ))}
        {legendExtra}
        {/* 안내 글이 없으면 시점 초기화 · 전체 보기를 줄 오른쪽으로 */}
        <button type="button" className={`m3-reset${note ? '' : ' is-push'}`} onClick={() => { controls.current?.reset(); controls2.current?.reset(); }} title="처음 시점으로 (드래그 회전 · 휠 확대 · 설비 더블클릭 다가가기 · 빈 곳 더블클릭 처음 시점)">
          <IconRefresh size={13} />시점 초기화
        </button>
        {!full && slot}
        {slot && (
          <button type="button" className={`m3-reset m3-lamp-btn${lampsOn ? ' is-on' : ''}`} aria-pressed={lampsOn} onClick={() => setLampsOn((v) => !v)}
            title={lampsOn ? '램프 숨기기' : '램프 보기'}>
            램프
          </button>
        )}
        <button type="button" className="m3-reset" onClick={toggleFull} title={full ? '원래 크기로 (Esc)' : '그림을 화면 가득'}>
          {full ? <IconMinimize size={13} /> : <IconMaximize size={13} />}{full ? '전체 보기 종료' : '전체 보기'}
        </button>
        {note && <span className="mb-legend-note">{note}</span>}
      </div>
      {folded ? (
        // 두 줄로 접기 — 줄마다 캔버스(같은 축척). 조작: 가로로 밀면 돌려 보기 · 두 손가락 벌리면 확대,
        // 세로로 밀면 화면 스크롤(캔버스 touch-action: pan-y — mobile.css), 두 번 누르면 그 줄 처음 시점
        <div className="m3-canvas m3-fold">
          {fold.labels.map((label, i) => (
            <div key={label} className={`m3-fold-row is-part${i}`}>
              <span className="m3-fold-label">{label}</span>
              <div className="m3-fold-canvas" style={foldH ? { height: foldH } : undefined}
                onDoubleClick={() => (i ? controls2 : controls).current?.reset()}>
                <GLBoundary>
                  <Canvas resize={{ offsetSize: true }} dpr={[1, 1.75]} gl={{ antialias: true }} {...canvas}>
                    {render(i ? controls2 : controls, false, { part: i, onHeight: setFoldH, lamps: !lampOff })}
                    <OrbitControls ref={i ? controls2 : controls} makeDefault enableDamping dampingFactor={0.08}
                      minPolarAngle={0.25} maxPolarAngle={1.5} enablePan={false}
                      touches={{ ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE }} {...orbit} />
                  </Canvas>
                </GLBoundary>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="m3-canvas">
          <GLBoundary>
            <Canvas resize={{ offsetSize: true }} dpr={[1, 1.75]} gl={{ antialias: true }} {...canvas}>
              {render(controls, full || pseudo, { lamps: !lampOff })}
              <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08}
                minPolarAngle={0.25} maxPolarAngle={1.5} enablePan screenSpacePanning {...orbit} />
              <FocusOnDoubleClick controls={controls} />
            </Canvas>
          </GLBoundary>
        </div>
      )}
    </div>
  );
}
