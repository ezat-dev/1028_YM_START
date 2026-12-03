import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getFolders, getHistoryRange } from '../../api/monitoring/alarmApi';
import './mobileRank.css';

/*
 * 모바일 > 랭킹 — PC 경보랭킹(분석)의 폰 버전. 알람 이력(실제 DB)으로 화면에서 계산한다.
 *   기간(오늘 · 7일 · 1개월) / 숫자 4칸(발생 · 평균 조치 · 반복 알람 · 미해제, 증감은 바로 앞 같은 길이 기간 대비)
 *   설비별 발생(막대 · 건수 · 증감 · 평균 조치, 머리 줄에 칸 이름) / 알람 순위 10개(자주 나는 · 오래 걸린)
 * 줄을 누르면 모바일 알람 화면으로.
 */
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sqlDt = (d) => `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function monthAgo(now) {
  const d = new Date(now);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return startOfDay(d);
}
const toMs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : NaN);
const dayKey = (s) => String(s ?? '').replace('T', ' ').slice(0, 10);
const byName = (x, y) => String(x).localeCompare(String(y), 'ko', { numeric: true });

function dur(ms) {
  if (!Number.isFinite(ms)) return '-';
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d) return h ? `${d}일 ${h}시간` : `${d}일`;
  if (h) return m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`;
  return `${m % 60}분`;
}
function delta(cur, prev) {
  const d = cur - prev;
  if (d === 0) return '±0';
  return d > 0 ? `+${d}` : `−${-d}`;
}
const dursOf = (list) => list.filter((a) => a.clearTime).map((a) => toMs(a.clearTime) - toMs(a.occurTime)).filter((x) => Number.isFinite(x) && x >= 0);
const avgOf = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);

const PERIODS = [
  { key: 'today', label: '오늘' },
  { key: 'week', label: '7일' },
  { key: 'month', label: '1개월' },
];
function rangeOf(key) {
  const now = new Date();
  const today = startOfDay(now);
  const from = key === 'today' ? today : key === 'week' ? addDays(today, -6) : monthAgo(now);
  const span = now - from;
  return { from, to: now, prevFrom: new Date(from.getTime() - span), prevTo: from };
}
const REPEAT_MIN = 2;

