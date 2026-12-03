import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getList as getEquipmentList } from '../../api/base/equipmentApi';
import { getHistoryList, getHistory, createHistory, updateHistory, deleteHistories } from '../../api/equipment/historyApi';
import {
  daysAgo, nextDay, toLocalInput, fmtDt, inputDt, who, QUICK,
  FormAudit, AttachEditor, AttachList, ClipCount, applyAttachChanges,
} from './equipHistShared';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './equipRecords.css';

/*
 * 설비관리 > 설비이력관리 — 설비 생애주기(점검·교체·변경·설치·개조·수리·기타)를 남긴다.
 *  - 수리이력관리에서 '완료'된 수리는 '수리' 이력으로 자동 등록되고, 그 행은 여기서 읽기만 한다(수정은 수리이력에서)
 *  - 첨부파일 여러 개, 등록·수정자는 로그인 ID로 기록
 */

export const HIST_TYPES = [
  { value: '점검', tone: 'check' },
  { value: '교체', tone: 'replace' },
  { value: '변경', tone: 'change' },
  { value: '설치', tone: 'install' },
  { value: '개조', tone: 'modify' },
  { value: '수리', tone: 'repair' },
  { value: '기타', tone: 'etc' },
];
// 직접 등록할 때 고르는 유형 — '수리'는 수리이력관리에서 완료하면 자동으로 생긴다
const MANUAL_TYPES = HIST_TYPES.filter((t) => t.value !== '수리');

// 유형은 글자만(색 · 점 없음)
function HistType({ value }) {
  return <span className="eqr-st">{value}</span>;
}

