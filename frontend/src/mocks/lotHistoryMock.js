// LOT 이력 목업 — 배출된 LOT 하나가 로를 지나온 과정(구간 통과 시점 · 온도 추이 · 알람)과 조건 · 경도 결과를 만든다.
// 실서버에서는 MES가 C# 트래킹 이력(구간 통과 시점)과 ez_scada 온도 이력(투입 ~ 배출 시간대)을 묶어 돌려줄 값이다.
// 트래킹은 칸이 한 칸씩 밀리는 시점만 알 수 있어 구간마다 '통과 시점' 하나만 남긴다(들어옴 · 나감 신호 없음).
//
// 반환 형식(실서버와 맞출 계약):
// {
//   stages: [{ key, kind, zone, name, at, none?, sp, avg, min, max, tol, judge: 'ok' | 'out' | null }],
//   trend:  { times: [ms...], chans: [{ key, name, group: 'q' | 't' | 'aux', sp, vals: [℃...] }] },  // 투입 ~ 배출 온도 추이
//   alarms: [{ at, clearedAt, text }],                    // 목업 알람(알람 중 통과한 LOT) — 실제 알람 이력은 화면이 따로 조회
//   cond:   [{ key, name, unit, sp, act, dec }],
//   hardness: { state: 'done' | 'need' | 'sample', spec: { lsl, usl, unit }, values?, avg?, ok? },
//   stdMs,
// }

import { STAGES, SLOT_COUNT } from '../constants/furnaceLayout';
import { zonesOf } from '../constants/furnaceZones';
import { seededRandom } from './furnaceMock';
import { tempAt } from '../pages/monitoring/mbf1/mbf1Data';

// 소입 · 소려 존 밖 구간의 예시 설정 온도(통합모니터링 예시 채널과 같은 값). 장입 칸은 온도 신호가 없다
const AUX_SP = { fwash: 60, oil: 80, wash: 60, out: 40 };
const AUX_NAME = { fwash: '전세척', oil: '유조', wash: '중간세척', out: '방청' };
// 관리 폭(설정 ± 이 값을 넘으면 이탈)
const TOL = { q: 10, t: 8, fwash: 10, oil: 10, wash: 10, out: 10 };
// 경도 규격(예시 — 기준정보 > 경도 규격과 연결 전)
const HARD_SPEC = { lsl: 653, usl: 746, unit: 'HV' };
const POINTS = 140; // 추이 점 개수
const DEMO_MSGS = ['Fool Proof 시작', 'Fool Proof 종료', '유조 교반기 과부하', '소려로 FAN 인버터 이상', '중간세척 액면 저하', '장입 컨베이어 지연'];

const r1 = (v) => Math.round(v * 10) / 10;

