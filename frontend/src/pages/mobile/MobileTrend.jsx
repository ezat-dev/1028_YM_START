import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Highcharts from 'highcharts/esm/highcharts';
import HighchartsReact from 'highcharts-react-official';
import { getTags, getSnapshotRange } from '../../api/monitoring/trendApi';
import {
  getEquipFromTag, isCpTag, isFlowTag, isSpTag,
  applyValueCorrection, buildTagColorMap, tagColor, CALM_COLORS, getSnapshotValue, parseTs,
} from '../../utils/trendScale';
import { DEMO_TAGS, DEMO_SP_TAGS, DEMO_RAMP_LEAD, makeDemoRows } from '../../mocks/trendMock';
import { useFullscreen } from '../../utils/fullscreen';
import '../../styles/fullscreen.css';
import './mobileTrend.css';

/*
 * 모바일 > TREND — 폰 세로 화면용 간단 추이.
 *   [호기 드롭다운] [1시간 · 6시간 · 24시간] / 꺾은선 그래프(전체 보기 = 그래프만 가로로 화면 가득) / 현재 값 · 최저 · 최고 / 태그 고르기(최대 4개)
 * 데이터는 PC TREND 첫 화면과 같은 예시 데이터(mocks/trendMock) — 실데이터가 쌓이면 DEMO를 false로.
 * 온도는 왼쪽 축, CP · 유량은 오른쪽 축. 15초마다 저절로 새로 그린다(멈춤 단추 없음).
 */
const EQUIPS = ['MBF1', 'MBF2', 'MBF3', 'MBF4', 'MBF5', 'MBF6'];
// tick · fmt: 시간 눈금 간격과 글자 — 폰 폭에 따라 자동으로 바뀌지 않게 기간마다 고정(어느 폰이든 5~7개)
const PERIODS = [
  { key: '1h', label: '1시간', ms: 3600000, tick: 15 * 60000, fmt: '{value:%H:%M}' },
  { key: '6h', label: '6시간', ms: 21600000, tick: 3600000, fmt: '{value:%H}시' },
  { key: '24h', label: '24시간', ms: 86400000, tick: 4 * 3600000, fmt: '{value:%H}시' },
];
const MAX_PICK = 4;
const REFRESH_MS = 15000;
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const DEMO = true; // 실제 스냅샷이 쌓이면 false — 그때부터 getSnapshotRange로 읽는다

const pad = (n) => String(n).padStart(2, '0');
const sqlDt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const nameOf = (t) => t.trendName || t.tagName || t.colName;
const isSide = (t) => isFlowTag(t) || isCpTag(t); // 오른쪽 축
const decOf = (t) => (isFlowTag(t) ? 2 : isCpTag(t) ? 3 : 1);

