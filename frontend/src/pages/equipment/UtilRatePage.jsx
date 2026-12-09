import { useCallback, useEffect, useMemo, useState } from 'react';
import Highcharts from 'highcharts/esm/highcharts';
import HighchartsReact from 'highcharts-react-official';
import { usePermission } from '../../hooks/usePermission';
import { FURNACES, STATUS_LABEL } from '../../mocks/furnaceMock';
import { createUtilMock } from '../../mocks/utilRateMock';
import { getUtilDays } from '../../api/equipment/utilRateApi';
import { STATE_LABEL } from '../../constants/equipColors';
import '../../styles/baseList.css';
import './UtilRatePage.css';

/*
 * 설비관리 > 설비가동률분석 — 설비 6대의 가동/계획정지/고장정지/대기 시간으로 가동률을 본다.
 *  - 요약 5칸(한 줄), 설비별 가동 현황표(가동률·시간 구성 막대), 비가동 사유 TOP, 오늘 가동 타임라인, 가동률 추이
 *  - 화면 톤: 기준정보와 같은 틀. 글씨는 먹색 · 회색만, 색은 막대 · 선(그래프 표시)에만
 *  - 가동률 = 가동 시간 ÷ 지난 시간(오늘은 지금까지)
 * 지금은 목업(USE_MOCK) — DB API가 준비되면 false로 바꾸면 된다(형식은 mocks/utilRateMock.js 주석).
 */
const USE_MOCK = true;
const POLL_MS = 60000;
const TARGET = 0.85;      // 가동률 목표
const MAX_DAYS = 92;      // 날짜 조회 최대 기간
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const STATES = ['run', 'plan', 'fail', 'wait'];

// 이 화면의 상태 색 — 검정 · 남색 계열 한 가족(2026-12-02, '알록달록하지 않게 검은색 남색 계열로').
// 색 대신 진하기로 구분: 고장정지 = 거의 검정, 가동 = 짙은 남색, 계획정지 = 중간 남색, 대기 = 옅은 남회색.
// 쌓인 막대에서 붙는 칸(가동 · 대기 · 계획 · 고장)끼리 진하기가 크게 달라 이웃 칸이 섞이지 않는다.
const STATE_COLORS = { run: '#1f3b63', plan: '#6f88aa', fail: '#0d131c', wait: '#b9c6d6' };
const TARGET_LINE = '#4d5966'; // 목표선 — 글씨와 같은 먹색 계열
// 추이 그래프 설비 선 — 검정 · 남색 3단계 × 실선/점선(설비 순서대로 고정, 걸러도 바뀌지 않음) + 선 끝 설비 이름
const EQUIP_COLORS = ['#0d1726', '#2c4f80', '#7891b3', '#0d1726', '#2c4f80', '#7891b3'];
const EQUIP_DASH = ['Solid', 'Solid', 'Solid', 'ShortDash', 'ShortDash', 'ShortDash'];
const equipIdx = (code) => Math.max(0, FURNACES.findIndex((f) => f.code === code)) % EQUIP_COLORS.length;
const equipGray = (code) => EQUIP_COLORS[equipIdx(code)];
const equipDash = (code) => EQUIP_DASH[equipIdx(code)];

// 빠른 기간 — 누르면 날짜 칸이 그 기간으로 바뀐다. 날짜를 직접 고르면 맞는 버튼이 없으면 아무것도 안 눌린 상태
const RANGES = [
  { key: 'today', label: '오늘', days: 1, prevLabel: '어제' },
  { key: '7d', label: '최근 7일', days: 7, prevLabel: '직전 7일' },
  { key: '30d', label: '최근 30일', days: 30, prevLabel: '직전 30일' },
];

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d; };
const hm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const hms = (ms) => { const d = new Date(ms); return `${hm(ms)}:${pad(d.getSeconds())}`; };
const parseDay = (s) => new Date(`${s}T00:00:00`);
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return d; };
const dayDiff = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);
const md = (s) => `${s.slice(5, 7)}/${s.slice(8, 10)}`;