export default function HistoryPage() {
  const [equipments, setEquipments] = useState([]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/equipment/history');

  const [fromSel, setFromSel] = useState(() => daysAgo(89));
  const [toSel, setToSel] = useState(() => daysAgo(0));
  const [equipSel, setEquipSel] = useState('');
  const [typeSel, setTypeSel] = useState('');
  const [keywordSel, setKeywordSel] = useState('');
  const [query, setQuery] = useState(() => ({ from: daysAgo(89), to: daysAgo(0), equipId: '', histType: '', keyword: '' }));

  const [detailId, setDetailId] = useState(null);
  const [form, setForm] = useState(null); // { editing: row|null }

  useEffect(() => {
    getEquipmentList('', '', '')
      .then((res) => setEquipments(res.data ?? []))
      .catch(() => showToast('설비 목록을 불러오지 못했습니다.', 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchRows = useCallback(() => {
    setLoading(true);
    getHistoryList({
      from: `${query.from}T00:00:00`,
      to: `${nextDay(query.to)}T00:00:00`,
      equipId: query.equipId,
      histType: query.histType,
      keyword: query.keyword,
    })
      .then((res) => setRows(res.data ?? []))
      .catch(() => showToast('설비이력을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  const handleSearch = (over = {}) => {
    const from = over.from ?? fromSel;
    const to = over.to ?? toSel;
    setQuery({
      from: from <= to ? from : to,
      to: from <= to ? to : from,
      equipId: equipSel,
      histType: over.histType ?? typeSel,
      keyword: keywordSel.trim(),
    });
  };
  const applyQuick = (q) => {
    const from = q.from();
    const to = daysAgo(0);
    setFromSel(from);
    setToSel(to);
    handleSearch({ from, to });
  };
  const activeQuick = QUICK.find((q) => q.from() === fromSel && toSel === daysAgo(0))?.key;
  const pickType = (v) => { setTypeSel(v); handleSearch({ histType: v }); };

  const counts = useMemo(() => {
    const c = Object.fromEntries(HIST_TYPES.map((t) => [t.value, 0]));
    rows.forEach((r) => { if (c[r.histType] != null) c[r.histType] += 1; });
    return c;
  }, [rows]);
  // 제목 옆 요약 — 있는 유형만 글자로
  const typeSummary = HIST_TYPES.filter((t) => counts[t.value]).map((t) => `${t.value} ${counts[t.value]}`).join(' · ');

  const handleDeleteSelected = async () => {
    if (selectedKeys.size === 0) { showToast('삭제할 이력을 선택해주세요.', 'error'); return; }
    const linked = rows.filter((r) => selectedKeys.has(r.histId) && r.repairId);
    if (linked.length) {
      showToast(`수리 연동 이력 ${linked.length}건은 여기서 삭제할 수 없습니다. 수리이력관리에서 처리해주세요.`, 'error');
      return;
    }
    if (!window.confirm(`선택한 ${selectedKeys.size}건을 삭제하시겠습니까?\n첨부파일도 함께 삭제됩니다.`)) return;
    try {
      await deleteHistories(Array.from(selectedKeys));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchRows();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const handleExportExcel = () => {
    const sheet = rows.map((r, i) => ({
      No: i + 1, 이력번호: r.histNo, 발생일시: fmtDt(r.workDt), 설비명: r.equipName,
      이력유형: r.histType, 이력제목: r.title, 작업내용: r.content, 작업자: r.workerName,
      연결수리: r.repairNo ?? '', 첨부: r.attachCount ?? 0,
      등록자: r.regUserName, 등록자ID: r.regUserId, 등록일시: fmtDt(r.regDt),
    }));
    const ws = XLSX.utils.json_to_sheet(sheet);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '설비이력');
    XLSX.writeFile(wb, `설비이력_${query.from}_${query.to}.xlsx`);
  };

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 46, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'histNo', title: '이력번호', width: 124, fixed: true, align: 'center', sortValue: (r) => r.histNo, render: (r) => <span className="eqr-no">{r.histNo}</span> },
    { key: 'workDt', title: '발생일시', width: 128, align: 'center', sortValue: (r) => r.workDt, render: (r) => <span className="eqr-num">{fmtDt(r.workDt)}</span> },
    { key: 'equipName', title: '설비명', width: 150, fixed: true, align: 'center', sortValue: (r) => r.equipName, render: (r) => <span className="eqr-ell" title={r.equipName}>{r.equipName}</span> },
    { key: 'histType', title: '이력유형', width: 120, fixed: true, align: 'center', sortValue: (r) => r.histType, render: (r) => <HistType value={r.histType} /> },
    {
      key: 'title', title: '이력제목', width: 200, sortValue: (r) => r.title,
      render: (r) => (
        <span className="eqr-title">
          <span className="eqr-ell eqr-strong" title={r.title}>{r.title}</span>
          <ClipCount n={r.attachCount} />
        </span>
      ),
    },
    { key: 'content', title: '작업내용', width: 300, render: (r) => (r.content ? <span className="eqr-ell eqr-sub" title={r.content}>{r.content.replace(/\n/g, ' · ')}</span> : <span className="eqr-faint">-</span>) },
    { key: 'workerName', title: '작업자', width: 110, sortValue: (r) => r.workerName, render: (r) => r.workerName || <span className="eqr-faint">-</span> },
  ], []);

  return (
    <div className="mes-page bl-page eqr mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">설비이력관리</h2>
        <div className="bl-count">
          <span><b>{rows.length}</b>건</span>
          {!query.histType && typeSummary && <span>{typeSummary}</span>}
        </div>
      </header>

      <div className="bl-bar">
        <div className="eqr-quick" role="group" aria-label="기간 빠른 선택">
          {QUICK.map((q) => (
            <button key={q.key} type="button" className={activeQuick === q.key ? 'is-on' : ''} onClick={() => applyQuick(q)}>{q.label}</button>
          ))}
        </div>
        <div className="eqr-dates">
          <input type="date" className="mes-field-inline" value={fromSel} max={toSel} onChange={(e) => setFromSel(e.target.value)} aria-label="시작일" />
          <span aria-hidden="true">~</span>
          <input type="date" className="mes-field-inline" value={toSel} min={fromSel} onChange={(e) => setToSel(e.target.value)} aria-label="종료일" />
        </div>
        <select className="mes-field-inline" value={equipSel} onChange={(e) => setEquipSel(e.target.value)} aria-label="설비">
          <option value="">전체 설비</option>
          {equipments.map((e) => <option key={e.equipId} value={e.equipId}>{e.equipName}</option>)}
        </select>
        <select className="mes-field-inline" value={query.histType} onChange={(e) => pickType(e.target.value)} aria-label="이력 유형">
          <option value="">전체 유형</option>
          {HIST_TYPES.map((t) => <option key={t.value} value={t.value}>{t.value}</option>)}
        </select>
        <input
          className="mes-field-inline eqr-search"
          placeholder="번호·제목·내용·작업자"
          value={keywordSel}
          onChange={(e) => setKeywordSel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSearch(); }}
        />
        <button type="button" className="mes-btn mes-btn-secondary" onClick={() => handleSearch()}>조회</button>
        <div className="bl-actions bl-bar-actions">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={handleExportExcel} disabled={rows.length === 0}>엑셀</button>
          {permission.canDelete && (
            <button type="button" className="mes-btn mes-btn-secondary" onClick={handleDeleteSelected}>선택 삭제</button>
          )}
          <button type="button" className="mes-btn mes-btn-primary" disabled={!permission.canCreate} title={!permission.canCreate ? '등록 권한이 없습니다' : undefined} onClick={() => setForm({ editing: null })}>
            이력 등록
          </button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="eqr-table">
          <SimpleTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.histId}
            onRowDoubleClick={(r) => setDetailId(r.histId)}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            loading={loading}
            emptyText="조회 기간에 등록된 설비이력이 없습니다."
          />
        </div>
      </div>

      {detailId != null && (
        <HistoryDetail
          histId={detailId}
          permission={permission}
          onClose={() => setDetailId(null)}
          onEdit={(row) => { setDetailId(null); setForm({ editing: row }); }}
          onDeleted={() => { setDetailId(null); showToast('삭제되었습니다.'); fetchRows(); }}
          showToast={showToast}
        />
      )}

      {form && (
        <HistoryForm
          editing={form.editing}
          equipments={equipments}
          user={user}
          onClose={() => setForm(null)}
          onSaved={(msg, id) => { setForm(null); showToast(msg); fetchRows(); if (id) setDetailId(id); }}
        />
      )}

      <Toast toast={toast} />
    </div>
  );
}

/* ───────────────────────── 상세 ───────────────────────── */

function HistoryDetail({ histId, permission, onClose, onEdit, onDeleted, showToast }) {
  const [h, setH] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getHistory(histId)
      .then((res) => setH(res.data))
      .catch((err) => setError(err.response?.data?.message ?? '상세를 불러오지 못했습니다.'));
  }, [histId]);

  const linked = Boolean(h?.repairId);
  const remove = async () => {
    if (!window.confirm(`${h.histNo} 이력을 삭제하시겠습니까?\n첨부파일도 함께 삭제됩니다.`)) return;
    try {
      await deleteHistories([h.histId]);
      onDeleted();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const own = h?.attachments?.filter((a) => a.refType === 'HISTORY') ?? [];
  const fromRepair = h?.attachments?.filter((a) => a.refType === 'REPAIR') ?? [];

  return (
    <Modal title={h ? `설비이력 상세 — ${h.histNo}` : '설비이력 상세'} onClose={onClose} large className="eqr-modal">
      {!h ? (
        <div className="eqr-loading">{error || '불러오는 중…'}</div>
      ) : (
        <div className="fs-form">
          {linked && (
            <p className="eqr-linked">
              수리이력 {h.repairNo}에서 자동 등록된 이력입니다. 수정 · 삭제는 수리이력관리에서 합니다.
              <Link to={`/equipment/repairHist?open=${h.repairId}`}>수리이력 열기</Link>
            </p>
          )}
          <table className="fs-sheet">
            <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
            <tbody>
              <tr><th>이력 제목</th><td colSpan={3} className="fs-ro"><b>{h.title}</b></td></tr>
              <tr>
                <th>설비</th><td className="fs-ro">{h.equipName}</td>
                <th>이력 유형</th><td className="fs-ro"><HistType value={h.histType} /></td>
              </tr>
              <tr>
                <th>발생일시</th><td className="fs-ro">{fmtDt(h.workDt)}</td>
                <th>작업자</th><td className="fs-ro">{h.workerName || '-'}</td>
              </tr>
              <tr>
                <th className="eqr-top">작업 내용</th>
                <td colSpan={3} className="eqr-top">{h.content ? <p className="eqr-pre">{h.content}</p> : <span className="fs-faint">입력된 내용이 없습니다</span>}</td>
              </tr>
              <tr>
                <th className="eqr-top">첨부파일 {own.length + fromRepair.length}</th>
                <td colSpan={3}><AttachList items={[...own, ...fromRepair]} tagOf={(a) => (a.refType === 'REPAIR' ? '수리' : null)} /></td>
              </tr>
            </tbody>
          </table>
          <p className="fs-note">
            등록 {who(h.regUserName, h.regUserId) || '-'} {fmtDt(h.regDt)}
            {(h.updUserName || h.updUserId) && ` · 마지막 수정 ${who(h.updUserName, h.updUserId)} ${fmtDt(h.updDt)}`}
          </p>
        </div>
      )}
      <div className="mes-modal-footer">
        {h && !linked && permission.canDelete && (
          <button type="button" className="mes-btn mes-btn-secondary eqr-footer-left" onClick={remove}>삭제</button>
        )}
        <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>닫기</button>
        {h && !linked && permission.canUpdate && (
          <button type="button" className="mes-btn mes-btn-primary" onClick={() => onEdit(h)}>수정</button>
        )}
      </div>
    </Modal>
  );
}

/* ───────────────────────── 등록 / 수정 ───────────────────────── */

function HistoryForm({ editing, equipments, user, onClose, onSaved }) {
  const now = new Date();
  now.setSeconds(0, 0);
  const [equipId, setEquipId] = useState(editing ? String(editing.equipId) : '');
  const [histType, setHistType] = useState(editing?.histType ?? '점검');
  const [workDt, setWorkDt] = useState(editing ? inputDt(editing.workDt) : toLocalInput(now));
  const [workerName, setWorkerName] = useState(editing?.workerName ?? user?.userName ?? '');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [content, setContent] = useState(editing?.content ?? '');
  const [attach, setAttach] = useState(() => ({ saved: editing?.attachments?.filter((a) => a.refType === 'HISTORY') ?? [], removed: new Set(), pending: [] }));
  const [attachMsg, setAttachMsg] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const equipOptions = equipments.filter((e) => e.useYn === 'Y' || e.equipId === editing?.equipId);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!equipId) { setError('설비를 선택하세요.'); return; }
    if (!workDt) { setError('발생일시를 입력하세요.'); return; }
    if (!title.trim()) { setError('이력 제목을 입력하세요.'); return; }
    const body = { equipId: Number(equipId), histType, workDt, workerName: workerName.trim(), title: title.trim(), content: content.trim() };
    setSaving(true);
    let id = editing?.histId;
    try {
      if (editing) {
        await updateHistory(id, { ...body, updUserId: user?.loginId ?? '', updUserName: user?.userName ?? '' });
      } else {
        const res = await createHistory({ ...body, regUserId: user?.loginId ?? '', regUserName: user?.userName ?? '' });
        id = res.data.histId;
      }
    } catch (err) {
      setError(err.response?.data?.message ?? '저장에 실패했습니다.');
      setSaving(false);
      return;
    }
    try {
      await applyAttachChanges('HISTORY', id, attach, user);
      onSaved(editing ? '수정되었습니다.' : '등록되었습니다.', id);
    } catch (err) {
      // 본문은 저장됨 — 첨부만 실패
      onSaved(`이력은 저장했지만 첨부파일 처리에 실패했습니다: ${err.response?.data?.message ?? '네트워크 오류'}`, id);
    }
  };

  return (
    <Modal title={editing ? `설비이력 수정 — ${editing.histNo}` : '설비이력 등록'} onClose={onClose} large className="eqr-modal">
      <form onSubmit={submit} className="fs-form">
        <table className="fs-sheet">
          <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
          <tbody>
            <tr>
              <th><label htmlFor="eqh-equip">설비<em>*</em></label></th>
              <td>
                <select id="eqh-equip" value={equipId} onChange={(e) => setEquipId(e.target.value)}>
                  <option value="">선택</option>
                  {equipOptions.map((e) => <option key={e.equipId} value={e.equipId}>{e.equipName}</option>)}
                </select>
              </td>
              <th><label htmlFor="eqh-dt">발생일시<em>*</em></label></th>
              <td><input id="eqh-dt" type="datetime-local" value={workDt} onChange={(e) => setWorkDt(e.target.value)} /></td>
            </tr>
            <tr>
              <th><label htmlFor="eqh-type">이력 유형<em>*</em></label></th>
              <td>
                <select id="eqh-type" value={histType} onChange={(e) => setHistType(e.target.value)}>
                  {MANUAL_TYPES.map((t) => <option key={t.value} value={t.value}>{t.value}</option>)}
                </select>
              </td>
              <th><label htmlFor="eqh-worker">작업자</label></th>
              <td><input id="eqh-worker" value={workerName} maxLength={50} onChange={(e) => setWorkerName(e.target.value)} /></td>
            </tr>
            <tr>
              <th><label htmlFor="eqh-title">이력 제목<em>*</em></label></th>
              <td colSpan={3}><input id="eqh-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="예) 3존 열전대 교체" /></td>
            </tr>
            <tr>
              <th className="eqr-top"><label htmlFor="eqh-content">작업 내용</label></th>
              <td colSpan={3}><textarea id="eqh-content" rows={5} value={content} onChange={(e) => setContent(e.target.value)} placeholder="작업 내용, 측정값, 교체 부품, 특이사항 등" /></td>
            </tr>
            <tr>
              <th className="eqr-top">첨부파일</th>
              <td colSpan={3}>
                <AttachEditor state={attach} setState={setAttach} onError={setAttachMsg} />
                {attachMsg && <span className="fs-hint">{attachMsg}</span>}
              </td>
            </tr>
          </tbody>
        </table>

        <FormAudit editing={editing} user={user} />
        {error && <div className="mes-error">{error}</div>}
        <div className="mes-modal-footer">
          <span className="fs-foot-note">&lsquo;수리&rsquo; 이력은 수리이력관리에서 완료하면 자동으로 등록됩니다.</span>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>취소</button>
          <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : editing ? '저장' : '등록'}</button>
        </div>
      </form>
    </Modal>
  );
}
