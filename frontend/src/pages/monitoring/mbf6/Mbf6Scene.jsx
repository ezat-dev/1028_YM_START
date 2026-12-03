import { useMemo, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { ContactShadows, Environment, Html, Lightformer } from '@react-three/drei';
import { LampTip, LineEquipment } from '../mbf1/Mbf1Scene';
import { FitView, Restyle, SceneShell, lineSpanX, lineStages, makeRestyle } from '../mbf1/sceneStyle';
import { MAT } from '../mbf3/parts';
import './hmi.css';

/*
 * 6호기 설비 그림 — 실사형. 설비 형상은 공용(LineEquipment), 재질 · 조명만 실제처럼:
 *  - 금속: 밝은 강철은 헤어라인 스테인리스(결 무늬 거칠기 맵 · 반사), 짙은 강철은 도장 강판
 *  - 도장: 녹색 탱크 · 빨간 모터 등은 에나멜 도장(약한 클리어코트), 안전 노랑 그대로, 내화물은 무광
 *  - 바닥: 콘크리트(줄눈 6m), 멀리는 안개로 바탕에 녹아 지평선이 안 보인다
 *  - 반사 · 조명: 천장 형광등 줄처럼 만든 빛판(Lightformer) 환경 — 인터넷 없이(HDR 파일 안 받음) 현장 PC에서도 그대로
 *  - 그림자: 해(방향광) 그림자 + 바닥 접촉 그림자
 *  - 운전 상태 · 존 온도판은 그대로(연초록 네모 · 회청색 판)
 */

const BG = '#c9cdd0';
const VIEW_DIR = new THREE.Vector3(0, 0.28, 1).normalize();

/* ── 절차 텍스처(파일 없이 캔버스로) ── */
function canvasTex(size, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat, repeat);
  return t;
}
// 헤어라인 결 — 가로로 가는 줄이 무작위 밝기로(거칠기 맵: 밝을수록 거칠다)
const BRUSHED = canvasTex(256, (g, n) => {
  g.fillStyle = '#6e6e6e';
  g.fillRect(0, 0, n, n);
  for (let y = 0; y < n; y += 1) {
    const v = 95 + Math.floor(Math.random() * 40);
    g.fillStyle = `rgba(${v},${v},${v},${0.35 + Math.random() * 0.4})`;
    g.fillRect(0, y, n, 1);
  }
}, 2);
// 콘크리트 — 잔 얼룩 · 점 + 6m 줄눈(ShapeGeometry UV = 월드 m)
const CONCRETE = (() => {
  const t = canvasTex(512, (g, n) => {
    g.fillStyle = '#b9bcbb';
    g.fillRect(0, 0, n, n);
    for (let i = 0; i < 9000; i += 1) {
      const v = 160 + Math.floor(Math.random() * 60);
      g.fillStyle = `rgba(${v},${v},${v - 4},${Math.random() * 0.25})`;
      g.fillRect(Math.random() * n, Math.random() * n, 1 + Math.random() * 2, 1 + Math.random() * 2);
    }
    for (let i = 0; i < 40; i += 1) {
      const v = 150 + Math.floor(Math.random() * 40);
      g.fillStyle = `rgba(${v},${v},${v},0.06)`;
      g.beginPath();
      g.arc(Math.random() * n, Math.random() * n, 20 + Math.random() * 70, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = 'rgba(90,92,92,.55)';
    g.lineWidth = 2;
    g.strokeRect(0, 0, n, n);
  });
  t.repeat.set(1 / 6, 1 / 6);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

/* ── 재질 — 원래 재질의 색(HSL)으로 종류를 나눠 실제 재질로 ── */
function realOf(m, hsl) {
  const side = m.side;
  if (m.map) { // 메시 벨트 — 무늬는 두고 금속 느낌만
    const out = m.clone();
    out.metalness = 0.7;
    out.roughness = 0.45;
    return out;
  }
  if (m.transparent) { // 물 · 기름 · 유리 — 살짝 반짝이는 액면
    return new THREE.MeshPhysicalMaterial({
      color: m.color.clone(), transparent: true, opacity: m.opacity, depthWrite: m.depthWrite, side,
      roughness: 0.08, metalness: 0, clearcoat: 0.6,
    });
  }
  if (m === MAT.refractory || m === MAT.concrete || m === MAT.concreteDark || m === MAT.floorMark) {
    return new THREE.MeshStandardMaterial({ color: m.color.clone(), roughness: 0.95, metalness: 0, side });
  }
  if (m === MAT.rubber || m === MAT.grille || m === MAT.monitor) {
    return new THREE.MeshStandardMaterial({ color: m.color.clone(), roughness: 0.8, metalness: 0.1, side });
  }
  const safety = hsl.h > 0.1 && hsl.h < 0.17 && hsl.s > 0.6;
  if (hsl.s < 0.14) {
    if (hsl.l > 0.55) { // 밝은 강철 — 헤어라인 스테인리스
      return new THREE.MeshStandardMaterial({
        color: new THREE.Color().setHSL(hsl.h, 0.04, 0.74), metalness: 0.92, roughness: 0.34, roughnessMap: BRUSHED, side,
      });
    }
    // 짙은 강철 · 프레임 — 회색 도장 강판
    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color().setHSL(hsl.h, hsl.s * 0.6, Math.max(0.2, hsl.l * 0.9)), metalness: 0.35, roughness: 0.55,
      clearcoat: 0.15, clearcoatRoughness: 0.6, side,
    });
  }
  // 도장면 — 에나멜(약한 클리어코트), 안전 노랑은 선명하게
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color().setHSL(hsl.h, hsl.s * (safety ? 0.95 : 0.78), hsl.l * (safety ? 0.95 : 0.88)),
    metalness: 0.15, roughness: safety ? 0.55 : 0.42, clearcoat: 0.35, clearcoatRoughness: 0.35, side,
  });
}