/** 조회 기간(from ~ to, 포함) → 비교 기간 · 추이 기간 · 글씨 */
function makeRange(from, to) {
  const today = ymd(daysAgo(0));
  const days = dayDiff(from, to) + 1;
  const preset = to === today ? RANGES.find((r) => r.days === days) : null;
  const trendDays = Math.max(7, days);
  return {
    key: preset?.key ?? 'custom',
    from,
    to,
    days,
    isToday: to === today,
    label: preset?.label ?? (days === 1 ? to : `${from} ~ ${to}`),
    prevLabel: preset?.prevLabel ?? (days === 1 ? '전날' : `직전 ${days}일`),
    prevFrom: ymd(addDays(from, -days)),
    prevTo: ymd(addDays(from, -1)),
    trendDays,
    trendFrom: ymd(addDays(to, -(trendDays - 1))),
  };
}

/** 분 → '22.6h' (1시간 미만은 '35분') */
function fmtH(min) {
  if (min < 60) return `${Math.round(min)}분`;
  const h = min / 60;
  return h >= 100 ? `${Math.round(h).toLocaleString()}h` : `${h.toFixed(1)}h`;
}
const pct = (v, d = 1) => (v == null ? '-' : `${(v * 100).toFixed(d)}`);

function tone(rate) {
  if (rate == null) return 'none';
  if (rate >= 0.9) return 'good';
  if (rate >= TARGET) return 'ok';
  if (rate >= 0.75) return 'warn';
  return 'bad';
}

/** 설비·기간별 합계 */
function sumRows(rows) {
  const s = { span: 0, run: 0, plan: 0, fail: 0, wait: 0, failCount: 0 };
  rows.forEach((r) => {
    s.span += r.span; s.run += r.run; s.plan += r.plan; s.fail += r.fail; s.wait += r.wait;
    s.failCount += r.stops.filter((x) => x.type === 'fail').length;
  });
  s.rate = s.span > 0 ? s.run / s.span : null;
  s.down = s.plan + s.fail + s.wait;
  return s;
}

