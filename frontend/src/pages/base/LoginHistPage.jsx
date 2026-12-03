import { useCallback, useEffect, useMemo, useState } from 'react';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { useInfiniteScroll } from '../../hooks/useInfiniteScroll';
import { getList } from '../../api/base/loginHistApi';
import { getList as getUserList } from '../../api/base/userApi';
import '../../styles/baseList.css';
import './basePage.css';

/*
 * 기준정보 > 로그인이력 — 왼쪽: 이력 표 / 오른쪽: 사용자 목록.
 * 처음에는 모든 사용자의 기록, 오른쪽에서 사용자를 누르면 그 사람 기록만(다시 누르거나 '전체 사용자'로 해제).
 * 등록되지 않은 아이디로 들어온 시도는 오른쪽 아래 '등록 안 된 아이디'에 따로 모은다.
 * 색 없는 글씨(먹색 · 회색)만 쓴다 — 실패는 굵은 먹색, 성공은 옅은 글씨.
 */
const COLUMNS = [
  { key: 'loginDt', label: '로그인 일시', sortable: true, align: 'center', width: '150px' },
  // 글자 칸은 사용자관리처럼 왼쪽, 날짜 · 결과만 가운데(2026-12-01)
  { key: 'loginId', label: '아이디', sortable: true },
  { key: 'userName', label: '이름', sortable: true },
  { key: 'loginIp', label: '접속 IP', sortable: false },
  { key: 'successYn', label: '결과', sortable: true, align: 'center', width: '72px' },
  // 실패 사유는 대부분 비어 있어 폭을 줄인다(길면 말줄임 · 툴팁)
  { key: 'failReason', label: '실패 사유', sortable: false, align: 'left', width: '17%' },
];

const formatDt = (v) => (v ? String(v).replace('T', ' ').slice(0, 19) : '');
const shortDt = (v) => (v ? String(v).replace('T', ' ').slice(5, 16) : '');
const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const yearStartStr = () => `${new Date().getFullYear()}-01-01`;
const keyOf = (id) => String(id ?? '').toLowerCase();

