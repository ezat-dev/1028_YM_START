import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { MAT, Box, Cyl, Beam, Motor, Belt, Chute, BoltPile, followPhase, reduceMotion } from '../mbf3/parts';
import { BELT_Y, LINE_V, VEST } from '../mbf3/layout3d';

/*
 * 2호기 3D 전용 설비 — 현장 영상(2026-12-11, HT-002) 기준 모양. 색은 다른 호기와 같은 재질(MAT)을 그대로 쓴다.
 *  - Mbf2Feed: 승강기 옆 높은 받침대(가새) 위 큰 깔때기 호퍼 → 상자형 진동 피더(위 상자 넷 + 아래 긴 홈통) → 전세척 슈트
 *  - Mbf2SepConveyor: 유조 속에서 약 42°로 올라가는 깊은 상자형 유절 컨베이어(막힌 옆판 · 점검 구멍 · 날개판),
 *    머리 문틀 · 스프로킷 구동 · 위 블로워와 내려오는 호스 → 머리에서 바로 중간세척 슈트
 *  - Mbf2Exit: 소려로 출구 벨트(덮개 밑) → 머리 롤러 → 앞(화면 쪽)으로 꺾인 벨트(ㄱ자) → 호퍼 → 정면 롤러 위 상자(차면 밀려 나감) · 조작반
 *  - QuenchFlames: 소입로 입구 화염막 · 끝쪽 지붕 기둥 불(토치) — 운전 · 가열 중일 때(소려로는 안 보임)
 * (승강기 마스트는 공용 ChargeArea의 mast)
 */

const rnd = (i, k) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };

// 출구(다 된 제품) 볼트 더미 — 흰색으로 날아가지 않게 연한 회색
// (Lambert — 회색 톤 다시 칠하기에서 빠져 이 색 그대로)
const OUT_PILE = new THREE.MeshLambertMaterial({ color: '#a9afb6' });

const funnelMat = MAT.steel.clone();
funnelMat.side = THREE.DoubleSide;

/** 각진 깔때기(뒤집은 사각뿔대) — 가운데 x, 윗면 top · 아래 목 out, 윗면 반폭 hw */
function Funnel({ x, top, out, hw = 0.85, neck = 0.24 }) {
  const h = top - out;
  return (
    <group>
      <Cyl p={[x, out + h / 2, 0]} rt={hw * Math.SQRT2} rb={neck * Math.SQRT2} h={h} seg={4} rot={[0, Math.PI / 4, 0]} open m={funnelMat} />
      {/* 윗테 · 목 */}
      {[-1, 1].map((s) => <Box key={`z${s}`} p={[x, top, s * hw]} s={[hw * 2 + 0.08, 0.08, 0.08]} m={MAT.steelDark} />)}
      {[-1, 1].map((s) => <Box key={`x${s}`} p={[x + s * hw, top, 0]} s={[0.08, 0.08, hw * 2 + 0.08]} m={MAT.steelDark} />)}
      <Box p={[x, out - 0.08, 0]} s={[neck * 2 + 0.06, 0.16, neck * 2 + 0.06]} m={MAT.steelDark} />
    </group>
  );
}

/* ───────────────────────── 큰 호퍼 + 상자형 진동 피더 ───────────────────────── */

const FEED_N = 14; // 홈통 위 부품 더미 수
const STEPS = 6; // 계단 판 수
const STEP_RISE = 0.07; // 판 하나가 앞쪽으로 올라가는 높이(끝에서 이만큼 떨어진다)

/** eq: 그 호기 설비 자리(hopper · feeder), chute: 피더 끝 → 전세척 슈트, on: 공급 진동기 운전 */
export function Mbf2Feed({ eq, chute, on }) {
  const { x: hx, top, out } = eq.hopper;
  const { x0, y0, x1, y1 } = eq.feeder;
  const len = Math.hypot(x1 - x0, y1 - y0);
  const ang = Math.atan2(y1 - y0, x1 - x0);
  const stepL = len / STEPS;
  const W = 1.0;
  const deck = useRef();
  const parts = useRef();
  const reduce = useMemo(reduceMotion, []);
  const seeds = useMemo(() => Array.from({ length: FEED_N }, (_, i) => ({
    u0: (i / FEED_N) * len, z: (rnd(i, 21) - 0.5) * (W - 0.3), v: 0.4 * (0.85 + rnd(i, 22) * 0.3), ph: rnd(i, 23) * 6.28,
  })), [len]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const run = on && !reduce;
    // 계단 판 — 짝 · 홀 판이 번갈아 오르내린다(에스컬레이터처럼)
    deck.current?.children.forEach((g, k) => { g.position.y = run ? Math.sin(t * 5 + (k % 2) * Math.PI) * 0.025 : 0; });
    parts.current?.children.forEach((c, i) => {
      const s = seeds[i];
      const u = run ? (s.u0 + t * s.v) % len : s.u0;
      const r = (u % stepL) / stepL; // 판 위 위치 → 그 판 높이
      c.position.set(-len / 2 + u, 0.02 + r * STEP_RISE + (run ? Math.abs(Math.sin(t * 10 + s.ph)) * 0.02 : 0), s.z);
      c.rotation.y = s.ph;
      c.visible = on && u > 0.4 && u < len - 0.2;
    });
  });
  const yAt = (x) => y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  const deckY = Math.min(y0, y1) - 0.5; // 받침대 윗면(피더 아래 케이스 밑)
  // 받침대 기둥 자리 — 호퍼 둘레 + 피더 길이를 따라
  const np = Math.max(1, Math.round((x1 - 0.2 - hx - 0.95) / 1.6)); // 피더 쪽 기둥 수(약 1.6m 간격)
  const posts = [hx - 0.95, hx + 0.95, ...Array.from({ length: np }, (_, k) => hx + 0.95 + ((x1 - 0.2 - hx - 0.95) * (k + 1)) / np)];
  return (
    <group>
      {/* 큰 깔때기 호퍼 — 승강기 철통이 바로 위에서 쏟는다 */}
      <Funnel x={hx} top={top} out={out} />
      {/* 높은 받침대 — 각관 기둥 · 가로 보 · 앞뒤 면 가새 */}
      {posts.map((px) => [-0.7, 0.7].map((pz) => (
        <Box key={`${px}${pz}`} p={[px, (px < hx + 1 ? top - 0.1 : deckY) / 2, pz]} s={[0.12, px < hx + 1 ? top - 0.1 : deckY, 0.12]} m={MAT.frame} />
      )))}
      {[-0.7, 0.7].map((pz) => (
        <group key={pz}>
          <Box p={[(posts[0] + posts[posts.length - 1]) / 2, deckY, pz]} s={[posts[posts.length - 1] - posts[0] + 0.12, 0.12, 0.1]} m={MAT.frame} />
          <Box p={[(posts[0] + posts[posts.length - 1]) / 2, 0.55, pz]} s={[posts[posts.length - 1] - posts[0] + 0.12, 0.08, 0.08]} m={MAT.frame} />
          <Box p={[hx, top - 0.2, pz]} s={[1.98, 0.1, 0.1]} m={MAT.frame} />
          {posts.slice(1).map((px, i) => (
            <Beam key={px} a={[posts[i], 0.55, pz]} b={[px, deckY - 0.06, pz]} t={0.06} m={MAT.steelLight} />
          ))}
        </group>
      ))}
      {posts.map((px) => <Box key={`t${px}`} p={[px, deckY, 0]} s={[0.1, 0.1, 1.4]} m={MAT.frame} />)}
      {[hx - 0.95, hx + 0.95].map((px) => <Beam key={`h${px}`} a={[px, deckY, 0.7]} b={[px, top - 0.25, -0.7]} t={0.06} m={MAT.steelLight} />)}

      {/* 피더 — 기울인 그룹(X = 피더 방향). 지붕 없는 넓은 홈통 + 계단식 바닥판(에스컬레이터처럼 판이 번갈아 오르내리며 부품을 앞으로 보낸다) */}
      <group position={[(x0 + x1) / 2, (y0 + y1) / 2, 0]} rotation={[0, 0, ang]}>
        {/* 계단 판 — 판마다 앞쪽으로 조금 올라가고 끝에서 한 단 떨어진다 */}
        <group ref={deck}>
          {Array.from({ length: STEPS }, (_, k) => (
            <group key={k} position={[-len / 2 + stepL * (k + 0.5), 0, 0]}>
              <Box p={[0, STEP_RISE / 2 - 0.02, 0]} s={[stepL + 0.01, 0.04, W]} r={[0, 0, Math.atan2(STEP_RISE, stepL)]} m={MAT.steelDark} />
              <Box p={[stepL / 2 - 0.01, STEP_RISE / 2 - 0.06, 0]} s={[0.02, STEP_RISE + 0.08, W]} m={MAT.steel} />
            </group>
          ))}
        </group>
        <group ref={parts}>
          {seeds.map((s, i) => <group key={i} visible={false}><BoltPile s={0.7} rot={s.ph} /></group>)}
        </group>
        {/* 옆판(앞 · 뒤) — 바깥으로 조금 벌어진 높은 벽 + 윗테 */}
        {[1, -1].map((sd) => (
          <group key={sd}>
            <Box p={[0, 0.2, sd * (W / 2 + 0.1)]} s={[len + 0.04, 0.5, 0.04]} r={[sd * -0.22, 0, 0]} m={MAT.steel} />
            <Box p={[0, 0.45, sd * (W / 2 + 0.16)]} s={[len + 0.08, 0.05, 0.08]} m={MAT.steelDark} />
          </group>
        ))}
        {/* 뒤 끝 막이판(호퍼 쪽) */}
        <Box p={[-len / 2 - 0.02, 0.18, 0]} s={[0.05, 0.46, W + 0.3]} m={MAT.steel} />
        {/* 아래 케이스(진동 구동부) · 옆 귀(축 구멍 판) */}
        <Box p={[0, -0.24, 0]} s={[len - 0.1, 0.36, W + 0.04]} m={MAT.steelDark} />
        {[1, -1].map((sd) => <Cyl key={sd} p={[-len / 2 + 0.35, -0.12, sd * (W / 2 + 0.2)]} r={0.1} h={0.04} m={MAT.steel} rot={[Math.PI / 2, 0, 0]} />)}
      </group>
      {/* 진동 모터 — 피더 뒤 */}
      <Motor p={[(x0 + x1) / 2, yAt((x0 + x1) / 2) - 0.25, -0.75]} axis="x" len={0.45} r={0.15} m={MAT.steelDark} spin={on} />
      {/* 피더 끝 → 전세척 슈트 */}
      {chute && <Chute a={chute[0]} b={chute[1]} w={0.9} />}
    </group>
  );
}

/* ───────────────────────── 가파른 상자형 유절 컨베이어 ───────────────────────── */

const CLEAT_GAP = 0.45; // 날개판 간격(m)

