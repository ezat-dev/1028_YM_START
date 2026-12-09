import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RTooltip, ReferenceLine,
} from 'recharts';
import Highcharts from 'highcharts/esm/highcharts';
import HighchartsReact from 'highcharts-react-official';
import { FURNACES, STATUS_LABEL } from '../../mocks/furnaceMock';
import { createPowerMock } from '../../mocks/powerMock';
import { LINE_BLUE } from '../../constants/equipColors';
import { getPowerSeries, getMeterLatest } from '../../api/equipment/powerUsageApi';
import { useAuth } from '../../context/AuthContext';
import PowerPrint from './PowerPrint';
import '../../styles/baseList.css';
import './PowerUsagePage.css';

/*
 * 설비관리 > 전력량 — 설비 6대의 KDX300 전력량계 데이터(누적 유효전력량 Wh, 누적 무효전력량 varh).
 * 누적값의 구간 차이로 시간대별/일별 사용량을 보여주고, 두 값으로 역률(PF = Wh / √(Wh² + varh²))을 계산한다.
 * 단위가 다른 유효/무효는 한 차트에 축 두 개로 겹치지 않고, 같은 차트에서 전환해서 본다.
 * 지금은 목업(USE_MOCK) — DB API가 준비되면 false로 바꾸면 된다(형식은 mocks/powerMock.js 주석).
 */
const USE_MOCK = true;
const POLL_MS = 30000;
const HOUR = 3600000;
const PF_TARGET = 0.9;   // 역률 목표
const PF_WARN = 0.85;    // 이 아래는 경고

// 설비 색은 constants/equipColors.js에서 — 설비관리 화면끼리 같은 색을 쓴다

// 막대 그래프(쌓기) 설비 색 — 검정 · 남색 6단계(위 표의 설비 표시와 같은 색)
const BAR_COLORS = {
  MBF1: '#0d1726',
  MBF2: '#22395c',
  MBF3: '#3a5a86',
  MBF4: '#5f7ea6',
  MBF5: '#8fa6c4',
  MBF6: '#c3d0e0',
};

const RANGES = [
  { key: 'today', label: '오늘' },
  { key: 'yday', label: '어제' },
  { key: '7d', label: '최근 7일' },
  { key: '30d', label: '최근 30일' },
];

const pad = (n) => String(n).padStart(2, '0');
const hms = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const startOfDay = (ms, addDays = 0) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + addDays); return d.getTime(); };
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dayMs = (s) => new Date(`${s}T00:00:00`).getTime();

/** 기간 → 조회 구간과 비교 구간(직전 같은 길이) */
function rangeWindow(key, now, custom) {
  const today = startOfDay(now);
  if (key === 'custom' && custom) {
    // 직접 고른 기간 — 시작일 0시 ~ 종료일 다음날 0시(오늘이면 지금까지), 비교는 바로 앞 같은 길이
    const a = custom.from <= custom.to ? custom.from : custom.to;
    const b = custom.from <= custom.to ? custom.to : custom.from;
    const from = dayMs(a);
    const to = Math.min(startOfDay(dayMs(b), 1), now);
    const span = Math.max(HOUR, to - from);
    return { from, to, prevFrom: from - span, prevTo: from, unit: span > 31 * 24 * HOUR ? 'day' : 'hour', prevLabel: '직전 같은 기간' };
  }
  switch (key) {
    case 'yday':
      return { from: startOfDay(now, -1), to: today, prevFrom: startOfDay(now, -2), prevTo: startOfDay(now, -1), unit: 'hour', prevLabel: '그저께' };
    case '7d':
      return { from: startOfDay(now, -6), to: now, prevFrom: startOfDay(now, -13), prevTo: now - 7 * 24 * HOUR, unit: 'hour', prevLabel: '직전 7일' };
    case '30d':
      return { from: startOfDay(now, -29), to: now, prevFrom: startOfDay(now, -59), prevTo: now - 30 * 24 * HOUR, unit: 'hour', prevLabel: '직전 30일' };
    default:
      return { from: today, to: now, prevFrom: startOfDay(now, -1), prevTo: now - 24 * HOUR, unit: 'hour', prevLabel: '어제 같은 시각' };
  }
}

