import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { getEquips, getSessions, getDetail, getExport } from '../../api/quality/fproofApi';
import './FproofPage.css';

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function errMsg(err, fallback) {
  return err.response?.data?.message ?? fallback;
}

// 엑셀 시트 이름: 31자 이내, [ ] : * ? / \ 불가, 중복 불가
function safeSheetName(name, used) {
  const base = String(name).replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Sheet';
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base.slice(0, 28)}_${n}`;
    n += 1;
  }
  used.add(candidate);
  return candidate;
}

const sessionKey = (s) => `${s.folderId}|${s.startId}`;
const hms = (t) => String(t ?? '').slice(11, 19);
const mdhms = (t) => String(t ?? '').slice(5, 19); // 연도 빼고 MM-DD HH:mm:ss

export default function FproofListPage() {
  const [from, setFrom] = useState(todayStr);
  const [to, setTo] = useState(todayStr);
  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [sessionsError, setSessionsError] = useState(false);
  const [queried, setQueried] = useState(false);

  const [active, setActive] = useState(null);
  const [detail, setDetail] = useState([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState(false);

  const [equips, setEquips] = useState([]);   // 엑셀에서 세션이 없는 설비도 시트를 만들기 위해
  const [equipFilter, setEquipFilter] = useState(null); // 왼쪽 설비 목록에서 고른 설비(null = 전체)
  const [exporting, setExporting] = useState(false);

  const { toast, showToast } = useToast();
  const detailReqRef = useRef(0);

  const rangeError = useCallback((f, t) => {
    if (!f || !t) return '조회 기간을 선택하세요.';
    if (t < f) return '종료일이 시작일보다 빠릅니다.';
    return null;
  }, []);

  const loadSessions = useCallback(async (f, t) => {
    const problem = rangeError(f, t);
    if (problem) {
      showToast(problem, 'error');
      return;
    }
    setLoadingSessions(true);
    setSessionsError(false);
    setActive(null);
    setDetail([]);
    setDetailError(false);
    detailReqRef.current += 1;
    try {
      const res = await getSessions(f, t);
      setSessions(res.data ?? []);
      setQueried(true);
    } catch (err) {
      setSessions([]);
      setSessionsError(true);
      showToast(errMsg(err, '세션을 불러오지 못했습니다.'), 'error');
    } finally {
      setLoadingSessions(false);
    }
  }, [rangeError, showToast]);

  // 처음 열면 오늘 날짜로 바로 조회한다.
  useEffect(() => { loadSessions(todayStr(), todayStr()); }, [loadSessions]);

  useEffect(() => {
    getEquips().then((res) => setEquips(res.data ?? [])).catch(() => {});
  }, []);

  const openSession = async (s) => {
    setActive(s);
    setDetail([]);
    setDetailError(false);
    setLoadingDetail(true);
    detailReqRef.current += 1;
    const reqId = detailReqRef.current;
    try {
      const res = await getDetail(s.folderId, s.startTime, s.endTime);
      if (reqId === detailReqRef.current) setDetail(res.data ?? []);
    } catch (err) {
      if (reqId === detailReqRef.current) {
        setDetailError(true);
        showToast(errMsg(err, '알람 상세를 불러오지 못했습니다.'), 'error');
      }
    } finally {
      if (reqId === detailReqRef.current) setLoadingDetail(false);
    }
  };

  const shownSessions = useMemo(
    () => (equipFilter == null ? sessions : sessions.filter((s) => s.folderId === equipFilter)),
    [sessions, equipFilter],
  );
  const countByEquip = useMemo(() => {
    const m = new Map();
    sessions.forEach((s) => m.set(s.folderId, (m.get(s.folderId) ?? 0) + 1));
    return m;
  }, [sessions]);

  // 날짜별로 묶어 날짜 머리 아래에 세션 줄을 늘어놓는다.
  const sessionGroups = useMemo(() => {
    const groups = [];
    shownSessions.forEach((s) => {
      const day = String(s.startTime).slice(0, 10);
      if (groups.length === 0 || groups[groups.length - 1].day !== day) groups.push({ day, list: [] });
      groups[groups.length - 1].list.push(s);
    });
    return groups;
  }, [shownSessions]);

  const handleExport = async () => {
    const problem = rangeError(from, to);
    if (problem) {
      showToast(problem, 'error');
      return;
    }
    setExporting(true);
    try {
      const res = await getExport(from, to);
      const rows = res.data ?? [];

      // 설비별로 묶는다 — 세션이 없는 설비도 시트는 만든다.
      const byEquip = new Map();
      equips.forEach((e) => byEquip.set(e.folderId, { name: e.folderName, rows: [] }));
      rows.forEach((r) => {
        if (!byEquip.has(r.folderId)) byEquip.set(r.folderId, { name: r.folderName, rows: [] });
        byEquip.get(r.folderId).rows.push(r);
      });
      if (byEquip.size === 0) {
        showToast('내보낼 설비가 없습니다.', 'error');
        return;
      }

      const wb = XLSX.utils.book_new();
      const usedNames = new Set();
      byEquip.forEach(({ name, rows: equipRows }) => {
        const sheetRows = [
          [`F/PROOF LIST - ${name}`, '', '', '', '', '', ''],
          [`조회기간: ${from} ~ ${to}`, '', '', '', '', '', ''],
          [],
          ['설비', '세션 시작', '세션 종료', '태그명', '알람 메시지', '발생 시각', '해제 시각'],
        ];
        if (equipRows.length === 0) {
          sheetRows.push([name, '-', '-', '(세션 없음)', '', '', '']);
        } else {
          equipRows.forEach((r) => {
            sheetRows.push([
              name,
              r.startTime,
              r.endTime || '미종료',
              r.tagName || '(알람 없음)',
              r.alarmMsg || '',
              r.occurTime || '',
              r.tagName ? (r.clearTime || '미해제') : '',
            ]);
          });
        }
        const ws = XLSX.utils.aoa_to_sheet(sheetRows);
        ws['!merges'] = [
          { s: { r: 0, c: 0 }, e: { r: 0, c: 6 } },
          { s: { r: 1, c: 0 }, e: { r: 1, c: 6 } },
        ];
        ws['!cols'] = [{ wch: 10 }, { wch: 21 }, { wch: 21 }, { wch: 16 }, { wch: 32 }, { wch: 21 }, { wch: 21 }];
        XLSX.utils.book_append_sheet(wb, ws, safeSheetName(name, usedNames));
      });

      XLSX.writeFile(wb, `FPROOF_${from}_${to}.xlsx`);
    } catch (err) {
      showToast(errMsg(err, '엑셀 생성에 실패했습니다.'), 'error');
    } finally {
      setExporting(false);
    }
  };

  // 설비를 바꾸면 다른 설비의 세션 상세는 닫는다
  const selectEquip = (id) => {
    setEquipFilter(id);
    if (id != null && active && active.folderId !== id) {
      detailReqRef.current += 1;
      setActive(null);
      setDetail([]);
      setDetailError(false);
      setLoadingDetail(false);
    }
  };

  const renderSessions = () => {
    if (loadingSessions) return <div className="fp-empty">불러오는 중…</div>;
    if (sessionsError) return <div className="fp-empty">로드 실패</div>;
    if (!queried) return <div className="fp-empty">날짜를 선택하고 조회하세요</div>;
    if (shownSessions.length === 0) return <div className="fp-empty">조회된 세션이 없습니다</div>;
    return sessionGroups.map((g) => (
      <section key={g.day} className="fp-day">
        <h3 className="fp-day-hd">{g.day}</h3>
        {g.list.map((s) => {
          const cnt = s.alarmCount ?? 0;
          const isActive = active && sessionKey(active) === sessionKey(s);
          const endDay = s.endTime ? String(s.endTime).slice(0, 10) : '';
          return (
            <button
              key={sessionKey(s)}
              type="button"
              className={`fp-session${isActive ? ' is-active' : ''}`}
              aria-pressed={!!isActive}
              onClick={() => openSession(s)}
            >
              <span className="fp-session-equip">{s.folderName}</span>
              <span className="fp-session-time">
                {hms(s.startTime)}
                <span className="fp-time-sep">~</span>
                {s.endTime
                  ? (endDay === g.day ? hms(s.endTime) : mdhms(s.endTime))
                  : <span className="fp-time-open">미종료</span>}
              </span>
              <span className={`fp-alarm-cnt${cnt > 0 ? '' : ' is-zero'}`}>알람 {cnt}건</span>
            </button>
          );
        })}
      </section>
    ));
  };

  const renderDetail = () => {
    if (!active) return <div className="fp-empty">세션을 선택하세요</div>;
    if (loadingDetail) return <div className="fp-empty">불러오는 중…</div>;
    if (detailError) return <div className="fp-empty">로드 실패</div>;
    if (detail.length === 0) return <div className="fp-empty">해당 구간 F/PROOF 알람 없음</div>;
    return (
      <table className="fp-detail-table">
        <thead>
          <tr>
            <th>태그명</th>
            <th>알람 메시지</th>
            <th>발생시각</th>
            <th>해제시각</th>
          </tr>
        </thead>
        <tbody>
          {detail.map((a) => (
            <tr key={a.historyId}>
              <td><span className="fp-tag-name">{a.tagName}</span></td>
              <td><span className="fp-alarm-msg">{a.alarmMsg}</span></td>
              <td><span className="fp-time-cell" title={a.occurTime}>{mdhms(a.occurTime)}</span></td>
              <td>
                {a.clearTime
                  ? <span className="fp-time-cell" title={a.clearTime}>{mdhms(a.clearTime)}</span>
                  : <span className="fp-no-clear">미해제</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  return (
    <div className="mes-page mes-page-fill">
      <div className="fp-header-card">
        <div className="fp-header-top">
          <div className="mes-page-heading">
            <div>
              <h2 className="mes-page-title" title="Fool Proof 세션별 F/PROOF 알람 이력을 조회합니다.">F/PROOF LIST</h2>
            </div>
          </div>
          <div className="fp-header-controls">
            <input type="date" className="mes-field-inline" value={from} onChange={(e) => setFrom(e.target.value)} />
            <span className="fp-range-sep">~</span>
            <input type="date" className="mes-field-inline" value={to} onChange={(e) => setTo(e.target.value)} />
            <button type="button" className="mes-btn mes-btn-secondary" disabled={loadingSessions} onClick={() => loadSessions(from, to)}>
              조회
            </button>
            <button type="button" className="mes-btn mes-btn-secondary" disabled={exporting} onClick={handleExport}>
              {exporting ? '생성 중...' : '엑셀 출력'}
            </button>
          </div>
        </div>
      </div>

      <div className="fp-panels">
        <nav className="fp-equip-panel" aria-label="설비 선택">
          <div className="fp-panel-hd">
            <span className="fp-panel-title">설비</span>
          </div>
          <div className="fp-equip-list">
            {[{ folderId: null, folderName: '전체' }, ...equips].map((e) => {
              const on = e.folderId === equipFilter;
              const cnt = e.folderId == null ? sessions.length : (countByEquip.get(e.folderId) ?? 0);
              return (
                <button
                  key={e.folderId ?? 'all'}
                  type="button"
                  className={`fp-equip-item${on ? ' is-active' : ''}`}
                  aria-pressed={on}
                  onClick={() => selectEquip(e.folderId)}
                >
                  <span className="fp-equip-name">{e.folderName}</span>
                  <span className="fp-equip-cnt">{cnt}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="fp-panel fp-panel-sessions">
          <div className="fp-panel-hd">
            <span className="fp-panel-title">{equipFilter == null ? 'Fool Proof 세션' : `${equips.find((e) => e.folderId === equipFilter)?.folderName ?? ''} Fool Proof 세션`}</span>
            <span className="fp-badge">{shownSessions.length}건</span>
          </div>
          <div className="fp-list">{renderSessions()}</div>
        </div>

        <div className="fp-panel">
          <div className="fp-panel-hd">
            <span className="fp-panel-title">{active ? `${active.folderName} F/PROOF 알람` : '알람 상세'}</span>
            <span className="fp-badge is-alarm">{active && !loadingDetail && !detailError ? detail.length : 0}건</span>
          </div>
          <div className="fp-detail-wrap">{renderDetail()}</div>
        </div>
      </div>

      <Toast toast={toast} />
    </div>
  );
}
