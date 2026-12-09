import { useCallback, useEffect, useMemo, useState } from 'react';
import Highcharts from 'highcharts/esm/highcharts';
import HighchartsReact from 'highcharts-react-official';
import { FURNACES } from '../../mocks/furnaceMock';
import { createPowerMock } from '../../mocks/powerMock';
import { getPowerSeries } from '../../api/equipment/powerUsageApi';
import './mobilePower.css';

/*
 * 모바일 > 전력량 — PC 설비관리 > 전력량의 폰 버전(KDX300 전력량계, 설비 6대).
 *   [오늘 · 7일 · 30일 · 지정] — 지정은 바로 아래 시작 · 끝(날짜 + 시)으로 검색, 기본 어제 08시 ~ 지금 / 사용량 추이(막대, 오늘은 시간별 · 나머지는 일별, 머리 오른쪽 [유효 · 무효] 전환 — 기본 유효) / 설비별(사용량 · 증감 · 역률, 맨 아래 합계)
 * 증감은 직전 같은 길이 기간 대비(오늘은 어제 같은 시각까지). 역률 = Wh / √(Wh² + varh²).
 * 데이터는 PC 화면과 같은 예시(mocks/powerMock) — DB API가 준비되면 USE_MOCK을 false로.
 */
const USE_MOCK = true;
const POLL_MS = 30000;
const HOUR = 3600000;
const PERIODS = [
  { key: 'today', label: '오늘' },
  { key: '7d', label: '7일' },
  { key: '30d', label: '30일' },
  { key: 'custom', label: '지정' },
];
const CUSTOM_HOURLY_MAX = 2 * 24 * HOUR; // 지정 기간이 이틀 이하면 시간별, 넘으면 일별 막대
// 사용량 추이 전환 — 단위가 달라 한 차트에 겹치지 않고 바꿔 본다(PC 전력량과 같음)
const METRICS = [
  { key: 'wh', label: '유효', unit: 'kWh' },
  { key: 'varh', label: '무효', unit: 'kvarh' },
];

const pad = (n) => String(n).padStart(2, '0');
const startOfDay = (ms, add = 0) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + add); return d.getTime(); };
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** 'YYYY-MM-DD' + 시(0~24) → ms */
const msOf = (date, h) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d, h).getTime(); };
/** 지정 기본 — 어제 08시 ~ 지금(끝은 지금 시각을 올린 정시, 조회는 지금에서 자른다) */
function defaultCustom(now) {
  return { fromDate: ymd(startOfDay(now, -1)), fromH: 8, toDate: ymd(now), toH: Math.min(24, new Date(now).getHours() + 1) };
}
function rangeOf(key, now, custom) {
  if (key === 'custom' && custom) {
    const from = msOf(custom.fromDate, custom.fromH);
    const to = Math.min(now, msOf(custom.toDate, custom.toH));
    const span = Math.max(HOUR, to - from);
    return { from, to, prevFrom: from - span, prevTo: from, unit: span <= CUSTOM_HOURLY_MAX ? 'hour' : 'day' };
  }
  if (key === '7d') return { from: startOfDay(now, -6), to: now, prevFrom: startOfDay(now, -13), prevTo: now - 7 * 24 * HOUR, unit: 'day' };
  if (key === '30d') return { from: startOfDay(now, -29), to: now, prevFrom: startOfDay(now, -59), prevTo: now - 30 * 24 * HOUR, unit: 'day' };
  return { from: startOfDay(now), to: now, prevFrom: startOfDay(now, -1), prevTo: now - 24 * HOUR, unit: 'hour' };
}
const pfOf = (wh, varh) => (wh > 0 || varh > 0 ? wh / Math.sqrt(wh * wh + varh * varh) : null);
const kwh = (v) => Math.round(v).toLocaleString();
const pct = (cur, prev) => {
  if (!(prev > 0)) return '-';
  const d = ((cur - prev) / prev) * 100;
  const r = Math.round(d);
  return r === 0 ? '±0%' : `${r > 0 ? '+' : '−'}${Math.abs(r)}%`;
};
// multiDay: 시간별인데 날짜가 바뀌는 기간(지정) — 막대 이름에 날짜를 붙이고, 축에는 시만(자정은 날짜) 보인다
const labelOf = (ts, unit, multiDay) => {
  const d = new Date(ts);
  if (unit !== 'hour') return `${d.getMonth() + 1}/${d.getDate()}`;
  return multiDay ? `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}시` : `${pad(d.getHours())}시`;
};