export default function MobileRank() {
  const navigate = useNavigate();
  const [period, setPeriod] = useState('month');
  const [folders, setFolders] = useState([]);
  const [cur, setCur] = useState(null);
  const [prev, setPrev] = useState([]);
  const [error, setError] = useState(false);
  const [fixSort, setFixSort] = useState('count');
  const reqRef = useRef(0);

  const load = useCallback(async (key) => {
    const r = rangeOf(key);
    const req = ++reqRef.current;
    setCur(null);
    try {
      const [a, b] = await Promise.all([
        getHistoryRange(sqlDt(r.from), sqlDt(r.to)),
        getHistoryRange(sqlDt(r.prevFrom), sqlDt(new Date(r.prevTo.getTime() - 1000))),
      ]);
      if (req !== reqRef.current) return;
      setCur(a.data ?? []);
      setPrev(b.data ?? []);
      setError(false);
    } catch (e) {
      if (req === reqRef.current) { setCur([]); setError(true); }
    }
  }, []);

  useEffect(() => {
    getFolders().then((res) => setFolders((res.data ?? []).slice().sort((x, y) => byName(x.folderName, y.folderName)))).catch(() => {});
  }, []);
  useEffect(() => { load(period); }, [period, load]);

  const rows = cur ?? [];

  const groups = useMemo(() => {
    const m = new Map();
    rows.forEach((a) => {
      const k = `${a.folderId}|${a.alarmMsg}`;
      if (!m.has(k)) m.set(k, { key: k, folderName: a.folderName, msg: a.alarmMsg, list: [], days: new Map() });
      const g = m.get(k);
      g.list.push(a);
      const dk = dayKey(a.occurTime);
      g.days.set(dk, (g.days.get(dk) || 0) + 1);
    });
    return [...m.values()].map((g) => {
      const durs = dursOf(g.list);
      return {
        ...g,
        count: g.list.length,
        open: g.list.filter((a) => !a.clearTime).length,
        repeatDays: [...g.days.values()].filter((n) => n >= REPEAT_MIN).length,
        max: durs.length ? Math.max(...durs) : NaN,
      };
    });
  }, [rows]);

  const byFolder = useMemo(() => folders.map((f) => {
    const mine = rows.filter((a) => String(a.folderId) === String(f.folderId));
    return {
      id: f.folderId,
      name: f.folderName,
      count: mine.length,
      prev: prev.filter((a) => String(a.folderId) === String(f.folderId)).length,
      avg: avgOf(dursOf(mine)),
    };
  }).sort((a, b) => b.count - a.count || byName(a.name, b.name)), [folders, rows, prev]);
  const folderMax = Math.max(1, ...byFolder.map((f) => f.count));

  const fixList = useMemo(() => {
    const mx = (g) => (Number.isFinite(g.max) ? g.max : -1);
    const list = groups.slice();
    if (fixSort === 'long') list.sort((a, b) => mx(b) - mx(a) || b.count - a.count);
    else list.sort((a, b) => b.count - a.count || b.repeatDays - a.repeatDays || mx(b) - mx(a));
    return list.slice(0, 10);
  }, [groups, fixSort]);

  const toAlarm = () => navigate('/m/alarm');

  return (
    <>
      <div className="mo-toolbar mo-rk-bar-top">
        <div className="mo-seg" role="group" aria-label="기간">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={period === p.key ? 'is-on' : undefined} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>{p.label}</button>
          ))}
        </div>
      </div>

      <section className="mo-card" aria-label="설비별 발생">
        <header className="mo-card-head"><h2>설비별 발생</h2></header>
        {!cur && <p className="mo-empty">불러오는 중…</p>}
        {cur && error && <p className="mo-empty">알람 이력을 불러오지 못했습니다.</p>}
        {cur && !error && byFolder.length > 0 && (
          <div className="mo-rk-eq-head" aria-hidden="true">
            <span className="mo-rk-name">설비</span><span className="mo-rk-bar-sp" />
            <span className="mo-rk-c">건수</span><span className="mo-rk-d">증감</span><span className="mo-rk-a">평균 조치</span>
          </div>
        )}
        {cur && !error && byFolder.map((f) => (
          <button key={f.id} type="button" className="mo-row mo-rk-eq" onClick={toAlarm}>
            <span className="mo-rk-name">{f.name}</span>
            <span className="mo-rk-bar"><i style={{ width: `${(f.count / folderMax) * 100}%` }} /></span>
            <span className="mo-rk-c"><b>{f.count}</b><small>건</small></span>
            <span className="mo-rk-d">{delta(f.count, f.prev)}</span>
            <span className="mo-rk-a">{dur(f.avg)}</span>
          </button>
        ))}
      </section>

      <section className="mo-card" aria-label="알람 순위">
        <header className="mo-card-head">
          <h2>알람 순위</h2>
          <div className="mo-seg mo-rk-sort" role="group" aria-label="정렬">
            <button type="button" className={fixSort === 'count' ? 'is-on' : undefined} onClick={() => setFixSort('count')}>자주</button>
            <button type="button" className={fixSort === 'long' ? 'is-on' : undefined} onClick={() => setFixSort('long')}>오래</button>
          </div>
        </header>
        {cur && !error && fixList.length === 0 && <p className="mo-empty">이 기간에 알람이 없습니다.</p>}
        {cur && !error && fixList.map((g, i) => (
          <button key={g.key} type="button" className="mo-row mo-rk-fix" onClick={toAlarm}>
            <span className="mo-rk-rank">{i + 1}</span>
            <span className="mo-row-main">
              <b>{g.msg}</b>
              <small>{g.folderName}{g.repeatDays ? ` · 반복 ${g.repeatDays}일` : ''}{g.open ? ` · 미해제 ${g.open}` : ''}</small>
            </span>
            <span className="mo-rk-num">
              <b>{g.count}</b><small>회</small>
              <em>최장 {dur(g.max)}</em>
            </span>
          </button>
        ))}
      </section>
    </>
  );
}