export function buildLotHistory({ lot, code, pattern, pitchSec, alarm }) {
  const rnd = seededRandom(`${code}-${lot.lotNo}`);
  const zc = zonesOf(code);
  const per = (lot.outAt - lot.enterAt) / SLOT_COUNT; // 한 칸 머문 시간(이송 주기)
  const alarmKey = lot.alarmPass ? (alarm?.zone ?? 'q2') : null;
  const alarmStage = alarmKey ? STAGES.find((s) => s.key === alarmKey) : null;
  const alarmFrom = alarmStage ? lot.enterAt + (alarmStage.firstSlot - 2.4) * per : null;
  const alarmTo = alarmStage ? lot.enterAt + (alarmStage.lastSlot + 2.6) * per : null;

  // ── 채널(온도 신호) — 그 호기에 있는 존과 유조 · 세정 ──
  const chanDefs = [];
  STAGES.forEach((s, i) => {
    if (s.kind === 'q' && s.zone <= zc.quench) chanDefs.push({ key: s.key, name: `소입 ${s.zone}존`, group: 'q', sp: pattern?.q?.[s.zone - 1] ?? 850, tol: TOL.q, seed: s.zone });
    else if (s.kind === 't' && s.zone <= zc.temper) chanDefs.push({ key: s.key, name: `소려 ${s.zone}존`, group: 't', sp: pattern?.t?.[s.zone - 1] ?? 170, tol: TOL.t, seed: 10 + s.zone });
    else if (AUX_SP[s.kind] != null) chanDefs.push({ key: s.key, name: AUX_NAME[s.kind], group: 'aux', sp: AUX_SP[s.kind], tol: TOL[s.kind], seed: 20 + i });
  });

  // 알람 존 — 알람 구간 동안 설정보다 높게 올라갔다 내려오는 모양
  const bump = (t) => {
    if (alarmFrom == null || t < alarmFrom || t > alarmTo) return 0;
    const x = (t - alarmFrom) / (alarmTo - alarmFrom);
    return Math.sin(Math.PI * x) * (TOL.q + 6);
  };
  const times = Array.from({ length: POINTS + 1 }, (_, i) => Math.round(lot.enterAt + ((lot.outAt - lot.enterAt) * i) / POINTS));
  const chans = chanDefs.map((c) => ({
    ...c,
    vals: times.map((t) => r1(tempAt(c.sp, c.seed, t) + (c.key === alarmKey ? bump(t) : 0))),
  }));
  const chanOf = new Map(chans.map((c) => [c.key, c]));

  // ── 구간 — 통과 시점(그 칸으로 밀려 들어온 시각)과 그 칸에 있는 동안의 온도 ──
  const stages = STAGES.map((s) => {
    const at = lot.enterAt + s.firstSlot * per;
    const base = { key: s.key, kind: s.kind, zone: s.zone, name: s.name, at };
    const exists = s.kind === 'q' ? s.zone <= zc.quench : s.kind === 't' ? s.zone <= zc.temper : true;
    if (!exists) return { ...base, none: true };
    const c = chanOf.get(s.key);
    if (!c) return { ...base, sp: null, judge: null };
    const until = lot.enterAt + (s.lastSlot + 1) * per;
    const v = c.vals.filter((_, i) => times[i] >= at && times[i] <= until);
    const avg = v.reduce((a, b) => a + b, 0) / (v.length || 1);
    const min = Math.min(...v);
    const max = Math.max(...v);
    const judge = max > c.sp + c.tol || min < c.sp - c.tol ? 'out' : 'ok';
    return { ...base, sp: c.sp, tol: c.tol, avg: r1(avg), min: r1(min), max: r1(max), judge };
  });

  const alarms = alarmStage ? [{ at: alarmFrom, clearedAt: alarmTo, text: alarm?.message ?? `${alarmStage.name} 온도 상한 초과`, mock: true }] : [];
  // 예시 알람 — PLC 연동 전 화면 확인용(실데이터와 같은 모양, 0~2건)
  const span = lot.outAt - lot.enterAt;
  const extra = Math.floor(rnd() * 3);
  for (let k = 0; k < extra; k += 1) {
    const at = Math.round(lot.enterAt + span * (0.05 + rnd() * 0.85));
    alarms.push({ at, clearedAt: at + Math.round(5000 + rnd() * 150000), text: DEMO_MSGS[Math.floor(rnd() * DEMO_MSGS.length)], mock: true });
  }

  const cpAct = pattern?.cp != null ? Math.round((pattern.cp + (rnd() - 0.5) * 0.04) * 100) / 100 : null;
  const cond = [
    { key: 'cp', name: 'CP(탄소 농도)', unit: '%', sp: pattern?.cp ?? null, act: cpAct, dec: 2 },
    { key: 'qs', name: '소입로 속도', unit: pattern?.unit ?? 'Hz', sp: pattern?.qs ?? null, act: pattern?.qs != null ? r1(pattern.qs + (rnd() - 0.5) * 0.4) : null, dec: 1 },
    { key: 'ts', name: '소려로 속도', unit: pattern?.unit ?? 'Hz', sp: pattern?.ts ?? null, act: pattern?.ts != null ? r1(pattern.ts + (rnd() - 0.5) * 0.4) : null, dec: 1 },
    { key: 'charge', name: '장입 중량', unit: 'kg', sp: pattern?.charge ?? null, act: pattern?.charge != null ? Math.round(pattern.charge * (0.96 + rnd() * 0.06)) : null, dec: 0 },
  ];

  // 경도 — 알람 중 통과한 LOT는 반드시 측정, 나머지는 묶음 대표만(LOT 번호 끝자리 기준 예시)
  const seq = Number(lot.lotNo.slice(-3)) || 0;
  let hardness;
  if (lot.alarmPass) hardness = { state: 'need', spec: HARD_SPEC };
  else if (seq % 4 === 0) {
    const values = Array.from({ length: 5 }, () => Math.round(690 + (rnd() - 0.5) * 36));
    const avg = r1(values.reduce((a, b) => a + b, 0) / values.length);
    hardness = { state: 'done', spec: HARD_SPEC, values, avg, ok: values.every((x) => x >= HARD_SPEC.lsl && x <= HARD_SPEC.usl) };
  } else hardness = { state: 'sample', spec: HARD_SPEC };

  return { stages, trend: { times, chans }, alarms, cond, hardness, stdMs: pitchSec ? pitchSec * 1000 * SLOT_COUNT : null };
}
