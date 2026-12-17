import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import {
  getFolders, createFolder, deleteFolder,
  getTags, createTag, updateTag, deleteTag,
  getPlcs, getActive, getHistory, getHistoryRange, setAlarmState,
} from '../../api/monitoring/alarmApi';
import { useAuth } from '../../context/AuthContext';
import { useSidebar } from '../../context/SidebarContext';
import AlarmLampBoard from './AlarmLampBoard';
import AlarmTagHistory from './AlarmTagHistory';
import '../../styles/formSheet.css';
import './AlarmPage.css';
import BigScreenButton from '../../components/BigScreenButton';

/*
 * 모니터링 > 경보모니터링 — 표 하나.
 *   설비 | 등급 | 내용 | 시작 | 종료 | 조치까지 걸린 시간
 * 발생 중 알람(2초 폴링)과 기간 이력(조회 조건)을 한 표에 합친다. 발생 중은 맨 위, 줄 바탕이 옅은 빨강으로 천천히 깜빡인다.
 * 글씨는 색 없이(먹색 · 회색과 굵기) — 알람 상태는 줄 바탕이 맡는다.
 * 처음 열면 램프 판(AlarmLampBoard — 사용 중 알람 태그 전부를 호기별 램프로). [리스트]를 누르면 표, 표에서 [LAMP]를 누르면 다시 램프 판.
 * 주소 ?view=list · ?view=lamp 로 바로 열 수 있고, 경보랭킹 · LOT 이력처럼 조건(?from · folder · msg)을 넘겨 오면 표로 연다.
 */
const EMPTY_TAG = { tagName: '', address: '', plcId: '', alarmMsg: '', level: 1, enabled: 1 };
const LEVEL_NAME = { 1: '경고', 2: '주의', 3: '위험' };
const levelOf = (lv) => (lv >= 3 ? 3 : lv === 2 ? 2 : 1);
const SHOW_MAX = 1000; // 화면에는 최근 1000건까지(기간이 길면 줄여서 보도록)

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const QUICK = [
  { key: 'today', label: '오늘', days: 0 },
  { key: '7', label: '7일', days: 6 },
  { key: '30', label: '30일', days: 29 },
];

function fmtDt(s) {
  return String(s ?? '').replace('T', ' ').slice(0, 19);
}
/** 표에 보이는 시각 — 연월일 시분(2026-10-30 11:19) */
const ymdhm = (s) => fmtDt(s).slice(0, 16);
const toMs = (s) => (s ? new Date(s).getTime() : NaN);

/** 걸린 시간 — 3일 4시간 · 2시간 14분 · 12분 */
function dur(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mi = m % 60;
  if (d) return `${d}일 ${h}시간`;
  if (h) return `${h}시간 ${mi}분`;
  return `${mi}분`;
}

