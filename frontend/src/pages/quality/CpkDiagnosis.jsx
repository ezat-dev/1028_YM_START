import { TARGET, fmt } from './capability';
import { expectedPpm } from './capabilityInsights';

/*
 * CPK 자동 진단 — 지금 숫자만으로 "얼마나 모자라고, 왜 모자라고, 무엇을 얼마나 바꾸면 되는지"를 문장으로.
 *   결론 → 모자란 까닭 → 기준까지 필요한 것(평균 이동 · 흩어짐 줄이기) → 관리도 신호 → 확인할 것
 * 계산식: CPU = (USL − X̄̄)/3σ, CPL = (X̄̄ − LSL)/3σ, σ = R̄/d₂(부분군 내).
 */

function longestRun(arr, center) {
  let best = { n: 0, side: 0, end: -1 };
  let cur = { n: 0, side: 0 };
  arr.forEach((v, i) => {
    const side = v > center ? 1 : v < center ? -1 : 0;
    if (side !== 0 && side === cur.side) cur.n += 1;
    else cur = { n: side ? 1 : 0, side };
    if (cur.n > best.n) best = { n: cur.n, side: cur.side, end: i };
  });
  return best;
}
function trendRun(arr) {
  // 끝에서부터 연속으로 오르거나 내린 개수
  let up = 0;
  let down = 0;
  for (let i = arr.length - 1; i > 0; i -= 1) {
    if (arr[i] > arr[i - 1] && down === 0) up += 1;
    else if (arr[i] < arr[i - 1] && up === 0) down += 1;
    else break;
  }
  return up ? { dir: '오름', n: up + 1 } : down ? { dir: '내림', n: down + 1 } : { dir: '', n: 0 };
}