/** a: 탱크 속 아래 끝 [x, y], b: 머리 [x, y], chute: 머리 → 중간세척 슈트, on: 유절 컨베이어 운전 */
/** headX(2호기): 오르막 끝(b)에서 수평으로 직진하는 구간 끝(머리) — 머리 끝에서 아래 중간세척으로 떨어진다(현장 사진) */
export function Mbf2SepConveyor({ a, b, chute, on, headX, speed = 1 }) {
  const V = LINE_V * speed; // 벨트 · 날개판 속도(제품 흐름 oilCells.v와 같은 배수)
  const [ax, ay] = a;
  const [bx, by] = b;
  const len = Math.hypot(bx - ax, by - ay);
  const ang = Math.atan2(by - ay, bx - ax);
  const W = 0.9;
  const SIDE = 0.26; // 옆판 높이(낮게 — 현장 사진)
  const cleats = useRef();
  const reduce = useMemo(reduceMotion, []);
  const n = Math.ceil(len / CLEAT_GAP) + 1; // 끝을 넘은 판은 숨김 — 한 칸씩 넘어갈 때 끝에서 판이 튀지 않게
  const vel = useRef(0);
  const off = useRef(0);
  useFrame(({ clock }, d) => {
    const run = on && !reduce;
    vel.current += ((run ? V : 0) - vel.current) * Math.min(1, d * 1.6);
    // 벨트 속도대로 움직이며 시계 기준 자리로 맞춰진다 — 제품 흐름(oilCells, ph0 0)이 날개판 칸에 맞춰 오른다
    off.current = followPhase(off.current, d, vel.current, (clock.elapsedTime * V) % CLEAT_GAP, CLEAT_GAP, run);
    cleats.current?.children.forEach((c, i) => {
      const s = i * CLEAT_GAP + off.current; // 꼬리(a)부터 거리
      c.visible = s <= len;
      c.position.x = -len / 2 + s;
      c.scale.y = Math.max(0.02, Math.min(1, Math.min(s, len - s) / 0.25)); // 양 끝 롤러에서 접히듯
    });
  });
  // 바닥 위로 나오는 자리 — 높이 1.4쯤에 A자 받침
  const legU = (1.4 - ay) / (by - ay);
  const legX = ax + (bx - ax) * legU;
  return (
    <group>
      <group position={[(ax + bx) / 2, (ay + by) / 2, 0]} rotation={[0, 0, ang]}>
        {/* 바닥판 · 아래 되돌림 케이스 */}
        <Box p={[0, -0.02, 0]} s={[len, 0.04, W]} m={MAT.belt} />
        <Box p={[0, -0.24, 0]} s={[len, 0.36, W + 0.12]} m={MAT.steelDark} />
        {/* 막힌 옆판(깊은 상자) + 윗테 */}
        {[W / 2 + 0.04, -(W / 2 + 0.04)].map((z) => (
          <group key={z}>
            <Box p={[0, SIDE / 2 - 0.05, z]} s={[len + 0.1, SIDE, 0.06]} m={MAT.steel} />
            <Box p={[0, SIDE - 0.03, z]} s={[len + 0.1, 0.06, 0.12]} m={MAT.steelDark} />
          </group>
        ))}
        {/* 날개판(부품을 떠올리는 칸막이) — 운전 중 위로 */}
        <group ref={cleats}>
          {Array.from({ length: n }, (_, i) => <group key={i} position={[-len / 2 + i * CLEAT_GAP, 0, 0]}><Box p={[0, 0.03, 0]} s={[0.03, 0.06, W - 0.04]} m={MAT.steelLight} cast={false} /></group>)}
        </group>
        {/* 머리 · 꼬리 스프로킷 축 */}
        {[-len / 2, len / 2].map((x) => <Cyl key={x} p={[x, -0.05, 0]} r={0.16} h={W + 0.3} m={MAT.steelLight} rot={[Math.PI / 2, 0, 0]} />)}
      </group>
      {/* A자 받침 — 바닥 위로 나온 자리 */}
      {[0.6, -0.6].map((z) => <Beam key={z} a={[legX - 0.6, 0, z]} b={[legX, 1.25, z]} t={0.1} m={MAT.frame} />)}
      {[0.6, -0.6].map((z) => <Beam key={`b${z}`} a={[legX + 0.6, 0, z]} b={[legX, 1.25, z]} t={0.1} m={MAT.frame} />)}
      <Box p={[legX, 1.25, 0]} s={[0.2, 0.08, 1.3]} m={MAT.frame} />
      {/* 머리 문틀 — 기둥 둘(앞 · 뒤) + 위 보, 그 위 블로워 · 모터, */}
      {[0.75, -0.75].map((z) => <Box key={z} p={[bx + 0.15, (by + 1.0) / 2, z]} s={[0.14, by + 1.0, 0.14]} m={MAT.frame} />)}
      <Box p={[bx + 0.15, by + 1.0, 0]} s={[0.5, 0.14, 1.64]} m={MAT.frame} />
      {/* 수평 직진 구간 — 오르막 끝에서 머리까지 옆판 높은 상자형 벨트 + 아래 되돌림 케이스(머리 끝 구동 모터는 아래) */}
      {headX > bx + 0.2 && (
        <>
          {/* 얇게 — 낮은 옆판(0.12) · 얇은 되돌림 케이스(0.14) */}
          <Belt a={[bx, by]} b={[headX, by]} w={W} on={on} rails={false} speed={V} />
          {[W / 2 + 0.04, -(W / 2 + 0.04)].map((z) => <Box key={`fr${z}`} p={[(bx + headX) / 2, by + 0.03, z]} s={[headX - bx, 0.12, 0.05]} m={MAT.steel} />)}
          <Box p={[(bx + headX) / 2, by - 0.15, 0]} s={[headX - bx, 0.14, W + 0.1]} m={MAT.steelDark} />
          {/* 중간세척 탱크 바로 앞 받침 기둥(앞 · 뒤) — 머리 쪽이 허공에 떠 있지 않게 */}
          {headX - bx > 1.3 && [0.6, -0.6].map((z) => <Box key={`hp${z}`} p={[headX - 0.95, (by - 0.22) / 2, z]} s={[0.1, by - 0.22, 0.1]} m={MAT.frame} />)}
        </>
      )}
      <Motor p={[(headX ?? bx) - 0.05, by + 0.1, -0.95]} axis="z" len={0.45} r={0.17} m={MAT.teal} spin={on} />
      <Box p={[(headX ?? bx) - 0.05, by + 0.1, -0.68]} s={[0.5, 0.5, 0.06]} m={MAT.yellowGlass} cast={false} />
      <Cyl p={[bx + 0.15, by + 1.35, 0.1]} r={0.3} h={0.3} m={MAT.steel} rot={[Math.PI / 2, 0, 0]} />
      <Motor p={[bx + 0.15, by + 1.35, -0.4]} axis="z" len={0.4} r={0.15} m={MAT.steelLight} spin={on} />
      {/* 머리 → 중간세척 슈트 */}
      {chute && <Chute a={chute[0]} b={chute[1]} w={0.9} />}
    </group>
  );
}

/* ───────────────────────── 출구: 덮개 밑 출구 벨트 → 머리 호퍼 → ㄱ자 롤러 컨베이어 ───────────────────────── */

const ROLL_Y = 0.48; // 롤러 윗면
const BOX = { w: 0.85, h: 0.55, d: 0.75 }; // 제품 상자
// 상자 안 무더기 자리 — 볼트 길이(~0.2)를 빼고도 옆판 안쪽에 들도록(옆으로 튀어나오지 않게)
const BOX_PILES = [[-0.12, -0.07], [0.11, 0.06], [0, 0], [0.13, -0.09], [-0.1, 0.09]];

/** 위가 열린 어두운 강철 상자(부품이 담김) — p: 바닥 가운데, turn: Z 방향으로 돌림 */
function SteelBox({ p, full = true, turn = false }) {
  const [w, d] = turn ? [BOX.d, BOX.w] : [BOX.w, BOX.d];
  return (
    <group position={p}>
      <Box p={[0, 0.03, 0]} s={[w, 0.06, d]} m={MAT.dark} />
      <Box p={[0, BOX.h / 2, d / 2]} s={[w, BOX.h, 0.04]} m={MAT.steelDark} />
      <Box p={[0, BOX.h / 2, -d / 2]} s={[w, BOX.h, 0.04]} m={MAT.steelDark} />
      <Box p={[w / 2, BOX.h / 2, 0]} s={[0.04, BOX.h, d]} m={MAT.steelDark} />
      <Box p={[-w / 2, BOX.h / 2, 0]} s={[0.04, BOX.h, d]} m={MAT.steelDark} />
      {full && BOX_PILES.map(([dx, dz]) => <BoltPile key={`${dx}${dz}`} p={[dx, BOX.h - 0.12, dz]} s={0.85} rot={dz * 8} m={OUT_PILE} />)}
    </group>
  );
}

/**
 * 롤러 위 상자 줄(라인 방향, 정면 쪽) — 호퍼 아래(x) 상자가 차는 동안 멈춰 있다가, 다 차면 한 칸(SP)씩 왼쪽(−X)으로 밀려난다.
 * 오른쪽 빈 상자가 호퍼 아래로 들어오고, 맨 왼쪽 상자는 롤러 끝에서 빠진다(지게차로 가져감). on 아니면 멈춤
 */
const SP = 1.0;
const CYCLE = 20; // 한 상자 채우는 데 + 밀리는 데(초) — 천천히
function BoxTrain({ x, z, x0, x1, on }) {
  const boxes = useRef([]);
  const fills = useRef([]);
  const clock0 = useRef(0);
  const reduce = useMemo(reduceMotion, []);
  const N = 4; // 0: 빈 상자 대기, 1: 받는 중, 2 · 3: 다 찬 상자 — 4개까지만
  useFrame((_, dt) => {
    if (on && !reduce) clock0.current += Math.min(dt, 0.1);
    const ph = (clock0.current % CYCLE) / CYCLE;
    const m = ph < 0.7 ? 0 : (ph - 0.7) / 0.3; // 밀리는 데 약 6초
    const off = SP * (m * m * (3 - 2 * m)); // 부드럽게 밀림
    for (let i = 0; i < N; i++) {
      const g = boxes.current[i];
      if (!g) continue;
      const bx = (1 - i) * SP - off; // 0 오른쪽(빈 상자) → 1 호퍼 아래 → 2 · 3 왼쪽(다 찬 상자)
      g.position.x = bx;
      g.visible = x + bx > x0 + 0.1 && x + bx < x1 - 0.3;
      const f = fills.current[i];
      if (f) {
        const k = i < 1 ? 0 : i === 1 ? Math.min(1, ph / 0.68) : 1; // 받는 중인 상자는 차오른다
        f.visible = k > 0.02;
        f.scale.set(1, Math.max(0.02, k), 1);
      }
    }
  });
  return (
    <group position={[x, ROLL_Y, z]}>
      {Array.from({ length: N }, (_, i) => (
        <group key={i} ref={(el) => { boxes.current[i] = el; }} position={[(1 - i) * SP, 0, 0]}>
          <SteelBox p={[0, 0, 0]} full={false} />
          <group ref={(el) => { fills.current[i] = el; }}>
            {BOX_PILES.map(([dx, dz]) => <BoltPile key={`${dx}${dz}`} p={[dx, BOX.h - 0.12, dz]} s={0.85} rot={dz * 8} m={OUT_PILE} />)}
          </group>
        </group>
      ))}
    </group>
  );
}