export default function AlarmPage() {
  const [tab, setTab] = useState('dashboard'); // 'dashboard' | 'settings'

  // ── 모니터링 상태 ──
  const [active, setActive] = useState([]);
  const [newIds, setNewIds] = useState(() => new Set()); // 방금 새로 발생해 입장 애니메이션 중인 historyId
  const [justCleared, setJustCleared] = useState([]); // 방금 해제돼 기간 이력이 다시 오기 전까지 해제 시각을 미리 채워 둔 알람
  const prevActiveRef = useRef([]);
  const [polledOnce, setPolledOnce] = useState(false);
  const [history, setHistory] = useState([]); // 위 요약(오늘 발생 · 오늘 해제)용 최근 이력
  const [polledAt, setPolledAt] = useState(null);
  const [pollFail, setPollFail] = useState(false);
  const [now, setNow] = useState(Date.now()); // 경과 시간 — 1분마다

  // 조회 조건(입력 중) · 적용된 조건 — 경보랭킹에서 넘어오면 주소의 조건(?from · to · folder · msg)으로 시작
  const [params, setParams] = useSearchParams();
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '');
  const [quick, setQuick] = useState(() => (isDay(params.get('from')) ? 'custom' : '30'));
  const [from, setFrom] = useState(() => (isDay(params.get('from')) ? params.get('from') : daysAgo(29)));
  const [to, setTo] = useState(() => (isDay(params.get('to')) ? params.get('to') : daysAgo(0)));
  const [folderId, setFolderId] = useState(() => params.get('folder') ?? '');
  const [msgFilter, setMsgFilter] = useState(() => params.get('msg') ?? '');
  const [status, setStatus] = useState('all'); // 'all' | 'active' | 'cleared'
  // 기본은 램프 판 — 조건을 넘겨 온 경우(이력을 보러 온 것)만 표
  const viewParam = params.get('view');
  const lamp = viewParam ? viewParam === 'lamp' : !['from', 'to', 'folder', 'msg'].some((k) => params.get(k));
  const toggleLamp = () => {
    const p = new URLSearchParams(params);
    p.set('view', lamp ? 'list' : 'lamp');
    setParams(p, { replace: true });
  };
  // 조치중 — 누른 뒤 다음 폴링이 DB 값을 가져올 때까지 미리 보여 줄 것(historyId → { ackUser, ackTime })
  const [pending, setPending] = useState(() => new Map());
  const { user } = useAuth();
  // LAMP로 바꾸면 왼쪽 메뉴를 접고, 표로 돌아가거나 화면을 나가면 바꾸기 전 상태로 되돌린다
  const { collapsed: sidebarCollapsed, setCollapsed: setSidebarCollapsed } = useSidebar();
  const sidebarBefore = useRef(sidebarCollapsed);
  if (!lamp) sidebarBefore.current = sidebarCollapsed;
  useEffect(() => {
    if (!lamp) return undefined;
    const before = sidebarBefore.current;
    setSidebarCollapsed(true);
    return () => setSidebarCollapsed(before);
  }, [lamp, setSidebarCollapsed]);
  const [rangeRows, setRangeRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const condRef = useRef({ from, to });

  // ── 설정 탭 상태 ──
  const [folders, setFolders] = useState([]);
  const [selectedFolder, setSelectedFolder] = useState(null);
  const [tags, setTags] = useState([]);
  const [plcs, setPlcs] = useState([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_TAG);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  // 태그 표 — 찾기 · 사용 여부 거르기 · 바로 고친 결과 한 줄 안내
  const [tagQuery, setTagQuery] = useState('');
  const [tagUse, setTagUse] = useState('all'); // all | on | off
  const [tagNote, setTagNote] = useState('');
  const [savingId, setSavingId] = useState(null);
  const { toast, showToast } = useToast();

  /** 기간 이력 — 적용된 조건(condRef)으로 */
  const fetchRange = useCallback(async () => {
    const { from: f0, to: t0 } = condRef.current;
    const f = f0 <= t0 ? f0 : t0;
    const t = f0 <= t0 ? t0 : f0;
    setLoading(true);
    try {
      const res = await getHistoryRange(`${f} 00:00:00`, `${t} 23:59:59`);
      setRangeRows(res.data ?? []);
    } catch (e) {
      showToast('알람 이력을 불러오지 못했습니다.', 'error');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchActive = useCallback(async () => {
    try {
      const res = await getActive(200);
      const next = res.data ?? [];
      const nextIds = new Set(next.map((a) => a.historyId));
      const prevList = prevActiveRef.current;
      const prevIds = new Set(prevList.map((a) => a.historyId));
      const cleared = prevList.filter((a) => !nextIds.has(a.historyId));
      const added = next.filter((a) => !prevIds.has(a.historyId));

      // 새로 발생한 알람 — 첫 조회(초기 로딩)는 '방금 발생'이 아니라 애니메이션 없이
      if (prevList.length > 0 && added.length) {
        const ids = new Set(added.map((a) => a.historyId));
        setNewIds(ids);
        setTimeout(() => setNewIds((cur) => { const n = new Set(cur); ids.forEach((id) => n.delete(id)); return n; }), 1600);
      }
      // 해제된 알람 — 해제 시각을 미리 채워 두고, 기간 이력을 다시 받아 실제 해제 시각으로 바꾼다
      if (prevList.length > 0 && cleared.length) {
        setJustCleared((cur) => [
          ...cleared.map((a) => ({ ...a, clearTime: a.clearTime ?? new Date().toISOString() })),
          ...cur,
        ].slice(0, 100));
        setTimeout(fetchRange, 800);
      }

      prevActiveRef.current = next;
      setActive(next);
      setPolledAt(Date.now());
      setPollFail(false);
      setPolledOnce(true);
    } catch (e) {
      setPollFail(true); // 2초마다 다시 — 위쪽 수신 표시만 바꾼다
    }
  }, [fetchRange]);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await getHistory(500);
      setHistory(res.data ?? []);
    } catch (e) {
      // 위 요약만 쓰므로 조용히 — 30초 뒤 다시
    }
  }, []);

  useEffect(() => {
    fetchActive();
    fetchHistory();
    fetchRange();
    const t = setInterval(fetchActive, 2000);
    const h = setInterval(() => { fetchHistory(); fetchRange(); }, 30000);
    const m = setInterval(() => setNow(Date.now()), 60000);
    getPlcs().then((res) => setPlcs(res.data ?? [])).catch(() => {});
    getFolders().then((res) => setFolders(res.data ?? [])).catch(() => {});
    return () => { clearInterval(t); clearInterval(h); clearInterval(m); };
  }, [fetchActive, fetchHistory, fetchRange]);

  const fetchFolders = useCallback(async () => {
    try {
      const res = await getFolders();
      const list = res.data ?? [];
      setFolders(list);
      if (!selectedFolder && list.length) setSelectedFolder(list[0].folderId);
    } catch (e) {
      showToast('폴더 목록을 불러오지 못했습니다.', 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchTags = useCallback(async (fid) => {
    if (!fid) { setTags([]); return; }
    try {
      const res = await getTags(fid);
      setTags(res.data ?? []);
    } catch (e) {
      showToast('태그 목록을 불러오지 못했습니다.', 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (tab === 'settings') fetchFolders();
  }, [tab, fetchFolders]);

  useEffect(() => {
    if (tab === 'settings') fetchTags(selectedFolder);
  }, [tab, selectedFolder, fetchTags]);

  // ── 조회 ──
  const search = () => {
    condRef.current = { from, to };
    fetchRange();
  };
  const pickQuick = (q) => {
    const f = daysAgo(q.days);
    const t = daysAgo(0);
    setQuick(q.key);
    setFrom(f);
    setTo(t);
    condRef.current = { from: f, to: t };
    fetchRange();
  };

  // 폴링이 조치중(ACT)을 가져왔거나 해제된 알람은 미리 보기에서 뺀다
  useEffect(() => {
    if (!pending.size) return;
    const byId = new Map(active.map((a) => [a.historyId, a]));
    const keep = [...pending.keys()].filter((id) => byId.has(id) && byId.get(id).userState !== 'ACT');
    if (keep.length !== pending.size) setPending((cur) => new Map([...cur].filter(([id]) => keep.includes(id))));
  }, [active, pending]);

  /** LAMP — 깜빡이는 램프를 누르면 팝업(알람 · 조치 메모) → [확인 완료]에서 조치중(DB에 작업자 · 시각 · 메모) */
  const [actTarget, setActTarget] = useState(null);
  const [actMemo, setActMemo] = useState('');
  const [histTarget, setHistTarget] = useState(null); // LAMP 정상 · 조치중 칸 — 최근 내역 팝업
  const openAct = (a) => { setActTarget(a); setActMemo(''); };
  // 표 맨 오른쪽 조치 메모 — DB 값, 방금 눌러 아직 폴링 전이면 미리 보기 값
  const memoOf = (a) => a.ackMemo || pending.get(a.historyId)?.ackMemo || '';
  const actAlarm = async (a, memo = '') => {
    const who = user?.userName || user?.loginId || '';
    const note = memo.trim();
    setPending((cur) => new Map(cur).set(a.historyId, { ackUser: who, ackTime: new Date().toISOString(), ackMemo: note }));
    try {
      const res = await setAlarmState(a.historyId, 'ACT', who, note);
      if (!res?.data) { // 그 사이 해제됨 — 다음 폴링이 정상으로 돌려 놓는다
        setPending((cur) => { const n = new Map(cur); n.delete(a.historyId); return n; });
      }
    } catch (e) {
      setPending((cur) => { const n = new Map(cur); n.delete(a.historyId); return n; });
      showToast('확인 완료로 바꾸지 못했습니다.', 'error');
    }
  };

  // ── 요약 ──
  const kpi = useMemo(() => {
    const todayStr = ymd(new Date());
    const today = history.filter((h) => fmtDt(h.occurTime).startsWith(todayStr)).length;
    const unacked = active.filter((h) => !h.ackTime).length;
    const clearedToday = history.filter((h) => h.clearTime && fmtDt(h.clearTime).startsWith(todayStr)).length;
    return { activeCnt: active.length, today, unacked, clearedToday };
  }, [active, history]);

  // ── 표 — 발생 중 + 기간 이력(historyId로 하나만, 발생 중이 우선) ──
  const rows = useMemo(() => {
    const activeIds = new Set(active.map((a) => a.historyId));
    const clearedMap = new Map(justCleared.map((a) => [a.historyId, a]));
    const map = new Map();
    rangeRows.forEach((a) => {
      const jc = clearedMap.get(a.historyId);
      const clearTime = a.clearTime ?? (activeIds.has(a.historyId) ? null : jc?.clearTime ?? null);
      // 폴링을 한 번 받은 뒤에는 발생 중 목록에 없는 알람은 해제된 것으로 본다(해제 시각은 다음 이력 조회에서 채워짐)
      const isActive = activeIds.has(a.historyId) || (!clearTime && !polledOnce);
      map.set(a.historyId, { ...a, clearTime, isActive });
    });
    active.forEach((a) => map.set(a.historyId, { ...a, clearTime: null, isActive: true }));
    const list = [...map.values()].filter((a) => {
      if (folderId && String(a.folderId) !== String(folderId)) return false;
      if (msgFilter && a.alarmMsg !== msgFilter) return false;
      if (status === 'active' && !a.isActive) return false;
      if (status === 'cleared' && a.isActive) return false;
      return true;
    });
    list.sort((a, b) => (Number(b.isActive) - Number(a.isActive)) || (toMs(b.occurTime) - toMs(a.occurTime)));
    return list;
  }, [active, rangeRows, justCleared, polledOnce, folderId, status, msgFilter]);

  const shown = rows.slice(0, SHOW_MAX);
  const appliedFrom = condRef.current.from <= condRef.current.to ? condRef.current.from : condRef.current.to;
  const appliedTo = condRef.current.from <= condRef.current.to ? condRef.current.to : condRef.current.from;

  // ── 설정 탭: 폴더/태그 CRUD ──
  const handleAddFolder = async () => {
    const name = window.prompt('새 폴더 이름');
    if (!name || !name.trim()) return;
    try {
      await createFolder(name.trim());
      showToast('폴더가 추가되었습니다.');
      fetchFolders();
    } catch (e) {
      showToast('폴더 추가에 실패했습니다.', 'error');
    }
  };

  const handleDeleteFolder = async (folderId, folderName) => {
    if (!window.confirm(`'${folderName}' 폴더를 삭제하시겠습니까? (하위 태그는 남습니다)`)) return;
    try {
      await deleteFolder(folderId);
      showToast('삭제되었습니다.');
      if (selectedFolder === folderId) setSelectedFolder(null);
      fetchFolders();
    } catch (e) {
      showToast('삭제에 실패했습니다.', 'error');
    }
  };

  const openCreateTag = () => {
    if (!selectedFolder) { showToast('먼저 폴더를 선택하세요.', 'error'); return; }
    setEditing(null);
    setForm({ ...EMPTY_TAG, folderId: selectedFolder });
    setFormError('');
    setModalOpen(true);
  };

  const openEditTag = (tag) => {
    setEditing(tag);
    setForm({
      folderId: tag.folderId,
      tagName: tag.tagName ?? '',
      address: tag.address ?? '',
      plcId: tag.plcId ?? '',
      alarmMsg: tag.alarmMsg ?? '',
      level: tag.level ?? 1,
      enabled: tag.enabled ?? 1,
    });
    setFormError('');
    setModalOpen(true);
  };

  const handleDeleteTag = async (tag) => {
    if (!window.confirm(`'${tag.tagName}' 태그를 삭제하시겠습니까?`)) return;
    try {
      await deleteTag(tag.tagId);
      showToast('삭제되었습니다.');
      fetchTags(selectedFolder);
    } catch (e) {
      showToast('삭제에 실패했습니다.', 'error');
    }
  };

  const handleSubmitTag = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.tagName.trim()) { setFormError('태그 이름은 필수입니다.'); return; }
    if (!form.address.trim()) { setFormError('PLC 주소는 필수입니다.'); return; }
    if (!form.plcId.trim()) { setFormError('PLC는 필수입니다.'); return; }
    setSaving(true);
    try {
      if (editing) {
        await updateTag(editing.tagId, { ...form, folderId: editing.folderId });
        showToast('수정되었습니다.');
      } else {
        await createTag({ ...form, folderId: selectedFolder });
        showToast('등록되었습니다.');
      }
      setModalOpen(false);
      fetchTags(selectedFolder);
    } catch (e) {
      setFormError(e.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  // 표에서 바로 고치기(메시지 · 등급 · 사용) — 고친 칸만 바꿔 태그 한 줄을 그대로 저장한다(실패하면 원래 값으로 되돌림)
  const saveTagField = async (tag, patch) => {
    const next = { ...tag, ...patch };
    if (Object.keys(patch).every((k) => String(tag[k] ?? '') === String(next[k] ?? ''))) return;
    setTags((list) => list.map((t) => (t.tagId === tag.tagId ? next : t)));
    setSavingId(tag.tagId);
    try {
      await updateTag(tag.tagId, {
        folderId: next.folderId, tagName: next.tagName, address: next.address, plcId: next.plcId,
        alarmMsg: next.alarmMsg ?? '', level: next.level ?? 1, enabled: next.enabled ?? 1,
      });
      const hm = new Date().toTimeString().slice(0, 5);
      setTagNote(`${next.tagName} 저장됨 · ${hm}`);
    } catch (e) {
      setTags((list) => list.map((t) => (t.tagId === tag.tagId ? tag : t)));
      showToast(e.response?.data?.message ?? '저장에 실패했습니다.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const plcName = useMemo(() => {
    const m = new Map(plcs.map((p) => [p.plcId, p.label]));
    return (id) => m.get(id) || id || '-';
  }, [plcs]);

  const shownTags = useMemo(() => {
    const q = tagQuery.trim().toLowerCase();
    return tags.filter((t) => {
      if (tagUse === 'on' && t.enabled !== 1) return false;
      if (tagUse === 'off' && t.enabled === 1) return false;
      if (!q) return true;
      return [t.tagName, t.address, t.alarmMsg, t.plcId].some((v) => String(v ?? '').toLowerCase().includes(q));
    });
  }, [tags, tagQuery, tagUse]);
  const tagOnCount = tags.filter((t) => t.enabled === 1).length;

  const sinceText = polledAt ? new Date(polledAt).toTimeString().slice(0, 8) : '-';

  return (
    <div className={`mes-page mes-page-fill alarm-page al-page${tab === 'dashboard' && lamp ? ' is-lamp' : ''}`}>
      {/* ── 위 한 줄: 제목 · 보기 전환 · 요약 · 수신 상태 ── */}
      <header className="al-top">
        <h2 className="mes-page-title">경보모니터링</h2>
        <nav className="al-tabs" role="tablist" aria-label="보기 전환">
          <button type="button" role="tab" aria-selected={tab === 'dashboard'} className={tab === 'dashboard' ? 'is-on' : ''} onClick={() => setTab('dashboard')}>모니터링</button>
          <button type="button" role="tab" aria-selected={tab === 'settings'} className={tab === 'settings' ? 'is-on' : ''} onClick={() => setTab('settings')}>알람 설정</button>
        </nav>
        {tab === 'dashboard' && (
          <>
            <dl className="al-kpi">
              <div><dt>발생 중</dt><dd>{kpi.activeCnt}<small>건</small></dd></div>
              <div><dt>미인지</dt><dd>{kpi.unacked}<small>건</small></dd></div>
              <div><dt>오늘 발생</dt><dd>{kpi.today}<small>건</small></dd></div>
              <div><dt>오늘 해제</dt><dd>{kpi.clearedToday}<small>건</small></dd></div>
            </dl>
            <div className={`al-link${pollFail ? ' is-stale' : ''}`} title="2초마다 발생 중 알람을 조회합니다">
              <span>{pollFail ? '수신 지연' : '실시간'}</span>
              <strong>{sinceText}</strong>
            </div>
          </>
        )}
      </header>

      {tab === 'dashboard' ? (
        <>
          {/* ── 조회 줄: 기간 · 설비 · 상태 ── */}
          {/* LAMP 중에는 조회 조건이 쓰이지 않으므로 연한 회색으로 막는다 */}
          <div className={`al-bar${lamp ? ' is-lamp' : ''}`}>
            <div className="al-seg" role="group" aria-label="기간 빠른 선택">
              {QUICK.map((q) => (
                <button key={q.key} type="button" className={quick === q.key ? 'is-on' : ''} aria-pressed={quick === q.key} onClick={() => pickQuick(q)} disabled={lamp}>{q.label}</button>
              ))}
            </div>
            <input type="date" className="mes-field-inline al-date" disabled={lamp} value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setQuick('custom'); }} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} aria-label="시작일" />
            <span className="al-tilde" aria-hidden="true">~</span>
            <input type="date" className="mes-field-inline al-date" disabled={lamp} value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setQuick('custom'); }} onKeyDown={(e) => { if (e.key === 'Enter') search(); }} aria-label="종료일" />
            <select className="mes-field-inline al-sel" disabled={lamp} value={folderId} onChange={(e) => setFolderId(e.target.value)} aria-label="설비">
              <option value="">전체 설비</option>
              {folders.map((f) => <option key={f.folderId} value={f.folderId}>{f.folderName}</option>)}
            </select>
            <select className="mes-field-inline al-sel" disabled={lamp} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="상태">
              <option value="all">전체 상태</option>
              <option value="active">발생 중</option>
              <option value="cleared">해제</option>
            </select>
            <button type="button" className="mes-btn mes-btn-secondary al-search" onClick={search} disabled={loading || lamp}>{loading ? '조회 중' : '조회'}</button>
            <button type="button" className="mes-btn mes-btn-secondary al-lamp-btn" onClick={toggleLamp} title={lamp ? '알람 이력 표로 보기' : '알람 램프 판으로 보기'}>{lamp ? '리스트' : 'LAMP'}</button>
            <BigScreenButton page="/monitoring/alarm" className="mes-btn mes-btn-secondary al-lamp-btn" />
            {msgFilter && !lamp && (
              <span className="al-msg-filter" title={msgFilter}>
                메시지 <b>{msgFilter}</b>
                <button type="button" onClick={() => { setMsgFilter(''); if (params.get('msg')) { const p = new URLSearchParams(params); p.delete('msg'); setParams(p, { replace: true }); } }} aria-label="메시지 조건 지우기">지우기</button>
              </span>
            )}
            {!lamp && (
              <span className="al-count">
                {rows.length > SHOW_MAX ? `최근 ${SHOW_MAX}건까지 표시 · 전체 ${rows.length}건` : `${rows.length}건`}
              </span>
            )}
          </div>

          {lamp ? (
            <AlarmLampBoard
              folders={folders}
              active={active}
              pending={pending}
              onAct={openAct}
              onHistory={setHistTarget}
            />
          ) : (
          /* ── 표 하나: 설비 | 등급 | 내용 | 주소 | 시작 | 종료 | 조치까지 걸린 시간 ── */
          <div className="al-sheet">
            {/* 머리 줄도 스크롤 칸 안에(위에 붙박이) — 세로 스크롤 막대가 생겨도 머리와 칸 선이 어긋나지 않게 */}
            <div className="al-rows" role="rowgroup">
              <div className="al-thead al-grid" role="row">
                <span role="columnheader">설비</span>
                <span role="columnheader">등급</span>
                <span role="columnheader">내용</span>
                <span role="columnheader">주소</span>
                <span role="columnheader">시작</span>
                <span role="columnheader">종료</span>
                <span role="columnheader" className="is-r">조치까지 걸린 시간</span>
                <span role="columnheader">조치 메모</span>
              </div>
              {shown.length === 0 && (
                <div className="al-empty">
                  {loading ? '불러오는 중…' : `${appliedFrom} ~ ${appliedTo} 조건에 맞는 알람이 없습니다.`}
                </div>
              )}
              {shown.map((a) => {
                const lv = levelOf(a.level);
                const took = a.isActive ? `${dur(now - toMs(a.occurTime))} 경과` : a.clearTime ? dur(toMs(a.clearTime) - toMs(a.occurTime)) : '';
                return (
                  <div
                    key={a.historyId}
                    role="row"
                    className={`al-row al-grid${a.isActive ? ' is-active' : ''}${newIds.has(a.historyId) ? ' is-new' : ''}`}
                    title={`${a.folderName} · ${LEVEL_NAME[lv]} · ${a.tagName}\n${a.alarmMsg}\n시작 ${fmtDt(a.occurTime)}${a.clearTime ? `\n종료 ${fmtDt(a.clearTime)}` : '\n발생 중'}`}
                  >
                    <span className="al-eq">{a.folderName}</span>
                    <span className={`al-lv is-lv${lv}`}>{LEVEL_NAME[lv]}</span>
                    <span className="al-msg-text">{a.alarmMsg}</span>
                    <span className="al-addr" title={a.tagName}>{a.address || a.tagName || '-'}</span>
                    <span className="al-time">{ymdhm(a.occurTime)}</span>
                    <span className={`al-time${a.isActive ? ' is-open' : ''}`}>{a.isActive ? (a.userState === 'ACT' || pending.has(a.historyId) ? '확인 완료' : '발생 중') : a.clearTime ? ymdhm(a.clearTime) : '-'}</span>
                    <span className={`al-took${a.isActive ? ' is-open' : ''}`}>{took}</span>
                    <span className="al-memo" title={memoOf(a)}>{memoOf(a)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          )}
        </>
      ) : (
        <div className="al-settings">
          <section className="al-pane al-folders" aria-label="폴더">
            <header className="al-pane-head">
              <h3>폴더</h3>
              <button type="button" className="al-text-btn" onClick={handleAddFolder}>폴더 추가</button>
            </header>
            <ul className="al-folder-list">
              {folders.map((f) => (
                <li key={f.folderId} className={selectedFolder === f.folderId ? 'is-on' : ''}>
                  <button type="button" className="al-folder-name" onClick={() => setSelectedFolder(f.folderId)}>{f.folderName}</button>
                  <button type="button" className="al-folder-del" onClick={() => handleDeleteFolder(f.folderId, f.folderName)} aria-label={`${f.folderName} 폴더 삭제`}>삭제</button>
                </li>
              ))}
            </ul>
          </section>

          <section className="al-pane al-tags" aria-label="태그">
            <header className="al-pane-head">
              <h3>태그 {selectedFolder ? <span>{folders.find((f) => f.folderId === selectedFolder)?.folderName ?? ''}</span> : null}</h3>
              <span className="al-tag-count">{tags.length}개 · 사용 {tagOnCount}</span>
              <button type="button" className="mes-btn mes-btn-primary" onClick={openCreateTag}>태그 등록</button>
            </header>
            <div className="al-tag-bar">
              <input className="mes-field-inline al-tag-find" placeholder="태그명 · 주소 · 메시지 찾기" value={tagQuery} onChange={(e) => setTagQuery(e.target.value)} aria-label="태그 찾기" />
              <div className="al-tag-use" role="group" aria-label="사용 여부">
                {[['all', '전체'], ['on', '사용'], ['off', '중지']].map(([k, label]) => (
                  <button key={k} type="button" className={tagUse === k ? 'is-on' : ''} aria-pressed={tagUse === k} onClick={() => setTagUse(k)}>{label}</button>
                ))}
              </div>
              {tagNote && <span className="al-tag-note">{tagNote}</span>}
            </div>
            <div className="al-tags-table">
              <table className="mes-plain-table al-tag-table">
                <colgroup>
                  <col style={{ width: '15%' }} />
                  <col style={{ width: '9%' }} />
                  <col style={{ width: '14%' }} />
                  <col />
                  <col style={{ width: '10%' }} />
                  <col style={{ width: '8%' }} />
                  <col style={{ width: '112px' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>태그명</th>
                    <th>주소</th>
                    <th>PLC</th>
                    <th title="칸을 눌러 바로 고칩니다(Enter 저장 · Esc 취소)">알람 메시지</th>
                    <th title="바로 바꿀 수 있습니다">등급</th>
                    <th title="눌러서 사용 · 중지">사용</th>
                    <th>관리</th>
                  </tr>
                </thead>
                <tbody>
                  {shownTags.length === 0 && (
                    <tr><td colSpan={7} className="al-tag-empty">{tags.length ? '찾는 태그가 없습니다.' : '이 폴더에 태그가 없습니다.'}</td></tr>
                  )}
                  {shownTags.map((t) => (
                    <tr key={t.tagId} className={`${t.enabled === 1 ? '' : 'is-off'}${savingId === t.tagId ? ' is-saving' : ''}`} onDoubleClick={() => openEditTag(t)} title="두 번 누르면 이름 · 주소 · PLC까지 수정">
                      <td>{t.tagName}</td>
                      <td className="is-c">{t.address}</td>
                      <td title={t.plcId}>{plcName(t.plcId)}</td>
                      <td className="al-tag-edit">
                        <input
                          key={`${t.tagId}-${t.alarmMsg ?? ''}`}
                          defaultValue={t.alarmMsg ?? ''}
                          aria-label={`${t.tagName} 알람 메시지`}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                            if (e.key === 'Escape') { e.currentTarget.value = t.alarmMsg ?? ''; e.currentTarget.blur(); }
                          }}
                          onBlur={(e) => saveTagField(t, { alarmMsg: e.currentTarget.value.trim() })}
                        />
                      </td>
                      <td className="al-tag-edit is-c">
                        <select value={levelOf(t.level)} aria-label={`${t.tagName} 등급`} onDoubleClick={(e) => e.stopPropagation()} onChange={(e) => saveTagField(t, { level: Number(e.target.value) })}>
                          <option value={1}>경고</option>
                          <option value={2}>주의</option>
                          <option value={3}>위험</option>
                        </select>
                      </td>
                      <td className="is-c">
                        <button type="button" className={`al-use-toggle${t.enabled === 1 ? ' is-on' : ''}`} onDoubleClick={(e) => e.stopPropagation()} onClick={() => saveTagField(t, { enabled: t.enabled === 1 ? 0 : 1 })} aria-pressed={t.enabled === 1} title={t.enabled === 1 ? '누르면 중지' : '누르면 사용'}>
                          {t.enabled === 1 ? '사용' : '중지'}
                        </button>
                      </td>
                      <td className="is-c">
                        <span className="al-tag-act">
                          <button type="button" onClick={() => openEditTag(t)}>수정</button>
                          <button type="button" onClick={() => handleDeleteTag(t)}>삭제</button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {modalOpen && (
        <Modal title={editing ? '태그 수정' : '태그 등록'} onClose={() => setModalOpen(false)} large>
          <form onSubmit={handleSubmitTag} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="al-tag-name">태그 이름<em>*</em></label></th>
                  <td><input id="al-tag-name" value={form.tagName} onChange={(e) => setForm({ ...form, tagName: e.target.value })} /></td>
                  <th><label htmlFor="al-tag-addr">PLC 주소<em>*</em></label></th>
                  <td><input id="al-tag-addr" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="예) M7000" /></td>
                </tr>
                <tr>
                  <th><label htmlFor="al-tag-plc">PLC<em>*</em></label></th>
                  <td>
                    <select id="al-tag-plc" value={form.plcId} onChange={(e) => setForm({ ...form, plcId: e.target.value })}>
                      <option value="">선택</option>
                      {plcs.map((p) => (
                        <option key={p.plcId} value={p.plcId}>{p.label} ({p.plcId})</option>
                      ))}
                    </select>
                  </td>
                  <th><label htmlFor="al-tag-level">레벨</label></th>
                  <td>
                    <select id="al-tag-level" value={form.level} onChange={(e) => setForm({ ...form, level: Number(e.target.value) })}>
                      <option value={1}>1 (경고)</option>
                      <option value={2}>2 (주의)</option>
                      <option value={3}>3 (위험)</option>
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="al-tag-msg">알람 메시지</label></th>
                  <td colSpan={3}><input id="al-tag-msg" value={form.alarmMsg} onChange={(e) => setForm({ ...form, alarmMsg: e.target.value })} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="al-tag-use">사용 여부</label></th>
                  <td>
                    <select id="al-tag-use" value={form.enabled} onChange={(e) => setForm({ ...form, enabled: Number(e.target.value) })}>
                      <option value={1}>사용</option>
                      <option value={0}>중지</option>
                    </select>
                  </td>
                  <th />
                  <td />
                </tr>
              </tbody>
            </table>
            {formError && <div className="mes-error" style={{ marginTop: 4 }}>{formError}</div>}
            <div className="mes-modal-footer">
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setModalOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      {actTarget && (
        <Modal title="알람 확인" onClose={() => setActTarget(null)} className="al-act-modal">
          <form
            className="fs-form"
            onSubmit={(e) => { e.preventDefault(); actAlarm(actTarget, actMemo); setActTarget(null); }}
          >
            <p className="al-act-what">
              <b>{actTarget.folderName} · {actTarget.alarmMsg || actTarget.tagName}</b>
              <span>발생 {fmtDt(actTarget.occurTime)} · {actTarget.address || actTarget.tagName}</span>
            </p>
            <label className="al-act-label" htmlFor="al-act-memo">조치 메모 <small>(비워 두고 확인 완료해도 됩니다)</small></label>
            <textarea
              id="al-act-memo"
              className="al-act-memo"
              rows={3}
              maxLength={200}
              autoFocus
              value={actMemo}
              onChange={(e) => setActMemo(e.target.value)}
              placeholder="예) 센서 커넥터 점검 중"
            />
            <div className="mes-modal-footer">
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setActTarget(null)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary">확인 완료</button>
            </div>
          </form>
        </Modal>
      )}

      {histTarget && <AlarmTagHistory target={histTarget} onClose={() => setHistTarget(null)} />}

      <Toast toast={toast} />
    </div>
  );
}