export default function MobilePower() {
  const [source] = useState(() => (USE_MOCK ? createPowerMock() : { getPowerSeries }));
  const [period, setPeriod] = useState('today');
  const [metric, setMetric] = useState('wh');
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  // 지정 기간 — draft: 입력 중인 값, custom: 검색 누른 값(조회 기준)
  const [custom, setCustom] = useState(null);
  const [draft, setDraft] = useState(() => defaultCustom(Date.now()));
  const [rangeErr, setRangeErr] = useState('');
  const pickPeriod = (key) => {
    if (key === 'custom' && !custom) {
      const d = defaultCustom(Date.now());
      setDraft(d);
      setCustom(d);
    }
    setPeriod(key);
  };
  const search = (e) => {
    e.preventDefault();
    if (!draft.fromDate || !draft.toDate) { setRangeErr('날짜를 고르세요.'); return; }
    const from = msOf(draft.fromDate, draft.fromH);
    const to = msOf(draft.toDate, draft.toH);
    if (to <= from) { setRangeErr('끝이 시작보다 뒤여야 합니다.'); return; }
    if (from >= Date.now()) { setRangeErr('시작이 지금보다 앞이어야 합니다.'); return; }
    if (to - from > 92 * 24 * HOUR) { setRangeErr('92일까지 조회할 수 있습니다.'); return; }
    setRangeErr('');
    setCustom({ ...draft });
  };

  const load = useCallback(() => {
    const now = Date.now();
    const w = rangeOf(period, now, custom);
    const hourNow = Math.floor(now / HOUR) * HOUR;
    return Promise.all([
      source.getPowerSeries({ from: w.from, to: w.to, unit: w.unit }),
      source.getPowerSeries({ from: w.prevFrom, to: w.prevTo, unit: w.unit }),
      source.getPowerSeries({ from: hourNow - HOUR, to: hourNow, unit: 'hour' }), // 지금 부하 = 마지막으로 끝난 한 시간 사용량
    ])
      .then(([cur, prev, lastHour]) => { setData({ period, unit: w.unit, multiDay: w.unit === 'hour' && ymd(w.from) !== ymd(w.to - 1), cur, prev, lastHour }); setError(false); })
      .catch(() => setError(true));
  }, [source, period, custom]);

  useEffect(() => {
    setData(null);
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  const view = useMemo(() => {
    if (!data) return null;
    const sum = (rows) => rows.reduce((a, r) => ({ wh: a.wh + r.wh, varh: a.varh + r.varh }), { wh: 0, varh: 0 });
    const bars = data.cur.buckets.map((ts) => ({ ts, kwh: data.cur.rows.filter((r) => r.ts === ts).reduce((a, r) => a + r[metric], 0) / 1000 }));
    const total = sum(data.cur.rows);
    const prevTotal = sum(data.prev.rows);
    const equips = FURNACES.map((f) => {
      const s = sum(data.cur.rows.filter((r) => r.code === f.code));
      const p = sum(data.prev.rows.filter((r) => r.code === f.code));
      return { code: f.code, kwh: s.wh / 1000, prevKwh: p.wh / 1000, pf: pfOf(s.wh, s.varh) };
    });
    const max = Math.max(1, ...equips.map((e) => e.kwh));
    return {
      bars,
      total: total.wh / 1000,
      chartTotal: total[metric] / 1000,
      prevTotal: prevTotal.wh / 1000,
      pf: pfOf(total.wh, total.varh),
      loadKw: sum(data.lastHour.rows).wh / 1000,
      equips: equips.map((e) => ({ ...e, ratio: e.kwh / max })),
    };
  }, [data, metric]);
  const unit = METRICS.find((m) => m.key === metric).unit;

  const options = useMemo(() => (view ? {
    chart: { type: 'column', animation: false, backgroundColor: 'transparent', spacing: [26, 4, 6, 0], style: { fontFamily: 'inherit' } },
    title: { text: null },
    credits: { enabled: false },
    exporting: { enabled: false },
    legend: { enabled: false },
    xAxis: {
      categories: view.bars.map((b) => labelOf(b.ts, data.unit, data.multiDay)),
      lineColor: '#c7cdd4',
      tickLength: 0,
      // 글자 기울이지 않고 건너뛰어 보이기(유효 · 무효 전환 때 모양이 바뀌지 않게)
      labels: {
        autoRotation: false,
        step: Math.max(1, Math.ceil(view.bars.length / 7)),
        // 날짜가 바뀌는 시간별 — 축에는 '08시'만, 자정은 '12/4'
        formatter() { const v = String(this.value); if (!data.multiDay) return v; const [md, hh] = v.split(' '); return hh === '00시' ? md : hh; },
        style: { fontSize: '11px', color: '#7d8793' },
      },
    },
    yAxis: {
      title: { text: unit, align: 'high', rotation: 0, offset: 0, x: 4, y: -10, textAlign: 'right', style: { fontSize: '11px', color: '#7d8793' } },
      gridLineColor: '#eef0f3',
      labels: { x: -4, style: { fontSize: '11px', color: '#7d8793' } },
    },
    tooltip: {
      useHTML: true,
      backgroundColor: 'rgba(255,255,255,.97)',
      borderColor: '#c7cdd4',
      borderRadius: 2,
      shadow: false,
      padding: 8,
      formatter() { return `<div style="font-size:12px"><span style="color:#7d8793">${this.x}</span> <b style="margin-left:6px;color:#1d2530">${kwh(this.y)}</b> <span style="color:#7d8793">${unit}</span></div>`; },
    },
    plotOptions: { column: { animation: false, borderWidth: 0, borderRadius: 0, pointPadding: 0.08, groupPadding: 0.06, color: '#5f6a76', states: { hover: { color: '#343b45' } } } },
    series: [{ name: '사용량', data: view.bars.map((b) => b.kwh) }],
  } : null), [view, data, unit]);

  return (
    <>
      <div className="mo-toolbar">
        <div className="mo-seg" role="group" aria-label="기간">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={period === p.key ? 'is-on' : undefined} aria-pressed={period === p.key} onClick={() => pickPeriod(p.key)}>{p.label}</button>
          ))}
        </div>
      </div>

      {/* 지정 — 시작 · 끝(날짜 + 시)을 고르고 검색 */}
      {period === 'custom' && (
        <form className="mo-card mo-pw-range" onSubmit={search} aria-label="기간 지정">
          {[['from', '시작', 0, 23], ['to', '끝', 1, 24]].map(([k, label, h0, h1]) => (
            <div key={k} className="mo-pw-range-row">
              <span>{label}</span>
              <input
                type="date"
                value={draft[`${k}Date`]}
                max={ymd(Date.now())}
                onChange={(e) => setDraft((d) => ({ ...d, [`${k}Date`]: e.target.value }))}
                aria-label={`${label} 날짜`}
              />
              <select className="mo-select" value={draft[`${k}H`]} onChange={(e) => setDraft((d) => ({ ...d, [`${k}H`]: Number(e.target.value) }))} aria-label={`${label} 시각`}>
                {Array.from({ length: h1 - h0 + 1 }, (_, i) => h0 + i).map((h) => <option key={h} value={h}>{pad(h)}:00</option>)}
              </select>
            </div>
          ))}
          <div className="mo-pw-range-foot">
            {rangeErr ? <p role="alert">{rangeErr}</p> : <small>끝이 지금보다 뒤면 지금까지</small>}
            <button type="submit">검색</button>
          </div>
        </form>
      )}

      <section className="mo-card" aria-label="사용량 추이">
        <header className="mo-card-head">
          <h2>사용량 추이</h2><span>{view ? `합계 ${kwh(view.chartTotal)} ${unit}` : ''}</span>
          <div className="mo-seg mo-pw-metric" role="group" aria-label="유효 · 무효 전력량">
            {METRICS.map((m) => (
              <button key={m.key} type="button" className={metric === m.key ? 'is-on' : undefined} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)}>{m.label}</button>
            ))}
          </div>
        </header>
        <div className="mo-pw-chart">
          {!view && <p className="mo-empty">{error ? '전력량을 불러오지 못했습니다.' : '불러오는 중…'}</p>}
          {view && <HighchartsReact highcharts={Highcharts} options={options} containerProps={{ className: 'mo-pw-hc' }} />}
        </div>
      </section>

      <section className="mo-card" aria-label="설비별 사용량">
        <header className="mo-card-head"><h2>설비별</h2><span>{view ? `지금 부하 ${kwh(view.loadKw)} kW` : ''}</span></header>
        {view && (
          <>
            <div className="mo-pw-row is-head" aria-hidden="true">
              <span className="mo-pw-name">설비</span><span className="mo-pw-bar" />
              <span className="mo-pw-kwh">kWh</span><span className="mo-pw-d">증감</span><span className="mo-pw-pf">역률</span>
            </div>
            {view.equips.map((e) => (
              <div key={e.code} className="mo-pw-row">
                <span className="mo-pw-name">{e.code}</span>
                <span className="mo-pw-bar"><i style={{ width: `${e.ratio * 100}%` }} /></span>
                <span className="mo-pw-kwh">{kwh(e.kwh)}</span>
                <span className="mo-pw-d">{pct(e.kwh, e.prevKwh)}</span>
                <span className="mo-pw-pf">{e.pf == null ? '-' : e.pf.toFixed(2)}</span>
              </div>
            ))}
            <div className="mo-pw-row is-total">
              <span className="mo-pw-name">합계</span><span className="mo-pw-bar" />
              <span className="mo-pw-kwh">{kwh(view.total)}</span>
              <span className="mo-pw-d">{pct(view.total, view.prevTotal)}</span>
              <span className="mo-pw-pf">{view.pf == null ? '-' : view.pf.toFixed(2)}</span>
            </div>
          </>
        )}
      </section>
    </>
  );
}
