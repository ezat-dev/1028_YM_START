import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { EQ, BELT_Y, VEST, PIT, CHUTES, LINE_V, FURNACE_SLOW } from './layout3d';
import { MAT, PILE_GEO, PILE_HOLE_GEO, chuteCurve, roundedPath, STEP_GAP, reduceMotion } from './parts';

/*
 * MBF3호기 제품 흐름(3D) — 호퍼 배출구부터 제품 상자까지 장비 윗면을 지나는 한 줄 경로. 8덩어리 한 줄 × 8줄 = 한 세트(줄 사이는 조금), 세트와 세트 사이는 길게(현장처럼 다음 세트까지 텀).
 *  - 점: [x, y, 보임(false면 장비 속), 속도 배수, 이름(색 바뀌는 시점)]
 *  - 떨어짐 · 슈트는 빠르게(FALL), 진동 피더는 트레이처럼 천천히(FEED), 로 안은 천천히(SLOW) — 로 안은 앞 유리 점검창으로 보인다
 *  - 색: 소입로에서 달아올라(주황 + 빛) 기름 속에서 식음, 유조에서 기름 막 → 중간세정기에서 씻김, 소려로에서 은은한 호박색 → 방청조에서 식음
 */

const FALL = 3;
const FEED = 0.5;
const SLOW = FURNACE_SLOW; // 로 안 — 메시 벨트(FURNACE_V)와 같은 속도
const SPEED = LINE_V; // 기본 속도(m/s) — 컨베이어 벨트 무늬와 같은 값
const pt = (x, y, show = true, speed = 1, mark) => ({ x, y, show, speed, mark });

const LOT_SIZE = 8; // 한 줄 덩어리 수
const ROWS = 8; // 한 세트 줄 수
const GAP_M = 0.3; // 줄 안 덩어리 사이(m) — 컨베이어 위에서 거의 맞닿아 한 줄로 이어진다(로 안은 더 촘촘)
const PITCH = GAP_M / SPEED; // 같은 간격(초)
const ROW_GAP_M = 1.5; // 줄과 줄 사이(m) — 덩어리 간격보다 조금 넓게
const SET_GAP_M = 30; // 세트와 세트 사이(m) — 길게(한 바퀴에 세트가 하나뿐이면 남는 길이 전부가 텀)
const SPREAD = [-0.12, 0.1, -0.03, 0.14, -0.08, 0.05, -0.14, 0.09]; // 벨트 위 앞뒤로 조금씩

/**
 * 설비 자리(eq) · 슈트(chutes) → 제품 경로 한 벌(호기마다 존 수에 따라 로 길이 · 사이 설비 자리가 다르다).
 * opts.hideQuenchDrop: 소입로 출구 → 유조 낙하 구간을 안 보이게, opts.dropX: 기름에 빠지는 자리
 * opts.dropHole: { x, y } — 소입로 마지막 존 노상 구멍(x)에서 곧장 아래 기름 면(y)으로 떨어진다(유조가 로 출구 아래에 있을 때)
 * opts.drop: { headX, crossX } — 방청조 대신(2호기): 출구 벨트 머리(headX)에서 앞으로 꺾인 벨트(crossX) 위로 떨어진다(그 뒤 앞쪽 흐름 · 상자는 Mbf2Exit가 그림)
 * eq.conv가 없으면(2호기) 호퍼 목에서 곧장 피더 위로 떨어진다
 */
