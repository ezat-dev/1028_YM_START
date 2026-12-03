import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getActive, getHistoryRange, getFolders } from '../../api/monitoring/alarmApi';
import './mobileAlarm.css';

/*
 * 모바일 > 알람 — 발생 중 · 오늘 · 7일 알람 목록(실제 DB).
 *   발생 중 알람은 5초마다 다시 받고, 기간 이력(오늘 · 7일)과 합쳐 발생 중을 맨 위에(굵은 글씨) 둔다.
 *   줄을 누르면 그 자리에서 펼쳐 등급 · 태그 · 발생값을 보여 준다.
 */
const POLL_MS = 5000;
const RANGE_MS = 60000;
const PERIODS = [
  { key: 'active', label: '발생 중' },
  { key: 'today', label: '오늘' },
  { key: 'week', label: '7일' },
];
const LEVEL_NAME = { 1: '경고', 2: '주의', 3: '위험' };
const levelOf = (lv) => (lv >= 3 ? 3 : lv === 2 ? 2 : 1);

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtDt = (s) => String(s ?? '').replace('T', ' ').slice(0, 19);
const toMs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : NaN);
/** 같은 날이면 시:분, 다른 날이면 월/일 시:분 */
function shortTime(s) {
  const t = fmtDt(s);
  if (!t) return '-';
  return t.slice(0, 10) === ymd(new Date()) ? t.slice(11, 16) : `${t.slice(5, 7)}/${t.slice(8, 10)} ${t.slice(11, 16)}`;
}
function dur(ms) {
  if (!Number.isFinite(ms)) return '-';
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d) return `${d}일`;
  if (h) return m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`;
  return `${m % 60}분`;
}

export default function MobileAlarm() {
  const [period, setPeriod] = useState('active');
  const [folderId, setFolderId] = useState('');
  const [folders, setFolders] = useState([]);
  const [active, setActive] = useState(null);      // null = 처음 불러오는 중
  const [rangeRows, setRangeRows] = useState(null);
  const [activeFail, setActiveFail] = useState(false);
  const [rangeFail, setRangeFail] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [now, setNow] = useState(Date.now());
  const prevActiveRef = useRef([]);

  const fetchRange = useCallback(async (key) => {
    if (key === 'active') return;
    const to = new Date();
    const from = new Date();
    if (key === 'week') from.setDate(from.getDate() - 6);
    try {
      const res = await getHistoryRange(`${ymd(from)} 00:00:00`, `${ymd(to)} 23:59:59`);
      setRangeRows(res.data ?? []);
      setRangeFail(false);
    } catch {
      setRangeFail(true);
      setRangeRows((r) => r ?? []);
    }
  }, []);

  const fetchActive = useCallback(async () => {
    try {
      const res = await getActive(200);
      const next = res.data ?? [];
      // 방금 해제된 알람이 있으면 기간 이력을 다시 받아 해제 시각을 채운다
      const ids = new Set(next.map((a) => a.historyId));
      if (prevActiveRef.current.some((a) => !ids.has(a.historyId))) fetchRange(periodRef.current);
      prevActiveRef.current = next;
      setActive(next);
      setActiveFail(false);
    } catch {
      setActiveFail(true);
      setActive((a) => a ?? []);
    }
    setNow(Date.now());
  }, [fetchRange]);

  const periodRef = useRef(period);
  periodRef.current = period;

  useEffect(() => {
    getFolders().then((res) => setFolders(res.data ?? [])).catch(() => {});
    fetchActive();
    const id = setInterval(fetchActive, POLL_MS);
    return () => clearInterval(id);
  }, [fetchActive]);

  useEffect(() => {
    setRangeRows(null);
    setOpenId(null);
    if (period === 'active') return undefined;
    fetchRange(period);
    const id = setInterval(() => fetchRange(period), RANGE_MS);
    return () => clearInterval(id);
  }, [period, fetchRange]);

  // 발생 중 + 기간 이력 — historyId 하나로, 발생 중이 우선 · 맨 위
  const rows = useMemo(() => {
    const activeIds = new Set((active ?? []).map((a) => a.historyId));
    const map = new Map();
    if (period !== 'active') {
      (rangeRows ?? []).forEach((a) => map.set(a.historyId, { ...a, isActive: activeIds.has(a.historyId) && !a.clearTime }));
    }
    (active ?? []).forEach((a) => map.set(a.historyId, { ...a, clearTime: null, isActive: true }));
    const list = [...map.values()].filter((a) => !folderId || String(a.folderId) === String(folderId));
    list.sort((a, b) => (Number(b.isActive) - Number(a.isActive)) || (toMs(b.occurTime) - toMs(a.occurTime)));
    return list;
  }, [active, rangeRows, period, folderId]);

  const activeCount = rows.filter((r) => r.isActive).length;
  const loading = active === null || (period !== 'active' && rangeRows === null);
  const failed = period === 'active' ? activeFail : (activeFail && rangeFail);
  const SHOW_MAX = 300;

  return (
    <>
      <div className="mo-toolbar mo-al-bar">
        <select className="mo-select mo-al-sel" value={folderId} onChange={(e) => setFolderId(e.target.value)} aria-label="설비">
          <option value="">전체 설비</option>
          {folders.map((f) => <option key={f.folderId} value={f.folderId}>{f.folderName}</option>)}
        </select>
        <div className="mo-seg" role="group" aria-label="기간">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" className={period === p.key ? 'is-on' : undefined} aria-pressed={period === p.key} onClick={() => setPeriod(p.key)}>{p.label}</button>
          ))}
        </div>
      </div>

      <section className="mo-card" aria-label="알람 목록">
        <header className="mo-card-head">
          <h2>{PERIODS.find((p) => p.key === period)?.label} 알람</h2>
          <span>{loading ? '' : `${rows.length}건${period !== 'active' && activeCount ? ` · 발생 중 ${activeCount}` : ''}`}</span>
          {activeFail && <span className="mo-al-fail">수신 지연</span>}
          <Link className="mo-full-btn mo-al-rank" to="/m/alarm/rank">알람 랭킹</Link>
        </header>

        {loading && <p className="mo-empty">불러오는 중…</p>}
        {!loading && failed && rows.length === 0 && <p className="mo-empty">알람을 불러오지 못했습니다. 잠시 후 다시 시도합니다.</p>}
        {!loading && !failed && rows.length === 0 && (
          <p className="mo-empty">{period === 'active' ? '지금 발생 중인 알람이 없습니다.' : '이 기간에 난 알람이 없습니다.'}</p>
        )}

        {!loading && rows.slice(0, SHOW_MAX).map((a) => {
          const open = openId === a.historyId;
          const took = a.isActive ? now - toMs(a.occurTime) : toMs(a.clearTime) - toMs(a.occurTime);
          const lv = levelOf(a.level);
          return (
            <div key={a.historyId} className={`mo-al-item${a.isActive ? ' is-alarm' : ''}${open ? ' is-open' : ''}`}>
              <button type="button" className="mo-al-main" aria-expanded={open} onClick={() => setOpenId(open ? null : a.historyId)}>
                <span className="mo-al-msg">{a.folderName ? `${a.folderName} - ` : ''}{a.alarmMsg || '-'}</span>
                <span className="mo-al-times">
                  <span>발생 {shortTime(a.occurTime)}</span>
                  {a.isActive
                    ? (period !== 'active' && <span className="is-live">발생 중</span>)
                    : <span>해제 {shortTime(a.clearTime)}</span>}
                  <span className="mo-al-took">{dur(took)}</span>
                </span>
              </button>
              {open && (
                <dl className="mo-al-detail">
                  <div><dt>등급</dt><dd>{LEVEL_NAME[lv]}</dd></div>
                  <div><dt>태그</dt><dd>{a.tagName || '-'}</dd></div>
                  <div><dt>발생값</dt><dd>{a.valueAtOccur ?? '-'}</dd></div>
                  <div><dt>발생 시각</dt><dd>{fmtDt(a.occurTime) || '-'}</dd></div>
                  <div><dt>해제 시각</dt><dd>{a.isActive ? '발생 중' : fmtDt(a.clearTime) || '-'}</dd></div>
                </dl>
              )}
            </div>
          );
        })}
        {rows.length > SHOW_MAX && <p className="mo-empty">최근 {SHOW_MAX}건까지 보여 줍니다 · 전체 {rows.length}건</p>}
      </section>
    </>
  );
}