const styleTree = makeRestyle({
  make: realOf,
  floor: new THREE.MeshStandardMaterial({ map: CONCRETE, roughness: 0.92, metalness: 0 }),
  shadows: true,
});

/** 운전 상태 기호 — 네모(운전 연초록 / 정지 빈칸 / 알람 빨강) + 이름 한 줄. 마우스를 올리면 신호 정보 */
function Status({ lamp, state, pos, lift }) {
  const [rect, setRect] = useState(null);
  const s = state === 'up' || state === 'down' ? 'run' : state;
  return (
    <Html position={pos} center zIndexRange={rect ? [200, 190] : [40, 10]}>
      <div
        className={`m6h-status is-${s} is-${lamp.row}`}
        onMouseEnter={(e) => setRect(e.currentTarget.querySelector('i').getBoundingClientRect())}
        onMouseLeave={() => setRect(null)}
      >
        <i />
        <span>{lamp.label.replace(/\n/g, ' ')}</span>
        {rect && <LampTip lamp={lamp} state={state} rect={rect} lift={lift} />}
      </div>
    </Html>
  );
}

/** 공장 천장 조명 — 반사용 환경(빛판 줄) */
function FactoryLight() {
  return (
    <Environment resolution={256} frames={1}>
      <color attach="background" args={['#5d6266']} />
      {[-24, -12, 0, 12, 24].map((x) => (
        <Lightformer key={x} form="rect" intensity={2.4} color="#f4f7ff" position={[x, 14, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[2, 26, 1]} />
      ))}
      <Lightformer form="rect" intensity={0.8} color="#ffffff" position={[0, 6, 30]} scale={[80, 8, 1]} />
      <Lightformer form="rect" intensity={0.4} color="#dfe6ee" position={[0, 6, -30]} rotation={[0, Math.PI, 0]} scale={[80, 8, 1]} />
    </Environment>
  );
}

function Scene({ layout, state, feedOn, temps, charge, controls }) {
  const { width } = useThree((s) => s.size);
  const pxu = Math.max(6, (width * 0.98) / 66);
  const { stages } = useMemo(() => lineStages(layout.EQ), [layout]);
  const stageY = 0.05 - 46 / pxu;
  const [sx0, sx1] = lineSpanX(layout.EQ);
  const box = useMemo(() => new THREE.Box3(
    new THREE.Vector3(sx0, stageY - 14 / pxu, -1.8),
    new THREE.Vector3(sx1, 5.9 + 30 / pxu, 3.4),
  ), [sx0, sx1, stageY, pxu]);
  return (
    <group>
      <color attach="background" args={[BG]} />
      <fog attach="fog" args={[BG, 260, 520]} />
      <FactoryLight />
      <hemisphereLight args={['#eef2f6', '#6f6a62', 0.5]} />
      <directionalLight
        position={[-18, 34, 22]}
        intensity={2.2}
        castShadow
        shadow-mapSize={[4096, 4096]}
        shadow-camera-left={-44}
        shadow-camera-right={38}
        shadow-camera-top={18}
        shadow-camera-bottom={-18}
        shadow-bias={-0.0003}
        shadow-normalBias={0.02}
      />
      <Restyle styleTree={styleTree}>
        <LineEquipment layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} />
      </Restyle>
      <ContactShadows position={[(sx0 + sx1) / 2, 0.012, 0]} scale={[sx1 - sx0 + 4, 10]} resolution={1024} far={5} blur={2.4} opacity={0.45} frames={40} />
      {layout.LAMPS.map((l) => <Status key={l.id} lamp={l} state={state[l.id] ?? 'stop'} pos={layout.lampPos(l)} lift={layout.LIFT} />)}
      {stages.map((s) => (
        <Html key={s.name} position={[s.x, stageY, 3.2]} center zIndexRange={[30, 5]}>
          <div className="m6h-stage">{s.name}</div>
        </Html>
      ))}
      <FitView controls={controls} box={box} dir={VIEW_DIR} stepsOut={-1} />
    </group>
  );
}

export default function Mbf6Scene({ layout, state, feedOn, title, note, temps, charge }) {
  return (
    <SceneShell
      className="m6h-wrap"
      layout={layout}
      state={state}
      title={title}
      note={note}
      legendKeys={(c) => (
        <>
          <span className="m6h-key is-run"><i />운전 <b>{c.run}</b></span>
          <span className="m6h-key is-stop"><i />정지 <b>{c.stop}</b></span>
          <span className="m6h-key is-alarm"><i />알람 <b>{c.alarm}</b></span>
        </>
      )}
      canvas={{ shadows: true, gl: { antialias: true, toneMappingExposure: 1.05 }, camera: { position: [0, 20, 140], fov: 18, near: 1, far: 3000 } }}
      orbit={{ minDistance: 18, maxDistance: 700 }}
      render={(controls) => (
        <Scene layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} controls={controls} />
      )}
    />
  );
}
