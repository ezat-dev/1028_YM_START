import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import Mbf1HeatScene from '../mbf1/Mbf1HeatScene';
import { makeRestyle, matteRecolor } from '../mbf1/sceneStyle';
import './board.css';

/*
 * 4 · 5호기 설비 그림 — 램프 · 제품 온도 경로 · 틀은 1호기(Mbf1HeatScene)와 같고, 설비 보이는 방식(look)만 다르다:
 *  day(4호기): 밝은 현장 — 설비는 실제 도장색을 무광으로 차분하게, 부드러운 그림자
 *  floor(5호기): 공장 바닥 — 라인 둘레 녹색 에폭시 작업 구역 + 노란 통로선, 위에서 내려다본 시점.
 *    설비는 무광 도장색, 안전 노랑은 살림. 둘레는 밝은 콘크리트라 앞쪽 온도 경로가 잘 읽힌다
 */

const EPOXY = new THREE.MeshStandardMaterial({ color: '#7f9b87', roughness: 0.85 });
const LANE = new THREE.MeshStandardMaterial({ color: '#e2b324', roughness: 0.8 });

/** 라인 둘레 녹색 에폭시 바닥(구덩이 자리는 뚫음) + 앞 · 뒤 노란 통로선 */
function FloorZone({ layout }) {
  const { EQ, PITS } = layout;
  const x0 = EQ.hoist.x - 6; // 재료 투입(철통 도착) 자리까지
  const x1 = EQ.bin.x + 1.6;
  const z0 = -2.5;
  const z1 = 2.9;
  const geo = useMemo(() => {
    const sh = new THREE.Shape();
    sh.moveTo(x0, -z1); sh.lineTo(x1, -z1); sh.lineTo(x1, -z0); sh.lineTo(x0, -z0); sh.closePath(); // 바닥면을 눕히면 Y → -Z
    PITS.forEach((p) => {
      const h = new THREE.Path();
      h.moveTo(p.x0, -p.hz); h.lineTo(p.x1, -p.hz); h.lineTo(p.x1, p.hz); h.lineTo(p.x0, p.hz); h.closePath();
      sh.holes.push(h);
    });
    return new THREE.ShapeGeometry(sh);
  }, [PITS, x0, x1]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <group>
      <mesh geometry={geo} material={EPOXY} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]} receiveShadow />
      {[z1 - 0.09, z0 + 0.09].map((z) => (
        <mesh key={z} material={LANE} rotation={[-Math.PI / 2, 0, 0]} position={[(x0 + x1) / 2, 0.008, z]} receiveShadow>
          <planeGeometry args={[x1 - x0, 0.12]} />
        </mesh>
      ))}
    </group>
  );
}

const LOOKS = {
  day: {
    className: 'bd-wrap bd-day',
    bg: '#f2f3f4',
    restyle: makeRestyle({
      recolor: (hsl, m) => new THREE.Color().setHSL(hsl.h, hsl.s * 0.42, m.transparent ? 0.45 + hsl.l * 0.35 : 0.3 + hsl.l * 0.55),
      ink: new THREE.LineBasicMaterial({ color: '#2a3138', transparent: true, opacity: 0.18 }),
      floor: new THREE.ShadowMaterial({ color: '#1d2a36', opacity: 0.16 }),
      shadows: true,
      heat: 0.75,
    }),
    dir: new THREE.Vector3(0, 0.3, 1).normalize(),
    stepsOut: -1, // 처음 시점 — 꼭 맞춘 자리에서 휠 한 칸 더 확대(이전 기본보다 두 칸 확대)
    shadows: true,
    lights: (
      <>
        <hemisphereLight args={['#ffffff', '#a7b0b9', 1.5]} />
        <directionalLight position={[-16, 30, 22]} intensity={2.2} castShadow shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-42} shadow-camera-right={36} shadow-camera-top={18} shadow-camera-bottom={-18}
          shadow-bias={-0.0004} shadow-radius={4} />
        <directionalLight position={[22, 10, -14]} intensity={0.4} />
      </>
    ),
  },
  floor: {
    className: 'bd-wrap bd-floor',
    bg: '#dfe2de',
    // 무광 도장색 — 채도는 낮추되 안전 노랑(구덩이 테두리 · 난간)은 그대로 살린다
    restyle: makeRestyle({
      recolor: matteRecolor,
      floor: new THREE.MeshStandardMaterial({ color: '#d4d7d2', roughness: 1 }), // 둘레 콘크리트
      shadows: true,
      heat: 0.7,
    }),
    dir: new THREE.Vector3(0, 0.47, 1).normalize(), // 위에서 내려다봄(약 25°) — 바닥 구역 · 통로선이 보이게
    stepsOut: 0, // 처음 시점 = 꼭 맞춘 자리(다른 호기보다 휠 한 칸 확대)
    shadows: true,
    lights: (
      <>
        <hemisphereLight args={['#ffffff', '#9aa39a', 1.5]} />
        <directionalLight position={[-14, 32, 20]} intensity={2.1} castShadow shadow-mapSize={[2048, 2048]}
          shadow-camera-left={-42} shadow-camera-right={36} shadow-camera-top={18} shadow-camera-bottom={-18}
          shadow-bias={-0.0004} shadow-radius={4} />
        <directionalLight position={[22, 10, -14]} intensity={0.35} />
      </>
    ),
    extras: (layout) => <FloorZone layout={layout} />,
  },
};

/** theme: 'day'(4호기) | 'floor'(5호기) */
export default function BoardScene({ theme = 'day', ...props }) {
  return <Mbf1HeatScene look={LOOKS[theme]} {...props} />;
}
