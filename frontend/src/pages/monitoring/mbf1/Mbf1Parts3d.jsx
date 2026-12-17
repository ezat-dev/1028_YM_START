import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { MAT, Box, Cyl, Beam, Motor, Belt, Chute, useSpin, reduceMotion } from '../mbf3/parts';
import { EQ, PIT, CHUTES, BELT_Y } from '../mbf3/layout3d';
import { OIL_DROP_X, oilDrops } from '../mbf3/flow';
import { SwimmingShark } from '../mbf3/equipment';

/*
 * MBF1호기 3D 전용 설비 — 나머지(재료 투입 · 세정기 · 소입/소려로 · 유절 컨베이어 · 방청조)는 MBF3 3D 부품을 그대로 쓴다.
 *  - OilTank1: 유조(초록 탱크 · 기름 출렁임 · 컨베이어 · 열교환기) — 3호기 자리 기준, 호기 자리로는 Scene에서 통째로 옮긴다. dropsAt = 그 호기 제품 흐름의 기름 낙하 시각
 *  - ExitCooler: 출구 냉각 FAN(소려로 출구 벨트 위 후드 + 팬) — 「출구 냉각 FAN 운전」
 *  - ChuteVibrator: 출구 슈트 진동기(방청조 배출 끝) — 「출구 슈트 진동기 운전」
 */


const SLOSH_S = 4; // 덩어리가 빠진 뒤 출렁임이 이어지는 시간(초)
const SPLASH = 10; // 튀는 기름 방울 수
const RINGS = 6; // 물결 고리 수(동시에)
const RING_S = 1.6; // 물결 고리가 보이는 시간(초)

/**
 * 유조 — 바닥 구덩이에 묻힌 위가 열린 초록 탱크 · 기름 면(제품이 빠지면 출렁, 교반기 운전 중엔 잔물결) · 기름 속에서 올라오는 컨베이어 · 열교환기.
 * at: 자리를 직접 줄 때 { x0, x1, conv, top, sink(묻힌 깊이), dropX(제품이 빠지는 X), chute(소입 슈트, null이면 안 그림), ripple(false면 낙하 물결 없음),
 *   noConv(true면 탱크 컨베이어를 안 그림 — 2호기는 유절 컨베이어 부품이 탱크 안부터 그린다) } — 없으면 3호기 자리 기준
 */
