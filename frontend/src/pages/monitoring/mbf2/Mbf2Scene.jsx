import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import { Lamp3, LineEquipment } from '../mbf1/Mbf1Scene';
import { FitView, Restyle, SceneShell, lineSpanX, lineStages, makeRestyle } from '../mbf1/sceneStyle';
import '../mbf1/mbf1.css';
import '../mbf3/mbf3.css';
import './mbf2Drawing.css';

/*
 * 2호기 설비 그림 — 도면 스타일 시안. 설비 형상은 1 · 2호기 공통(LineEquipment)을 그대로 쓰고 보이는 방식만 바꾼다:
 *  - 설비는 무광 회색 + 먹선 윤곽(CAD 도면처럼). 색은 정보에만 — 로 안 열(주황 빛) · 운전(초록) · 알람(빨강)
 *  - 망원 시점(좁은 화각)이라 원근 왜곡이 적고 바닥 · 하늘 경계(지평선)가 없다
 *  - 램프(신호)는 1호기와 같은 아이콘 타일 · 같은 자리
 *  - 맨 아래 공정 순서 띠(1 재료 투입 → 7 방청 · 배출) — 치수선처럼 구간 경계에 눈금
 * 다른 호기 그림(Mbf1Scene)은 그대로.
 */

const PAPER = '#e4e7ea'; // 그림 바탕 = 바닥(같은 색이라 지평선이 없다)

/* ── 도면 스타일: 설비 재질을 무광 회색으로(채도는 거의 빼고 · 액체만 조금 남김), 윤곽에 먹선 ── */
const styleTree = makeRestyle({
  recolor: (hsl, m) => new THREE.Color().setHSL(hsl.h, hsl.s * (m.transparent ? 0.45 : 0.08), 0.22 + hsl.l * 0.64),
  ink: new THREE.LineBasicMaterial({ color: '#262c33', transparent: true, opacity: 0.5 }),
  floor: new THREE.MeshBasicMaterial({ color: PAPER }), // 바닥판 — 격자 무늬 없이 바탕색
  heat: 0.5, // 소입 · 소려로 안 빛 — 톤 매핑 없는 화면이라 그대로면 너무 밝다
});

const LEADER = new THREE.LineBasicMaterial({ color: '#59626c', transparent: true, opacity: 0.75, depthTest: false });

/* ── 공정 순서 띠 — 치수선처럼 구간 경계에 눈금, 가운데에 번호 · 이름 ── */
function StageStrip({ EQ, y, z }) {
  const { bounds, stages } = useMemo(() => lineStages(EQ), [EQ]);
  const geo = useMemo(() => {
    const t = 0.28;
    const pts = [bounds[0], y, z, bounds[bounds.length - 1], y, z, ...bounds.flatMap((x) => [x, y - t, z, x, y + t, z])];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [bounds, y, z]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <group>
      <lineSegments geometry={geo} material={LEADER} renderOrder={5} />
      {stages.map((s, i) => (
        <Html key={s.name} position={[s.x, y, z]} center zIndexRange={[30, 5]}>
          <div className="m2-stage"><b>{i + 1}</b>{s.name}</div>
        </Html>
      ))}
    </group>
  );
}

function Scene({ layout, state, feedOn, temps, charge, controls }) {
  const { width } = useThree((s) => s.size);
  // 기본 시점의 1단위(m)당 화면 px — 램프 이름(타일 위 · 아래 두 줄)과 공정 띠가 겹치지 않게 띄우는 거리
  const pxu = Math.max(6, (width * 0.98) / 66);
  const stripY = 0.05 - 62 / pxu;
  const box = useMemo(() => new THREE.Box3(
    new THREE.Vector3(lineSpanX(layout.EQ)[0], stripY - 14 / pxu, -1.8),
    new THREE.Vector3(lineSpanX(layout.EQ)[1], 5.9 + 52 / pxu, 3.4),
  ), [layout, stripY, pxu]);
  return (
    <group>
      <color attach="background" args={[PAPER]} />
      <hemisphereLight args={['#ffffff', '#bfc5cc', 1.2]} />
      <directionalLight position={[-10, 30, 24]} intensity={0.85} />
      <directionalLight position={[16, 8, -10]} intensity={0.25} />
      <Restyle styleTree={styleTree}>
        <LineEquipment layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} />
      </Restyle>
      {layout.LAMPS.map((l) => <Lamp3 key={l.id} lamp={l} state={state[l.id] ?? 'stop'} pos={layout.lampPos(l)} lift={layout.LIFT} />)}
      <StageStrip EQ={layout.EQ} y={stripY} z={3.3} />
      <FitView controls={controls} box={box} stepsOut={0} />
    </group>
  );
}

export default function Mbf2Scene({ layout, state, feedOn, title, note, temps, charge }) {
  return (
    <SceneShell
      className="m2-wrap"
      layout={layout}
      state={state}
      title={title}
      note={note}
      canvas={{ flat: true, camera: { position: [0, 20, 160], fov: 14, near: 1, far: 3000 } }}
      orbit={{ minDistance: 25, maxDistance: 900 }}
      render={(controls) => <Scene layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} controls={controls} />}
    />
  );
}
