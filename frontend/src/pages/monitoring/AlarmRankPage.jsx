import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { getFolders, getHistoryRange } from '../../api/monitoring/alarmApi';
import './AlarmRankPage.css';

/*
 * 모니터링 > 경보랭킹 — "무엇이 자주 · 오래 문제인가"를 보는 분석 화면(이력 목록은 경보모니터링이 맡는다).
 *   위: 조회 줄(기간 · 설비 · 이력 보기 · 엑셀)
 *   아래 2×2: ① 발생 추이(날짜별 · 시간대별)  ② 설비별(건수 · 증감 · 평균 조치 · 미해제)
 *            ③ 메시지 × 설비 교차표            ④ 먼저 손볼 알람(자주 · 오래)
 * 숫자 · 막대 · 칸을 누르면 그 조건이 걸린 채 경보모니터링 이력으로 넘어간다.
 * 모든 값은 알람 이력(발생 · 해제 시각)으로 이 화면에서 계산한다 — 서버 · DB 변경 없음.
 */

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sqlDt = (d) => `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function monthsAgo(now, n) {
  const d = new Date(now);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return startOfDay(d);
}
const toMs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : NaN);
const dayKey = (s) => String(s ?? '').replace('T', ' ').slice(0, 10);
const hm16 = (s) => String(s ?? '').replace('T', ' ').slice(0, 16);

/** 걸린 시간 — 2일 3시간 · 1시간 5분 · 12분 */
function dur(ms) {
  if (!Number.isFinite(ms)) return '-';
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mi = m % 60;
  if (d) return `${d}일 ${h}시간`;
  if (h) return `${h}시간 ${mi}분`;
  return `${mi}분`;
}
const fmtN = (n) => Number(n || 0).toLocaleString('ko-KR');
function delta(cur, prev) {
  if (prev == null) return '';
  const d = cur - prev;
  if (d === 0) return '±0';
  return d > 0 ? `+${fmtN(d)}` : `−${fmtN(-d)}`;
}
const avgOf = (list) => (list.length ? list.reduce((s, x) => s + x, 0) / list.length : NaN);
const dursOf = (list) => list.filter((a) => a.clearTime).map((a) => toMs(a.clearTime) - toMs(a.occurTime)).filter((x) => Number.isFinite(x) && x >= 0);
const byName = (x, y) => String(x).localeCompare(String(y), 'ko', { numeric: true });

const PERIODS = [
  { key: 'today', label: '오늘' },
  { key: 'week', label: '7일' },
  { key: 'month', label: '1개월' },
  { key: 'quarter', label: '3개월' },
];

/** 기간 → [시작, 끝) 과 바로 앞 같은 길이의 기간 */
function rangeOf(key, customFrom, customTo) {
  const now = new Date();
  const today = startOfDay(now);
  let from;
  let to = now;
  if (key === 'today') from = today;
  else if (key === 'week') from = addDays(today, -6);
  else if (key === 'month') from = monthsAgo(now, 1);
  else if (key === 'quarter') from = monthsAgo(now, 3);
  else {
    const a = customFrom <= customTo ? customFrom : customTo;
    const b = customFrom <= customTo ? customTo : customFrom;
    from = new Date(`${a}T00:00:00`);
    to = addDays(new Date(`${b}T00:00:00`), 1);
    if (to > now) to = now;
  }
  const span = to - from;
  return { from, to, prevFrom: new Date(from.getTime() - span), prevTo: from };
}

const REPEAT_MIN = 2; // 같은 설비에서 같은 알람이 하루 2번 이상 = 반복

export default function AlarmRankPage() {
  const navigate = useNavigate();
  const { toast, showToast } = useToast();

  const [period, setPeriod] = useState('month');
  const [customFrom, setCustomFrom] = useState(() => ymd(monthsAgo(new Date(), 1)));
  const [customTo, setCustomTo] = useState(() => ymd(new Date()));
  const [folderSel, setFolderSel] = useState(''); // folderId
  const [folders, setFolders] = useState([]);
  const [cur, setCur] = useState([]);
  const [prev, setPrev] = useState([]);
  const [loading, setLoading] = useState(false);
  const [trendMode, setTrendMode] = useState('date'); // date | hour
  const [fixSort, setFixSort] = useState('count'); // count | long
  const rangeRef = useRef(rangeOf('month'));
  const reqRef = useRef(0);

  const load = useCallback(async (key, cf, ct) => {
    const r = rangeOf(key, cf, ct);
    rangeRef.current = r;
    const req = ++reqRef.current;
    setLoading(true);
    try {
      const [a, b] = await Promise.all([
        getHistoryRange(sqlDt(r.from), sqlDt(new Date(r.to.getTime() - 1000))),
        getHistoryRange(sqlDt(r.prevFrom), sqlDt(new Date(r.prevTo.getTime() - 1000))),
      ]);
      if (req !== reqRef.current) return;
      setCur(a.data ?? []);
      setPrev(b.data ?? []);
    } catch (e) {
      if (req === reqRef.current) showToast('알람 이력을 불러오지 못했습니다.', 'error');
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    getFolders().then((res) => setFolders((res.data ?? []).slice().sort((x, y) => byName(x.folderName, y.folderName)))).catch(() => {});
    load('month');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickPeriod = (key) => { setPeriod(key); load(key); };
  const applyCustom = () => { setPeriod('custom'); load('custom', customFrom, customTo); };

  const r = rangeRef.current;
  const fromDay = ymd(r.from);
  const toDay = ymd(new Date(r.to.getTime() - 1));
  const isHourly = period === 'today';
  const byHour = isHourly || trendMode === 'hour';

  // 설비 거르기
  const rows = useMemo(() => (folderSel ? cur.filter((a) => String(a.folderId) === String(folderSel)) : cur), [cur, folderSel]);
  const prows = useMemo(() => (folderSel ? prev.filter((a) => String(a.folderId) === String(folderSel)) : prev), [prev, folderSel]);
  const shownFolders = useMemo(() => (folderSel ? folders.filter((f) => String(f.folderId) === String(folderSel)) : folders), [folders, folderSel]);

  // ── 요약 ──
  const stats = useMemo(() => {
    const calc = (list) => ({ total: list.length, avg: avgOf(dursOf(list)), open: list.filter((a) => !a.clearTime).length, folders: new Set(list.map((a) => a.folderId)).size });
    return { c: calc(rows), p: calc(prows) };
  }, [rows, prows]);

  // ── 알람별(설비 + 메시지) 묶음 — ④와 요약의 반복 수 ──
  const groups = useMemo(() => {
    const m = new Map();
    rows.forEach((a) => {
      const k = `${a.folderId}|${a.alarmMsg}`;
      if (!m.has(k)) m.set(k, { key: k, folderId: a.folderId, folderName: a.folderName, msg: a.alarmMsg, count: 0, days: new Map(), list: [], open: 0, last: '' });
      const g = m.get(k);
      g.count += 1;
      g.list.push(a);
      const dk = dayKey(a.occurTime);
      g.days.set(dk, (g.days.get(dk) || 0) + 1);
      if (!a.clearTime) g.open += 1;
      const oc = String(a.occurTime ?? '');
      if (oc > g.last) g.last = oc;
    });
    return [...m.values()].map((g) => {
      const durs = dursOf(g.list);
      return {
        ...g,
        repeatDays: [...g.days.values()].filter((n) => n >= REPEAT_MIN).length,
        avg: avgOf(durs),
        max: durs.length ? Math.max(...durs) : NaN,
      };
    });
  }, [rows]);
  const repeatKinds = groups.filter((g) => g.repeatDays > 0).length;

  // ── ① 발생 추이 ──
  const trend = useMemo(() => {
    const countBy = (list, keyFn) => { const m = new Map(); list.forEach((a) => { const k = keyFn(a); m.set(k, (m.get(k) || 0) + 1); }); return m; };
    if (byHour) {
      const hourOf = (a) => Number(String(a.occurTime ?? '').replace('T', ' ').slice(11, 13));
      const c = countBy(rows, hourOf);
      const p = countBy(prows, hourOf);
      return Array.from({ length: 24 }, (_, h) => ({ key: h, label: `${h}시`, cnt: c.get(h) || 0, prev: p.get(h) || 0, day: null }));
    }
    const c = countBy(rows, (a) => dayKey(a.occurTime));
    const p = countBy(prows, (a) => dayKey(a.occurTime));
    const out = [];
    for (let i = 0; i < 400; i += 1) {
      const d = addDays(r.from, i);
      if (d >= r.to) break;
      const k = ymd(d);
      out.push({ key: k, label: `${d.getMonth() + 1}/${d.getDate()}`, cnt: c.get(k) || 0, prev: p.get(ymd(addDays(r.prevFrom, i))) || 0, day: k });
    }
    return out;
  }, [rows, prows, byHour, r]);
  const trendMax = Math.max(1, ...trend.map((t) => Math.max(t.cnt, t.prev)));
  const peak = trend.reduce((mx, t) => (t.cnt > (mx?.cnt ?? 0) ? t : mx), null);

  // ── ② 설비별 ──
  const byFolder = useMemo(() => shownFolders.map((f) => {
    const mine = rows.filter((a) => String(a.folderId) === String(f.folderId));
    return {
      folderId: f.folderId,
      name: f.folderName,
      count: mine.length,
      prev: prows.filter((a) => String(a.folderId) === String(f.folderId)).length,
      avg: avgOf(dursOf(mine)),
      open: mine.filter((a) => !a.clearTime).length,
    };
  }).sort((a, b) => b.count - a.count || byName(a.name, b.name)), [shownFolders, rows, prows]);
  const folderMax = Math.max(1, ...byFolder.map((f) => f.count));

  // ── ③ 메시지 × 설비 ──
  const matrix = useMemo(() => {
    const byMsg = new Map();
    rows.forEach((a) => {
      if (!byMsg.has(a.alarmMsg)) byMsg.set(a.alarmMsg, { msg: a.alarmMsg, total: 0, cells: new Map() });
      const m = byMsg.get(a.alarmMsg);
      m.total += 1;
      m.cells.set(String(a.folderId), (m.cells.get(String(a.folderId)) || 0) + 1);
    });
    return [...byMsg.values()].sort((a, b) => b.total - a.total || byName(a.msg, b.msg));
  }, [rows]);
  const matrixMax = Math.max(0, ...matrix.flatMap((m) => [...m.cells.values()]));

  // ── ④ 먼저 손볼 알람 ──
  const fixList = useMemo(() => {
    const list = groups.slice();
    const mx = (g) => (Number.isFinite(g.max) ? g.max : -1);
    if (fixSort === 'long') list.sort((a, b) => mx(b) - mx(a) || b.count - a.count);
    else list.sort((a, b) => b.count - a.count || b.repeatDays - a.repeatDays || mx(b) - mx(a));
    return list;
  }, [groups, fixSort]);

  // ── 경보모니터링으로 — 조건을 걸고 ──
  const goHistory = ({ from = fromDay, to = toDay, folderId = folderSel, msg } = {}) => {
    const q = new URLSearchParams({ from, to });
    if (folderId) q.set('folder', folderId);
    if (msg) q.set('msg', msg);
    navigate(`/monitoring/alarm?${q.toString()}`);
  };

  // ── 엑셀 ──
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
      { 항목: '기간', 이번: `${fromDay} ~ ${toDay}`, 지난: `${ymd(r.prevFrom)} ~ ${ymd(new Date(r.prevTo.getTime() - 1))}` },
      { 항목: '발생(건)', 이번: stats.c.total, 지난: stats.p.total },
      { 항목: '평균 조치', 이번: dur(stats.c.avg), 지난: dur(stats.p.avg) },
      { 항목: '미해제(건)', 이번: stats.c.open, 지난: stats.p.open },
      { 항목: '반복 알람(종류)', 이번: repeatKinds },
    ]), '요약');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byFolder.map((f) => ({
      설비: f.name, '발생(건)': f.count, '지난 같은 기간': f.prev, 증감: f.count - f.prev, '평균 조치': dur(f.avg), 미해제: f.open,
    }))), '설비별');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(matrix.map((m) => {
      const row = { 메시지: m.msg };
      shownFolders.forEach((f) => { row[f.folderName] = m.cells.get(String(f.folderId)) || 0; });
      row.합계 = m.total;
      return row;
    })), '메시지x설비');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fixList.map((g, i) => ({
      순위: i + 1, 메시지: g.msg, 설비: g.folderName, '발생(회)': g.count, '반복된 날': g.repeatDays, '평균 조치': dur(g.avg), '최장 조치': dur(g.max), 미해제: g.open, '마지막 발생': hm16(g.last),
    }))), '알람별');
    XLSX.writeFile(wb, `경보분석_${fromDay}_${toDay}.xlsx`);
  };

  const prevLabel = period === 'today' ? '어제' : '지난 같은 기간';
  const empty = !loading && rows.length === 0;
  const xStep = Math.max(1, Math.ceil(trend.length / 10));

  return (
    <div className="mes-page mes-page-fill ar-page">
      {/* ── 조회 줄 ── */}
      <header className="ar-top">
        <h2 className="mes-page-title">경보랭킹</h2>
        <div className="ar-seg" role="group" aria-label="기간">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={period === p.key ? 'is-on' : ''} aria-pressed={period === p.key} onClick={() => pickPeriod(p.key)}>{p.label}</button>
          ))}
        </div>
        <input type="date" className="mes-field-inline ar-date" value={period === 'custom' ? customFrom : fromDay} max={ymd(new Date())}
          onChange={(e) => { setCustomFrom(e.target.value); if (period !== 'custom') setCustomTo(toDay); setPeriod('custom'); }} aria-label="시작일" />
        <span className="ar-tilde" aria-hidden="true">~</span>
        <input type="date" className="mes-field-inline ar-date" value={period === 'custom' ? customTo : toDay} max={ymd(new Date())}
          onChange={(e) => { setCustomTo(e.target.value); if (period !== 'custom') setCustomFrom(fromDay); setPeriod('custom'); }} aria-label="종료일" />
        {period === 'custom' && <button type="button" className="mes-btn mes-btn-secondary ar-btn" onClick={applyCustom} disabled={loading}>조회</button>}
        <select className="mes-field-inline ar-sel" value={folderSel} onChange={(e) => setFolderSel(e.target.value)} aria-label="설비">
          <option value="">전체 설비</option>
          {folders.map((f) => <option key={f.folderId} value={f.folderId}>{f.folderName}</option>)}
        </select>
        <span className="ar-top-gap" />
        <button type="button" className="mes-btn mes-btn-secondary ar-btn" onClick={() => goHistory()}>이력 보기</button>
        <button type="button" className="mes-btn mes-btn-secondary ar-btn" onClick={exportExcel} disabled={!rows.length}>엑셀</button>
      </header>

      {/* ── 2×2 ── */}
      <div className="ar-grid">
        {/* ① 발생 추이 */}
        <section className="ar-card" aria-label="발생 추이">
          <header className="ar-card-head">
            <h3>{byHour ? '시간대별 발생' : '날짜별 발생'}</h3>
            <span className="ar-card-meta">{peak && peak.cnt ? `가장 많은 ${byHour ? '시간' : '날'} ${peak.label} · ${peak.cnt}건` : ''}</span>
            {!isHourly && (
              <div className="ar-seg is-sm" role="group" aria-label="추이 단위">
                <button type="button" className={trendMode === 'date' ? 'is-on' : ''} aria-pressed={trendMode === 'date'} onClick={() => setTrendMode('date')}>날짜별</button>
                <button type="button" className={trendMode === 'hour' ? 'is-on' : ''} aria-pressed={trendMode === 'hour'} onClick={() => setTrendMode('hour')}>시간대별</button>
              </div>
            )}
          </header>
          <div className="ar-chart">
            <div className="ar-yaxis" aria-hidden="true"><span>{trendMax}</span><span>{Math.round(trendMax / 2)}</span><span>0</span></div>
            <div className="ar-plot">
              <div className="ar-bars" role="img" aria-label={`${byHour ? '시간대별' : '날짜별'} 발생 건수`}>
                {trend.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`ar-bar${peak && t.key === peak.key && t.cnt ? ' is-peak' : ''}`}
                    style={{ '--h': `${(t.cnt / trendMax) * 100}%`, '--p': `${(t.prev / trendMax) * 100}%` }}
                    title={`${t.label} ${t.cnt}건 · ${prevLabel} ${t.prev}건`}
                    onClick={() => (t.day ? goHistory({ from: t.day, to: t.day }) : goHistory())}
                    disabled={!t.cnt}
                  >
                    <i className="ar-prev" />
                  </button>
                ))}
              </div>
              <div className="ar-xaxis" aria-hidden="true">
                {trend.map((t, i) => <span key={t.key}>{i % xStep === 0 || i === trend.length - 1 ? t.label : ''}</span>)}
              </div>
            </div>
          </div>
          <p className="ar-legend"><span className="ar-key is-bar" />이번 기간<span className="ar-key is-prev" />{prevLabel}</p>
        </section>

        {/* ② 설비별 */}
        <section className="ar-card" aria-label="설비별 발생">
          <header className="ar-card-head">
            <h3>설비별 발생</h3>
            <span className="ar-card-meta">줄을 누르면 그 설비 이력</span>
          </header>
          <div className="ar-scroll">
            <table className="ar-table">
              <colgroup><col style={{ width: 68 }} /><col /><col style={{ width: 58 }} /><col style={{ width: 58 }} /><col style={{ width: 96 }} /><col style={{ width: 62 }} /></colgroup>
              <thead><tr><th>설비</th><th>발생</th><th>건수</th><th>증감</th><th>평균 조치</th><th>미해제</th></tr></thead>
              <tbody>
                {byFolder.map((f) => (
                  <tr key={f.folderId} className="is-link" onClick={() => goHistory({ folderId: f.folderId })}>
                    <td className="is-c is-strong">{f.name}</td>
                    <td><span className="ar-hbar"><i style={{ width: `${(f.count / folderMax) * 100}%` }} /></span></td>
                    <td className="is-r is-strong">{fmtN(f.count)}</td>
                    <td className="is-r is-sub">{delta(f.count, f.prev)}</td>
                    <td className="is-r">{dur(f.avg)}</td>
                    <td className={`is-r${f.open ? ' is-strong' : ' is-sub'}`}>{f.open || '-'}</td>
                  </tr>
                ))}
                {!byFolder.length && <tr><td colSpan={6} className="ar-empty">설비 목록이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {/* ③ 메시지 × 설비 */}
        <section className="ar-card" aria-label="메시지별 설비별 발생">
          <header className="ar-card-head">
            <h3>메시지 × 설비</h3>
            <span className="ar-card-meta">{matrix.length}종 · 칸을 누르면 그 설비 · 메시지 이력</span>
          </header>
          <div className="ar-scroll">
            <table className="ar-table ar-mx">
              <colgroup><col className="ar-mx-c-msg" />{shownFolders.map((f) => <col key={f.folderId} />)}<col /></colgroup>
              <thead>
                <tr>
                  <th>메시지</th>
                  {shownFolders.map((f) => <th key={f.folderId}>{f.folderName}</th>)}
                  <th>합계</th>
                </tr>
              </thead>
              <tbody>
                {matrix.map((m) => (
                  <tr key={m.msg}>
                    <td className="ar-mx-msg" title={m.msg}>{m.msg}</td>
                    {shownFolders.map((f) => {
                      const n = m.cells.get(String(f.folderId)) || 0;
                      return (
                        <td
                          key={f.folderId}
                          className={`is-c${n ? ' is-link' : ' is-zero'}${n && n === matrixMax ? ' is-max' : ''}`}
                          onClick={n ? () => goHistory({ folderId: f.folderId, msg: m.msg }) : undefined}
                          title={n ? `${f.folderName} · ${m.msg} ${n}건` : undefined}
                        >
                          {n || '·'}
                        </td>
                      );
                    })}
                    <td className="is-c is-strong is-link" onClick={() => goHistory({ folderId: '', msg: m.msg })}>{m.total}</td>
                  </tr>
                ))}
                {empty && <tr><td colSpan={shownFolders.length + 2} className="ar-empty">이 기간에 알람이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {/* ④ 먼저 손볼 알람 */}
        <section className="ar-card" aria-label="먼저 손볼 알람">
          <header className="ar-card-head">
            <h3>먼저 손볼 알람</h3>
            <span className="ar-card-meta" title={`반복된 날 = 같은 설비에서 같은 알람이 하루 ${REPEAT_MIN}번 이상 난 날`}>반복된 날 = 하루 {REPEAT_MIN}번 이상</span>
            <div className="ar-seg is-sm" role="group" aria-label="정렬">
              <button type="button" className={fixSort === 'count' ? 'is-on' : ''} aria-pressed={fixSort === 'count'} onClick={() => setFixSort('count')}>자주 나는</button>
              <button type="button" className={fixSort === 'long' ? 'is-on' : ''} aria-pressed={fixSort === 'long'} onClick={() => setFixSort('long')}>오래 걸린</button>
            </div>
          </header>
          <div className="ar-scroll">
            <table className="ar-table">
              <colgroup><col style={{ width: 46 }} /><col /><col style={{ width: 66 }} /><col style={{ width: 58 }} /><col style={{ width: 52 }} /><col style={{ width: 92 }} /><col style={{ width: 92 }} /></colgroup>
              <thead><tr><th>순위</th><th>메시지</th><th>설비</th><th>발생</th><th title="같은 알람이 하루 2번 이상 난 날 수">반복</th><th>평균 조치</th><th>최장 조치</th></tr></thead>
              <tbody>
                {fixList.map((g, i) => (
                  <tr key={g.key} className="is-link" onClick={() => goHistory({ folderId: g.folderId, msg: g.msg })} title={`마지막 발생 ${hm16(g.last)}${g.open ? ` · 미해제 ${g.open}건` : ''}`}>
                    <td className="is-c is-sub">{i + 1}</td>
                    <td className="ar-fix-msg">{g.msg}{g.open > 0 && <small>미해제 {g.open}</small>}</td>
                    <td className="is-c">{g.folderName}</td>
                    <td className={`is-r${fixSort === 'count' ? ' is-strong' : ''}`}>{g.count}회</td>
                    <td className={`is-r${g.repeatDays ? '' : ' is-sub'}`}>{g.repeatDays ? `${g.repeatDays}일` : '-'}</td>
                    <td className="is-r">{dur(g.avg)}</td>
                    <td className={`is-r${fixSort === 'long' ? ' is-strong' : ''}`}>{dur(g.max)}</td>
                  </tr>
                ))}
                {empty && <tr><td colSpan={7} className="ar-empty">이 기간에 알람이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {loading && <div className="ar-loading" aria-live="polite">불러오는 중…</div>}
      <Toast toast={toast} />
    </div>
  );
}