export function makeFlow(eq, chutes, opts = {}) {
  const { hopper, conv, feeder, fwash, quench, oil, sep, mwash, temper, rust, bin } = eq;
  const OV = opts.oilCells?.v ?? 1; // 유절 컨베이어 속도 배수(2호기)
  // 피더 바닥 높이 — 그 호기 피더 기준(2호기는 높은 받침대 위에서 조금 내려가는 피더)
  const fs = fwash.sink ?? PIT; // 세정기 묻힌 깊이(2호기 = 0, 바닥 위)
  const ms = mwash.sink ?? PIT;
  const feedY = (x) => feeder.y0 + ((x - feeder.x0) / (feeder.x1 - feeder.x0)) * (feeder.y1 - feeder.y0);
  /**
   * 한 줄 벨트(path) 위 점 — 액면(surf) 아래로 들어가는 구간은 안 보이게, 액면을 지나는 자리에 점을 넣어
   * 액면까지는 보이다가 잠기고, 다시 액면 위로 나오면서 보인다(벨트 윗면에서 조금 띄움)
   */
  const onPath = (path, surf, mark, startMark) => {
    // 벨트 면과 같은 둥근 곡선을 따라 촘촘히(꺾이는 곳에서 벨트 밖으로 삐져나오지 않게), 면의 법선 방향으로 조금 띄움
    const c = roundedPath(path);
    const L = c.getLength();
    const n = Math.max(4, Math.ceil(L / 0.12));
    const P = Array.from({ length: n + 1 }, (_, k) => {
      const u = k / n;
      const p = c.getPointAt(u);
      const tg = c.getTangentAt(u);
      return [p.x - tg.y * 0.06, p.y + tg.x * 0.06];
    });
    // 띄운 점을 이은 길이는 곡선 길이와 조금 다르다 — 속도 배수로 맞춰 벨트 위 진행이 곡선 길이 기준 SPEED(날개판과 같은 빠르기)가 되게
    let poly = 0;
    for (let k = 1; k <= n; k += 1) poly += Math.hypot(P[k][0] - P[k - 1][0], P[k][1] - P[k - 1][1]);
    return P.map(([x, y], k) => pt(x, y, true, k === 0 ? 1 : poly / L, k === n ? mark : (k === 0 ? startMark : undefined)));
  };
  /** 연결 슈트 곡선 위 — 바닥에서 조금 띄운 점 n개(첫 점 제외), 마지막 점에 이름 */
  const onChute = (key, speed, mark, n = 8, show = true) => {
    const [a, b] = chutes[key];
    const c = chuteCurve(a, b);
    return Array.from({ length: n }, (_, k) => {
      const u = (k + 1) / n;
      const p = c.getPoint(u);
      const tg = c.getTangent(u);
      return pt(p.x - tg.y * 0.06, p.y + tg.x * 0.06, show, speed, k === n - 1 ? mark : undefined);
    });
  };
  const PTS = [
    pt(hopper.x, hopper.out + 0.3),
    pt(hopper.x, hopper.out - 0.25, false, 1), //                          호퍼 목 속
    ...(conv ? [
      pt(hopper.x + 0.12, conv.y + 0.06, true, FALL), //                  투입 컨베이어 위로
      pt(conv.x1 - 0.05, conv.y + 0.06, true, 1),
      pt(conv.x1 + 0.3, feedY(conv.x1 + 0.3) + 0.1, true, FALL), //        진동 피더 아래 끝으로
    ] : [
      pt(hopper.x + 0.12, feedY(hopper.x + 0.12) + (opts.feedDeck ? 0.06 : 0.1), true, FALL, 'fdA'), //     호퍼 목 아래 피더 위로
    ]),
    // 진동 피더 위 — feedDeck(2호기)이면 계단 판 높이 · 판 오르내림을 따라간다(deck). 끝 0.3m는 벨트 속도 쪽으로 서서히(0.5 → 0.75 → 벨트 1)
    ...(opts.feedDeck ? [
      Object.assign(pt(feeder.x1 - 0.4, feedY(feeder.x1 - 0.4) + 0.06, true, FEED), { deck: true }),
      Object.assign(pt(feeder.x1 - 0.1, feedY(feeder.x1 - 0.1) + 0.06, true, 0.75), { deck: true }),
    ] : [pt(feeder.x1 - 0.1, feedY(feeder.x1 - 0.1) + 0.1, true, FEED)]),
    ...(fwash.path ? onPath(fwash.path, 1.38, 'fwB', 'fwA') : [ // 2호기: 피더 끝부터 한 줄 벨트(액 속에선 안 보임)
      ...onChute('feeder', 2),
      pt(fwash.convX0 ?? fwash.x0 + 0.7, 0.71 - fs, false, FALL),
      pt(fwash.outX, fwash.outY + 0.06),
      pt(fwash.outX + 0.3, BELT_Y + 0.06, true, FALL),
    ]),
    pt(quench.x0 - VEST - 0.05, BELT_Y + 0.06),
    pt(quench.x0 + 0.12, BELT_Y + 0.06, false, 1, 'qIn'),
    ...(opts.dropHole ? [
      pt(opts.dropHole.x, BELT_Y + 0.06, true, SLOW, 'qOut'), //               마지막 존 노상 구멍까지
      pt(opts.dropHole.x, opts.dropHole.y, true, FALL, 'oilIn'), //            구멍 → 낙하 통로 → 기름 면
    ] : [
      pt(quench.x1 - 0.12, BELT_Y + 0.06, true, SLOW, 'qOut'),
      pt(quench.x1 + 0.05, BELT_Y + 0.11, false),
      ...onChute('quench', 1.6, 'oilIn', 8, !opts.hideQuenchDrop),
    ]), //      열린 소입 슈트를 미끄러져 기름 면까지(보임)
    pt(oil.conv[0], oil.conv[1] + 0.06, false, FALL, 'oilA'),
    // OV: 2호기 유절 컨베이어가 로보다 빠르다 — 제품 사이가 벌어져 칸마다 띄엄띄엄(날개판도 같은 배수)
    // 유조가 바닥 아래로 묻힌 호기(2호기): 컨베이어가 탱크 윗면(0.5)을 지날 때까지는 안 보이게(바닥 밑으로 튀어나오지 않게)
    ...(oil.conv[1] < 0.4 ? [pt(oil.conv[0] + ((oil.top[0] - oil.conv[0]) * (0.55 - oil.conv[1])) / (oil.top[1] - oil.conv[1]), 0.61, false, OV)] : []),
    pt(oil.top[0], oil.top[1] + 0.06, true, OV, 'oilOut'),
    pt(sep.x1, sep.y + 0.06, true, OV),
    ...(sep.noChute ? [] : onChute('sep', 2)), //                       2호기는 슈트 없이 머리 끝에서 곧장 아래 후세척 벨트로 떨어진다
    ...(mwash.path ? [ // 2호기: 머리(또는 슈트) 끝에서 액 속 벨트로 떨어져 → 한 줄 벨트
      pt(mwash.path[0][0], mwash.path[0][1] + 0.16, true, FALL, 'mwIn'), //                  액면까지 떨어져
      ...onPath(mwash.path, 1.38, 'mwOut', 'mwA'), //                             잠겨 벨트를 따라(액이 비쳐 보임)
    ] : [
      pt(mwash.x0 + 0.75, 1.15 - ms, true, FALL, 'mwIn'),
      pt(mwash.x0 + 0.8, 0.71 - ms, false, FALL),
      pt(mwash.outX, mwash.outY + 0.06, true, 1, 'mwOut'),
      pt(mwash.outX + 0.3, BELT_Y + 0.06, true, FALL),
    ]),
    pt(temper.x0 - VEST - 0.05, BELT_Y + 0.06),
    pt(temper.x0 + 0.12, BELT_Y + 0.06, false, 1, 'tIn'),
    pt(temper.x1 - 0.12, BELT_Y + 0.06, true, SLOW, 'tOut'),
    pt(temper.x1 + 0.12, BELT_Y + 0.06, false),
    ...(opts.drop ? [
      pt(opts.drop.headX - 0.1, BELT_Y + 0.06, true, 1, 'rsIn'), //   출구 벨트 머리까지
      pt(opts.drop.headX + 0.15, BELT_Y - 0.05, true, FALL),
      pt(opts.drop.crossX, 1.47, true, FALL, 'rsOut'), //             앞으로 꺾인 벨트 위
      pt(opts.drop.crossX, 1.46, false, 1),
    ] : [
      pt(rust.x0 + 0.1, BELT_Y + 0.06),
      pt(rust.x0 + 0.7, rust.convY + 0.06, true, FALL, 'rsIn'), //   방청조 컨베이어(액면 바로 아래) 위로
      pt(rust.outX, rust.outY + 0.06, true, 1, 'rsOut'),
      pt(bin.x, 0.75, true, FALL),
      pt(bin.x, 0.55, false, FALL),
    ]),
  ];

  // 구간별 시간 · 누적 · 이름 붙은 시점(시간 비율)
  const SEG = PTS.slice(1).map((p, i) => {
    const a = PTS[i];
    const len = Math.hypot(p.x - a.x, p.y - a.y);
    return { a, b: p, len, time: len / (SPEED * p.speed), show: p.show };
  });
  const TOTAL = SEG.reduce((n, s) => n + s.time, 0);
  const START = [];
  SEG.reduce((t, s) => { START.push(t); return t + s.time; }, 0);
  const MARK = {};
  PTS.forEach((p, i) => { if (p.mark) MARK[p.mark] = i === 0 ? 0 : START[i - 1] + SEG[i - 1].time; });
  if (MARK.mwIn == null) MARK.mwIn = MARK.mwA; // 슈트 없이 벨트로 들어가는 호기 — 벨트 시작부터 씻긴다

  // 세트 하나 = (8-1)칸 + 세트 사이 — 경로 한 바퀴에 들어가는 만큼 세트를 놓고, 남는 시간은 세트 사이에 고르게(끊김 없이 돈다)
  // 세트 = 줄 8개(줄마다 덩어리 8개). 경로 한 바퀴에 들어가는 만큼 세트를 놓고, 남는 시간은 세트 사이에 고르게(끊김 없이 돈다)
  const ROW_STEP = (LOT_SIZE - 1) * PITCH + ROW_GAP_M / SPEED;
  const SET_SPAN = (ROWS - 1) * ROW_STEP + (LOT_SIZE - 1) * PITCH;
  const SET_COUNT = Math.max(1, Math.floor(TOTAL / (SET_SPAN + SET_GAP_M / SPEED)));
  const SET_PERIOD = TOTAL / SET_COUNT;
  const CHUNKS = Array.from({ length: SET_COUNT * ROWS * LOT_SIZE }, (_, n) => {
    const j = n % LOT_SIZE;
    const row = Math.floor(n / LOT_SIZE) % ROWS;
    const set = Math.floor(n / (LOT_SIZE * ROWS));
    return { offset: set * SET_PERIOD + row * ROW_STEP + j * PITCH, z: SPREAD[j], j };
  });
  const pathTime = (now, offset) => (now + TOTAL - (offset % TOTAL)) % TOTAL;

  /** 유조 — 지금(now)부터 within초 안에 기름에 빠진 덩어리의 [지난 초, Z] 목록. 기름 출렁임용 */
  const oilDrops = (now, within) => {
    const out = [];
    CHUNKS.forEach(({ offset, z }) => {
      const age = (pathTime(now, offset) - MARK.oilIn + TOTAL) % TOTAL;
      if (age < within) out.push([age, z]);
    });
    return out;
  };

  /**
   * t초 → 위치 · 보임. out.z에는 움직임 종류를 넣는다(1 = 떨어지는 중 — 그리는 쪽에서 굴림)
   *  - 떨어짐(FALL): 중력처럼 처음엔 느리다가 빨라진다(u²)
   *  - 진동 피더(FEED): 진동판 위에서 잘게 통통 튄다
   */
  // 날개판 벨트(2호기 전세척 · 후세척) — 제품이 날개판 사이 칸마다 나뉘어, 아래쪽 날개판에 기대어 폭 전체에 얇게 펼쳐져 오른다(현장 사진)
  // 날개판 자리 = (시계 × 속도) mod STEP_GAP (PathBelt와 같은 식)
  // 유조 유절 컨베이어(opts.oilCells: 날개판 간격 gap · 첫 날개판 자리 ph0)도 같은 식 — 바닥 밑(minY 아래)에서는 안 보임
  // spread: 칸 안에서 덩어리마다 앞뒤로 펼치는 배수(중간세척 — 한 칸에 몰려 쌓이지 않고 칸마다 얇게 조금씩)
  const CELLS = [[opts.feedDeck ? null : fwash.path, 'fwA', 'fwB', 1], [mwash.path, 'mwA', 'mwOut', 6]]
    .filter(([p, a, b]) => p && MARK[a] != null && MARK[b] != null)
    .map(([p, a, b, spread]) => { const curve = roundedPath(p); return { curve, L: curve.getLength(), t0: MARK[a], t1: MARK[b], gap: STEP_GAP, ph0: 0, minY: -1, ease: 0.9, tail: 1.0, spread }; });
  if (opts.oilCells && MARK.oilA != null) {
    const curve = new THREE.LineCurve3(new THREE.Vector3(oil.conv[0], oil.conv[1], 0), new THREE.Vector3(oil.top[0], oil.top[1], 0));
    CELLS.push({ curve, L: curve.getLength(), t0: MARK.oilA, t1: MARK.oilOut, gap: opts.oilCells.gap, ph0: opts.oilCells.ph0, v: OV, minY: 0.55, ease: 0.3, tail: 0.6 });
  }
  const cellAt = (C, t, now, out, jit) => {
    const { curve, L, t0, t1, gap, ph0, ease, tail, v = 1, spread = 1 } = C;
    const s = ((t - t0) / (t1 - t0)) * L; // 벨트 처음부터 간 거리
    const ph = ph0 + ((now * SPEED * v) % gap);
    const cell = Math.floor((s - ph) / gap);
    const sc = ph + cell * gap + (spread > 1 ? 0.17 : 0.13) + jit * spread; // 아래쪽 날개판 바로 위(덩어리마다 조금씩 앞뒤)
    // 벨트에 올라탈 때 · 평평한 장입 구간에서는 칸에서 서서히 풀린다(튀지 않게)
    const wgt = Math.min(ramp(s, ease - 0.6, ease), tail ? 1 - ramp(s, L - tail, L - tail + 0.6) : 1);
    const sf = Math.min(L, Math.max(0, s + (sc - s) * wgt));
    const p = curve.getPointAt(sf / L); const tg = curve.getTangentAt(sf / L);
    out.set(p.x - tg.y * 0.05, p.y + tg.x * 0.05, 0);
    out.cw = wgt; // 칸에 담긴 정도 — 그리는 쪽에서 폭 방향으로 펼침
    return p.y > C.minY;
  };
  // 진동 피더 계단 판(Mbf2Feed와 같은 식) — 판 위 자리(r)만큼 앞쪽이 STEP_RISE 높고, 짝 · 홀 판이 번갈아 오르내린다 + 잘게 튐
  const DECK = opts.feedDeck ? (() => {
    const { steps, rise, bob } = opts.feedDeck;
    const fl = Math.hypot(feeder.x1 - feeder.x0, feeder.y1 - feeder.y0);
    const stepL = fl / steps;
    return (x, now, t) => {
      const u = Math.min(fl - 1e-3, Math.max(0, ((x - feeder.x0) / (feeder.x1 - feeder.x0)) * fl));
      const k = Math.floor(u / stepL);
      const r = (u - k * stepL) / stepL;
      // 판 끝 턱을 넘으면 다음 판 위로 떨어진다(한 프레임에 꺼지지 않게 처음 12%에서 중력처럼 내려앉음). 첫 판은 떨어질 턱이 없음
      const fall = k > 0 && r < 0.12 ? rise * (1 - (r / 0.12) ** 2) : 0;
      const h = Math.max(r * rise, fall) + Math.sin(now * 5 + (k % 2) * Math.PI) * bob + Math.abs(Math.sin(t * 13)) * 0.015;
      // 피더 끝 0.15m — 판 높이 · 흔들림을 서서히 줄여 벨트 시작점 높이로 이어지게
      return h * Math.min(1, Math.max(0, (feeder.x1 - 0.1 - x) / 0.15));
    };
  })() : null;
  // 진동 피더가 칸을 나눈다(2호기): 피더에 떨어진 뒤부터 덩어리마다 자기 칸(전세척 날개판 칸 k)으로 시간을 조금 당기거나 늦춰
  // 같은 칸 덩어리끼리 피더 위에서 한 무더기로 모여 가고, 피더 끝에서 무더기째 날개판 칸으로 떨어져 그 칸에 담긴 채 오른다.
  // 칸 번호 k는 덩어리마다 변하지 않는다(경로 시간 · 칸 위상이 같은 빠르기로 흐름) — 어디서도 튀지 않음
  const FEEDCELL = opts.feedDeck && fwash.path && MARK.fdA != null && MARK.fwA != null && MARK.fwB != null ? (() => {
    const tA = MARK.fdA;
    return { t0: MARK.fwA, tA, tA2: tA + (MARK.fwA - tA) * 0.45, tB: MARK.fwB, tT0: MARK.fwB - 1.0 / SPEED, tT1: MARK.fwB - 0.4 / SPEED };
  })() : null;
  const locate = (t, out, now, jit = 0) => {
    out.cw = 0;
    if (now != null) {
      if (FEEDCELL && t >= FEEDCELL.tA && t <= FEEDCELL.tB) {
        const F = FEEDCELL;
        const sig = (t - F.t0) * SPEED; // 전세척 벨트 시작 기준 거리(피더 위에서는 음수)
        const ph = (now * SPEED) % STEP_GAP;
        const k = Math.floor((sig - ph) / STEP_GAP);
        const sc = ph + k * STEP_GAP + 0.13 + jit;
        const w = Math.min(ramp(t, F.tA, F.tA2), 1 - ramp(t, F.tT0, F.tT1));
        const show = rawLocate(t + ((sc - sig) / SPEED) * w, out, now);
        out.cw = w;
        return show;
      }
      const C = CELLS.find((c) => t >= c.t0 && t <= c.t1);
      if (C) return cellAt(C, t, now, out, jit);
    }
    return rawLocate(t, out, now);
  };
  const rawLocate = (t, out, now) => {
    let i = SEG.length - 1;
    for (let k = 0; k < SEG.length; k += 1) { if (t < START[k] + SEG[k].time) { i = k; break; } }
    const s = SEG[i];
    let u = Math.min(1, Math.max(0, (t - START[i]) / s.time));
    const falling = s.b.speed === FALL;
    if (falling) u *= u;
    const x = s.a.x + (s.b.x - s.a.x) * u;
    if (s.b.deck && DECK) { out.set(x, feedY(x) + DECK(x, now ?? t, t) + 0.06, 0); return s.show; }
    const hop = s.b.speed === FEED ? Math.abs(Math.sin(t * 15)) * 0.035 : 0;
    // 진동 피더 판 위로 떨어질 때 — 떨어지는 끝을 그 순간 판 높이(계단 · 흔들림)에 맞춘다(판 속으로 빠졌다 튀어 오르지 않게)
    const land = falling && DECK && SEG[i + 1]?.b.deck ? DECK(s.b.x, now ?? t, START[i] + s.time) * u : 0;
    out.set(x, s.a.y + (s.b.y - s.a.y) * u + hop + land, falling && s.show ? 1 : 0);
    return s.show;
  };

  // 색 바뀜 비율(0~1) — 오르고 · 머물고 · 내리는 구간
  const tints = (t) => {
    const heat = t < MARK.qIn ? 0
      : t < MARK.qOut ? ramp(t, MARK.qIn, MARK.qOut)
        : t < MARK.oilIn ? 1 : 1 - ramp(t, MARK.oilIn, MARK.oilIn + (MARK.oilOut - MARK.oilIn) * 0.45);
    const film = t < MARK.oilIn ? 0 : t < MARK.mwIn ? 0.55 : 0.55 * (1 - ramp(t, MARK.mwIn, MARK.mwIn + (MARK.mwOut - MARK.mwIn) * 0.5));
    const warm = t < MARK.tIn ? 0
      : t < MARK.tOut ? 0.7 * ramp(t, MARK.tIn, MARK.tOut)
        : t < MARK.rsIn ? 0.7 : 0.7 * (1 - ramp(t, MARK.rsIn, MARK.rsIn + (MARK.rsOut - MARK.rsIn) * 0.6));
    return { heat, film, warm };
  };

  /** 덩어리가 기름에 빠지는 자리(X) */
  const OIL_DROP_X = opts.dropX ?? oil.x0 + 0.8;
  return { CHUNKS, pathTime, locate, tints, oilDrops, OIL_DROP_X };
}