export default function CpkDiagnosis({ cap, kind = 'cpk' }) {
  // CPK는 부분군 내 σ, PPK는 전체 σ — 같은 문장 틀에 지수 · σ만 바꿔 쓴다
  const isP = kind === 'ppk';
  const T = TARGET[kind];
  const K = isP ? 'PPK' : 'CPK';
  const KP = isP ? 'Pp' : 'Cp';
  const idx = isP
    ? { k: cap.ppk, u: cap.ppu, l: cap.ppl, p: cap.pp }
    : { k: cap.cpk, u: cap.cpu, l: cap.cpl, p: cap.cp };
  const s = cap.spec ?? {};
  const d = s.decimals ?? 1;
  const unit = s.unit ?? '';
  const u = unit ? ` ${unit}` : '';
  const sigma = isP ? cap.sigmaOverall : cap.sigmaWithin;
  const sigName = isP ? 'σ전체' : 'σ';
  const mean = cap.mean;
  const lsl = s.lsl;
  const usl = s.usl;
  const cpk = idx.k;
  const f = (v, k = d + 1) => (Number.isFinite(v) ? Number(v).toFixed(k) : '-');

  const lines = { head: '', why: [], need: [], signal: [], check: [] };

  if (cpk == null || !sigma) {
    lines.head = `${K}를 계산할 수 없습니다.`;
    lines.why.push('규격(하한 · 상한)이나 부분군이 모자라 흩어짐(σ)을 구하지 못했습니다.');
  } else {
    const gap = T - cpk;
    lines.head = cpk >= T
      ? `${K} ${fmt(cpk)} — 기준 ${T}을(를) ${fmt(cpk - T)} 넘어 충족합니다.`
      : `${K} ${fmt(cpk)} — 기준 ${T}에 ${fmt(gap)} 모자랍니다${cpk < 1 ? '(1.00 미만: 불량이 나올 수 있는 공정)' : ''}.`;

    // 어느 쪽이 CPK를 정하나
    const limitSide = idx.l != null && (idx.u == null || idx.l <= idx.u) ? 'lower' : 'upper';
    const dist = limitSide === 'lower' ? mean - lsl : usl - mean;
    if (Number.isFinite(dist)) {
      lines.why.push(limitSide === 'lower'
        ? `평균 ${f(mean)}${u}이 하한 ${lsl}에서 ${f(dist)}${u} 떨어져 있는데, 이는 ${sigName}(${f(sigma, d + 2)})의 ${f(dist / sigma, 2)}배로 기준에 필요한 ${f(3 * T, 2)}배보다 ${dist / sigma >= 3 * T ? '넉넉합니다' : '짧습니다'}.`
        : `평균 ${f(mean)}${u}이 상한 ${usl}까지 ${f(dist)}${u} 남아 있는데, 이는 ${sigName}(${f(sigma, d + 2)})의 ${f(dist / sigma, 2)}배로 기준에 필요한 ${f(3 * T, 2)}배보다 ${dist / sigma >= 3 * T ? '넉넉합니다' : '짧습니다'}.`);
    }
    if (lsl != null && usl != null && idx.p != null) {
      if (idx.p - cpk >= 0.15) lines.why.push(`${KP} ${fmt(idx.p)}에 비해 ${K}가 낮습니다 — 흩어짐보다 평균이 ${limitSide === 'lower' ? '하한' : '상한'} 쪽으로 치우친 것이 주된 원인입니다.`);
      else if (idx.p < T) lines.why.push(`${KP} ${fmt(idx.p)}도 기준보다 낮습니다 — 평균을 가운데로 옮겨도 모자라며, 흩어짐 자체를 줄여야 합니다.`);
    } else {
      lines.why.push(`한쪽 규격(${lsl != null ? '하한' : '상한'})만 있어 평균 위치와 흩어짐 두 가지로만 정해집니다.`);
    }

    // 기준까지 필요한 것
    if (cpk < T && Number.isFinite(dist)) {
      const needDist = 3 * T * sigma;
      const shift = needDist - dist;
      if (limitSide === 'lower') lines.need.push(`평균을 ${f(shift)}${u} 올리면(→ ${f(mean + shift)}${u}) 기준을 넘습니다.`);
      else lines.need.push(`평균을 ${f(shift)}${u} 내리면(→ ${f(mean - shift)}${u}) 기준을 넘습니다.`);
      if (lsl != null && usl != null && limitSide === 'lower' && mean + shift > usl - needDist) lines.need.push('다만 그만큼 올리면 상한 쪽 여유가 모자라게 되어, 흩어짐도 함께 줄여야 합니다.');
      if (lsl != null && usl != null && limitSide === 'upper' && mean - shift < lsl + needDist) lines.need.push('다만 그만큼 내리면 하한 쪽 여유가 모자라게 되어, 흩어짐도 함께 줄여야 합니다.');
      const needSigma = dist / (3 * T);
      if (needSigma > 0) lines.need.push(isP
        ? `또는 전체 흩어짐(σ전체)을 ${f(sigma, d + 2)} → ${f(needSigma, d + 2)}${u}로 ${Math.round((1 - needSigma / sigma) * 100)}% 줄이면 평균 그대로도 기준을 넘습니다 — LOT · 날짜 사이 차이를 줄이는 것이 먼저입니다.`
        : `또는 흩어짐(σ)을 ${f(sigma, d + 2)} → ${f(needSigma, d + 2)}${u}로 ${Math.round((1 - needSigma / sigma) * 100)}% 줄이면 평균 그대로도 기준을 넘습니다(세트 안 범위 R̄ 기준 ${f(cap.rangeBar)} → 약 ${f(cap.rangeBar * (needSigma / sigma))}${u}).`);
    } else if (cpk >= T && Number.isFinite(dist)) {
      const room = dist - 3 * T * sigma;
      lines.need.push(`평균이 ${limitSide === 'lower' ? '내려가도' : '올라가도'} ${f(room)}${u}까지는 기준을 지킵니다.`);
    }

    // 예상 불량
    const ppm = expectedPpm(mean, sigma, lsl, usl);
    if (ppm) lines.need.push(`지금 상태가 이어지면 규격 밖이 약 ${ppm.total < 0.1 ? '0.1 미만' : Math.round(ppm.total).toLocaleString('ko-KR')} ppm(백만 개당) 나올 것으로 봅니다. 실제 규격 밖은 ${cap.outOfSpec} / ${cap.totalCount}개입니다.`);
  }

  // 관리도 신호
  const means = cap.subgroups.map((g) => g.mean);
  const ranges = cap.subgroups.map((g) => g.range);
  const outX = means.filter((m) => m > cap.uclX || m < cap.lclX).length;
  const outR = ranges.filter((r) => r > cap.uclR).length;
  if (isP) { /* PPK — 관리 한계 판정은 CPK 화면에서 */ } else if (outX || outR) lines.signal.push(`관리 한계를 벗어난 세트가 있습니다 — X̄ ${outX}개 · R ${outR}개. 그 세트의 LOT · 시간대 조건을 먼저 확인하세요.`);
  else lines.signal.push('X̄ · R 모두 관리 한계 안에 있습니다(관리 상태 안정).');
  if (isP && cap.cpk != null && cpk != null) lines.signal.push(`같은 데이터의 CPK는 ${fmt(cap.cpk)}입니다${cap.cpk - cpk >= 0.15 ? ' — PPK가 많이 낮아 LOT · 날짜 사이 차이가 성적을 깎고 있습니다' : ' — 단기 · 장기 차이가 크지 않습니다'}.`);
  const run = longestRun(means, mean);
  if (run.n >= 7) lines.signal.push(`세트 평균이 ${run.n}개 연속으로 중심선 ${run.side > 0 ? '위' : '아래'}에 있습니다(${run.end - run.n + 2}~${run.end + 1}번) — 공정 평균이 옮겨 갔다는 신호입니다.`);
  const tr = trendRun(means);
  if (tr.n >= 6) lines.signal.push(`최근 ${tr.n}개 세트가 연속으로 ${tr.dir}세입니다 — 설비 · 조건이 서서히 바뀌고 있을 수 있습니다.`);
  const recent = cap.subgroups.slice(-5);
  if (recent.length >= 3 && sigma) {
    const rm = recent.reduce((a, g) => a + g.mean, 0) / recent.length;
    const z = (rm - mean) / sigma;
    if (Math.abs(z) >= 0.5) lines.signal.push(`최근 5세트 평균 ${f(rm)}${u}이 전체보다 ${f(Math.abs(rm - mean))}${u} ${rm > mean ? '높습니다' : '낮습니다'}.`);
  }
  const ratio = cap.sigmaWithin ? cap.sigmaOverall / cap.sigmaWithin : null;
  if (ratio && ratio >= 1.2) lines.signal.push(`전체 흩어짐이 세트 안 흩어짐의 ${f(ratio, 2)}배입니다 — LOT · 날짜 사이 차이가 커서 PPK(${fmt(cap.ppk)})가 낮아집니다.`);
  else if (isP && ratio) lines.signal.push(`전체 흩어짐 ÷ 세트 안 흩어짐 = ${f(ratio, 2)} — 1에 가까워 LOT · 날짜 사이 차이는 크지 않습니다.`);
  if (isP && !lines.signal.length) lines.signal.push('세트 평균 흐름에 두드러진 신호가 없습니다.');

  // 확인할 것
  if (isP && cap.totalCount < 100) lines.check.push(`측정값이 ${cap.totalCount}개로 100개보다 적어 PPK가 흔들릴 수 있습니다. 측정을 더 모은 뒤 다시 보세요.`);
  if (!isP && cap.subgroupCount < (cap.minSubgroups ?? 25)) lines.check.push(`부분군이 ${cap.subgroupCount}개로 ${cap.minSubgroups ?? 25}개보다 적어 판단이 흔들릴 수 있습니다. 측정을 더 모은 뒤 다시 보세요.`);
  if (cpk != null && cpk < T) {
    const limitSide2 = idx.l != null && (idx.u == null || idx.l <= idx.u) ? 'lower' : 'upper';
    lines.check.push(limitSide2 === 'lower'
      ? '경도가 낮게 나오는 쪽 — 소입 온도 · 유지 시간, 냉각(유온 · 교반), 탄소 농도(CP)를 확인하세요.'
      : '경도가 높게 나오는 쪽 — 소려(뜨임) 온도 · 시간이 모자라지 않은지 확인하세요.');
    lines.check.push(isP
      ? '평균이 다른 LOT · 날짜가 섞여 있으면 그 날의 조건(패턴 · 장입량 · 설비)을 비교해 보세요.'
      : '세트 안 범위(R)가 큰 세트는 장입 위치 · 장입량 차이를 의심해 볼 수 있습니다.');
  }
  if (!lines.check.length) lines.check.push('지금 조건을 유지하고, 관리 한계 밖 신호가 생기면 그 세트부터 보세요.');

  const Sec = ({ title, items }) => (items.length ? (
    <div className="cap-dg-sec">
      <h5>{title}</h5>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  ) : null);

  return (
    <section className="mes-card cap-dg" aria-label="자동 진단">
      <header className="cap-dg-head">
        <h4>자동 진단</h4>
        <span>지금 숫자로 계산한 설명</span>
      </header>
      <div className="cap-dg-body">
        <p className="cap-dg-lead">{lines.head}</p>
        <Sec title="모자란 까닭" items={lines.why} />
        <Sec title={cpk != null && cpk >= T ? '여유' : '기준까지 필요한 것'} items={lines.need} />
        <Sec title="관리도 신호" items={lines.signal} />
        <Sec title="확인할 것" items={lines.check} />
      </div>
    </section>
  );
}