export default function LoginHistPage() {
  const [rows, setRows] = useState([]);
  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState(null); // 고른 아이디(소문자) — null이면 전체
  const [userKeyword, setUserKeyword] = useState('');
  const [dateFrom, setDateFrom] = useState(yearStartStr);
  const [dateTo, setDateTo] = useState(todayStr);
  // 입력 중인 기간 — [조회]를 눌러야 적용(다른 기준정보 화면과 같게)
  const [fromSel, setFromSel] = useState(yearStartStr);
  const [toSel, setToSel] = useState(todayStr);
  const [loading, setLoading] = useState(false);
  const [sortKey, setSortKey] = useState('loginDt');
  const [sortDir, setSortDir] = useState('desc');
  const { toast, showToast } = useToast();
  const { visibleCount, onScroll, reset: resetVisible } = useInfiniteScroll();

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [hist, us] = await Promise.all([getList({ page: 1, size: 1000 }), getUserList({ page: 1, size: 1000 })]);
      setRows(hist.data?.content ?? []);
      setUsers(us.data?.content ?? []);
    } catch (e) {
      showToast('로그인 이력을 불러오지 못했습니다.', 'error');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { fetchAll(); }, [fetchAll]);
  // [조회] — 입력한 기간을 적용하고 기록을 다시 불러온다
  const search = () => { setDateFrom(fromSel); setDateTo(toSel); fetchAll(); };

  // 기간으로 거른 이력 — 오른쪽 사용자별 건수도 이 기간 기준
  const inRange = useMemo(() => {
    // "T00:00:00"을 붙여야 로컬 자정 기준으로 파싱된다(YYYY-MM-DD만 넘기면 UTC 자정으로 해석)
    const from = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const to = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
    return rows.filter((r) => {
      if (from === null && to === null) return true;
      const t = r.loginDt ? new Date(r.loginDt).getTime() : NaN;
      if (Number.isNaN(t)) return false;
      if (from !== null && t < from) return false;
      if (to !== null && t > to) return false;
      return true;
    });
  }, [rows, dateFrom, dateTo]);

  // 아이디별 시도 · 실패 · 마지막 접속
  const statsById = useMemo(() => {
    const m = new Map();
    inRange.forEach((r) => {
      const k = keyOf(r.loginId);
      const s = m.get(k) ?? { loginId: r.loginId, tries: 0, fails: 0, last: null, lastOk: null };
      s.tries += 1;
      if (r.successYn !== 'Y') s.fails += 1;
      if (!s.last || String(r.loginDt) > String(s.last)) s.last = r.loginDt;
      if (r.successYn === 'Y' && (!s.lastOk || String(r.loginDt) > String(s.lastOk))) s.lastOk = r.loginDt;
      m.set(k, s);
    });
    return m;
  }, [inRange]);

  // 오른쪽 목록 — 등록된 사용자 + 등록 안 된 아이디(시도 기록만 있는 것)
  const userKeys = useMemo(() => new Set(users.map((u) => keyOf(u.loginId))), [users]);
  const kw = userKeyword.trim().toLowerCase();
  const match = (id, name) => !kw || keyOf(id).includes(kw) || String(name ?? '').toLowerCase().includes(kw);
  const userList = useMemo(
    () => users.filter((u) => match(u.loginId, u.userName)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [users, kw],
  );
  const unknownList = useMemo(
    () => [...statsById.values()]
      .filter((s) => !userKeys.has(keyOf(s.loginId)) && match(s.loginId))
      .sort((a, b) => b.tries - a.tries),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [statsById, userKeys, kw],
  );

  const filtered = useMemo(
    () => (selected ? inRange.filter((r) => keyOf(r.loginId) === selected) : inRange),
    [inRange, selected],
  );

  const sorted = useMemo(() => {
    if (!sortKey) return filtered;
    const list = [...filtered];
    list.sort((a, b) => {
      const cmp = String(a[sortKey] ?? '').localeCompare(String(b[sortKey] ?? ''), 'ko');
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [filtered, sortKey, sortDir]);

  useEffect(() => { resetVisible(); }, [selected, dateFrom, dateTo, resetVisible]);
  const paged = useMemo(() => sorted.slice(0, visibleCount), [sorted, visibleCount]);

  const toggleSort = (col) => {
    if (!col.sortable) return;
    if (sortKey === col.key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(col.key); setSortDir('asc'); }
  };

  const pick = (id) => setSelected((cur) => (cur === keyOf(id) ? null : keyOf(id)));

  const shown = useMemo(() => {
    const success = filtered.filter((r) => r.successYn === 'Y').length;
    return { total: filtered.length, success, fail: filtered.length - success };
  }, [filtered]);
  const selectedName = selected
    ? (users.find((u) => keyOf(u.loginId) === selected)?.userName ?? statsById.get(selected)?.loginId ?? selected)
    : null;

  return (
    <div className="mes-page bl-page bp-page lh-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">로그인이력</h2>
        <div className="bl-count">
          {selectedName && <span className="lh-who">{selectedName}</span>}
          <span>시도 <b>{shown.total}</b>건</span>
          <span>성공 <b>{shown.success}</b></span>
          <span>실패 <b>{shown.fail}</b></span>
        </div>
      </header>

      <div className="bl-bar">
        <div className="lh-range">
          <input type="date" className="mes-field-inline" value={fromSel} max={toSel || undefined} onChange={(e) => setFromSel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} aria-label="시작일" />
        <span className="bl-text" aria-hidden="true">~</span>
        <input type="date" className="mes-field-inline" value={toSel} min={fromSel || undefined} onChange={(e) => setToSel(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} aria-label="종료일" />
        </div>
        <button type="button" className="mes-btn mes-btn-secondary" onClick={search} disabled={loading}>{loading ? '조회 중…' : '조회'}</button>
        <button type="button" className="bp-text-btn" onClick={() => { setFromSel(yearStartStr()); setToSel(todayStr()); }}>기간 초기화</button>
        {selected && (
          <button type="button" className="bp-text-btn bp-bar-end" onClick={() => setSelected(null)}>전체 사용자 보기</button>
        )}
      </div>

      <div className="lh-board">
        {/* 왼쪽: 이력 */}
        <div className="mes-card mes-card-fill bl-sheet">
          <div className="mes-table-scroll" onScroll={onScroll}>
            <table className="mes-plain-table mes-table-fixed lh-table bp-table">
              <colgroup>
                {COLUMNS.map((col) => <col key={col.key} style={col.width ? { width: col.width } : undefined} />)}
              </colgroup>
              <thead>
                <tr>
                  {COLUMNS.map((col) => (
                    <th
                      key={col.key}
                      className={col.sortable ? 'sortable' : undefined}
                      style={col.align ? { textAlign: col.align } : undefined}
                      onClick={() => toggleSort(col)}
                      aria-sort={sortKey === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                    >
                      {col.label}
                      {sortKey === col.key && <span className={`bp-sort is-${sortDir}`} aria-hidden="true" />}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {paged.length === 0 && (
                  <tr><td colSpan={COLUMNS.length} className="mes-table-empty">{loading ? '불러오는 중…' : '기록이 없습니다.'}</td></tr>
                )}
                {paged.map((r, i) => (
                  <tr key={`${r.loginId}-${r.loginDt}-${i}`}>
                    <td style={{ textAlign: 'center' }} className="bp-num" title={formatDt(r.loginDt)}>{formatDt(r.loginDt).slice(0, 16)}</td>
                    <td className="truncate bp-num" title={r.loginId}>{r.loginId}</td>
                    <td className="truncate">{r.userName || '-'}</td>
                    {/* 서버 PC에서 접속한 기록도 서버가 그 PC의 IP로 바꿔 준다(127.0.0.1 → 사내망 IP) */}
                    <td className="truncate bp-num" title={r.loginIp}>{r.loginIp || '-'}</td>
                    <td style={{ textAlign: 'center' }}>
                      <span className={r.successYn === 'Y' ? 'lh-ok' : 'lh-fail'}>{r.successYn === 'Y' ? '성공' : '실패'}</span>
                    </td>
                    {/* 실패 사유 — 없으면 빈칸(공통 표의 '-' 채우기를 끈다) */}
                    <td className="truncate bp-blank" title={r.failReason || undefined}>{r.failReason || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visibleCount < sorted.length && (
            <div className="mes-scroll-status">{visibleCount} / {sorted.length}건 · 스크롤하면 더 나옵니다</div>
          )}
        </div>

        {/* 오른쪽: 사용자 */}
        <aside className="sl-panel lh-users" aria-label="사용자">
          <div className="sl-head">
            <h3>사용자 <span>{users.length}명</span></h3>
            <input className="sl-find" placeholder="아이디 · 이름 찾기" value={userKeyword} onChange={(e) => setUserKeyword(e.target.value)} aria-label="사용자 찾기" />
          </div>
          <div className="sl-body">
            <button type="button" className={`sl-row is-all${!selected ? ' is-on' : ''}`} onClick={() => setSelected(null)} aria-pressed={!selected}>
              <span className="sl-main"><b>전체 사용자</b><em>{inRange.length}건</em></span>
            </button>
            {userList.map((u) => {
              const s = statsById.get(keyOf(u.loginId));
              const on = selected === keyOf(u.loginId);
              return (
                <button
                  key={u.userId}
                  type="button"
                  className={`sl-row${on ? ' is-on' : ''}`}
                  onClick={() => pick(u.loginId)}
                  aria-pressed={on}
                  title={[u.loginId, s?.lastOk ? `최근 ${shortDt(s.lastOk)}` : '', s?.fails ? `실패 ${s.fails}` : ''].filter(Boolean).join(' · ')}
                >
                  {/* 한 줄 — 부서명 / 이름 · 오른쪽에 건수(아이디 · 최근 접속은 마우스를 올리면) */}
                  <span className="sl-main">
                    <b>{u.deptName ? <><span className="sl-dept">{u.deptName}</span> / </> : null}{u.userName}</b>
                    <em>{s ? `${s.tries}건` : '기록 없음'}</em>
                  </span>
                </button>
              );
            })}
            {unknownList.length > 0 && (
              <>
                <div className="sl-sec">등록 안 된 아이디 <span>{unknownList.length}</span></div>
                {unknownList.map((s) => {
                  const on = selected === keyOf(s.loginId);
                  return (
                    <button key={keyOf(s.loginId)} type="button" className={`sl-row${on ? ' is-on' : ''}`} onClick={() => pick(s.loginId)} aria-pressed={on}>
                      <span className="sl-main" title={`마지막 시도 ${shortDt(s.last)}`}><b>{s.loginId}</b><em>{s.tries}건</em></span>
                    </button>
                  );
                })}
              </>
            )}
            {userList.length === 0 && unknownList.length === 0 && kw && <div className="sl-empty">‘{userKeyword}’에 맞는 사용자가 없습니다.</div>}
          </div>
        </aside>
      </div>

      <Toast toast={toast} />
    </div>
  );
}