const pfOf = (wh, varh) => (wh > 0 || varh > 0 ? wh / Math.sqrt(wh * wh + varh * varh) : null);
// 하루짜리 조회는 '14시', 여러 날은 '10/08 14시'
const bucketLabel = (ts, unit, multiDay) => {
  const d = new Date(ts);
  const day = `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  if (unit !== 'hour') return day;
  return multiDay ? `${day} ${pad(d.getHours())}시` : `${pad(d.getHours())}시`;
};

function fmtEnergy(v) {
  if (v == null || Number.isNaN(v)) return '-';
  if (Math.abs(v) >= 1000) return Math.round(v).toLocaleString();
  return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

function pfTone(pf) {
  if (pf == null) return 'none';
  if (pf >= PF_TARGET) return 'good';
  if (pf >= PF_WARN) return 'warn';
  return 'bad';
}

export default function PowerUsagePage() {
  const [source] = useState(() => (USE_MOCK ? createPowerMock() : { getPowerSeries, getMeterLatest }));
  const [rangeKey, setRangeKey] = useState('7d'); // 처음엔 최근 7일
  // 기간 직접 지정(시작일 ~ 종료일) — 입력 중 값과 조회에 쓴 값을 따로 둔다
  const [fromIn, setFromIn] = useState(() => ymd(startOfDay(Date.now(), -6)));
  const [toIn, setToIn] = useState(() => ymd(Date.now()));
  const [custom, setCustom] = useState(null);
  const [metric, setMetric] = useState('wh'); // 'wh' 유효 | 'varh' 무효
  const [hidden, setHidden] = useState(() => new Set());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [printing, setPrinting] = useState(false); // PDF 출력 — 인쇄용 보고서를 붙였다가 인쇄 창이 닫히면 뗀다
  const { user } = useAuth();

  const load = useCallback(() => {
    const now = Date.now();
    const w = rangeWindow(rangeKey, now, custom);
    setLoading(true);
    return Promise.all([
      source.getPowerSeries({ from: w.from, to: w.to, unit: w.unit }),
      source.getPowerSeries({ from: w.prevFrom, to: w.prevTo, unit: w.unit }),
      // 현재 부하(kW) = 마지막으로 끝난 한 시간의 사용량
      source.getPowerSeries({ from: Math.floor(now / HOUR) * HOUR - HOUR, to: Math.floor(now / HOUR) * HOUR, unit: 'hour' }),
      source.getMeterLatest(),
    ])
      .then(([cur, prev, lastHour, meters]) => {
        setData({ at: now, window: w, cur, prev, lastHour, meters });
        setError(false);
      })
      .catch(() => setError(true))
      .finally(() => setTimeout(() => setLoading(false), 300));
  }, [source, rangeKey, custom]);

  useEffect(() => {
    load();
    if (rangeKey === 'yday') return undefined; // 지난 하루는 바뀌지 않는다
    if (rangeKey === 'custom' && custom && dayMs(custom.to < custom.from ? custom.from : custom.to) < startOfDay(Date.now())) return undefined; // 지난 기간도 그대로
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load, rangeKey]);

  const toggleEquip = (code) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else if (next.size < FURNACES.length - 1) next.add(code); // 하나는 남긴다
      return next;
    });
  };

  const view = useMemo(() => (data ? buildView(data, hidden) : null), [data, hidden]);

  // 빠른 기간 단추를 누르면 날짜 칸도 그 기간으로 맞춘다
  const pickRange = (key) => {
    const now = Date.now();
    const w = rangeWindow(key, now);
    setFromIn(ymd(w.from));
    setToIn(ymd(Math.max(w.from, w.to - 1)));
    setRangeKey(key);
  };
  const applyCustom = () => {
    if (!fromIn || !toIn) return;
    setCustom({ from: fromIn, to: toIn });
    setRangeKey('custom');
  };
  const todayStr = ymd(Date.now());

  return (
    <div className="mes-page bl-page pw-page mes-page-fill">
      {/* ① 제목 한 줄 — 제목 | 요약 숫자 | 갱신 · 새로고침 */}
      <header className="bl-top pw-top">
        <h2 className="mes-page-title">전력량</h2>
        {view ? <Summary view={view} /> : <span className="bl-count">설비 {FURNACES.length}대</span>}
        <div className="bl-actions">
          <span className="pw-updated">{error ? '조회 실패' : '갱신'} <b>{data ? hms(data.at) : '-'}</b></span>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={load} disabled={loading}>{loading ? '불러오는 중…' : '새로고침'}</button>
        </div>
      </header>

      {/* ② 조회 줄 — 기간 | 계량기 정보 */}
      <div className="bl-bar">
        <div className="pw-tabs" role="tablist" aria-label="조회 기간">
          {RANGES.map((r) => (
            <button key={r.key} type="button" role="tab" aria-selected={rangeKey === r.key} className={rangeKey === r.key ? 'is-on' : ''} onClick={() => pickRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
        <div className="pw-range">
          <input type="date" className="mes-field-inline" value={fromIn} max={toIn || todayStr} onChange={(e) => setFromIn(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyCustom(); }} aria-label="시작일" />
          <span aria-hidden="true">~</span>
          <input type="date" className="mes-field-inline" value={toIn} min={fromIn || undefined} max={todayStr} onChange={(e) => setToIn(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') applyCustom(); }} aria-label="종료일" />
          <button type="button" className={`mes-btn mes-btn-secondary${rangeKey === 'custom' ? ' is-on' : ''}`} onClick={applyCustom} disabled={!fromIn || !toIn}>조회</button>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setPrinting(true)} disabled={!view || printing}>PDF 출력</button>
        </div>
        <span className="pw-bar-note">
          KDX300 전력량계 · 설비 {FURNACES.length}대{view ? ` · ${view.window.prevLabel} 대비` : ''}{USE_MOCK && <> · <em title="DB 연동 전 예시 데이터입니다">예시 데이터</em></>}
        </span>
      </div>

      {!view ? (
        <div className="pw-sheet pw-loading">{error ? '전력량 데이터를 불러오지 못했습니다.' : '전력량을 불러오는 중…'}</div>
      ) : (
        <div className="pw-grid">
          <MainChart view={view} metric={metric} setMetric={setMetric} />
          <EquipTable view={view} metric={metric} hidden={hidden} toggleEquip={toggleEquip} />
          <PfChart view={view} />
          <MeterTable meters={data.meters} now={data.at} view={view} />
        </div>
      )}
      {printing && view && (
        <PowerPrint
          view={view}
          meters={data.meters}
          at={data.at}
          colors={BAR_COLORS}
          fmtEnergy={fmtEnergy}
          pfTarget={PF_TARGET}
          pfWarn={PF_WARN}
          mock={USE_MOCK}
          writer={user?.userName}
          onDone={() => setPrinting(false)}
        />
      )}
    </div>
  );
}

/** 조회 결과 → 화면용 묶음(구간별·설비별 합계, 역률, 비교) */
function buildView({ window: w, cur, prev, lastHour }, hidden) {
  const unit = cur.unit;
  const multiDay = w.to - w.from > 26 * HOUR;
  const visible = FURNACES.filter((f) => !hidden.has(f.code)).map((f) => f.code);
  const sumBy = (rows, codes) => rows.reduce((a, r) => (codes.includes(r.code) ? { wh: a.wh + r.wh, varh: a.varh + r.varh } : a), { wh: 0, varh: 0 });

  // 구간별(차트용) — kWh / kvarh
  const buckets = cur.buckets.map((ts) => {
    const row = { ts, label: bucketLabel(ts, unit, multiDay), wh: 0, varh: 0 };
    FURNACES.forEach((f) => { row[`wh_${f.code}`] = 0; row[`varh_${f.code}`] = 0; });
    return row;
  });
  const idx = new Map(buckets.map((b, i) => [b.ts, i]));
  cur.rows.forEach((r) => {
    const b = buckets[idx.get(r.ts)];
    if (!b) return;
    b[`wh_${r.code}`] = r.wh / 1000;
    b[`varh_${r.code}`] = r.varh / 1000;
    if (visible.includes(r.code)) { b.wh += r.wh / 1000; b.varh += r.varh / 1000; }
  });
  buckets.forEach((b) => { const pf = pfOf(b.wh, b.varh); b.pf = pf == null ? null : pf * 100; });

  const total = sumBy(cur.rows, visible);
  const prevTotal = sumBy(prev.rows, visible);
  const last = sumBy(lastHour.rows, visible);
  const peak = buckets.reduce((m, b) => (b.wh > (m?.wh ?? -1) ? b : m), null);

  const equips = FURNACES.map((f) => {
    const mine = cur.rows.filter((r) => r.code === f.code);
    const s = sumBy(mine, [f.code]);
    const p = sumBy(prev.rows.filter((r) => r.code === f.code), [f.code]);
    const lh = sumBy(lastHour.rows.filter((r) => r.code === f.code), [f.code]);
    return {
      code: f.code,
      name: f.name,
      status: f.status,
      idleReason: f.idleReason,
      color: BAR_COLORS[f.code],
      dash: 'Solid',
      kwh: s.wh / 1000,
      kvarh: s.varh / 1000,
      pf: pfOf(s.wh, s.varh),
      prevKwh: p.wh / 1000,
      loadKw: lh.wh / 1000,
      share: total.wh > 0 && visible.includes(f.code) ? s.wh / total.wh : 0,
      spark: mine.map((r) => ({ ts: r.ts, v: r.wh / 1000 })),
    };
  });

  return {
    unit,
    multiDay,
    window: w,
    visible,
    buckets,
    equips,
    totalKwh: total.wh / 1000,
    totalKvarh: total.varh / 1000,
    prevKwh: prevTotal.wh / 1000,
    prevKvarh: prevTotal.varh / 1000,
    pf: pfOf(total.wh, total.varh),
    prevPf: pfOf(prevTotal.wh, prevTotal.varh),
    loadKw: last.wh / 1000,
    peak,
  };
}

/** 증감 — 색 없이 +/− 숫자 */
function Delta({ cur, prev, unit = '%', pp = false }) {
  if (prev == null || cur == null || (!pp && prev === 0)) return <span className="pw-delta">비교 없음</span>;
  const d = pp ? (cur - prev) * 100 : ((cur - prev) / prev) * 100;
  if (Math.abs(d) < 0.05) return <span className="pw-delta">변동 없음</span>;
  return <span className="pw-delta">{d > 0 ? '+' : '−'}{Math.abs(d).toFixed(1)}{pp ? '%p' : unit}</span>;
}

const PF_TEXT = { good: '양호', warn: '주의', bad: '개선 필요' };

/** 요약 — 제목 줄 안의 숫자(상자 · 색 없음). 직전 대비는 숫자 옆 작은 글씨 */
function Summary({ view }) {
  const tone = pfTone(view.pf);
  const peakTime = view.peak ? bucketLabel(view.peak.ts, view.unit, view.multiDay) : '-';
  return (
    <dl className="bl-count pw-kpi">
      <div title={`${view.window.prevLabel} 대비`}>
        <dt>유효</dt>
        <dd><b>{fmtEnergy(view.totalKwh)}</b>kWh<Delta cur={view.totalKwh} prev={view.prevKwh} /></dd>
      </div>
      <div title={`${view.window.prevLabel} 대비`}>
        <dt>무효</dt>
        <dd><b>{fmtEnergy(view.totalKvarh)}</b>kvarh<Delta cur={view.totalKvarh} prev={view.prevKvarh} /></dd>
      </div>
      <div title="직전 한 시간 사용량 기준">
        <dt>현재 부하</dt>
        <dd><b>{fmtEnergy(view.loadKw)}</b>kW</dd>
      </div>
      <div title={`목표 ${PF_TARGET * 100}% · ${view.window.prevLabel} 대비`}>
        <dt>역률</dt>
        <dd><b>{view.pf == null ? '-' : (view.pf * 100).toFixed(1)}</b>%{tone !== 'none' && <span className="pw-delta">{PF_TEXT[tone]}</span>}</dd>
      </div>
      <div title={view.peak ? `${fmtEnergy(view.peak.wh)} kWh` : undefined}>
        <dt>최대 사용</dt>
        <dd><b>{peakTime}</b></dd>
      </div>
    </dl>
  );
}

// Highcharts는 기본이 UTC라 브라우저(현장 PC) 시간대로 맞춘다
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const DAY_SHIFT = [8, 20]; // 주간 근무 시간(시) — 하루 조회 때 배경 띠로 표시

/**
 * 사용량 막대(설비별로 나란히) — 하루 조회는 시간별, 여러 날은 하루 합계. 공통 툴팁 · 드래그 확대(상대측 요청: 막대 그래프).
 * 설비마다 선 하나(채우기 없이 깔끔하게), 한 설비에 올리면 나머지는 흐려진다. 색은 설비에 고정.
 * 값은 그 한 시간 동안의 사용량(= 평균 kW).
 */
function MainChart({ view, metric, setMetric }) {
  // 칸 크기가 바뀌면(창 크기 · 사이드바 접기) 차트를 칸에 다시 맞춘다 — 처음 그릴 때 칸 높이를 못 읽으면 기본 400px로 그려 아래가 잘리기 때문
  const boxRef = useRef(null);
  const chartRef = useRef(null);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    // reflow()만으로는 높이가 기본 400px에서 안 바뀌어서, 칸 높이를 직접 넣는다
    const fit = () => { const c = chartRef.current?.chart; const h = el.firstElementChild?.clientHeight; if (c && h > 0) c.setSize(null, h, false); };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const unitText = metric === 'wh' ? 'kWh' : 'kvarh';
  const visibleKey = view.visible.join(',');
  const total = metric === 'wh' ? view.totalKwh : view.totalKvarh;
  // 시간당 평균 = 합계 ÷ 조회 구간의 지난 시간
  const hours = Math.max(1 / 60, (Math.min(Date.now(), view.window.to) - view.window.from) / HOUR);

  const options = useMemo(() => {
    const codes = visibleKey.split(',');
    const now = Date.now();
    const first = view.buckets[0]?.ts ?? now;
    const last = view.buckets[view.buckets.length - 1]?.ts ?? now;

    // 배경 띠 — 하루: 주간 근무 시간 / 여러 날: 하루 걸러 옅게(날짜 구분)
    const plotBands = [];
    if (!view.multiDay) {
      const d = new Date(first);
      d.setHours(DAY_SHIFT[0], 0, 0, 0);
      const from = d.getTime();
      d.setHours(DAY_SHIFT[1]);
      plotBands.push({
        from, to: d.getTime(), color: 'rgba(27, 31, 36, 0.025)',
        label: { text: '주간', align: 'left', x: 6, y: 14, style: { fontSize: '10.5px', color: '#9aa3ad', fontWeight: '600' } },
      });
    } else {
      const d = new Date(first);
      d.setHours(0, 0, 0, 0);
      for (let t = d.getTime(), i = 0; t <= last; i += 1) {
        const n = new Date(t);
        n.setDate(n.getDate() + 1);
        if (i % 2 === 1) plotBands.push({ from: t, to: n.getTime(), color: 'rgba(27, 31, 36, 0.025)' });
        t = n.getTime();
      }
    }

    // 막대 단위 — 하루 조회는 시간별, 여러 날은 하루 합계(시간 막대 수백 개는 읽을 수 없다)
    const byDay = view.multiDay;
    const dayKey = (ts) => { const x = new Date(ts); x.setHours(0, 0, 0, 0); return x.getTime(); };
    const slots = [];
    const slotIdx = new Map();
    view.buckets.forEach((bk) => {
      const k = byDay ? dayKey(bk.ts) : bk.ts;
      if (!slotIdx.has(k)) { slotIdx.set(k, slots.length); slots.push({ ts: k, b: [] }); }
      slots[slotIdx.get(k)].b.push(bk);
    });
    const step = byDay ? 24 * HOUR : HOUR;
    const lastSlot = slots[slots.length - 1]?.ts ?? now;
    const liveSlot = lastSlot + step > now; // 아직 끝나지 않은 마지막 막대(진행 중) — 옅게
    const series = FURNACES.filter((f) => codes.includes(f.code)).map((f) => ({
      id: f.code,
      name: f.code,
      color: BAR_COLORS[f.code],
      data: slots.map((sl) => {
        const y = Math.round(sl.b.reduce((acc, bk) => acc + (bk[`${metric}_${f.code}`] || 0), 0) * 10) / 10;
        return sl.ts === lastSlot && liveSlot ? { x: sl.ts, y, opacity: 0.45 } : [sl.ts, y];
      }),
    }));

    // 세로축 위 끝 = 가장 높은 막대의 약 1.85배를 앞 두 자리로 올림(예: 6,900 → 13,000) — 막대가 칸 한가운데쯤 오게.
    // 눈금은 위 끝을 4~6칸으로 나눠 가장 둥근 숫자가 되는 쪽(13,000 → 2,600 간격)
    const peakY = Math.max(0, ...series.flatMap((se) => se.data.map((p) => (Array.isArray(p) ? p[1] : p.y))));
    const ceil2 = (v) => {
      if (!(v > 0)) return undefined;
      const unitStep = 10 ** (Math.floor(Math.log10(v)) - 1);
      return Math.ceil(v / unitStep) * unitStep;
    };
    const yMax = ceil2(peakY * 1.85);
    const sigDigits = (x) => String(Math.round(x)).replace(/0+$/, '').length;
    const yParts = yMax ? [5, 4, 6].reduce((best, k) => (sigDigits(yMax / k) < sigDigits(yMax / best) ? k : best), 5) : 4;
    const yTicks = yMax ? Array.from({ length: yParts + 1 }, (_, i) => Math.round((yMax / yParts) * i)) : undefined;

    return {
      chart: {
        type: 'column',
        animation: false,
        backgroundColor: 'transparent',
        spacing: [16, 8, 6, 0],
        zooming: {
          type: 'x',
          resetButton: {
            position: { align: 'right', x: -6, y: 2 },
            theme: { r: 6, fill: '#fff', stroke: '#c7cdd4', 'stroke-width': 1, padding: 6, style: { fontSize: '12px', fontWeight: '600', color: '#1d2733' }, states: { hover: { fill: '#f3f5f7' } } },
          },
        },
        panning: { enabled: true, type: 'x' },
        panKey: 'shift',
        style: { fontFamily: 'inherit' },
      },
      time: { timezone: LOCAL_TZ },
      title: { text: null },
      credits: { enabled: false },
      exporting: { enabled: false }, // TREND 화면이 내보내기 모듈을 올려 두면 메뉴 버튼이 생긴다 — 여기선 끈다
      legend: { enabled: false }, // 범례는 위 설비 칩(켜고 끄기 겸용)
      xAxis: {
        type: 'datetime',
        lineWidth: 0,
        tickLength: 0,
        gridLineWidth: view.multiDay ? 1 : 0,
        gridLineColor: '#e6e9ed',
        gridLineDashStyle: 'Dot',
        tickInterval: view.multiDay ? 24 * HOUR : 2 * HOUR,
        crosshair: { color: '#c3cbd6', width: 1, zIndex: 3 },
        labels: {
          format: view.multiDay ? '{value:%m/%d}' : '{value:%H시}',
          y: 20,
          style: { fontSize: '11px', color: '#8a929c' },
        },
        plotBands,
        plotLines: now <= last + HOUR ? [{
          value: now, color: '#7d8793', width: 1, dashStyle: 'ShortDash', zIndex: 4,
          label: { text: '지금', rotation: 0, align: 'right', x: -4, y: 12, style: { fontSize: '10.5px', fontWeight: '600', color: '#4d5966' } },
        }] : [],
      },
      yAxis: {
        min: 0,
        max: yMax,
        endOnTick: false,
        tickPositions: yTicks,
        title: { text: null },
        gridLineColor: '#eef0f3',
        gridLineDashStyle: 'Dash',
        labels: {
          align: 'right',
          x: -6,
          y: 4,
          style: { fontSize: '10.5px', color: '#9aa3ad' },
          formatter() { return this.isLast ? `${Highcharts.numberFormat(this.value, 0, '.', ',')} ${unitText}` : Highcharts.numberFormat(this.value, 0, '.', ','); },
        },
      },
      tooltip: {
        shared: true,
        useHTML: true,
        outside: true,
        backgroundColor: 'rgba(255, 255, 255, 0.98)',
        borderWidth: 1,
        borderColor: '#c7cdd4',
        borderRadius: 6,
        shadow: false,
        padding: 10,
        formatter() {
          // Highcharts.dateFormat은 UTC 기준이라 쓰지 않고 브라우저 시간으로 직접 만든다
          const d0 = new Date(this.x);
          const d1 = new Date(this.x + HOUR);
          const live = this.x === lastSlot && liveSlot;
          const head = byDay
            ? `${d0.getMonth() + 1}월 ${d0.getDate()}일 하루 합계${live ? ' · 진행 중(지금까지)' : ''}`
            : `${pad(d0.getHours())}:00 – ${pad(d1.getHours())}:00${live ? ' · 진행 중(지금까지)' : ''}`;
          let sum = 0;
          const rows = [...this.points].sort((a, b) => b.y - a.y).map((pt) => {
            sum += pt.y;
            return '<div style="display:flex;align-items:center;gap:8px;line-height:21px">'
              + `<span style="width:3px;height:14px;border-radius:2px;background:${pt.color}"></span>`
              + `<span style="color:#4d5966;font-weight:600">${pt.series.name}</span>`
              + `<span style="margin-left:auto;padding-left:20px;color:#1d2733;font-weight:700">${fmtEnergy(pt.y)}</span></div>`;
          }).join('');
          return '<div style="font-size:12px;font-variant-numeric:tabular-nums;min-width:170px">'
            + `<div style="font-size:11.5px;font-weight:600;color:#8a929c;margin-bottom:6px">${head}</div>${rows}`
            + '<div style="display:flex;align-items:baseline;justify-content:space-between;margin-top:7px;padding-top:7px;border-top:1px solid #eef0f3">'
            + `<span style="color:#4d5966">합계</span><span><b style="font-size:14px;color:#1d2733">${fmtEnergy(sum)}</b> <span style="color:#8a929c">${unitText}</span></span></div></div>`;
        },
      },
      plotOptions: {
        column: {
          // 설비마다 따로 세운 막대(쌓지 않음) — 날짜(시간) 하나에 설비 6개가 나란히
          borderWidth: 0,
          borderRadius: 0,
          pointPadding: 0.04,
          groupPadding: 0.14,
          states: { hover: { brightness: -0.08 } },
        },
        series: {
          animation: false,
          lineWidth: 2,
          threshold: null,
          turboThreshold: 0,
          linecap: 'round',
          marker: { enabled: false, radius: 3, symbol: 'circle', lineWidth: 2, lineColor: '#fff', states: { hover: { radius: 5, lineWidth: 2.5 } } },
          states: { hover: { lineWidth: 2.5, halo: { size: 6, opacity: 0.12 } }, inactive: { opacity: 0.22 } },
        },
      },
      series,
    };
  }, [view, metric, visibleKey, unitText]);

  return (
    <section className="pw-sheet pw-main">
      <header className="pw-head">
        <h3>{view.multiDay ? '일별' : '시간대별'} {metric === 'wh' ? '유효전력량' : '무효전력량'}</h3>
        <span className="pw-head-note">
          합계 <b>{fmtEnergy(total)}</b> {unitText} · 시간당 평균 <b>{fmtEnergy(total / hours)}</b> {metric === 'wh' ? 'kW' : 'kvar'}
        </span>
        <div className="pw-tabs is-sm" role="tablist" aria-label="표시 값">
          <button type="button" role="tab" aria-selected={metric === 'wh'} className={metric === 'wh' ? 'is-on' : ''} onClick={() => setMetric('wh')}>유효 kWh</button>
          <button type="button" role="tab" aria-selected={metric === 'varh'} className={metric === 'varh' ? 'is-on' : ''} onClick={() => setMetric('varh')}>무효 kvarh</button>
        </div>
      </header>
      <div className="pw-chart" ref={boxRef} role="img" aria-label={`${view.multiDay ? '일별' : '시간대별'} ${metric === 'wh' ? '유효' : '무효'}전력량 설비별 막대 그래프`} title="드래그하면 확대 · Shift+드래그로 이동">
        <HighchartsReact ref={chartRef} highcharts={Highcharts} options={options} updateArgs={[true, true, false]} containerProps={{ style: { height: '100%' } }} callback={(c) => setTimeout(() => { const h = boxRef.current?.firstElementChild?.clientHeight; if (c && h > 0) c.setSize(null, h, false); }, 0)} />
      </div>
    </section>
  );
}

/**
 * 설비별 — 범례 · 켜고 끄기 · 사용량 · 비중 · 역률 · 부하 · 증감을 한 표에.
 * 첫 칸(설비 색 선 + 이름)을 누르면 왼쪽 차트에서 그 설비를 빼고/넣는다. 설비 색은 차트 선 구분에만 쓴다.
 */
function EquipTable({ view, metric, hidden, toggleEquip }) {
  const key = metric === 'wh' ? 'kwh' : 'kvarh';
  const unitText = metric === 'wh' ? 'kWh' : 'kvarh';
  const total = view.equips.filter((e) => !hidden.has(e.code)).reduce((a, e) => a + e[key], 0);
  // 표 아래 남는 칸 — 설비별 역률 추이(왼쪽 역률 카드는 합계 한 줄뿐). 여러 날이면 하루 단위, 하루면 시간 단위
  const pfRows = useMemo(() => {
    const groups = new Map();
    view.buckets.forEach((b) => {
      const d = new Date(b.ts);
      const k = view.multiDay ? `${pad(d.getMonth() + 1)}/${pad(d.getDate())}` : b.label;
      const g = groups.get(k) ?? { label: k, sum: {} };
      FURNACES.forEach((f) => {
        const s = g.sum[f.code] ?? { wh: 0, varh: 0 };
        s.wh += b[`wh_${f.code}`] || 0;
        s.varh += b[`varh_${f.code}`] || 0;
        g.sum[f.code] = s;
      });
      groups.set(k, g);
    });
    return [...groups.values()].map((g) => {
      const row = { label: g.label };
      FURNACES.forEach((f) => { const pf = pfOf(g.sum[f.code].wh, g.sum[f.code].varh); row[f.code] = pf == null ? null : Math.round(pf * 1000) / 10; });
      return row;
    });
  }, [view.buckets, view.multiDay]);
  const shown = FURNACES.filter((f) => !hidden.has(f.code));
  const pfVals = pfRows.flatMap((r) => shown.map((f) => r[f.code])).filter((v) => v != null);
  const pfLo = Math.max(50, Math.floor(Math.min(PF_WARN * 100, ...pfVals) - 2));
  const pfHi = Math.min(100, Math.ceil(Math.max(PF_TARGET * 100, ...pfVals) + 1));
  return (
    <section className="pw-sheet pw-equips">
      <header className="pw-head">
        <h3>설비별</h3>
        <span className="pw-head-note">이름을 누르면 차트에서 빼기 · 넣기</span>
      </header>
      <table className="pw-table">
        <thead>
          <tr>
            <th scope="col">설비</th>
            <th scope="col" className="is-num">{metric === 'wh' ? '유효' : '무효'}<small>{unitText}</small></th>
            <th scope="col" className="is-num">비중</th>
            <th scope="col" className="is-num">역률</th>
            <th scope="col" className="is-num">부하<small>kW</small></th>
            <th scope="col" className="is-num">직전 대비</th>
          </tr>
        </thead>
        <tbody>
          {view.equips.map((e) => {
            const off = hidden.has(e.code);
            const share = !off && total > 0 ? e[key] / total : null;
            const tone = pfTone(e.pf);
            return (
              <tr key={e.code} className={off ? 'is-off' : ''}>
                <td>
                  <button type="button" className={`pw-eq${e.dash === 'Solid' ? '' : ' is-short'}`} style={{ '--c': e.color }} aria-pressed={!off} onClick={() => toggleEquip(e.code)} title={off ? '눌러서 차트에 표시' : '눌러서 차트에서 숨기기'}>
                    <i aria-hidden="true" />
                    <strong>{e.code}</strong>
                    {e.status !== 'run' && (
                      <span className={`pw-eq-state is-${e.status}`}>{e.status === 'idle' ? (e.idleReason ?? STATUS_LABEL.idle) : STATUS_LABEL[e.status]}</span>
                    )}
                  </button>
                </td>
                <td className="is-num"><b>{fmtEnergy(e[key])}</b></td>
                <td className="is-num">
                  <span className="pw-share">
                    <span className="pw-share-bar" aria-hidden="true"><i style={{ width: `${(share ?? 0) * 100}%` }} /></span>
                    {share == null ? '-' : `${(share * 100).toFixed(1)}%`}
                  </span>
                </td>
                <td className={`is-num pw-pf is-${tone}`}>{e.pf == null ? '-' : `${(e.pf * 100).toFixed(1)}%`}</td>
                <td className="is-num">{fmtEnergy(e.loadKw)}</td>
                <td className="is-num"><Delta cur={e.kwh} prev={e.prevKwh} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="pw-cum" aria-label="설비별 역률 추이 선 그래프">
        <div className="pw-cum-inner">
          <div className="pw-cum-head">
            <span>설비별 역률 추이 <small>{view.multiDay ? '일별' : '시간별'} · 목표 {PF_TARGET * 100}%</small></span>
            <span className="pw-cum-keys">
              {shown.map((f) => <span key={f.code}><i style={{ background: BAR_COLORS[f.code] }} />{f.code}</span>)}
            </span>
          </div>
          <div className="pw-cum-chart">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={pfRows} margin={{ top: 6, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="#e8ebef" />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#c7cdd4' }} tick={{ fontSize: 11, fill: '#7d8793' }} interval="preserveStartEnd" minTickGap={14} />
                <YAxis domain={[pfLo, pfHi]} allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#7d8793' }} width={40} tickFormatter={(v) => `${v}%`} />
                <RTooltip content={<CumTooltip unit="%" />} cursor={{ stroke: '#c7cdd4', strokeDasharray: '3 3' }} />
                <ReferenceLine y={PF_TARGET * 100} stroke="#9aa4af" strokeDasharray="4 4" />
                {shown.map((f) => (
                  <Line key={f.code} type="linear" dataKey={f.code} stroke={BAR_COLORS[f.code]} strokeWidth={1.6} dot={false} isAnimationActive={false} connectNulls activeDot={{ r: 3, strokeWidth: 1.5, stroke: '#fff' }} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </section>
  );
}

function PfTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const v = payload[0].value;
  return (
    <div className="pw-tip">
      <div className="pw-tip-title">{label}</div>
      <div className="pw-tip-row"><span>역률</span><b>{v == null ? '-' : `${v.toFixed(1)}%`}</b></div>
    </div>
  );
}

function PfChart({ view }) {
  const vals = view.buckets.map((b) => b.pf).filter((v) => v != null);
  // 세로축은 값 · 목표 · 주의 선이 다 들어가는 만큼만(100%까지 비워 두면 선이 아래로 몰려 목표 · 주의와 멀어 보인다)
  const lo = Math.max(60, Math.floor(Math.min(PF_WARN * 100, ...vals) - 2));
  const hi = Math.min(100, Math.ceil(Math.max(PF_TARGET * 100, ...vals) + 2));
  const tone = pfTone(view.pf);
  return (
    <section className="pw-sheet pw-pfcard">
      <header className="pw-head">
        <h3>역률 추이</h3>
        <span className="pw-head-note">보이는 설비 합계 · 목표 {PF_TARGET * 100}% · 주의 {PF_WARN * 100}% 미만</span>
        <span className={`pw-head-val pw-pf is-${tone}`}>
          {view.pf == null ? '-' : `${(view.pf * 100).toFixed(1)}%`}{tone !== 'none' && <small>{PF_TEXT[tone]}</small>}
        </span>
      </header>
      <div className="pw-chart is-sm" role="img" aria-label="역률 추이 선 그래프">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={view.buckets} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="#e8ebef" />
            <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#c7cdd4' }} tick={{ fontSize: 11, fill: '#7d8793' }} interval="preserveStartEnd" minTickGap={10} />
            <YAxis domain={[lo, hi]} allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#7d8793' }} width={40} tickFormatter={(v) => `${v}%`} />
            <RTooltip content={<PfTooltip />} cursor={{ stroke: '#c7cdd4', strokeDasharray: '3 3' }} />
            <ReferenceLine y={PF_TARGET * 100} stroke="#9aa4af" strokeDasharray="4 4" label={{ value: `목표 ${PF_TARGET * 100}%`, position: 'insideTopRight', fontSize: 11, fill: '#4d5966' }} />
            <ReferenceLine y={PF_WARN * 100} stroke="#4d5966" strokeDasharray="2 4" label={{ value: `주의 ${PF_WARN * 100}%`, position: 'insideBottomRight', fontSize: 11, fill: '#4d5966' }} />
            <Line type="monotone" dataKey="pf" stroke={LINE_BLUE} strokeWidth={2} isAnimationActive={false} dot={false} activeDot={{ r: 3.5, strokeWidth: 2, stroke: '#fff' }} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </section>
  );
}

/** 누적 사용량 추이 툴팁 — 큰 값부터 */
function CumTooltip({ active, payload, label, unit = 'kWh' }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="pw-tip">
      <div className="pw-tip-title">{label}</div>
      {[...payload].filter((p) => p.value != null).sort((a, b) => b.value - a.value).map((p) => (
        <div key={p.dataKey} className="pw-tip-row"><span><i className="pw-tip-key" style={{ background: p.color }} />{p.dataKey}</span><b>{unit === '%' ? `${p.value.toFixed(1)}%` : `${fmtEnergy(p.value)} kWh`}</b></div>
      ))}
    </div>
  );
}

function MeterTable({ meters, now, view }) {
  // 표 아래 남는 칸 — 조회 기간 처음부터 쌓인 유효 전력량(계량기 누적값이 기간 동안 오른 만큼). 기울기가 가파를수록 많이 쓰는 설비
  const cum = useMemo(() => {
    const acc = {};
    return view.buckets.map((b) => {
      const row = { label: b.label };
      FURNACES.forEach((f) => {
        acc[f.code] = (acc[f.code] || 0) + (b[`wh_${f.code}`] || 0);
        row[f.code] = Math.round(acc[f.code] * 10) / 10;
      });
      return row;
    });
  }, [view.buckets]);
  return (
    <section className="pw-sheet pw-meters">
      <header className="pw-head">
        <h3>계량기 현재값</h3>
        <span className="pw-head-note">누적값 원본</span>
      </header>
      <table className="pw-table">
        <thead>
          <tr>
            <th scope="col">설비</th>
            <th scope="col">계량기</th>
            <th scope="col" className="is-num">누적 유효<small>Wh</small></th>
            <th scope="col" className="is-num">누적 무효<small>varh</small></th>
            <th scope="col" className="is-num">수신</th>
          </tr>
        </thead>
        <tbody>
          {meters.map((m) => {
            const ago = Math.max(0, Math.round((now - m.readAt) / 1000));
            const agoText = ago < 60 ? `${ago}초 전` : `${Math.floor(ago / 60)}분 전`;
            return (
              <tr key={m.code}>
                <td><strong>{m.code}</strong></td>
                <td className="pw-t-meter">{m.meterId}</td>
                <td className="is-num">{m.whTotal.toLocaleString()}</td>
                <td className="is-num">{m.varhTotal.toLocaleString()}</td>
                <td className={`is-num pw-t-status is-${m.status}`} title={new Date(m.readAt).toLocaleString()}>
                  {m.status === 'ok' ? agoText : `수신 지연 · ${agoText}`}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="pw-cum" aria-label="기간 누적 유효 전력량 설비별 선 그래프">
        <div className="pw-cum-inner">
          <div className="pw-cum-head">
            <span>기간 누적 사용량 <small>kWh</small></span>
            <span className="pw-cum-keys">
              {FURNACES.map((f) => <span key={f.code}><i style={{ background: BAR_COLORS[f.code] }} />{f.code}</span>)}
            </span>
          </div>
          <div className="pw-cum-chart">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={cum} margin={{ top: 6, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="#e8ebef" />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#c7cdd4' }} tick={{ fontSize: 11, fill: '#7d8793' }} interval="preserveStartEnd" minTickGap={14} />
                <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#7d8793' }} width={46} tickFormatter={(v) => fmtEnergy(v)} />
                <RTooltip content={<CumTooltip />} cursor={{ stroke: '#c7cdd4', strokeDasharray: '3 3' }} />
                {FURNACES.map((f) => (
                  <Line key={f.code} type="linear" dataKey={f.code} stroke={BAR_COLORS[f.code]} strokeWidth={1.6} dot={false} isAnimationActive={false} activeDot={{ r: 3, strokeWidth: 1.5, stroke: '#fff' }} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </section>
  );
}