export function OilTank1({ on, dropsAt = oilDrops, at, shark = false }) {
  const { x0, x1, conv, top } = at ?? EQ.oil;
  const sink = at?.sink ?? PIT;
  const dropX = at?.dropX ?? OIL_DROP_X;
  const chute = at ? at.chute : CHUTES.quench;
  const ripple = at?.ripple ?? true;
  const L = x1 - x0;
  const cx = (x0 + x1) / 2;
  const D = 2.6;
  const H = 1.75;
  const OIL_LV = H - 0.1;
  const surf = useRef();
  const drops = useRef();
  const rings = useRef();
  const reduce = useMemo(reduceMotion, []);
  useFrame(({ clock }) => {
    const g = surf.current;
    if (!g) return;
    const t = clock.elapsedTime;
    const hits = on.flow && !reduce && ripple ? dropsAt(t, SLOSH_S).map(([age, z]) => [age, dropX, z]) : [];
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      let h = Math.sin(px * 2.3 + t * 1.6) * Math.cos(py * 2.1 - t * 1.1) * (on.agit ? 0.006 : 0.002);
      hits.forEach(([age, hx, z]) => {
        const r = Math.hypot(px - (hx - cx), py + z);
        const front = 0.2 + age * 1.5;
        const reach = r < front ? 1 : Math.exp(-(r - front) * 7);
        h += 0.07 * Math.exp(-age * 1.5) * Math.exp(-r * 0.45) * Math.cos(10 * r - 13 * age) * reach;
        h += 0.016 * Math.exp(-age * 0.9) * Math.sin(age * 3.2) * Math.cos((Math.PI * (px + L / 2)) / L);
      });
      pos.setZ(i, h);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    rings.current?.children.forEach((m, k) => {
      const hit = hits[k];
      m.visible = !!hit && hit[0] < RING_S;
      if (!m.visible) return;
      const [age, hx, z] = hit;
      // 고리는 가장 가까운 탱크 벽까지만 — 벽에 다가가며 옅어져 벽에서 사라진다(탱크 밖으로 안 나감)
      const wall = Math.min(hx - x0, x1 - hx, D / 2 - Math.abs(z)) - 0.08;
      const grow = 0.15 + age * 0.9;
      const r = Math.max(0.05, Math.min(grow, wall));
      m.position.set(hx, OIL_LV + 0.012, z);
      m.scale.set(r, r, 1);
      m.material.opacity = 0.55 * (1 - age / RING_S) * Math.min(1, Math.max(0, (wall - grow) / 0.35));
    });
    const last = hits.reduce((acc, b) => (!acc || b[0] < acc[0] ? b : acc), null);
    drops.current?.children.forEach((m, k) => {
      const age = last?.[0] ?? 9;
      m.visible = age < 0.6;
      if (!m.visible) return;
      const th = (k / SPLASH) * Math.PI * 2 + k;
      const v = 0.5 + (k % 3) * 0.18;
      m.position.set(last[1] + Math.cos(th) * v * age, OIL_LV + (1.5 + (k % 2) * 0.5) * age - 4.9 * age * age, last[2] + Math.sin(th) * v * age);
    });
  });
  return (
    <group>
      <group position={[0, -sink, 0]}>
        <Box p={[cx, 0.05, 0]} s={[L, 0.1, D]} m={MAT.greenDark} />
        <Box p={[cx, H / 2, -D / 2]} s={[L, H, 0.06]} m={MAT.green} />
        <Box p={[cx, H / 2, D / 2]} s={[L, H, 0.06]} m={MAT.green} />
        <Box p={[x0, H / 2, 0]} s={[0.06, H, D]} m={MAT.green} />
        <Box p={[x1, H / 2, 0]} s={[0.06, H, D]} m={MAT.green} />
        {Array.from({ length: Math.round(L / 1.2) + 1 }, (_, i) => x0 + (i * L) / Math.round(L / 1.2)).map((rx) => (
          <Box key={rx} p={[rx, H / 2, D / 2 + 0.04]} s={[0.08, H, 0.06]} m={MAT.greenDark} />
        ))}
        {[0.55, 1.15].map((ry) => <Box key={ry} p={[cx, ry, D / 2 + 0.04]} s={[L, 0.08, 0.06]} m={MAT.greenDark} />)}
        <Box p={[cx, H + 0.03, D / 2]} s={[L + 0.1, 0.06, 0.12]} m={MAT.greenDark} cast={false} />
        <Box p={[cx, H + 0.03, -D / 2]} s={[L + 0.1, 0.06, 0.12]} m={MAT.greenDark} cast={false} />
        <Box p={[x0, H + 0.03, 0]} s={[0.12, 0.06, D]} m={MAT.greenDark} cast={false} />
        <Box p={[x1, H + 0.03, 0]} s={[0.12, 0.06, D]} m={MAT.greenDark} cast={false} />
        <mesh position={[cx, OIL_LV, 0]} rotation={[-Math.PI / 2, 0, 0]} material={MAT.oilBath}>
          <planeGeometry ref={surf} args={[L - 0.1, D - 0.1, 56, 24]} />
        </mesh>
        {/* 3호기 유조의 상어 — 등지느러미 끝만 기름 위로 */}
        {shark && <SwimmingShark cx={cx} oilY={OIL_LV} rx={Math.min(1.6, L / 2 - 0.65)} />}
        <group ref={rings}>
          {Array.from({ length: RINGS }, (_, k) => (
            <mesh key={k} visible={false} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.86, 1, 40]} />
              <meshBasicMaterial color="#fff6d6" transparent opacity={0} depthWrite={false} />
            </mesh>
          ))}
        </group>
        <group ref={drops}>
          {Array.from({ length: SPLASH }, (_, k) => (
            <mesh key={k} visible={false} material={MAT.oilDrop}><sphereGeometry args={[0.035, 8, 6]} /></mesh>
          ))}
        </group>
        {/* 교반기 — 탱크 가장자리 위 모터에서 기름 속으로 내려간 축 */}
        <Motor p={[x0 + 0.7, H + 0.45, -D / 2 + 0.35]} axis="y" len={0.5} r={0.18} m={MAT.teal} spin={on.agit} />
        <Cyl p={[x0 + 0.7, H - 0.35, -D / 2 + 0.35]} r={0.04} h={1.2} m={MAT.steelDark} />
      </group>
      {chute && <Chute a={chute[0]} b={chute[1]} w={1.3} />}
      {!at?.noConv && (
        <>
          <Belt a={[...conv, 0]} b={top} w={1.2} on={on.conv} side={MAT.greenDark} />
          <Beam a={[top[0] - 0.5, 0, 0.75]} b={[top[0] - 0.5, top[1] - 0.25, 0.75]} t={0.09} m={MAT.greenDark} />
          <Beam a={[top[0] - 0.5, 0, -0.75]} b={[top[0] - 0.5, top[1] - 0.25, -0.75]} t={0.09} m={MAT.greenDark} />
          <Motor p={[top[0] - 0.2, top[1] + 0.35, -0.9]} axis="z" len={0.45} r={0.16} m={MAT.red} spin={on.conv} />
        </>
      )}
      {/* 열교환기(냉각) */}
      <Box p={[x1 - 0.2, 0.45, D / 2 + 0.95]} s={[0.9, 0.9, 0.6]} m={on.hx ? MAT.teal : MAT.steel} />
      {[-0.2, 0.2].map((py) => <Beam key={py} a={[x1 - 0.2, 0.45 + py, D / 2 + 0.5]} b={[x1 - 0.2, 0.45 + py - PIT, D / 2]} t={0.06} m={MAT.steelLight} />)}
    </group>
  );
}