/** 앞으로 꺾인 벨트 위 제품 — 벨트 속도로 앞(+Z)으로 흘러 머리에서 호퍼로 떨어진다 */
const CROSS_N = 7;
function CrossParts({ x, y, z0, z1, drop, on }) {
  const g = useRef([]);
  const reduce = useMemo(reduceMotion, []);
  const t0 = useRef(0);
  const L = z1 - z0;
  const fallL = 0.55;
  useFrame((_, dt) => {
    if (on && !reduce) t0.current += Math.min(dt, 0.1);
    for (let i = 0; i < CROSS_N; i++) {
      const m = g.current[i];
      if (!m) continue;
      const u = ((t0.current * 0.45 + (i / CROSS_N) * (L + fallL)) % (L + fallL));
      if (u <= L) m.position.set(x + (rnd(i, 81) - 0.5) * 0.4, y + 0.05, z0 + u);
      else { const k = (u - L) / fallL; m.position.set(x + (rnd(i, 81) - 0.5) * 0.3, y + 0.05 - k * k * (y - drop), z1 + 0.12 + k * 0.25); }
      m.visible = on || reduce;
    }
  });
  return Array.from({ length: CROSS_N }, (_, i) => (
    <group key={i} ref={(el) => { g.current[i] = el; }} visible={false}>
      <BoltPile p={[0, 0, 0]} s={0.8} rot={rnd(i, 82) * 6} m={OUT_PILE} />
    </group>
  ));
}

/** 롤러 구간 — from → to(X 또는 Z 한 방향), 폭 0.9 */
function Rollers({ from, to }) {
  const alongX = from[1] === to[1];
  const [a, b] = alongX ? [from[0], to[0]] : [from[1], to[1]];
  const L = Math.abs(b - a);
  const c = (a + b) / 2;
  const n = Math.floor(L / 0.17);
  // 구간 위 자리 → [x, z] (u: 진행 방향 거리, s: 옆 방향 거리) — 라인 방향이면 z = from Z + s, 앞 방향이면 x = from X + s
  const at = (u, s = 0) => (alongX ? [u, from[1] + s] : [from[0] + s, u]);
  const nl = Math.max(2, Math.round(L / 1.2) + 1); // 다리 수
  return (
    <group>
      {Array.from({ length: n }, (_, i) => Math.min(a, b) + 0.08 + i * (L / n)).map((u) => {
        const [x, z] = at(u);
        return <Cyl key={u} p={[x, ROLL_Y - 0.05, z]} r={0.05} h={0.82} m={MAT.steelLight} rot={alongX ? [Math.PI / 2, 0, 0] : [0, 0, Math.PI / 2]} />;
      })}
      {[-0.46, 0.46].map((s) => {
        const [x, z] = at(c, s);
        return <Box key={s} p={[x, ROLL_Y - 0.06, z]} s={alongX ? [L, 0.12, 0.06] : [0.06, 0.12, L]} m={MAT.frame} />;
      })}
      {Array.from({ length: nl }, (_, k) => Math.min(a, b) + 0.1 + (k * (L - 0.2)) / (nl - 1)).map((u) => [-0.42, 0.42].map((s) => {
        const [x, z] = at(u, s);
        return <Box key={`${u}${s}`} p={[x, (ROLL_Y - 0.1) / 2, z]} s={[0.07, ROLL_Y - 0.1, 0.07]} m={MAT.frame} />;
      }))}
    </group>
  );
}

/**
 * 소려로 출구 큰 덮개(현장 사진 HT-006) — cx: 가운데 X, L: 길이(너비), yaw: 돌림. 길고, 뒤가 높고 앞면이 비스듬히 내려온다(점검판).
 * 앞 아래는 벨트 위로 틈이 있어 나오는 제품이 보인다. 위 뒤쪽에 큰 배기 통 둘(나란히, 뒤로 기움)
 */
const DUCT_R = 0.38; // 큰 배기 통 반지름
const DUCT_H = 0.9;
const DUCT_UP = 0.1; // 받침면을 따라 마루 쪽으로 — 뒤 전실 윗면과 띄움
const DUCT_GRID = Array.from({ length: 11 }, (_, i) => (i - 5) * 0.065); // 쇠그물망 철사 간격
function ExitHood({ cx, L, yaw = 0 }) {
  const BY = BELT_Y;
  const x0 = -L / 2;
  const x1 = L / 2;
  const zB = -0.85; // 뒤판
  const zA = -0.7; // 뒤쪽 낮고 평평한 윗면 끝 = 대각선 상승 시작
  const zT = 0.2; // 마루 = 비스듬한 면 시작
  const zF = 0.8; // 비스듬한 면 아래 끝(앞)
  const HB = BY + 0.38; // 아래는 벨트 위로 띄움(비스듬히 놓여 벨트가 밑으로 지나감)
  const HT = BY + 0.85; // 뒤 윗끝 — 현장: 뒤(소려로 쪽)는 낮고 평평하게 시작
  const HR = BY + 1.65; // 마루 — 원통 받침면이 대각선으로 길게 올라가 여기서 비스듬한 면으로 꺾임
  const yS = BY + 0.1; // 양 끝 옆판 아래 끝 — 벨트 옆을 벨트 높이까지 가림
  const yK = BY + 0.58; // 비스듬한 면 아래 끝 = 제품 나오는 입구 윗변(현장: 앞은 판 없이 열려 벨트 위 제품이 보이고, 옆판만 아래까지 내려옴)
  const ang = Math.atan2(HR - yK, zF - zT);
  const sl = Math.hypot(HR - yK, zF - zT);
  const sm = [(zT + zF) / 2, (HR + yK) / 2];
  const up = Math.atan2(HR - HT, zT - zA); // 원통 받침면 기울기
  const ul = Math.hypot(HR - HT, zT - zA);
  const um = [(zA + zT) / 2, (HT + HR) / 2];
  const ny = Math.cos(ang), nz = Math.sin(ang); // 비스듬한 면 바깥 방향
  const endGeo = useMemo(() => {
    const sh = new THREE.Shape();
    sh.moveTo(zB, yS); sh.lineTo(zB, HT); sh.lineTo(zA, HT); sh.lineTo(zT, HR); sh.lineTo(zF, yK); sh.lineTo(zF, yS); sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: false });
    g.rotateY(-Math.PI / 2); // 단면 X → Z
    return g;
  }, [yS, HT, HR, yK]);
  return (
    <group position={[cx, 0, 0]} rotation={[0, yaw, 0]}>
      <Box p={[0, (HB + HT) / 2, zB]} s={[L, HT - HB, 0.04]} m={MAT.steelLight} />
      <Box p={[0, HT, (zB + zA) / 2]} s={[L, 0.04, zA - zB + 0.02]} m={MAT.steelLight} />
      <Box p={[0, um[1], um[0]]} s={[L, 0.04, ul + 0.02]} r={[-up, 0, 0]} m={MAT.steelLight} />
      <Box p={[0, sm[1], sm[0]]} s={[L, 0.04, sl]} r={[ang, 0, 0]} m={MAT.steelLight} />
      <Box p={[0, yK - 0.03, zF]} s={[L, 0.06, 0.05]} m={MAT.steel} />
      {[x0 + 0.04, x1].map((px) => <mesh key={px} geometry={endGeo} position={[px, 0, 0]} material={MAT.steelLight} castShadow receiveShadow />)}
      {/* 비스듬한 면 점검판 셋(가운데는 망) */}
      {[[0.2, MAT.panel], [0.5, MAT.steelDark], [0.8, MAT.panel]].map(([f, pm]) => (
        <Box key={f} p={[x0 + L * f, sm[1] + ny * 0.025, sm[0] + nz * 0.025]} s={[L * 0.2, 0.012, sl * 0.6]} r={[ang, 0, 0]} m={pm} cast={false} />
      ))}
      {/* 큰 배기 통 둘 — 대각선으로 올라가는 받침면에 수직으로 서서 뒤(소려로 쪽)로 기움 */}
      {[x0 + L * 0.28, x0 + L * 0.72].map((px) => (
        <group key={px} position={[px, um[1] + Math.sin(up) * DUCT_UP, um[0] + Math.cos(up) * DUCT_UP]} rotation={[-up, 0, 0]}>
          <Cyl p={[0, DUCT_H / 2, 0]} r={DUCT_R} h={DUCT_H} m={MAT.steelLight} seg={32} open />
          <Cyl p={[0, DUCT_H / 2, 0]} r={DUCT_R - 0.015} h={DUCT_H} m={MAT.steelDark} seg={32} open />
          <mesh position={[0, DUCT_H, 0]} rotation={[Math.PI / 2, 0, 0]} material={MAT.steel}><torusGeometry args={[DUCT_R, 0.026, 6, 32]} /></mesh>
          <mesh position={[0, 0.04, 0]} rotation={[Math.PI / 2, 0, 0]} material={MAT.steel}><torusGeometry args={[DUCT_R + 0.01, 0.03, 6, 32]} /></mesh>
          {/* 입구 쇠그물망 — 가로 · 세로 철사(원 안으로 잘라서) */}
          {DUCT_GRID.map((d) => {
            const len = 2 * Math.sqrt(DUCT_R * DUCT_R - d * d);
            return [
              <Box key={`a${d}`} p={[0, DUCT_H - 0.03, d]} s={[len, 0.012, 0.012]} m={MAT.steel} cast={false} />,
              <Box key={`b${d}`} p={[d, DUCT_H - 0.03, 0]} s={[0.012, 0.012, len]} m={MAT.steel} cast={false} />,
            ];
          })}
        </group>
      ))}
    </group>
  );
}

/**
 * drop: layout.DROP { x0(출구 벨트 시작), headX(벨트 머리), crossX · crossZ1(앞으로 꺾인 벨트 · 그 머리), boxZ(정면 상자 줄), rollX0 ~ rollX1(롤러) }, on: 라인 운전.
 * 현장 영상(ㄱ자): 소려로 출구 메시 벨트가 덮개 밑으로 라인 방향으로 나와 머리 롤러에서 → 화면 보는 쪽(+Z)으로 꺾인 벨트로 떨어져 앞으로 흐르고,
 * 그 머리에서 호퍼 → 정면 쪽 롤러 컨베이어(라인 방향) 위 상자에 담긴다. 상자는 차면 한 칸씩 밀려 나간다. 꺾이는 곳 옆 조작반
 */