export default function UtilRatePage() {
  const permission = usePermission('/equipment/utilRate');
  const [source] = useState(() => (USE_MOCK ? createUtilMock() : { getUtilDays }));
  // 조회 기간 — 기본은 오늘 하루
  const [from, setFrom] = useState(() => ymd(daysAgo(0)));
  const [to, setTo] = useState(() => ymd(daysAgo(0)));
  const [rows, setRows] = useState(null);
  const [loadedAt, setLoadedAt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const range = useMemo(() => makeRange(from, to), [from, to]);
  // 조회 기간 + 직전 비교 기간 + 추이 기간을 한 번에 받는다
  const fetchFrom = range.prevFrom < range.trendFrom ? range.prevFrom : range.trendFrom;

  const load = useCallback(() => {
    setLoading(true);
    return source.getUtilDays({ from: fetchFrom, to })
      .then((list) => { setRows(list); setLoadedAt(Date.now()); setError(false); })
      .catch(() => setError(true))
      .finally(() => setTimeout(() => setLoading(false), 300));
  }, [source, fetchFrom, to]);

  useEffect(() => {
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  const pickPreset = (r) => { setFrom(ymd(daysAgo(r.days - 1))); setTo(ymd(daysAgo(0))); };
  // 날짜를 바꾸면 시작 ≤ 끝, 최대 기간 안으로 맞춘다
  const changeFrom = (v) => {
    if (!v) return;
    setFrom(v);
    if (v > to) setTo(v);
    else if (dayDiff(v, to) >= MAX_DAYS) setTo(ymd(addDays(v, MAX_DAYS - 1)));
  };
  const changeTo = (v) => {
    if (!v) return;
    setTo(v);
    if (v < from) setFrom(v);
    else if (dayDiff(from, v) >= MAX_DAYS) setFrom(ymd(addDays(v, -(MAX_DAYS - 1))));
  };
  const todayStr = ymd(daysAgo(0));
  const view = useMemo(() => (rows ? buildView(rows, range) : null), [rows, range]);

  if (!permission.loading && !permission.canRead) {
    return (
      <div className="mes-page bl-page ut-page">
        <div className="ut-empty">이 화면을 볼 권한이 없습니다.</div>
      </div>
    );
  }

  return (
    <div className="mes-page bl-page ut-page mes-page-fill">
      {/* 제목 한 줄 — 제목 | 요약 숫자 | 기간 · 갱신 */}
      <header className="bl-top ut-top">
        <h2 className="mes-page-title">설비가동률분석</h2>
        {view ? <KpiRow view={view} range={range} /> : <span className="bl-count">{FURNACES.length}대 · 목표 {TARGET * 100}%</span>}
        <div className="bl-actions">
          <div className="ut-seg" role="tablist" aria-label="조회 기간">
            {RANGES.map((r) => (
              <button key={r.key} type="button" role="tab" aria-selected={range.key === r.key} className={range.key === r.key ? 'is-on' : ''} onClick={() => pickPreset(r)}>
                {r.label}
              </button>
            ))}
          </div>
          <div className="ut-dates">
            <input type="date" className="mes-field-inline" value={from} max={todayStr} onChange={(e) => changeFrom(e.target.value)} aria-label="시작일" />
            <span aria-hidden="true">~</span>
            <input type="date" className="mes-field-inline" value={to} max={todayStr} onChange={(e) => changeTo(e.target.value)} aria-label="종료일" />
          </div>
          <span className="ut-updated" title={USE_MOCK ? 'DB 연동 전 예시 데이터입니다' : undefined}>
            {error ? '조회 실패' : USE_MOCK ? '예시 데이터 · 갱신' : '갱신'} <b>{loadedAt ? hms(loadedAt) : '-'}</b>
          </span>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={load} disabled={loading}>{loading ? '불러오는 중…' : '새로고침'}</button>
        </div>
      </header>

      {!view ? (
        <div className="ut-sheet ut-empty">{error ? '가동 데이터를 불러오지 못했습니다.' : '가동률을 불러오는 중…'}</div>
      ) : (
        <div className="ut-grid">
          <Scoreboard view={view} range={range} />
          <CauseCard view={view} range={range} />
          <Timeline view={view} />
          <TrendChart view={view} />
        </div>
      )}
    </div>
  );
}

/** 받아 둔 일자 데이터 → 화면용 묶음 */
function buildView(rows, range) {
  const { from: curFrom, to: curTo, prevFrom, prevTo, trendDays, trendFrom } = range;

  const inCur = rows.filter((r) => r.date >= curFrom && r.date <= curTo);
  const inPrev = rows.filter((r) => r.date >= prevFrom && r.date <= prevTo);

  const equips = FURNACES.map((f) => {
    const cur = sumRows(inCur.filter((r) => r.code === f.code));
    const prev = sumRows(inPrev.filter((r) => r.code === f.code));
    return { ...f, color: equipGray(f.code), cur, prev };
  });

  const fleet = sumRows(inCur);
  const fleetPrev = sumRows(inPrev);

  // 비가동 사유 — 사유별 시간·횟수
  const causeMap = new Map();
  inCur.forEach((r) => r.stops.forEach((st) => {
    const key = `${st.type}|${st.cause}`;
    const c = causeMap.get(key) ?? { type: st.type, cause: st.cause, min: 0, count: 0, codes: new Set() };
    c.min += (st.end - st.start) / 60000;
    c.count += 1;
    c.codes.add(r.code);
    causeMap.set(key, c);
  }));
  const causes = [...causeMap.values()].sort((a, b) => b.min - a.min);

  // 추이 — 날짜별 설비 가동률
  const trendDates = [];
  for (let i = trendDays - 1; i >= 0; i -= 1) trendDates.push(addDays(curTo, -i));
  const trend = FURNACES.map((f) => ({
    code: f.code,
    color: equipGray(f.code),
    data: trendDates.map((d) => {
      const r = rows.find((x) => x.code === f.code && x.date === ymd(d));
      return [d.getTime(), r && r.span > 0 ? Math.round((r.run / r.span) * 1000) / 10 : null];
    }),
  }));
  const fleetTrend = trendDates.map((d) => {
    const s = sumRows(rows.filter((x) => x.date === ymd(d)));
    return [d.getTime(), s.rate == null ? null : Math.round(s.rate * 1000) / 10];
  });

  return {
    equips,
    fleet,
    fleetPrev,
    causes,
    today: rows.filter((r) => r.date === curTo), // 타임라인은 조회 끝 날짜 하루
    day: curTo,
    isToday: range.isToday,
    trend,
    fleetTrend,
    trendFrom,
    trendTo: curTo,
    trendDays,
  };
}

/** 직전 기간 대비 — 색 없이 +/− 숫자 */
function Delta({ cur, prev }) {
  if (cur == null || prev == null) return <span className="ut-delta">비교 없음</span>;
  const d = (cur - prev) * 100;
  if (Math.abs(d) < 0.05) return <span className="ut-delta">변동 없음</span>;
  return <span className="ut-delta">{d > 0 ? '+' : '−'}{Math.abs(d).toFixed(1)}%p</span>;
}

/** 요약 — 제목 줄 안의 숫자(상자 없음). 자세한 내용은 툴팁 */
function KpiRow({ view, range }) {
  const f = view.fleet;
  const below = view.equips.filter((e) => e.cur.rate == null || e.cur.rate < TARGET);
  const achieved = view.equips.length - below.length;
  return (
    <dl className="bl-count ut-kpi">
      <div title={`${range.prevLabel} 대비`}>
        <dt>평균 가동률</dt>
        <dd><b>{pct(f.rate)}</b>%<Delta cur={f.rate} prev={view.fleetPrev.rate} /></dd>
      </div>
      <div title={below.length ? `목표 ${TARGET * 100}% 미달: ${below.map((e) => e.code).join(' · ')}` : '전 설비 목표 달성'}>
        <dt>목표 달성</dt>
        <dd><b>{achieved}</b>/{view.equips.length}대</dd>
      </div>
      <div title={`가능 ${(f.span / 60).toFixed(1)}h 중`}>
        <dt>가동</dt>
        <dd><b>{(f.run / 60).toFixed(1)}</b>h</dd>
      </div>
      <div title={`계획 ${fmtH(f.plan)} · 고장 ${fmtH(f.fail)} · 대기 ${fmtH(f.wait)}`}>
        <dt>비가동</dt>
        <dd><b>{(f.down / 60).toFixed(1)}</b>h</dd>
      </div>
      <div title={`합계 ${fmtH(f.fail)} · 건당 평균 ${f.failCount ? fmtH(f.fail / f.failCount) : '-'}`}>
        <dt>고장 정지</dt>
        <dd><b>{f.failCount}</b>건</dd>
      </div>
    </dl>
  );
}

/** 상태 범례 — 작은 네모 + 글자 */
function Legend() {
  return (
    <div className="ut-legend">
      {STATES.map((k) => <span key={k}><i style={{ background: STATE_COLORS[k] }} />{STATE_LABEL[k]}</span>)}
    </div>
  );
}

/** 설비별 가동 현황 — 한 줄에 가동률, 시간 구성 막대(목표 눈금), 시간 내역, 7일 추이 */
function Scoreboard({ view, range }) {
  return (
    <section className="ut-sheet ut-card ut-board">
      <header className="ut-card-head">
        <div>
          <h3>설비별 가동 현황</h3>
          <p>{range.label} · 세로 눈금 = 목표 {TARGET * 100}%</p>
        </div>
        <Legend />
      </header>

      <div className="ut-board-head" aria-hidden="true">
        <span>설비</span><span>가동률</span><span>시간 구성</span>
      </div>
      <ul className="ut-board-list">
        {view.equips.map((e) => {
          const c = e.cur;
          const t = tone(c.rate);
          return (
            <li key={e.code} className="ut-board-row">
              <div className="ut-eq">
                <strong>{e.code}</strong>
                <span className={`ut-state is-${e.status}`}>
                  {e.status === 'idle' ? (e.idleReason ?? STATUS_LABEL.idle) : STATUS_LABEL[e.status]}
                </span>
              </div>

              <div className="ut-rate">
                <span className={`ut-rate-v is-${t}`}>{pct(c.rate)}<small>%</small></span>
                <Delta cur={c.rate} prev={e.prev.rate} />
              </div>

              <div className="ut-comp">
                <div className="ut-comp-bar" role="img" aria-label={`${e.code} 가동 ${fmtH(c.run)}, 계획정지 ${fmtH(c.plan)}, 고장정지 ${fmtH(c.fail)}, 대기 ${fmtH(c.wait)}`}>
                  {STATES.map((k) => (c[k] > 0 ? (
                    <i key={k} style={{ width: `${(c[k] / c.span) * 100}%`, background: STATE_COLORS[k] }} title={`${STATE_LABEL[k]} ${fmtH(c[k])}`} />
                  ) : null))}
                  <b style={{ left: `${TARGET * 100}%` }} title={`목표 ${TARGET * 100}%`} />
                </div>
                <div className="ut-comp-text">
                  <span>가동 <b>{fmtH(c.run)}</b></span>
                  {c.plan > 0 && <span>계획 <b>{fmtH(c.plan)}</b></span>}
                  {c.fail > 0 && <span className="is-fail">고장 <b>{fmtH(c.fail)}</b></span>}
                  {c.wait > 0 && <span>대기 <b>{fmtH(c.wait)}</b></span>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 비가동 사유 TOP — 사유별 시간(종류 색) */
function CauseCard({ view, range }) {
  const top = view.causes.slice(0, 8);
  const max = top[0]?.min ?? 1;
  const total = view.causes.reduce((a, c) => a + c.min, 0);
  return (
    <section className="ut-sheet ut-card ut-causes">
      <header className="ut-card-head">
        <div>
          <h3>비가동 사유 TOP</h3>
          <p>{range.label} · 합계 {fmtH(total)} · {view.causes.reduce((a, c) => a + c.count, 0)}건</p>
        </div>
      </header>
      {top.length === 0 ? (
        <div className="ut-causes-empty">비가동 기록이 없습니다.</div>
      ) : (
        <ol className="ut-cause-list">
          {top.map((c, i) => (
            <li key={`${c.type}-${c.cause}`}>
              <span className="ut-cause-rank">{i + 1}</span>
              <div className="ut-cause-main">
                <div className="ut-cause-top">
                  <span className="ut-cause-name">{c.cause}</span>
                  <span className={`ut-cause-type is-${c.type}`}>{STATE_LABEL[c.type]}</span>
                  <span className="ut-cause-val"><b>{fmtH(c.min)}</b> · {c.count}건</span>
                </div>
                <div className="ut-cause-bar"><i style={{ width: `${(c.min / max) * 100}%`, background: STATE_COLORS[c.type] }} /></div>
                <div className="ut-cause-codes">{[...c.codes].sort().join(' · ')}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** 오늘 가동 타임라인 — 설비 6줄 × 0~24시, 정지 구간을 색 띠로 */
function Timeline({ view }) {
  const day0 = parseDay(view.day).getTime();
  const now = Date.now();
  const nowPct = ((now - day0) / (24 * 3600000)) * 100;
  return (
    <section className="ut-sheet ut-card ut-timeline">
      <header className="ut-card-head">
        <div>
          <h3>{view.isToday ? '오늘' : view.day} 가동 타임라인</h3>
          <p>{view.isToday ? '0시 ~ 지금' : '0시 ~ 24시'}</p>
        </div>
        <Legend />
      </header>
      <div className="ut-tl">
        <div className="ut-tl-axis" aria-hidden="true">
          <span />
          <div>
            {[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => <em key={h} style={{ left: `${(h / 24) * 100}%` }}>{h}시</em>)}
          </div>
        </div>
        {FURNACES.map((f) => {
          const r = view.today.find((x) => x.code === f.code);
          const runPct = r ? (r.span / (24 * 60)) * 100 : 0;
          return (
            <div key={f.code} className="ut-tl-row">
              <span className="ut-tl-code">{f.code}</span>
              <div className="ut-tl-track">
                <i className="ut-tl-run" style={{ width: `${runPct}%`, background: STATE_COLORS.run }} />
                {r?.stops.map((st) => (
                  <i
                    key={`${st.start}-${st.type}`}
                    className="ut-tl-stop"
                    style={{ left: `${((st.start - day0) / 864e5) * 100}%`, width: `${Math.max(0.35, ((st.end - st.start) / 864e5) * 100)}%`, background: STATE_COLORS[st.type] }}
                    title={`${STATE_LABEL[st.type]} · ${st.cause}\n${hm(st.start)} ~ ${hm(st.end)} (${fmtH((st.end - st.start) / 60000)})`}
                  />
                ))}
                <span className="ut-tl-rate">{r && r.span ? `${pct(r.run / r.span)}%` : '-'}</span>
              </div>
            </div>
          );
        })}
        {view.isToday && <div className="ut-tl-now" style={{ '--xr': nowPct / 100 }} aria-hidden="true"><span>지금 {hm(now)}</span></div>}
      </div>
    </section>
  );
}

/** 가동률 추이 — 꺾은선(곡선은 값을 부풀려 보여 직선으로), 목표선, 전체 평균은 굵은 점선 */
function TrendChart({ view }) {
  const [hidden, setHidden] = useState(() => new Set());
  const visibleKey = FURNACES.filter((f) => !hidden.has(f.code)).map((f) => f.code).join(',');

  const options = useMemo(() => {
    const codes = visibleKey.split(',');
    const vals = view.trend.flatMap((s) => s.data.map((d) => d[1])).filter((v) => v != null);
    const lo = Math.max(0, Math.floor((Math.min(TARGET * 100, ...vals) - 5) / 5) * 5);
    return {
      chart: { type: 'line', animation: false, backgroundColor: 'transparent', spacing: [16, 44, 6, 0], style: { fontFamily: 'inherit' } },
      time: { timezone: LOCAL_TZ },
      title: { text: null },
      credits: { enabled: false },
      exporting: { enabled: false },
      legend: { enabled: false },
      xAxis: {
        type: 'datetime',
        lineWidth: 0,
        tickLength: 0,
        tickInterval: view.trendDays > 10 ? 3 * 864e5 : 864e5,
        crosshair: { color: '#c7cdd4', width: 1 },
        labels: { format: '{value:%m/%d}', y: 20, style: { fontSize: '11px', color: '#8a929c' } },
      },
      yAxis: {
        min: lo,
        max: 100,
        title: { text: null },
        gridLineColor: '#eef0f3',
        labels: { align: 'left', x: 0, y: -4, format: '{value}%', style: { fontSize: '10.5px', color: '#9aa3ad' } },
        plotLines: [{
          value: TARGET * 100, color: TARGET_LINE, width: 1, dashStyle: 'ShortDash', zIndex: 3,
          label: { text: `목표 ${TARGET * 100}%`, align: 'right', x: -4, y: -6, style: { fontSize: '11px', fontWeight: '600', color: '#4d5966' } },
        }],
      },
      tooltip: {
        shared: true,
        useHTML: true,
        outside: true,
        backgroundColor: 'rgba(255, 255, 255, 0.98)',
        borderColor: '#d5dae0',
        borderRadius: 2,
        shadow: false,
        padding: 10,
        formatter() {
          const d = new Date(this.x);
          const rowsHtml = [...this.points].filter((p) => p.y != null).sort((a, b) => b.y - a.y).map((p) => (
            '<div style="display:flex;align-items:center;gap:8px;line-height:21px">'
            + `<span style="width:12px;height:2px;background:${p.color}"></span>`
            + `<span style="color:#4d5966;font-weight:600">${p.series.name}</span>`
            + `<span style="margin-left:auto;padding-left:20px;font-weight:700;color:#1d2733">${p.y.toFixed(1)}%</span></div>`
          )).join('');
          return `<div style="font-size:12px;font-variant-numeric:tabular-nums;min-width:160px"><div style="font-size:11.5px;font-weight:600;color:#8a929c;margin-bottom:6px">${d.getMonth() + 1}월 ${d.getDate()}일</div>${rowsHtml}</div>`;
        },
      },
      plotOptions: {
        series: {
          animation: false,
          lineWidth: 1.5,
          connectNulls: true,
          marker: { enabled: view.trendDays <= 10, radius: 2.5, symbol: 'circle', lineWidth: 1.5, lineColor: '#fff' },
          states: { hover: { lineWidth: 2.25 }, inactive: { opacity: 0.2 } },
          // 회색 선끼리 구분되도록 선 끝(마지막 값)에 설비 이름을 바로 붙인다 — 겹치면 하나만 보인다
          dataLabels: {
            enabled: true,
            allowOverlap: false,
            crop: false,
            overflow: 'allow',
            align: 'left',
            verticalAlign: 'middle',
            x: 4,
            padding: 0,
            style: { fontSize: '10.5px', fontWeight: '500', color: '#4d5966', textOutline: '2px #fff' },
            filter: { property: 'x', operator: '===', value: view.fleetTrend[view.fleetTrend.length - 1]?.[0] },
            format: '{series.name}',
          },
        },
      },
      series: [
        ...view.trend.filter((s) => codes.includes(s.code)).map((s) => ({ id: s.code, name: s.code, color: s.color, dashStyle: equipDash(s.code), data: s.data, zIndex: 3 })),
        // 전체 평균 — 설비 선과 헷갈리지 않게 뒤에 깔리는 굵고 옅은 남회색 띠
        { id: 'fleet', name: '전체 평균', color: '#cfd8e3', lineWidth: 6, data: view.fleetTrend, zIndex: 1, marker: { enabled: false }, dataLabels: { enabled: false }, states: { hover: { lineWidth: 6 }, inactive: { opacity: 1 } } },
      ],
    };
  }, [view, visibleKey]);

  const toggle = (code) => setHidden((prev) => {
    const next = new Set(prev);
    if (next.has(code)) next.delete(code);
    else if (next.size < FURNACES.length - 1) next.add(code);
    return next;
  });

  return (
    <section className="ut-sheet ut-card ut-trend">
      <header className="ut-card-head">
        <div>
          <h3>가동률 추이</h3>
          <p>{view.isToday ? `최근 ${view.trendDays}일` : `${md(view.trendFrom)} ~ ${md(view.trendTo)}`} · 점선 = 전체 평균</p>
        </div>
        <div className="ut-toggles" role="group" aria-label="설비 표시 — 누르면 숨김/표시">
          {view.equips.map((e) => {
            const off = hidden.has(e.code);
            return (
              <button key={e.code} type="button" className={`ut-toggle${off ? ' is-off' : ''}`} aria-pressed={!off} onClick={() => toggle(e.code)} title={off ? `${e.code} 표시` : `${e.code} 숨김`}>
                <i className={equipDash(e.code) === 'Solid' ? undefined : 'is-short'} style={{ '--c': e.color }} />{e.code}
              </button>
            );
          })}
          <span className="ut-toggle is-static"><i className="is-band" />전체 평균</span>
        </div>
      </header>
      <div className="ut-trend-chart" role="img" aria-label="설비별 일별 가동률 추이 선 그래프">
        <HighchartsReact highcharts={Highcharts} options={options} updateArgs={[true, true, false]} containerProps={{ style: { height: '100%' } }} />
      </div>
    </section>
  );
}