// PC TREND와 같은 차분한 색 — 색상은 두고 채도 · 밝기만 누른다
const muteCache = new Map();
function muteColor(hex) {
  if (!hex || hex[0] !== '#' || hex.length !== 7) return hex;
  if (CALM_COLORS.has(hex)) return hex; // 기본 단정 색은 그대로
  if (muteCache.has(hex)) return muteCache.get(hex);
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let sat = 0;
  const l0 = (max + min) / 2;
  const d = max - min;
  if (d) {
    sat = l0 > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  const yellowish = h > 0.1 && h < 0.24;
  const s2 = Math.min(sat, 0.58);
  const l2 = Math.min(Math.max(l0, 0.34), yellowish ? 0.38 : 0.46);
  const q = l2 < 0.5 ? l2 * (1 + s2) : l2 + s2 - l2 * s2;
  const p = 2 * l2 - q;
  const ch = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const out = `#${[ch(h + 1 / 3), ch(h), ch(h - 1 / 3)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
  muteCache.set(hex, out);
  return out;
}

/** 처음 고를 태그 — PC TREND 기본(SP 아닌 태그 · 예시면 demoDefault) 중 온도 먼저, 최대 4개 */
function defaultPick(list, equip) {
  const mine = list.filter((t) => getEquipFromTag(t) === equip);
  const base = mine.filter((t) => (t.demoDefault ?? !isSpTag(t)));
  const ordered = [...base.filter((t) => !isSide(t)), ...base.filter(isSide)];
  const pick = (ordered.length ? ordered : mine).slice(0, MAX_PICK);
  return pick.map((t) => t.colName);
}

export default function MobileTrend() {
  const demo = DEMO;
  const [realTags, setRealTags] = useState(null);
  const [equip, setEquip] = useState('MBF1');
  const [period, setPeriod] = useState('6h');
  const [picked, setPicked] = useState(() => defaultPick(DEMO_TAGS, 'MBF1'));
  const [rows, setRows] = useState([]);
  const [state, setState] = useState('loading'); // loading | ok | error
  const paused = false;
  // 전체 보기 — 그래프 칸만 화면 가득(폰은 가로로)
  const fsRef = useRef(null);
  const chartRef = useRef(null);
  const { full, pseudo, toggle: toggleFull } = useFullscreen(fsRef);
  const [note, setNote] = useState('');
  const anchorRef = useRef(Date.now() - DEMO_RAMP_LEAD);

  // 실제 태그 목록(예시를 끄면 이걸로)
  useEffect(() => {
    getTags().then((res) => setRealTags((res.data ?? []).filter((t) => t.enabled === 1))).catch(() => setRealTags([]));
  }, []);

  const tags = demo ? DEMO_TAGS : (realTags ?? []);
  const equipTags = useMemo(() => tags.filter((t) => getEquipFromTag(t) === equip), [tags, equip]);
  const colorMap = useMemo(() => buildTagColorMap(tags), [tags]);
  const colorOf = useCallback((t) => muteColor(tagColor(t, colorMap, tags)), [colorMap, tags]);
  const selList = useMemo(() => picked.map((c) => equipTags.find((t) => t.colName === c)).filter(Boolean), [picked, equipTags]);

  // 호기 · 예시 여부가 바뀌면 기본 태그로
  const resetPick = (list, eq) => setPicked(defaultPick(list, eq));
  const pickEquip = (eq) => { setEquip(eq); resetPick(tags, eq); };
  const togglePick = (col) => {
    setNote('');
    setPicked((cur) => {
      if (cur.includes(col)) return cur.filter((c) => c !== col);
      if (cur.length >= MAX_PICK) { setNote(`태그는 ${MAX_PICK}개까지 고를 수 있습니다. 하나를 빼고 고르세요.`); return cur; }
      // 오른쪽 축은 한 가지 단위만 — CP와 유량은 같이 못 넣는다
      const t = equipTags.find((x) => x.colName === col);
      const clash = t && isSide(t) && cur.some((c) => {
        const o = equipTags.find((x) => x.colName === c);
        return o && isSide(o) && isCpTag(o) !== isCpTag(t);
      });
      if (clash) { setNote('CP와 유량은 단위가 달라 같이 볼 수 없습니다. 하나를 빼고 고르세요.'); return cur; }
      return [...cur, col];
    });
  };

  // 조회 — 기간이 바뀌거나 15초마다(멈춤이 아니면)
  const load = useCallback(async () => {
    const ms = PERIODS.find((p) => p.key === period).ms;
    const to = new Date();
    const from = new Date(to.getTime() - ms);
    if (demo) {
      setRows(makeDemoRows(sqlDt(from), sqlDt(to), anchorRef.current));
      setState('ok');
      return;
    }
    try {
      const res = await getSnapshotRange(sqlDt(from), sqlDt(to));
      setRows(Array.isArray(res.data) ? res.data : []);
      setState('ok');
    } catch {
      setState('error');
    }
  }, [demo, period]);
  useEffect(() => {
    load();
    if (paused) return undefined;
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, paused]);

  // PV 태그의 짝 SP 태그 — 이름의 'PV'를 'SP'로 바꾼 태그(같은 호기). 예시는 존별 SP(DEMO_SP_TAGS)도 같이 찾는다
  const spPool = useMemo(() => [...equipTags, ...(demo ? DEMO_SP_TAGS.filter((t) => getEquipFromTag(t) === equip) : [])].filter(isSpTag), [equipTags, demo, equip]);
  const spOf = useCallback((t) => {
    if (isSpTag(t)) return null;
    const want = nameOf(t).replace(/\bPV\b/i, 'SP').toLowerCase();
    return spPool.find((x) => nameOf(x).toLowerCase() === want) ?? null;
  }, [spPool]);

  // 현재 값 · 최저 · 최고 (+ 짝 SP의 현재 값)
  const statTags = useMemo(() => [...selList, ...equipTags.filter((t) => !picked.includes(t.colName))], [selList, equipTags, picked]);
  const stats = useMemo(() => statTags.map((t) => {
    const valsOf = (tag) => rows.map((r) => applyValueCorrection(parseFloat(getSnapshotValue(r, tag)), tag)).filter((v) => !Number.isNaN(v));
    const vals = valsOf(t);
    const dec = decOf(t);
    if (!vals.length) return { t, na: true };
    const spTag = spOf(t);
    const spVals = spTag ? valsOf(spTag) : [];
    const sp = spVals.length ? String(+spVals[spVals.length - 1].toFixed(dec)) : null;
    return { t, sp, last: vals[vals.length - 1].toFixed(dec), min: Math.min(...vals).toFixed(dec), max: Math.max(...vals).toFixed(dec) };
  }), [statTags, rows, spOf]);

  useEffect(() => {
    const el = fsRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => chartRef.current?.chart?.reflow());
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => { const id = setTimeout(() => chartRef.current?.chart?.reflow(), 80); return () => clearTimeout(id); }, [full, pseudo]);

  const hasSide = selList.some(isSide);
  const periodDef = PERIODS.find((p) => p.key === period);
  const hasMain = selList.some((t) => !isSide(t));
  const sideList = selList.filter(isSide);
  const sideUnit = sideList.length && sideList.every(isCpTag) ? '%' : null;

  const options = useMemo(() => ({
    chart: { type: 'line', animation: false, backgroundColor: 'transparent', spacing: [26, 4, 6, 0], style: { fontFamily: 'inherit' }, zooming: { type: undefined } },
    time: { timezone: LOCAL_TZ },
    title: { text: null },
    credits: { enabled: false },
    exporting: { enabled: false },
    legend: { enabled: false },
    xAxis: {
      type: 'datetime',
      lineColor: '#c7cdd4',
      tickLength: 0,
      tickInterval: periodDef.tick,
      labels: { format: periodDef.fmt, autoRotation: false, style: { fontSize: '11px', color: '#7d8793', whiteSpace: 'nowrap' } },
      crosshair: { color: '#c7cdd4', width: 1 },
    },
    yAxis: [
      // 단위는 축 맨 위에 한 번 — 왼쪽 온도(°C), 오른쪽은 CP만이면 %
      { title: { text: '°C', align: 'high', rotation: 0, offset: 0, x: 4, y: -10, textAlign: 'right', style: { fontSize: '11px', color: '#7d8793' } }, gridLineColor: '#eef0f3', labels: { x: -4, style: { fontSize: '11px', color: '#7d8793' } }, visible: hasMain || !hasSide },
      { title: { text: sideUnit, align: 'high', rotation: 0, offset: 0, x: -4, y: -10, textAlign: 'left', style: { fontSize: '11px', color: '#7d8793' } }, opposite: true, gridLineWidth: 0, labels: { x: 4, style: { fontSize: '11px', color: '#7d8793' } }, visible: hasSide },
    ],
    tooltip: {
      shared: true,
      useHTML: true,
      outside: false,
      backgroundColor: 'rgba(255,255,255,.97)',
      borderColor: '#c7cdd4',
      borderRadius: 2,
      shadow: false,
      padding: 8,
      stickOnContact: true,
      formatter() {
        const d = new Date(this.x);
        const head = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
        const lines = (this.points ?? []).map((p) => `<div style="display:flex;gap:8px;align-items:center;line-height:20px"><span style="width:10px;height:2px;background:${p.color}"></span><span style="color:#4d5966">${p.series.name}</span><b style="margin-left:auto;padding-left:12px;font-weight:600;color:#1d2530">${Number(p.y).toFixed(p.series.options.custom?.dec ?? 1)}</b></div>`).join('');
        return `<div style="font-size:12.5px;min-width:150px"><div style="color:#7d8793;margin-bottom:4px">${head}</div>${lines}</div>`;
      },
    },
    plotOptions: { series: { animation: false, lineWidth: 1.6, marker: { enabled: false }, states: { hover: { lineWidth: 2 } }, turboThreshold: 0 } },
    series: selList.map((t) => {
      const data = [];
      rows.forEach((r) => {
        const ts = parseTs(r.record_time || r.recordTime);
        const v = applyValueCorrection(parseFloat(getSnapshotValue(r, t)), t);
        if (ts && !Number.isNaN(v)) data.push([ts, v]);
      });
      return { name: nameOf(t), data, color: colorOf(t), yAxis: isSide(t) ? 1 : 0, dashStyle: isSpTag(t) ? 'Dash' : 'Solid', custom: { dec: decOf(t) } };
    }),
  }), [selList, rows, colorOf, hasMain, hasSide, sideUnit, periodDef]);

  const empty = state === 'ok' && !stats.some((s) => !s.na);

  return (
    <>
      <div className="mo-toolbar">
        <select className="mo-select mo-tr-select" value={equip} onChange={(e) => pickEquip(e.target.value)} aria-label="호기">
          {EQUIPS.map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <div className="mo-seg" role="group" aria-label="기간">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={p.key === period ? 'is-on' : undefined} aria-pressed={p.key === period} onClick={() => setPeriod(p.key)}>{p.label}</button>
          ))}
        </div>
      </div>

      <section ref={fsRef} className={`mo-card fs-able mo-tr-fs${full ? ' is-full' : ''}${pseudo ? ' is-pseudo-full' : ''}`} aria-label="추이 그래프">
        <header className="mo-card-head">
          <h2>{equip} 추이</h2>
          {full && selList.length > 0 && (
            <span className="mo-tr-legend">
              {selList.map((t) => <span key={t.colName}><i style={{ background: colorOf(t) }} />{nameOf(t)}</span>)}
            </span>
          )}
          <button type="button" className="mo-full-btn" onClick={toggleFull}>{full ? '닫기' : '전체 보기'}</button>
        </header>
        <div className="mo-tr-chart">
          {state === 'error' && <p className="mo-empty">추이를 불러오지 못했습니다. 잠시 뒤 다시 시도합니다.</p>}
          {state !== 'error' && !selList.length && <p className="mo-empty">{equipTags.length ? '아래에서 볼 태그를 고르세요.' : '이 호기에 등록된 태그가 없습니다.'}</p>}
          {state !== 'error' && selList.length > 0 && empty && <p className="mo-empty">이 기간에 기록이 없습니다.</p>}
          {state !== 'error' && selList.length > 0 && !empty && (
            <HighchartsReact ref={chartRef} highcharts={Highcharts} options={options} containerProps={{ className: 'mo-tr-hc' }} />
          )}
        </div>
      </section>

      <section className="mo-card" aria-label="현재 값">
        <header className="mo-card-head"><h2>현재 값</h2></header>
        {note && <p className="mo-tr-note">{note}</p>}
        {!equipTags.length && <p className="mo-empty">{demo ? '태그가 없습니다.' : realTags === null ? '불러오는 중…' : '이 호기에 등록된 태그가 없습니다.'}</p>}
        {stats.map((s) => {
          const on = picked.includes(s.t.colName);
          return (
            <button key={s.t.colName} type="button" className={`mo-row mo-tr-row${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => togglePick(s.t.colName)}>
              <span className="mo-tr-key" style={{ background: on ? colorOf(s.t) : 'transparent' }} aria-hidden="true" />
              <span className="mo-row-main">
                <b>{nameOf(s.t)}</b>
                <small>{s.na ? '기록 없음' : `최저 ${s.min} · 최고 ${s.max}`}</small>
              </span>
              {s.sp != null && <span className="mo-tr-sp">SP {s.sp}</span>}
              <span className="mo-tr-val">{s.na ? '-' : s.last}</span>
            </button>
          );
        })}
      </section>
    </>
  );
}