const OUT_W = 2.0; // 출구 벨트 폭 — 덮개 입구(전실 너비 2.2) 안에 맞춤
export function Mbf2Exit({ drop, on }) {
  const { x0, headX, crossX, crossZ1, boxZ, rollX0, rollX1 } = drop;
  const BY = BELT_Y;
  const CY = 1.42; // 꺾인 벨트 높이(출구 벨트보다 낮게 — 위에서 떨어짐)
  const cz0 = -1.05; // 꺾인 벨트 뒤끝 — 덮개 입구(너비 2.2) 뒤쪽까지 받는다
  return (
    <group>
      {/* 출구 메시 벨트(라인 방향) + 받침 · 덮개(후드) · 큰 머리 롤러 · 구동 모터 */}
      <Belt a={[x0, BY, 0]} b={[headX, BY]} w={OUT_W} on={on} />
      {[x0 + 0.4, headX - 0.35].map((px) => [OUT_W / 2 + 0.12, -(OUT_W / 2 + 0.12)].map((pz) => <Box key={`${px}${pz}`} p={[px, (BY - 0.1) / 2, pz]} s={[0.1, BY - 0.1, 0.1]} m={MAT.frame} />))}
      {[x0 + 0.4, headX - 0.35].map((px) => <Box key={px} p={[px, BY - 0.14, 0]} s={[0.1, 0.08, OUT_W + 0.36]} m={MAT.frame} />)}
      {/* 큰 덮개 — 수직 뒤판이 소려로 출구 전실 끝면에 붙고(너비 = 전실 2.2m), 비스듬한 면이 라인 끝(+X)을 보며 출구 벨트 머리까지 내려온다(현장) */}
      <ExitHood cx={x0 + 0.02 + 0.85} L={2.2} yaw={Math.PI / 2} />
      <Cyl p={[headX, BY - 0.06, 0]} r={0.2} h={OUT_W + 0.15} m={MAT.steelDark} rot={[Math.PI / 2, 0, 0]} />
      {/* 출구 벨트 구동 모터 — 덮개 옆(뒤쪽) */}
      <Motor p={[headX - 0.55, BY + 0.25, -1.45]} axis="x" len={0.45} r={0.16} m={MAT.teal} spin={on} />
      <Box p={[headX - 0.55, BY + 0.06, -1.45]} s={[0.55, 0.06, 0.4]} m={MAT.frame} />
      {/* 머리에서 꺾인 벨트로 떨어지는 받이판(뒤 · 옆 막음) */}
      <Box p={[crossX + 0.48, CY + 0.25, (cz0 + 1.1) / 2]} s={[0.05, 0.5, 1.1 - cz0]} m={MAT.steel} />
      <Box p={[crossX, CY + 0.25, cz0 - 0.02]} s={[0.95, 0.5, 0.05]} m={MAT.steel} />

      {/* ㄱ자 — 화면 보는 쪽(+Z)으로 꺾인 벨트 + 다리 */}
      <group position={[crossX, CY, (cz0 + crossZ1) / 2]} rotation={[0, -Math.PI / 2, 0]}>
        <Belt a={[-(crossZ1 - cz0) / 2, 0, 0]} b={[(crossZ1 - cz0) / 2, 0]} w={0.85} on={on} side={MAT.steel} />
      </group>
      {[cz0 + 0.3, crossZ1 - 0.3].map((pz) => [-0.48, 0.48].map((dx) => <Box key={`${pz}${dx}`} p={[crossX + dx, (CY - 0.1) / 2, pz]} s={[0.08, CY - 0.1, 0.08]} m={MAT.frame} />))}
      <Cyl p={[crossX, CY - 0.05, crossZ1]} r={0.15} h={0.95} m={MAT.steelDark} rot={[0, 0, Math.PI / 2]} />
      {/* 머리 롤러 오른쪽 위 받침판 위 구동 모터(현장) + 롤러 끝으로 내려가는 체인 함 */}
      <Box p={[crossX + 0.42, CY + 0.38, crossZ1 - 0.42]} s={[0.62, 0.04, 0.5]} m={MAT.steel} />
      {[crossZ1 - 0.64, crossZ1 - 0.2].map((pz) => <Box key={pz} p={[crossX + 0.7, (CY + 0.38) / 2, pz]} s={[0.05, CY + 0.38, 0.05]} m={MAT.frame} />)}
      <Motor p={[crossX + 0.42, CY + 0.56, crossZ1 - 0.42]} axis="x" len={0.46} r={0.16} m={MAT.teal} spin={on} />
      <Box p={[crossX + 0.53, CY + 0.15, crossZ1 - 0.2]} s={[0.06, 0.52, 0.38]} m={MAT.steelLight} />
      <CrossParts x={crossX} y={CY} z0={-0.35} z1={crossZ1} drop={1.1} on={on} />
      {/* 호퍼 — 꺾인 벨트 머리 아래 → 정면 상자 */}
      <group position={[0, 0, boxZ]}>
        <Funnel x={crossX} top={CY - 0.2} out={1.12} hw={0.42} neck={0.22} />
      </group>
      {[-0.5, 0.5].map((dx) => <Box key={dx} p={[crossX + dx, (CY - 0.2) / 2, boxZ + 0.5]} s={[0.07, CY - 0.2, 0.07]} m={MAT.frame} />)}

      {/* 정면 쪽 롤러 컨베이어(라인 방향) + 앞 안내 난간 · 상자 줄 */}
      <Rollers from={[rollX0, boxZ]} to={[rollX1, boxZ]} />
      <Beam a={[rollX0 + 0.1, ROLL_Y + 0.3, boxZ + 0.5]} b={[rollX1 - 0.1, ROLL_Y + 0.3, boxZ + 0.5]} t={0.04} m={MAT.steelLight} />
      {[rollX0 + 0.1, rollX1 - 0.1].map((px) => <Beam key={px} a={[px, ROLL_Y - 0.06, boxZ + 0.5]} b={[px, ROLL_Y + 0.3, boxZ + 0.5]} t={0.04} m={MAT.steelLight} />)}
      <BoxTrain x={crossX} z={boxZ} x0={rollX0} x1={rollX1} on={on} />
      {/* 조작반 — 꺾이는 곳 옆 기둥 위 함 + 화면 */}
      <group position={[crossX + 1.35, 0, 0.95]}>
        <Box p={[0, 0.6, 0]} s={[0.16, 1.2, 0.16]} m={MAT.frame} />
        <Box p={[0, 1.65, 0]} s={[0.75, 0.95, 0.32]} m={MAT.steelLight} />
        <Box p={[0, 1.75, 0.165]} s={[0.36, 0.28, 0.02]} m={MAT.dark} cast={false} />
      </group>
    </group>
  );
}

/* ───────────────────────── 소입로 불: 입구 화염막 · 끝쪽 지붕 기둥 불(토치) ───────────────────────── */

// 불은 빛이라 조명 · 그림 스타일(Restyle — 점토 모형 회색화 · 윤곽선)을 타지 않는다(userData.restyled · Points는 Restyle 대상 아님).
// 입자 불(three.js Points + BufferGeometry, ui-ux-pro-max threejs 가이드): 작고 부드러운 불씨 수백 개가 밑동에서 흰 노랑으로 태어나
// 흔들리며 오르고(위로 갈수록 가운데로 모이며 크게 너울), 노랑 → 주황 → 붉은빛으로 식으며 사라진다. 수명이 제각각이라 혀가 갈라지고 끝이 찢겨 날린다.
// 흰 바탕에서도 보이게 보통 반투명 혼합(더하기 혼합은 흰 바탕에 묻힘)
const NO_STYLE = { restyled: true };
const FIRE_VS = /* glsl */ `
  attribute vec3 aSpawn;
  attribute vec2 aSeed; // x: 위상, y: 키 배율
  uniform float uTime, uH, uSize, uScale, uLean, uRise;
  varying float vU;
  varying float vCore;
  void main() {
    float sp = 0.75 + 0.5 * fract(aSeed.x * 7.13);
    float u = fract(uTime * uRise * sp + aSeed.x);
    float h = uH * aSeed.y;
    vec3 pos = aSpawn;
    pos.xz *= 1.0 - 0.7 * u; // 오르며 가운데로 모여 끝이 가늘어진다
    float tw = uTime * 2.6 + aSeed.x * 40.0;
    pos.x += (sin(tw + u * 5.0) * 0.55 + sin(tw * 1.9 + aSeed.x * 9.0) * 0.3) * 0.16 * u * h;
    pos.z += cos(tw * 1.3 + u * 4.0) * 0.1 * u * h;
    pos.x -= uLean * u * u * h;
    pos.y += u * h;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    float s = uSize * (0.85 + 0.7 * u) * (1.0 - 0.55 * u * u);
    gl_PointSize = s * uScale / -mv.z;
    gl_Position = projectionMatrix * mv;
    vU = u;
    vCore = 1.0 - clamp(length(aSpawn.xz) / max(uSize * 2.0, 0.001), 0.0, 1.0); // 가운데에서 난 불씨는 더 뜨겁다
  }`;
const FIRE_FS = /* glsl */ `
  uniform float uOpacity, uHot;
  varying float vU;
  varying float vCore;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float soft = pow(1.0 - d, 1.4);
    float u = clamp(vU - vCore * 0.1 - uHot * 0.06, 0.0, 1.0); // hot: 밑동이 조금 더 밝게(입구 불)
    // 붉은 불 — 밑동 주황 → 빨강 → 끝 검붉게(노랑은 아주 밑동에만)
    vec3 col = mix(vec3(1.0, 0.7, 0.28), vec3(1.0, 0.4, 0.07), smoothstep(0.03, 0.24, u));
    col = mix(col, vec3(0.9, 0.17, 0.03), smoothstep(0.26, 0.56, u));
    col = mix(col, vec3(0.5, 0.05, 0.02), smoothstep(0.62, 1.0, u));
    float a = soft * smoothstep(0.0, 0.14, vU) * pow(1.0 - vU, 1.25) * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
  }`;
const glowTex = (() => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,170,70,0.5)');
  r.addColorStop(0.4, 'rgba(255,120,30,0.2)');
  r.addColorStop(1, 'rgba(255,90,20,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const emberMat = new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: 0.95, depthWrite: false });
const EMBER = new THREE.SphereGeometry(1, 6, 4);

/**
 * 불 한 덩이(입자) — tongues: 불 자리 [dx, dz, 키 배율, 폭 배율], h: 키, w: 폭, per: 자리마다 불씨 수,
 * round: 0 ~ 1(밑동을 둥글게 넓힘), lean: 한쪽으로 눕는 정도, embers: 가끔 튀어 오르는 불티 수, halo: 뒤 열기 빛
 */
function Fire({ p, tongues, h = 0.6, w = 0.3, round = 0, lean = 0, per = 50, embers = 4, halo: haloOn = true, hot = false, on }) {
  const root = useRef();
  const sparks = useRef([]);
  const halo = useRef();
  const reduce = useMemo(reduceMotion, []);
  const geo = useMemo(() => {
    const n = tongues.length * per;
    const spawn = new Float32Array(n * 3);
    const seed = new Float32Array(n * 2);
    tongues.forEach(([dx, dz, kh = 1, kw = 1], ti) => {
      for (let k = 0; k < per; k++) {
        const i = ti * per + k;
        const r = Math.sqrt(rnd(i, 91)) * w * 0.5 * kw * (1 + 0.3 * round);
        const a = rnd(i, 92) * Math.PI * 2;
        spawn.set([dx + Math.cos(a) * r, 0, dz + Math.sin(a) * r * 0.8], i * 3);
        seed.set([rnd(i, 93), kh * (0.65 + 0.55 * rnd(i, 94))], i * 2);
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aSpawn', new THREE.BufferAttribute(spawn, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 2));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, h / 2, 0), Math.max(h, w) * 1.5);
    return g;
  }, [tongues, per, w, h, round]);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: FIRE_VS, fragmentShader: FIRE_FS, transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uH: { value: h }, uSize: { value: w * 0.62 }, uScale: { value: 500 }, uLean: { value: lean }, uRise: { value: 1.25 }, uOpacity: { value: hot ? 1.15 : 0.7 }, uHot: { value: hot ? 1 : 0 } },
  }), [h, w, lean, hot]);
  const seeds = useMemo(() => Array.from({ length: embers }, (_, i) => ({ v: 0.5 + rnd(i, 61) * 0.6, ph: rnd(i, 62), a: rnd(i, 63) * 6.28, d: 0.08 + rnd(i, 64) * 0.2 })), [embers]);
  const haloMat = useMemo(() => new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false }), []);
  useFrame(({ clock, camera, size, gl }) => {
    if (!root.current) return;
    root.current.visible = !!on;
    if (!on) return;
    const t = reduce ? 3 : clock.elapsedTime;
    mat.uniforms.uTime.value = t;
    mat.uniforms.uScale.value = (size.height * gl.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov ?? 20) / 2));
    sparks.current.forEach((m, i) => {
      if (!m) return;
      const sd = seeds[i];
      const u = (t * 0.35 * sd.v + sd.ph) % 1;
      const live = u < 0.55 && !reduce; // 가끔만 튄다
      m.visible = live;
      if (!live) return;
      const k = u / 0.55;
      m.position.set(Math.cos(sd.a) * sd.d * k + Math.sin(t * 5 + i) * 0.03 * k, h * (0.6 + k * 1.4), Math.sin(sd.a) * sd.d * k);
      m.scale.setScalar(0.012 * (1 - k) + 0.004);
    });
    if (halo.current) {
      const pulse = 1 + 0.06 * Math.sin(t * 7.3) + 0.04 * Math.sin(t * 17.1);
      halo.current.scale.set(w * 3 * pulse, h * 2 * pulse, 1);
    }
  });
  return (
    <group ref={root} position={p} visible={false}>
      {haloOn && <sprite ref={halo} material={haloMat} position={[0, h * 0.45, 0]} userData={NO_STYLE} />}
      <points geometry={geo} material={mat} renderOrder={3} frustumCulled={false} userData={NO_STYLE} />
      {seeds.map((_, i) => <mesh key={`e${i}`} ref={(el) => { sparks.current[i] = el; }} geometry={EMBER} material={emberMat} visible={false} userData={NO_STYLE} />)}
    </group>
  );
}