const ramp = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));

// MBF3호기 경로(기본)
const FLOW3 = makeFlow(EQ, CHUTES);
export const OIL_DROP_X = FLOW3.OIL_DROP_X;
export const oilDrops = FLOW3.oilDrops;

const BASE = new THREE.Color('#b3bcc6');
const HOT = new THREE.Color('#ff6a2a');
const OILY = new THREE.Color('#6b4a1f');
const WARM = new THREE.Color('#f0a33a');
const EMIT = new THREE.Color('#ff4a10');

/** 흐르는 LOT — 덩어리(볼트 · 너트 뭉치)마다 재질 하나(색이 따로 바뀌므로). 움직임 줄이기 설정이면 그리지 않는다 */
export default function ProductFlow({ running, flow = FLOW3 }) {
  const refs = useRef([]);
  const reduce = useMemo(reduceMotion, []);
  const { CHUNKS, pathTime, locate, tints } = flow;
  const chunks = useMemo(() => CHUNKS.map((c, n) => ({
    ...c,
    key: n,
    mat: new THREE.MeshStandardMaterial({ color: BASE.clone(), metalness: 0.6, roughness: 0.4, emissive: EMIT.clone(), emissiveIntensity: 0 }),
  })), [CHUNKS]);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }, d) => {
    const now = clock.elapsedTime;
    chunks.forEach((c, n) => {
      const m = refs.current[n];
      if (!m) return;
      const t = pathTime(now, c.offset);
      const show = locate(t, tmp, now, ((n * 37) % 5 - 2) * 0.012);
      m.visible = show;
      // 날개판 칸 안: 폭 방향으로 펼쳐 놓는다(덩어리마다 앞 · 가운데 · 뒤 자리) — 모양 · 색은 그대로
      const cw = tmp.cw || 0;
      // 한 칸에는 줄 안 이웃 덩어리(j, j+1)가 함께 담긴다 — 짝 · 홀로 앞 · 뒤 자리를 갈라 겹치지 않게
      m.position.set(tmp.x, tmp.y, c.z + ((c.j % 2 ? 0.24 : -0.24) + c.z * 0.4 - c.z) * cw);
      // 떨어질 때만 굴러 돈다(덩어리마다 방향 · 빠르기 조금씩 다르게) — 벨트 위에선 그 자세 그대로
      if (tmp.z) { m.rotation.x += d * (5 + (n % 3)); m.rotation.z += d * (2.5 + (n % 2) * 2); } else {
        // 내려앉으면 굴러 기운 자세를 빠르게 바로 눕힌다 — 기운 채로 벨트 · 옆판 밖으로 삐져나오지 않게
        const k = Math.min(1, d * 8);
        const flat = (a) => { const w = ((a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return w * (1 - k); };
        if (m.rotation.x || m.rotation.z) { m.rotation.x = flat(m.rotation.x); m.rotation.z = flat(m.rotation.z); }
      }
      const { heat, film, warm } = tints(t);
      c.mat.color.copy(BASE).lerp(OILY, film).lerp(WARM, warm).lerp(HOT, heat * 0.85);
      c.mat.emissiveIntensity = heat * 0.9;
    });
  });
  if (!running || reduce) return null;
  return (
    <group>
      {chunks.map((c, n) => (
        <group key={c.key} ref={(el) => { refs.current[n] = el; }}>
          <group rotation={[0, n * 1.3, 0]}>
            <mesh geometry={PILE_GEO} material={c.mat} />
            <mesh geometry={PILE_HOLE_GEO} material={MAT.dark} />
          </group>
        </group>
      ))}
    </group>
  );
}
