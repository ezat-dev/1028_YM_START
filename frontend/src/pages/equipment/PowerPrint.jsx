import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, ReferenceLine } from 'recharts';
// 보고서 서식(결재란 · 칸 테두리 표 · A4 인쇄)은 CPK · PPK 보고서와 같은 것을 쓴다
import '../quality/capabilityPrint.css';

/*
 * 설비관리 > 전력량 PDF 출력 — 화면의 조회 기간 그대로 A4 세로 보고서.
 * body 바로 아래에 붙여(차트가 인쇄 폭으로 그려지게 화면 밖에 둔다) 인쇄 창을 열고, 닫히면 onDone으로 뗀다.
 */

const pad = (n) => String(n).padStart(2, '0');
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const stamp = (ms) => { const d = new Date(ms); return `${ymd(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const pct = (v) => (v == null ? '-' : `${(v * 100).toFixed(1)}%`);
const delta = (cur, prev) => {
  if (!prev) return '-';
  const d = ((cur - prev) / prev) * 100;
  return Math.abs(d) < 0.05 ? '변동 없음' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}%`;
};
const W = 700; // 차트 폭(px) — 186mm 칸 안

export default function PowerPrint({ view, meters, at, colors, fmtEnergy, pfTarget, pfWarn, mock, writer, onDone }) {
  const w = view.window;
  const period = `${ymd(w.from)} ~ ${ymd(Math.max(w.from, w.to - 1))}`;
  const prevPeriod = `${ymd(w.prevFrom)} ~ ${ymd(Math.max(w.prevFrom, w.prevTo - 1))}`;
  const codes = view.equips.map((e) => e.code);

  useEffect(() => {
    const t = setTimeout(() => {
      const old = document.title;
      document.title = `전력사용량_${period.replace(/\s/g, '')}`;
      window.print();
      document.title = old;
      onDone();
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 여러 날이면 하루 합계 막대(시간 막대 수백 개는 종이에서 읽을 수 없다), 하루면 시간별
  const bars = (() => {
    if (!view.multiDay) return view.buckets.map((b) => ({ label: b.label, ...Object.fromEntries(codes.map((c) => [c, b[`wh_${c}`] || 0])) }));
    const m = new Map();
    view.buckets.forEach((b) => {
      const d = new Date(b.ts);
      const k = `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
      const row = m.get(k) ?? { label: k, ...Object.fromEntries(codes.map((c) => [c, 0])) };
      codes.forEach((c) => { row[c] += b[`wh_${c}`] || 0; });
      m.set(k, row);
    });
    return [...m.values()];
  })();
  const pfRows = view.buckets.map((b) => ({ label: b.label, pf: b.pf }));
  const pfVals = pfRows.map((r) => r.pf).filter((v) => v != null);
  const pfLo = Math.max(60, Math.floor(Math.min(pfWarn * 100, ...pfVals) - 2));
  const pfHi = Math.min(100, Math.ceil(Math.max(pfTarget * 100, ...pfVals) + 2));
  const peakText = view.peak ? `${view.peak.label} · ${fmtEnergy(view.peak.wh)} kWh` : '-';
  const axisTick = { fontSize: 10, fill: '#4d5966' };

  return createPortal(
    <div className="cpp-root">
      <article className="cpp-doc">
        <header className="cpp-top">
          <div className="cpp-title">
            <h1>전력 사용량 보고서</h1>
            <p>설비 {codes.length}대 · {period}</p>
          </div>
          <table className="cpp-sign" aria-label="결재">
            <tbody>
              <tr><th rowSpan={2} className="cpp-sign-side">결<br />재</th><th>담당</th><th>검토</th><th>승인</th></tr>
              <tr><td /><td /><td /></tr>
            </tbody>
          </table>
        </header>

        <table className="cpp-t cpp-info">
          <colgroup><col style={{ width: '14%' }} /><col style={{ width: '36%' }} /><col style={{ width: '14%' }} /><col /></colgroup>
          <tbody>
            <tr><th>조회 기간</th><td>{period}</td><th>비교 기간</th><td>{w.prevLabel} ({prevPeriod})</td></tr>
            <tr><th>대상</th><td>{codes.join(', ')}</td><th>계량기</th><td>KDX300 전력량계</td></tr>
            <tr><th>작성자</th><td>{writer || '-'}</td><th>작성 일시</th><td>{stamp(at)}</td></tr>
            {mock && <tr><th>비고</th><td colSpan={3}>DB 연동 전 예시 데이터</td></tr>}
          </tbody>
        </table>

        <section className="cpp-sec">
          <h2>1. 요약</h2>
          <table className="cpp-t">
            <colgroup><col style={{ width: '18%' }} /><col /><col /><col /></colgroup>
            <thead><tr><th>항목</th><th>이번 기간</th><th>{w.prevLabel}</th><th>증감</th></tr></thead>
            <tbody>
              <tr><th>유효 전력량</th><td className="is-r">{fmtEnergy(view.totalKwh)} kWh</td><td className="is-r">{fmtEnergy(view.prevKwh)} kWh</td><td className="is-r">{delta(view.totalKwh, view.prevKwh)}</td></tr>
              <tr><th>무효 전력량</th><td className="is-r">{fmtEnergy(view.totalKvarh)} kvarh</td><td className="is-r">{fmtEnergy(view.prevKvarh)} kvarh</td><td className="is-r">{delta(view.totalKvarh, view.prevKvarh)}</td></tr>
              <tr><th>역률</th><td className="is-r">{pct(view.pf)}</td><td className="is-r">{pct(view.prevPf)}</td><td className="is-r">{view.pf != null && view.prevPf != null ? `${view.pf >= view.prevPf ? '+' : '−'}${Math.abs((view.pf - view.prevPf) * 100).toFixed(1)}%p` : '-'}</td></tr>
              <tr><th>최대 사용</th><td colSpan={3}>{peakText}</td></tr>
              <tr><th>현재 부하</th><td colSpan={3}>{fmtEnergy(view.loadKw)} kW (직전 한 시간 기준)</td></tr>
            </tbody>
          </table>
        </section>

        <section className="cpp-sec cpp-charts">
          <h2>2. 사용량 · 역률 추이</h2>
          <figure className="cpp-chart">
            <figcaption>{view.multiDay ? '일별' : '시간별'} 유효 전력량 (kWh, 설비별 쌓기)</figcaption>
            <div className="pwp-legend">
              {codes.map((c) => <span key={c}><i style={{ background: colors[c] }} />{c}</span>)}
            </div>
            <BarChart width={W} height={210} data={bars} margin={{ top: 6, right: 14, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="#e3e7eb" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#9aa3ad' }} tick={axisTick} interval="preserveStartEnd" minTickGap={8} />
              <YAxis tickLine={false} axisLine={false} tick={axisTick} width={46} tickFormatter={(v) => fmtEnergy(v)} />
              {codes.map((c) => <Bar key={c} dataKey={c} stackId="a" fill={colors[c]} isAnimationActive={false} />)}
            </BarChart>
          </figure>
          <figure className="cpp-chart">
            <figcaption>역률 (%, 목표 {pfTarget * 100}% · 주의 {pfWarn * 100}% 미만)</figcaption>
            <LineChart width={W} height={150} data={pfRows} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="#e3e7eb" />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#9aa3ad' }} tick={axisTick} interval="preserveStartEnd" minTickGap={10} />
              <YAxis domain={[pfLo, pfHi]} allowDecimals={false} tickLine={false} axisLine={false} tick={axisTick} width={46} tickFormatter={(v) => `${v}%`} />
              <ReferenceLine y={pfTarget * 100} stroke="#7d8793" strokeDasharray="4 4" />
              <ReferenceLine y={pfWarn * 100} stroke="#1d2530" strokeDasharray="2 4" />
              <Line type="monotone" dataKey="pf" stroke="#1d2530" strokeWidth={1.6} dot={false} isAnimationActive={false} connectNulls />
            </LineChart>
          </figure>
        </section>

        <section className="cpp-sec cpp-keep">
          <h2>3. 설비별 사용량</h2>
          <table className="cpp-t">
            <thead>
              <tr><th>설비</th><th>유효 kWh</th><th>무효 kvarh</th><th>비중</th><th>역률</th><th>{w.prevLabel} kWh</th><th>증감</th></tr>
            </thead>
            <tbody>
              {view.equips.map((e) => (
                <tr key={e.code}>
                  <th>{e.code}</th>
                  <td className="is-r">{fmtEnergy(e.kwh)}</td>
                  <td className="is-r">{fmtEnergy(e.kvarh)}</td>
                  <td className="is-r">{view.totalKwh > 0 ? `${((e.kwh / view.totalKwh) * 100).toFixed(1)}%` : '-'}</td>
                  <td className="is-r">{pct(e.pf)}</td>
                  <td className="is-r">{fmtEnergy(e.prevKwh)}</td>
                  <td className="is-r">{delta(e.kwh, e.prevKwh)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="cpp-sec cpp-keep">
          <h2>4. 계량기 현재값 ({stamp(at)} 기준)</h2>
          <table className="cpp-t">
            <thead><tr><th>설비</th><th>계량기</th><th>누적 유효 Wh</th><th>누적 무효 varh</th><th>수신 시각</th></tr></thead>
            <tbody>
              {meters.map((m) => (
                <tr key={m.code}>
                  <th>{m.code}</th>
                  <td>{m.meterId}</td>
                  <td className="is-r">{m.whTotal.toLocaleString()}</td>
                  <td className="is-r">{m.varhTotal.toLocaleString()}</td>
                  <td>{stamp(m.readAt)}{m.status === 'ok' ? '' : ' · 수신 지연'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="cpp-sec cpp-keep">
          <h2>5. 검토 의견</h2>
          <div className="cpp-memo" />
        </section>
      </article>
    </div>,
    document.body,
  );
}