const TORCH_TONGUES = [[0, 0, 1, 1], [0.02, 0.015, 0.9, 0.8], [-0.02, -0.015, 0.85, 0.75]]; // 갸름하게 — 가운데로 모아
// 입구 화염막 — 문 아래 틈 전체 폭(벨트 1.4m)을 따라 촘촘히, 낮고 넓은 불길(현장 영상)
const CURTAIN = Array.from({ length: 30 }, (_, i) => [(rnd(i, 73) - 0.5) * 0.4, -0.7 + (i % 15) * 0.105 + (i >= 15 ? 0.05 : 0), 0.8 + rnd(i, 71) * 0.35, 0.9 + rnd(i, 72) * 0.3]); // 전실 틈 안(X 0.42 · Z 벨트 폭) 고르게 — 낮은 띠
const beltGlowTex = (() => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const g = c.getContext('2d');
  const r = g.createLinearGradient(0, 0, 128, 0);
  r.addColorStop(0, 'rgba(255,120,30,0)');
  r.addColorStop(0.6, 'rgba(255,130,40,0.35)');
  r.addColorStop(1, 'rgba(255,170,70,0.6)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const beltGlowMat = new THREE.MeshBasicMaterial({ map: beltGlowTex, transparent: true, depthWrite: false });

/** 문 아래 틈 앞 벨트 · 제품 위에 비치는 불빛 — 깜빡인다 */
function BeltGlow({ x, on }) {
  const m = useRef();
  const reduce = useMemo(reduceMotion, []);
  useFrame(({ clock }) => {
    if (!m.current) return;
    m.current.visible = !!on;
    const t = clock.elapsedTime;
    beltGlowMat.opacity = reduce ? 0.8 : 0.7 + 0.2 * Math.sin(t * 8.3) * Math.sin(t * 3.1 + 1);
  });
  return <mesh ref={m} position={[x - 0.3, BELT_Y + 0.1, 0]} rotation={[-Math.PI / 2, 0, 0]} material={beltGlowMat} visible={false} userData={NO_STYLE}><planeGeometry args={[0.7, 1.45]} /></mesh>;
}

/**
 * 지붕 기둥 불(토치, 현장 사진) — 지붕에서 가는 관이 올라가 한 번 꺾이고, 꼭대기 버너 머리에서 불이 솟아
 * 그 위 우산 모양 갓(지붕) 밑에 닿아 퍼진다. 갓 밑면은 불빛으로 주황으로 물든다. p: 지붕 위 관 밑동
 */
const CANOPY_GLOW = new THREE.MeshBasicMaterial({ color: '#ff7a3a', transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide });
function CanopyGlow({ p, r, on }) {
  const m = useRef();
  const reduce = useMemo(reduceMotion, []);
  useFrame(({ clock }) => {
    if (!m.current) return;
    m.current.visible = !!on;
    const t = clock.elapsedTime;
    CANOPY_GLOW.opacity = reduce ? 0.5 : 0.5 + 0.04 * Math.sin(t * 9.1) * Math.sin(t * 2.7 + 0.5); // 갓 밑면 불빛 — 깜빡임 없이 은은하게
  });
  return <mesh ref={m} position={p} rotation={[Math.PI / 2, 0, 0]} material={CANOPY_GLOW} visible={false} userData={NO_STYLE}><circleGeometry args={[r, 28]} /></mesh>;
}
/**
 * 유조 → 지붕 토치 배관(2호기 현장, 1~6호기 모두) — 토치 불은 유조에서 올라온 가스를 태우는 불.
 * 유조 덮개판(높이 lidY) 앞쪽에서 세운 관이 밸브를 지나 소입로 오른쪽 끝 벽 바깥을 타고(벽 고정 쇠 둘) 지붕 위(runY)까지 올라가
 * 꺾여 지붕 위를 왼쪽으로 지나(받침 하나) 토치 기둥 옆으로 들어간다. wallX: 소입로 끝 벽(x1), torchX · z: 토치 기둥 자리
 */
const TORCH_PIPE_R = 0.045; // 토치 기둥과 같은 굵기
function OilTorchPipe({ wallX, torchX, z, lidY = 0.5, runY = 3.64 }) {
  const px = wallX + 0.13; // 벽 바깥면(+0.04)에서 조금 띄워 — 지붕 처마(+0.06)도 비켜 지난다
  const run = px - torchX;
  return (
    <group>
      {/* 덮개판 위 받침 테 · 세운 관 */}
      <Cyl p={[px, lidY + 0.015, z]} r={0.08} h={0.03} m={MAT.steelDark} />
      <Cyl p={[px, (lidY + runY) / 2, z]} r={TORCH_PIPE_R} h={runY - lidY} m={MAT.steel} />
      {/* 밸브 — 몸통 · 앞으로 나온 축 · 손잡이 바퀴 */}
      <Cyl p={[px, lidY + 0.55, z]} r={0.07} h={0.12} m={MAT.steelDark} />
      <Cyl p={[px, lidY + 0.55, z + 0.09]} r={0.012} h={0.16} m={MAT.steelLight} rot={[Math.PI / 2, 0, 0]} />
      <mesh position={[px, lidY + 0.55, z + 0.17]} material={MAT.frame} castShadow><torusGeometry args={[0.08, 0.012, 8, 24]} /></mesh>
      {/* 이음 테(플랜지) — 중간쯤 */}
      <Cyl p={[px, 2.0, z]} r={0.065} h={0.04} m={MAT.steelDark} />
      {/* 벽 고정 쇠 둘 — 벽에서 관까지 */}
      {[1.45, 2.75].map((cy) => (
        <group key={cy}>
          <Box p={[(wallX + 0.04 + px) / 2, cy, z]} s={[px - wallX - 0.04, 0.04, 0.05]} m={MAT.frame} />
          <Cyl p={[px, cy, z]} r={0.058} h={0.05} m={MAT.frame} />
        </group>
      ))}
      {/* 꺾임 · 지붕 위 가로 관 · 지붕 받침 */}
      <mesh position={[px, runY, z]} material={MAT.steel} castShadow><sphereGeometry args={[0.06, 12, 8]} /></mesh>
      <Cyl p={[(px + torchX) / 2, runY, z]} r={TORCH_PIPE_R} h={run} m={MAT.steel} rot={[0, 0, Math.PI / 2]} />
      <Box p={[(px + torchX) / 2 + 0.1, (3.5 + runY - TORCH_PIPE_R) / 2, z]} s={[0.06, runY - TORCH_PIPE_R - 3.5, 0.12]} m={MAT.frame} />
      {/* 토치 기둥 옆으로 들어가는 이음(티) */}
      <Cyl p={[torchX, runY, z]} r={0.065} h={0.1} m={MAT.steelDark} />
    </group>
  );
}

function RoofTorch({ p, on }) {
  const [x, y, z] = p;
  const tx = x + 0.2;
  const head = y + 0.95; // 버너 머리 위
  const cap = head + 0.5; // 갓 밑면
  return (
    <group>
      <Cyl p={[x, y + 0.04, z]} r={0.09} h={0.08} m={MAT.steelDark} />
      <Cyl p={[x, y + 0.3, z]} r={0.045} h={0.5} m={MAT.steel} />
      {/* 꺾임 — 옆으로 나갔다 다시 위로 */}
      <Cyl p={[x + 0.1, y + 0.56, z]} r={0.045} h={0.24} m={MAT.steel} rot={[0, 0, Math.PI / 2]} />
      <Cyl p={[x + 0.2, y + 0.56, z]} r={0.06} h={0.1} m={MAT.steelDark} rot={[0, 0, Math.PI / 2]} />
      <Cyl p={[tx, (y + 0.56 + head) / 2, z]} r={0.045} h={head - y - 0.56} m={MAT.steel} />
      {/* 버너 머리 */}
      <Cyl p={[tx, head - 0.05, z]} rt={0.09} rb={0.06} h={0.1} m={MAT.steelDark} />
      {/* 갓(우산 지붕) — 버팀 살 셋 · 위가 뾰족한 원뿔 · 테 */}
      {[0, 2.09, 4.19].map((a) => <Beam key={a} a={[tx + Math.cos(a) * 0.08, head, z + Math.sin(a) * 0.08]} b={[tx + Math.cos(a) * 0.3, cap + 0.02, z + Math.sin(a) * 0.3]} t={0.02} m={MAT.steelDark} />)}
      <Cyl p={[tx, cap + 0.07, z]} rt={0.06} rb={0.46} h={0.14} m={MAT.steelLight} seg={28} />
      <mesh position={[tx, cap, z]} rotation={[Math.PI / 2, 0, 0]} material={MAT.steelLight}><torusGeometry args={[0.46, 0.02, 6, 32]} /></mesh>
      <CanopyGlow p={[tx, cap - 0.005, z]} r={0.44} on={on} />
      {/* 불 — 버너 머리에서 솟아 갓 밑에 닿는다 */}
      <Fire p={[tx, head, z]} tongues={TORCH_TONGUES} h={0.5} w={0.15} per={110} embers={2} halo={false} on={on} />
    </group>
  );
}

/**
 * 2호기 소입로 불(현장 영상 · 사진) — x0 · x1: 로 몸통 시작 · 끝, on: 운전 + 가열 중.
 * 입구 전실 문 아래 틈(벨트 위) 안에서 전체 폭을 따라 낮은 불길이 타며 들어오는 제품을 비추고, 끝쪽 지붕 기둥(토치)에서 불이 솟아 갓 밑에 퍼진다
 */
export function QuenchFlames({ x0, x1, on, oilPipe = false }) {
  const face = x0 - VEST; // 입구 전실 앞면. 불은 전실 문 아래 틈(Furnace entryGap 0.55) 안 벨트 위에서 탄다 — 틈 앞 · 뒤가 트여 정면에서 보인다
  return (
    <group>
      {/* 전실(매달린 상자) 밑 틈 — 현장 사진처럼 상자 밑면 바로 아래를 따라 낮고 밝은 불 띠가 벨트 폭 전체로 깔려 너울거린다(앞이 트여 정면에서 보임) */}
      <Fire p={[face + 0.26, BELT_Y + 0.05, 0.05]} tongues={CURTAIN} h={0.4} w={0.34} lean={0.08} per={95} embers={0} halo={false} hot on={on} />
      <BeltGlow x={face} on={on} />
      <RoofTorch p={[x1 - 0.6, 3.5, 0.85]} on={on} />
      {/* 토치는 유조 가스를 태운다: 유조에서 끝 벽을 타고 올라온 배관(1~6호기) */}
      {oilPipe && <OilTorchPipe wallX={x1} torchX={x1 - 0.6} z={0.85} />}
    </group>
  );
}

/* ───────────────────────── 2호기 유조 덮개판(현장 사진) ───────────────────────── */

/**
 * 소입로 끝(x) 오른쪽 유조 윗면 일부를 덮은 철판 위(현장 사진) — 판 줄눈, 가운데 네모 점검판 위 삼각 받침 · 비스듬한 교반 모터
 * (감속기 · 냉각 핀 · 단자함 · 전선관, 축은 판의 길쭉한 구멍으로 기름 속), 앞쪽 얇은 망 상자, 뒤쪽 배관 둘은 밸브를 지나 소입로 벽으로 들어간다.
 * 색은 회색 톤 그대로
 */
const WEDGE = (() => { const s = new THREE.Shape(); s.moveTo(-0.16, 0); s.lineTo(0.16, 0); s.lineTo(0.16, 0.27); s.closePath(); return s; })();
export function Mbf2OilLid({ x, y = 0.5 }) {
  const mx = x + 0.6; const mz = -0.15; // 교반 모터 받침 자리
  const TILT = 0.7; // 약 40°
  const c = Math.cos(TILT); const sn = Math.sin(TILT);
  const ox = mx + 0.04; const oy = y + 0.17; // 모터 묶음 원점(받침 빗면 가운데)
  const w = (lx, ly) => [ox + lx * c - ly * sn, oy + lx * sn + ly * c]; // 모터 축 좌표 → 세계
  const holeX = mx - 0.3; // 축이 판을 지나는 자리
  const [tx, ty] = w(0.06, 0.2); // 단자함
  return (
    <group>
      {/* 덮개 철판 · 앞 테두리 · 판 줄눈 */}
      <Box p={[x + 0.55, y - 0.025, 0]} s={[1.1, 0.05, 2.6]} m={MAT.steelDark} />
      <Box p={[x + 1.1, y, 0]} s={[0.05, 0.1, 2.6]} m={MAT.steel} />
      {[-0.55, 0.35].map((z) => <Box key={z} p={[x + 0.55, y + 0.003, z]} s={[1.08, 0.006, 0.02]} m={MAT.frame} cast={false} />)}
      {/* 가운데 네모 점검판(조금 도드라짐) · 테 · 축 구멍(길쭉) · 축 깃 */}
      <Box p={[mx - 0.1, y + 0.012, mz]} s={[0.7, 0.024, 0.52]} m={MAT.steel} />
      {[0.26, -0.26].map((dz) => <Box key={`hz${dz}`} p={[mx - 0.1, y + 0.028, mz + dz]} s={[0.7, 0.012, 0.03]} m={MAT.steelLight} cast={false} />)}
      {[0.35, -0.35].map((dx) => <Box key={`hx${dx}`} p={[mx - 0.1 + dx, y + 0.028, mz]} s={[0.03, 0.012, 0.52]} m={MAT.steelLight} cast={false} />)}
      <Box p={[holeX, y + 0.026, mz]} s={[0.2, 0.004, 0.12]} m={MAT.dark} cast={false} />
      <Cyl p={[holeX, y + 0.045, mz]} r={0.05} h={0.04} m={MAT.frame} seg={18} />
      {/* 삼각 받침 — 바닥판 · 양옆 삼각 판 · 앞 보강판 */}
      <Box p={[ox, y + 0.035, mz]} s={[0.36, 0.022, 0.3]} m={MAT.steel} />
      {[0.12, -0.14].map((dz) => (
        <mesh key={dz} position={[ox, y + 0.046, mz + dz]} material={MAT.steel} castShadow receiveShadow>
          <extrudeGeometry args={[WEDGE, { depth: 0.02, bevelEnabled: false }]} />
        </mesh>
      ))}
      <Box p={[ox + 0.15, y + 0.18, mz]} s={[0.02, 0.27, 0.26]} m={MAT.steel} />
      {/* 비스듬한 교반 모터 — 빗면 위 받침판, 아래 끝 감속기 · 축이 왼쪽 아래로 판 구멍을 지나 기름 속으로 */}
      <group position={[ox, oy, mz]} rotation={[0, 0, TILT]}>
        <Box p={[0, 0, 0]} s={[0.34, 0.022, 0.28]} m={MAT.steel} />
        <Box p={[-0.12, 0.1, 0]} s={[0.12, 0.17, 0.17]} m={MAT.steelDark} />
        <Cyl p={[-0.04, 0.1, 0]} r={0.09} h={0.03} m={MAT.frame} rot={[0, 0, Math.PI / 2]} seg={20} />
        <Cyl p={[0.1, 0.1, 0]} r={0.08} h={0.26} m={MAT.steelDark} rot={[0, 0, Math.PI / 2]} seg={20} />
        {[0.02, 0.07, 0.12, 0.17].map((fx) => <Cyl key={fx} p={[fx, 0.1, 0]} r={0.088} h={0.012} m={MAT.frame} rot={[0, 0, Math.PI / 2]} seg={20} />)}
        <Cyl p={[0.26, 0.1, 0]} r={0.075} rt={0.06} h={0.07} m={MAT.steel} rot={[0, 0, -Math.PI / 2]} seg={20} />
        <Box p={[0.06, 0.2, 0]} s={[0.09, 0.05, 0.09]} m={MAT.frame} />
        <Cyl p={[-0.36, 0.1, 0]} r={0.022} h={0.34} m={MAT.steelLight} rot={[0, 0, Math.PI / 2]} />
      </group>
      {/* 단자함에서 판으로 내려가는 전선관 */}
      <Beam a={[tx, ty, mz + 0.05]} b={[mx - 0.12, y + 0.03, mz + 0.2]} t={0.025} m={MAT.dark} />
      {/* 앞쪽 망 상자 — 얇게(높이 0.08) · 테 · 위 망 */}
      <Box p={[x + 0.6, y + 0.04, 0.75]} s={[0.8, 0.08, 0.7]} m={MAT.steelLight} />
      {[0.33, -0.33].map((dz) => <Box key={`gz${dz}`} p={[x + 0.6, y + 0.09, 0.75 + dz]} s={[0.8, 0.03, 0.05]} m={MAT.steel} />)}
      {[0.38, -0.38].map((dx) => <Box key={`gx${dx}`} p={[x + 0.6 + dx, y + 0.09, 0.75]} s={[0.05, 0.03, 0.7]} m={MAT.steel} />)}
      <Box p={[x + 0.6, y + 0.085, 0.75]} s={[0.7, 0.01, 0.6]} m={MAT.grille} cast={false} />
      {/* 뒤쪽 배관 둘 — 판에서 세워 손잡이 바퀴 밸브를 지나 꺾여 소입로 벽으로 들어간다 */}
      {[[x + 0.22, 1.05], [x + 0.46, 1.25]].map(([px, top]) => (
        <group key={px}>
          <Cyl p={[px, y + 0.03, -0.95]} r={0.08} h={0.03} m={MAT.steelDark} />
          <Cyl p={[px, (y + top) / 2, -0.95]} r={0.045} h={top - y} m={MAT.steel} />
          <Cyl p={[px, y + 0.3, -0.95]} r={0.07} h={0.12} m={MAT.steelDark} />
          <Cyl p={[px, y + 0.3, -0.84]} r={0.012} h={0.16} m={MAT.steelLight} rot={[Math.PI / 2, 0, 0]} />
          <mesh position={[px, y + 0.3, -0.76]} material={MAT.frame} castShadow>
            <torusGeometry args={[0.08, 0.012, 8, 24]} />
          </mesh>
          <mesh position={[px, top, -0.95]} material={MAT.steel} castShadow><sphereGeometry args={[0.06, 12, 8]} /></mesh>
          <Cyl p={[(x + px) / 2, top, -0.95]} r={0.045} h={px - x} m={MAT.steel} rot={[0, 0, Math.PI / 2]} />
          <Cyl p={[x + 0.02, top, -0.95]} r={0.08} h={0.04} m={MAT.steelDark} rot={[0, 0, Math.PI / 2]} />
        </group>
      ))}
    </group>
  );
}

/* ───────────────────────── 2호기 소려로 뒤쪽(현장 사진) ───────────────────────── */

const WIN_SHAPE = (() => {
  const w = 1.1; const h = 0.46; const r = 0.09; const s = new THREE.Shape();
  s.moveTo(-w / 2 + r, -h / 2); s.lineTo(w / 2 - r, -h / 2); s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
  s.lineTo(w / 2, h / 2 - r); s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2 + r); s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
  return s;
})();

/** 빈 제품 상자 하나 — 열린 철 상자(윗테 · 양옆 들고리 · 아래 받침 두 줄) */
function EmptyBin({ x, z, rot = 0 }) {
  const W = 0.92; const D = 0.82; const H = 0.74; const T = 0.03; const B = 0.08; // B: 받침 높이
  return (
    <group position={[x, 0, z]} rotation={[0, rot, 0]}>
      {[0.3, -0.3].map((dz) => <Box key={dz} p={[0, B / 2, dz]} s={[W - 0.06, B, 0.08]} m={MAT.frame} />)}
      <Box p={[0, B + T / 2, 0]} s={[W, T, D]} m={MAT.steelDark} />
      {[D / 2, -D / 2].map((dz) => <Box key={`w${dz}`} p={[0, B + H / 2, dz]} s={[W, H, T]} m={MAT.steel} />)}
      {[W / 2, -W / 2].map((dx) => <Box key={`e${dx}`} p={[dx, B + H / 2, 0]} s={[T, H, D]} m={MAT.steel} />)}
      {/* 윗테(조금 밖으로) */}
      {[D / 2 + 0.01, -D / 2 - 0.01].map((dz) => <Box key={`r${dz}`} p={[0, B + H, dz]} s={[W + 0.06, 0.04, 0.05]} m={MAT.steelDark} />)}
      {[W / 2 + 0.01, -W / 2 - 0.01].map((dx) => <Box key={`q${dx}`} p={[dx, B + H, 0]} s={[0.05, 0.04, D + 0.06]} m={MAT.steelDark} />)}
      {/* 들고리 — 양 옆벽 위쪽 */}
      {[W / 2 + 0.03, -W / 2 - 0.03].map((dx) => [0.22, -0.22].map((dz) => <Box key={`h${dx}${dz}`} p={[dx, B + H - 0.1, dz]} s={[0.04, 0.09, 0.06]} m={MAT.frame} />))}
    </group>
  );
}

/**
 * 소려로 뒤쪽 — 몸통 뒤 벽 위쪽 둥근 모서리 덮개(존마다, 위 손잡이로 열면 안에 밸브), 뒤 바닥에 빈 제품 상자가 줄지어 놓여 있다(현장 사진).
 * x0 ~ x1: 소려로 몸통, back: 뒤 벽 z
 */
export function Mbf2TemperBack({ x0, x1, back = -1.18 }) {
  const L = x1 - x0;
  const nWin = Math.max(1, Math.floor(L / 1.45));
  const nBin = Math.max(1, Math.floor((L - 0.2) / 1.02));
  return (
    <group>
      {Array.from({ length: nWin }, (_, i) => x0 + (L * (i + 0.5)) / nWin).map((wx) => (
        <group key={wx} position={[wx, 2.72, back - 0.035]} rotation={[0, Math.PI, 0]}>
          <mesh position={[0, 0, -0.01]} material={MAT.steelDark} castShadow receiveShadow>
            <extrudeGeometry args={[WIN_SHAPE, { depth: 0.02, bevelEnabled: false }]} />
          </mesh>
          {/* 덮개 — 둥근 모서리 판(안에 밸브), 위쪽 가운데 손잡이로 들어 연다 */}
          <mesh position={[0, 0, 0.012]} scale={[0.95, 0.9, 1]} material={MAT.panel} castShadow receiveShadow>
            <extrudeGeometry args={[WIN_SHAPE, { depth: 0.02, bevelEnabled: false }]} />
          </mesh>
          {[-0.09, 0.09].map((hx) => <Box key={hx} p={[hx, 0.15, 0.05]} s={[0.025, 0.025, 0.04]} m={MAT.frame} />)}
          <Box p={[0, 0.15, 0.072]} s={[0.22, 0.025, 0.02]} m={MAT.frame} />
        </group>
      ))}
      {Array.from({ length: nBin }, (_, i) => x0 + 0.1 + 0.51 + i * 1.02).map((bx, i) => (
        <EmptyBin key={bx} x={bx} z={back - 0.78} rot={((i * 7) % 5 - 2) * 0.012} />
      ))}
    </group>
  );
}

/* ───────────────────────── 2호기 소입로 뒤쪽(현장 사진) ───────────────────────── */

// 노란 아래 띠 · 문짝 — 다시 칠하기(회색 톤)에서 빠지도록 Lambert 재질(현장 노란색 유지)
const QB_YELLOW = new THREE.MeshLambertMaterial({ color: '#e6bf2e' });
const QB_YELLOW_DARK = new THREE.MeshLambertMaterial({ color: '#b8951f' });
const QB_GRILLE = new THREE.MeshLambertMaterial({ color: '#8a7424' });
let ymTex = null;
const ymLabel = () => {
  if (ymTex || typeof document === 'undefined') return ymTex;
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = '#1d1f22';
  g.font = 'italic 900 86px Arial Black, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('YM', 128, 56);
  g.fillRect(60, 104, 136, 6);
  ymTex = new THREE.CanvasTexture(cv);
  return ymTex;
};

/**
 * 소입로 뒤쪽 — 몸통 아래쪽 노란 띠(문짝 줄): 문짝마다 YM 글자, 망 환기구, 왼쪽 손잡이 둘(열면 안에 밸브).
 * 위쪽 노란 덮개 띠 · 문짝 사이 줄눈. x0 ~ x1: 소입로 몸통, back: 뒤 벽 z
 */
export function Mbf2QuenchBack({ x0, x1, back = -1.18 }) {
  const L = x1 - x0;
  const n = Math.max(1, Math.floor(L / 1.35));
  const pw = L / n;
  const zf = back - 0.035; // 문짝 바깥 면
  const tex = useMemo(ymLabel, []);
  const labelMat = useMemo(() => (tex ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }) : null), [tex]);
  useEffect(() => () => labelMat?.dispose(), [labelMat]);
  return (
    <group>
      {/* 위 노란 덮개 띠 · 아래 어두운 줄 */}
      <Box p={[(x0 + x1) / 2, 1.5, back - 0.06]} s={[L, 0.09, 0.12]} m={QB_YELLOW} />
      <Box p={[(x0 + x1) / 2, 1.44, back - 0.05]} s={[L, 0.02, 0.1]} m={MAT.dark} cast={false} />
      {Array.from({ length: n }, (_, i) => x0 + pw * (i + 0.5)).map((cx) => (
        <group key={cx}>
          <Box p={[cx, 1.14, back - 0.02]} s={[pw - 0.03, 0.56, 0.03]} m={QB_YELLOW} />
          <Box p={[cx + pw / 2 - 0.01, 1.14, back - 0.03]} s={[0.02, 0.56, 0.03]} m={QB_YELLOW_DARK} cast={false} />
          {/* 망 환기구 */}
          <Box p={[cx - 0.08, 1.05, zf - 0.002]} s={[Math.min(0.7, pw * 0.52), 0.22, 0.012]} m={QB_GRILLE} cast={false} />
          {/* 왼쪽 손잡이 둘 — 열면 안에 밸브 */}
          {[0.5, 0.42].map((dx) => ( // 뒤에서 볼 때 문짝 왼쪽(+x)
            <group key={dx}>
              <Box p={[cx + dx * (pw / 1.35), 1.1, zf - 0.035]} s={[0.022, 0.18, 0.02]} m={MAT.steelLight} />
              {[0.075, -0.075].map((dy) => <Box key={dy} p={[cx + dx * (pw / 1.35), 1.1 + dy, zf - 0.018]} s={[0.022, 0.02, 0.035]} m={MAT.steelLight} cast={false} />)}
            </group>
          ))}
          {/* YM 글자 */}
          {labelMat && (
            <mesh position={[cx - 0.08, 1.3, zf - 0.004]} rotation={[0, Math.PI, 0]} material={labelMat} userData={{ restyled: true }}>
              <planeGeometry args={[0.3, 0.15]} />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
}

/* ───────────────────────── 2호기 설비 뒤쪽 디테일(현장 영상 2026-12-11) ─────────────────────────
 * 정면(기본 시점)에서는 로 · 세척기 몸통에 가려 안 보이는 높이 · 깊이에만 둔다 — 화면을 돌려 뒤에서 볼 때만 보인다.
 */

// 노란 철망 울타리 — 확장 철망(마름모) 무늬, 다시 칠하기에서 빠지는 Lambert 재질
let meshTex = null;
const meshPattern = () => {
  if (meshTex || typeof document === 'undefined') return meshTex;
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
  const g = cv.getContext('2d');
  g.strokeStyle = 'rgba(70,66,52,0.95)'; g.lineWidth = 5;
  g.beginPath();
  g.moveTo(0, 32); g.lineTo(32, 0); g.lineTo(64, 32); g.lineTo(32, 64); g.closePath();
  g.stroke();
  meshTex = new THREE.CanvasTexture(cv);
  meshTex.wrapS = THREE.RepeatWrapping; meshTex.wrapT = THREE.RepeatWrapping;
  return meshTex;
};

/** 노란 틀 철망 판 — 가운데 (x, y), 너비 w · 높이 h, 뒤 벽 앞 z. 기둥 dx 간격으로 칸 나눔 */
function MeshGuard({ x, y, z, w, h, cell = 1.1, posts = false }) {
  const tex = useMemo(meshPattern, []);
  const mat = useMemo(() => {
    if (!tex) return null;
    const t = tex.clone(); t.needsUpdate = true; t.repeat.set(w / 0.09, h / 0.09);
    return new THREE.MeshLambertMaterial({ map: t, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide });
  }, [tex, w, h]);
  useEffect(() => () => mat?.dispose(), [mat]);
  const n = Math.max(1, Math.round(w / cell));
  return (
    <group>
      {mat && (
        <mesh position={[x, y, z]} material={mat} userData={{ restyled: true }}>
          <planeGeometry args={[w, h]} />
        </mesh>
      )}
      {[y + h / 2, y - h / 2].map((fy) => <Box key={fy} p={[x, fy, z]} s={[w + 0.05, 0.05, 0.05]} m={QB_YELLOW} />)}
      {Array.from({ length: n + 1 }, (_, i) => x - w / 2 + (w * i) / n).map((fx) => (
        <Box key={fx} p={[fx, posts ? (y + h / 2) / 2 : y, z]} s={[0.05, posts ? y + h / 2 : h, 0.05]} m={QB_YELLOW} />
      ))}
    </group>
  );
}

/** 체인 구동부 — 받침 위 모터 · 감속기, 작은/큰 스프로킷 둘과 체인, 노란 반 덮개(벨트 끝 축 쪽) */
function ChainDrive({ x, z, y = 0.3, shaftY = 1.0, flip = 1, guard = true }) {
  const sx = x + 0.55 * flip; // 큰 스프로킷(벨트 축) x
  const zz = z - 0.02;
  return (
    <group>
      {/* 받침 · 모터 · 감속기 */}
      <Box p={[x, y - 0.12, z - 0.1]} s={[0.6, 0.06, 0.42]} m={MAT.frame} />
      {[-0.24, 0.24].map((dx) => <Box key={dx} p={[x + dx, (y - 0.15) / 2, z - 0.1]} s={[0.06, y - 0.15, 0.06]} m={MAT.frame} />)}
      <Cyl p={[x - 0.08 * flip, y + 0.06, z - 0.16]} r={0.11} h={0.36} rot={[0, 0, Math.PI / 2]} m={MAT.steel} seg={20} />
      {[-0.1, -0.03, 0.04].map((dx) => <Cyl key={dx} p={[x - 0.08 * flip + dx, y + 0.06, z - 0.16]} r={0.12} h={0.02} rot={[0, 0, Math.PI / 2]} m={MAT.steelDark} seg={20} />)}
      <Box p={[x + 0.17 * flip, y + 0.05, z - 0.12]} s={[0.16, 0.2, 0.22]} m={MAT.steelDark} />
      <Box p={[x - 0.05 * flip, y + 0.2, z - 0.16]} s={[0.1, 0.06, 0.1]} m={MAT.steelLight} />
      {/* 스프로킷 둘 + 체인(위 · 아래 가닥) */}
      <Cyl p={[x + 0.17 * flip, y + 0.05, zz]} r={0.07} h={0.03} rot={[Math.PI / 2, 0, 0]} m={MAT.dark} seg={14} />
      <Cyl p={[sx, shaftY, zz]} r={0.16} h={0.03} rot={[Math.PI / 2, 0, 0]} m={MAT.dark} seg={20} />
      <Cyl p={[sx, shaftY, z + 0.08]} r={0.035} h={0.24} rot={[Math.PI / 2, 0, 0]} m={MAT.steelLight} />
      <Beam a={[x + 0.17 * flip - 0.07, y + 0.05, zz - 0.01]} b={[sx - 0.16, shaftY, zz - 0.01]} t={0.022} m={MAT.dark} />
      <Beam a={[x + 0.17 * flip + 0.07, y + 0.05, zz - 0.01]} b={[sx + 0.16, shaftY, zz - 0.01]} t={0.022} m={MAT.dark} />
      {/* 노란 덮개 — 큰 스프로킷 위쪽 반만 가린다(현장) */}
      {guard && (
        <group>
          <Box p={[sx, shaftY + 0.12, zz - 0.05]} s={[0.42, 0.14, 0.04]} m={QB_YELLOW} />
          <Box p={[sx, shaftY + 0.19, zz + 0.02]} s={[0.42, 0.02, 0.14]} m={QB_YELLOW} />
          {[-0.12, 0, 0.12].map((dx) => <Cyl key={dx} p={[sx + dx, shaftY + 0.12, zz - 0.072]} r={0.018} h={0.01} rot={[Math.PI / 2, 0, 0]} m={MAT.dark} seg={10} />)}
        </group>
      )}
    </group>
  );
}

/** 로 뒤 벽 위쪽 조작 · 계기 상자 줄(현장: 좁고 높은 회색 상자 여러 개, 앞면 계기 창) + 위로 올라가는 전선관 */
function GaugeBoxes({ x, n = 5, y = 2.35, back = -1.18 }) {
  const zf = back - 0.12;
  return (
    <group>
      <Box p={[x + (n - 1) * 0.15, y - 0.46, back - 0.06]} s={[n * 0.3 + 0.1, 0.05, 0.12]} m={MAT.frame} />
      {Array.from({ length: n }, (_, i) => x + i * 0.3).map((bx, i) => (
        <group key={bx}>
          <Box p={[bx, y, back - 0.1]} s={[0.24, 0.82 - (i % 2) * 0.08, 0.16]} m={MAT.steelLight} />
          <Box p={[bx, y + 0.18, zf - 0.025]} s={[0.15, 0.1, 0.01]} m={MAT.dark} cast={false} />
          <Box p={[bx, y - 0.02, zf - 0.025]} s={[0.12, 0.05, 0.01]} m={MAT.steelDark} cast={false} />
          <Cyl p={[bx - 0.05, y - 0.2, zf - 0.03]} r={0.022} h={0.03} rot={[Math.PI / 2, 0, 0]} m={MAT.dark} seg={10} />
          <Cyl p={[bx + 0.05, y - 0.2, zf - 0.03]} r={0.022} h={0.03} rot={[Math.PI / 2, 0, 0]} m={MAT.dark} seg={10} />
          {/* 전선관 — 상자 위에서 지붕 밑 전선 받침까지 */}
          <Cyl p={[bx + 0.06, (y + 0.42 + 3.18) / 2, back - 0.09]} r={0.018} h={3.18 - y - 0.42} m={MAT.steelDark} seg={8} />
        </group>
      ))}
    </group>
  );
}

/**
 * 2호기 설비 뒤쪽 — 현장 영상(뒤 통로를 걸으며 찍음) 기준.
 *  - 소입로 뒤 벽: 지붕 밑 전선 받침(트레이) · 출구 쪽 조작/계기 상자 줄 · 입구 쪽 벨트 체인 구동부(노란 덮개)
 *  - 소입로 입구 뒤: 계단(위 발판 · 노란/회색 손잡이), 소려로 입구 뒤: 회색 계단
 *  - 소입로 입구 ~ 전세척 뒤: 노란 틀 철망 울타리(사이 틈으로 정면에서도 살짝 보임 — 그대로 둠)
 *  - 전세척 · 중간세척 뒤: 날개판 벨트 체인 구동부(모터 · 스프로킷 · 노란 반 덮개)
 *  - 소려로 뒤 벽 아래: 노란 틀 철망 띠
 * 높이 · 깊이를 몸통 안쪽으로 두어 정면 기본 시점에서는 가려진다.
 */
export function Mbf2BackDetails({ quench, temper, fwash, mwash, back = -1.18 }) {
  const qL = quench.x1 - quench.x0;
  return (
    <group>
      {/* 소입로 — 지붕 밑 전선 받침 */}
      <Box p={[(quench.x0 + quench.x1) / 2, 3.2, back - 0.1]} s={[qL - 0.3, 0.06, 0.16]} m={MAT.steelDark} />
      {Array.from({ length: Math.floor(qL / 1.4) + 1 }, (_, i) => quench.x0 + 0.3 + i * ((qL - 0.6) / Math.floor(qL / 1.4))).map((bx) => (
        <Box key={bx} p={[bx, 3.14, back - 0.06]} s={[0.04, 0.12, 0.12]} m={MAT.frame} />
      ))}
      <GaugeBoxes x={quench.x1 - 2.6} n={6} back={back} />
      <ChainDrive x={quench.x0 + 0.5} z={back - 0.45} y={0.5} shaftY={0.62} flip={-1} />
      {/* 소입로 입구 ~ 전세척 뒤 노란 철망 울타리(계단 앞까지) */}
      <MeshGuard x={(fwash.x1 - 0.15 + quench.x0 - 1.65) / 2} y={0.65} z={-1.5} w={quench.x0 - 1.65 - fwash.x1 + 0.15} h={0.85} posts />
      {/* 소입로 입구 뒤 계단 — 설비 줄과 나란히 오르고, 벽 쪽 손잡이 노란색 */}
      <BackStairs xTop={quench.x0} inner={QB_YELLOW} />
      {/* 소려로 입구 뒤 계단 — 손잡이 둘 다 회색(현장) */}
      <BackStairs xTop={temper.x0} />
      {/* 세척기 뒤 체인 구동부 */}
      <ChainDrive x={fwash.x1 - 0.95} z={-1.2} y={0.45} shaftY={1.05} />
      <ChainDrive x={mwash.x1 - 0.95} z={-1.2} y={0.45} shaftY={1.15} />
      {/* 소려로 뒤 벽 아래 노란 철망 띠 */}
      <MeshGuard x={(temper.x0 + temper.x1) / 2} y={1.18} z={back - 0.03} w={temper.x1 - temper.x0 - 0.1} h={0.6} cell={1.45} />
    </group>
  );
}

/**
 * 승강기 조작 판넬(현장 사진) — 앞 왼쪽 기둥 앞면에 바로 붙인 작은 누름단추 함(오른쪽은 계량 함에 가려진다).
 * 앞면: 이름판 · 표시등 셋 · 누름단추 두 줄 · 열쇠 스위치. X: 승강기 가운데(hoist.x)
 */
export function Mbf2LiftPanel({ X }) {
  const cx = X - 0.62 - 0.06; // 기둥(0.14) 가운데에서 조금 바깥 — 투입구 쪽으로 덜 나오게
  const cz = 0.6 + 0.07 + 0.075; // 기둥 앞면에 붙음
  const y = 1.45; // 롤러 위 통(높이 ~1.05)보다 위
  const zf = cz + 0.075; // 앞면
  const btn = (bx, by, r = 0.026, m = MAT.dark) => (
    <group key={`${bx}${by}`}>
      <Cyl p={[cx + bx, y + by, zf + 0.006]} r={r + 0.01} h={0.012} rot={[Math.PI / 2, 0, 0]} m={MAT.steelDark} seg={14} />
      <Cyl p={[cx + bx, y + by, zf + 0.018]} r={r} h={0.02} rot={[Math.PI / 2, 0, 0]} m={m} seg={14} />
    </group>
  );
  return (
    <group>
      <Box p={[cx, y, cz]} s={[0.34, 0.46, 0.15]} m={MAT.steelLight} />
      <Box p={[cx, y + 0.235, cz]} s={[0.36, 0.015, 0.17]} m={MAT.steel} />
      <Box p={[cx, y + 0.18, zf + 0.002]} s={[0.24, 0.04, 0.005]} m={MAT.steel} cast={false} />
      {[-0.08, 0, 0.08].map((bx) => btn(bx, 0.1, 0.02, MAT.steelDark))}
      {[-0.08, 0, 0.08].map((bx) => btn(bx, 0.0))}
      {[-0.08, 0.08].map((bx) => btn(bx, -0.1, 0.03))}
      <Cyl p={[cx, y - 0.19, zf + 0.012]} r={0.018} h={0.024} rot={[Math.PI / 2, 0, 0]} m={MAT.steelDark} seg={10} />
    </group>
  );
}

/**
 * 로 입구 뒤 계단(현장 사진) — 설비 줄과 나란히(옆으로) 오르는 4단 철 계단 + 위 발판(뒤 벽 바로 뒤).
 * xTop: 발판 끝(로 쪽) x, 계단은 -x(앞 설비 쪽)로 내려간다. zIn: 뒤 벽 쪽 z, 폭 w(뒤로). inner: 벽 쪽 손잡이 재질
 */
function BackStairs({ xTop, zIn = -1.25, w = 0.75, h = 0.84, steps = 4, land = 0.6, inner = MAT.steelLight }) {
  const zOut = zIn - w; const cz = (zIn + zOut) / 2;
  const xL = xTop - land; // 발판 시작(계단 위 끝)
  const run = 0.26; const rise = h / steps;
  const xB = xL - run * (steps - 1) - 0.12; // 계단 바닥 끝
  const rail = (sz, m) => (
    <group key={sz}>
      {[[xTop - 0.04, h], [xL, h], [xB + 0.08, 0.06]].map(([px, py]) => <Beam key={px} a={[px, py, sz]} b={[px, py + 0.92, sz]} t={0.045} m={m} />)}
      <Beam a={[xTop - 0.04, h + 0.92, sz]} b={[xL, h + 0.92, sz]} t={0.045} m={m} />
      <Beam a={[xL, h + 0.92, sz]} b={[xB + 0.08, 0.98, sz]} t={0.045} m={m} />
      <Beam a={[xTop - 0.04, h + 0.46, sz]} b={[xL, h + 0.46, sz]} t={0.035} m={m} />
      <Beam a={[xL, h + 0.46, sz]} b={[xB + 0.08, 0.52, sz]} t={0.035} m={m} />
    </group>
  );
  return (
    <group>
      {/* 발판 + 다리 */}
      <Box p={[(xTop + xL) / 2, h - 0.025, cz]} s={[land, 0.05, w]} m={MAT.steelLight} />
      {[zIn - 0.04, zOut + 0.04].map((lz) => [xTop - 0.04, xL + 0.04].map((lx) => <Box key={`${lx}${lz}`} p={[lx, (h - 0.05) / 2, lz]} s={[0.05, h - 0.05, 0.05]} m={MAT.frame} />))}
      {/* 옆판(계단 받침) */}
      {[zIn - 0.02, zOut + 0.02].map((sz) => <Beam key={sz} a={[xL, h - 0.06, sz]} b={[xB, 0.02, sz]} t={0.05} m={MAT.steelDark} />)}
      {/* 디딤판 */}
      {Array.from({ length: steps - 1 }, (_, k) => k + 1).map((k) => (
        <Box key={k} p={[xL - (k - 0.5) * run, h - k * rise - 0.02, cz]} s={[run + 0.02, 0.04, w - 0.06]} m={MAT.steelLight} />
      ))}
      {rail(zIn, inner)}
      {rail(zOut, MAT.steelLight)}
    </group>
  );
}