/** 회전 날개(위에서 아래로 바람) — on이면 돈다 */
function Blades({ p, r = 0.3, on }) {
  const g = useRef();
  const reduce = useMemo(reduceMotion, []);
  useSpin(g, on, 14, 'y', reduce);
  return (
    <group ref={g} position={p}>
      {[0, 1, 2, 3].map((k) => (
        <mesh key={k} rotation={[0.35, (k * Math.PI) / 2, 0]} position={[Math.cos((k * Math.PI) / 2) * r * 0.5, 0, -Math.sin((k * Math.PI) / 2) * r * 0.5]} material={MAT.steelLight}>
          <boxGeometry args={[r, 0.02, 0.12]} />
        </mesh>
      ))}
      <mesh material={MAT.steelDark}><cylinderGeometry args={[0.06, 0.06, 0.08, 12]} /></mesh>
    </group>
  );
}

/** 출구 냉각 FAN — 소려로 출구 벨트 위 사각 후드(아래가 열림) + 안쪽 날개 + 위 모터, 양옆 다리 */
export function ExitCooler({ x, on, w = 0.9 }) {
  const y = BELT_Y + 1.05;
  const hw = w - 0.06; // 후드 폭
  return (
    <group>
      {[0.85, -0.85].map((z) => <Box key={z} p={[x, (y + 0.1) / 2, z]} s={[0.08, y + 0.1, 0.08]} m={MAT.frame} />)}
      <Box p={[x, y + 0.08, 0]} s={[w, 0.06, 1.8]} m={MAT.frame} />
      {/* 후드 — 위판 + 네 옆판(아래 열림) */}
      <Box p={[x, y + 0.42, 0]} s={[hw, 0.04, 1.3]} m={MAT.steel} />
      <Box p={[x, y + 0.24, 0.65]} s={[hw, 0.36, 0.03]} m={MAT.steel} />
      <Box p={[x, y + 0.24, -0.65]} s={[hw, 0.36, 0.03]} m={MAT.steel} />
      <Box p={[x - hw / 2, y + 0.24, 0]} s={[0.03, 0.36, 1.3]} m={MAT.steel} />
      <Box p={[x + hw / 2, y + 0.24, 0]} s={[0.03, 0.36, 1.3]} m={MAT.steel} />
      <Blades p={[x, y + 0.18, 0]} r={Math.min(0.34, hw * 0.4)} on={on} />
      <Motor p={[x, y + 0.72, 0]} axis="y" len={0.5} r={0.17} m={MAT.teal} spin={on} />
    </group>
  );
}

/** 출구 슈트 진동기 — 방청조 배출 끝 아래 작은 진동 모터(운전 중 떨림) */
export function ChuteVibrator({ x, y, on }) {
  const g = useRef();
  const reduce = useMemo(reduceMotion, []);
  useFrame(({ clock }) => {
    if (!g.current) return;
    const k = on && !reduce ? Math.sin(clock.elapsedTime * 90) * 0.012 : 0;
    g.current.position.set(k, k * 0.6, 0);
  });
  return (
    <group position={[x, y, 0.62]}>
      <group ref={g}>
        <Box p={[0, 0, 0]} s={[0.36, 0.22, 0.24]} m={MAT.teal} />
        <Cyl p={[0.24, 0, 0]} r={0.08} h={0.14} m={MAT.steelDark} rot={[0, 0, Math.PI / 2]} />
      </group>
      <Box p={[0, 0.16, -0.1]} s={[0.44, 0.06, 0.4]} m={MAT.frame} />
    </group>
  );
}
