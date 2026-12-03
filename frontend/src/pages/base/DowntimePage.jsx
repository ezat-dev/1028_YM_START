import { useCallback, useEffect, useMemo, useState } from 'react';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getReasonList, createReason, updateReason, deleteReasons } from '../../api/base/downtimeApi';
import '../../styles/downtime.css';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './DowntimePage.css';

/*
 * 기준정보 > 비가동관리 — 비가동 사유 기준정보(계획정지/고장정지/대기/기타).
 * 설비관리 > 설비비가동현황에서 비가동을 등록할 때 고르는 사유 목록이 된다. 이미 쓰인 사유는 삭제 대신 미사용으로.
 */

const REASON_TYPES = [
  { value: '계획정지', tone: '' },
  { value: '고장정지', tone: '' },
  { value: '대기', tone: ' is-faint' },
  { value: '기타', tone: ' is-faint' },
];
// 구분 글씨 — 색 없이: 계획 · 고장정지는 보통 먹색, 대기 · 기타는 옅게(점 · 칩 · 빨강 없음)
const TONE = Object.fromEntries(REASON_TYPES.map((t) => [t.value, t.tone]));
const EMPTY_REASON = { reasonCode: '', reasonName: '', reasonType: '계획정지', reasonGroup: '', sortOrder: 0, useYn: 'Y', remark: '' };
// CHECK SHEET 코드표 그룹
const REASON_GROUPS = ['설비문제(기계)', '설비문제(전기)', '생산', '생산관리', '영업부문', '공통문제'];

const fmtDt = (v) => (v ? String(v).replace('T', ' ').slice(0, 16) : '');

// 등록·수정자 표시 — '홍길동 (hong)'
const who = (name, id) => (name || id ? `${name || '-'}${id ? ` (${id})` : ''}` : '');
const shortDt = (v) => (v ? String(v).replace('T', ' ').slice(5, 16).replace('-', '/') : '');

/** 표 셀 — 마지막으로 손댄 시각 · 사람 한 줄(다른 화면과 같은 줄 높이). 등록/수정 자세한 내용은 툴팁 */
function AuditCell({ row }) {
  const reg = who(row.regUserName, row.regUserId) || '-';
  const upd = who(row.updUserName, row.updUserId);
  const dt = upd ? row.updDt : row.regDt;
  const name = upd ? (row.updUserName || row.updUserId) : (row.regUserName || row.regUserId || '-');
  const title = [`등록 ${reg} · ${fmtDt(row.regDt)}`, upd ? `수정 ${upd} · ${fmtDt(row.updDt)}` : ''].filter(Boolean).join('\n');
  return (
    <span className="dtr-audit" title={title}>
      <span>{shortDt(dt)}</span>
      <small>{name}</small>
    </span>
  );
}

function TypeText({ value }) {
  return <span className={`bl-st${TONE[value] ?? ' is-faint'}`}>{value}</span>;
}

export default function DowntimePage() {
  const [reasons, setReasons] = useState([]);
  const [loading, setLoading] = useState(true);
  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/base/downtime');

  const load = useCallback(() => {
    setLoading(true);
    getReasonList('', '')
      .then((res) => setReasons(res.data ?? []))
      .catch(() => showToast('비가동 사유를 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="mes-page dtm-page bl-page dtr-page mes-page-fill">
      <ReasonList reasons={reasons} loading={loading} permission={permission} user={user} showToast={showToast} onChanged={load} />
      <Toast toast={toast} />
    </div>
  );
}

function ReasonList({ reasons, loading, permission, user, showToast, onChanged }) {
  const [typeSel, setTypeSel] = useState('');
  const [useYnSel, setUseYnSel] = useState('');
  // 검색어 — 입력 후 Enter 또는 [조회]로 적용(다른 기준정보 화면과 같은 방식)
  const [keywordSel, setKeywordSel] = useState('');
  const [keyword, setKeyword] = useState('');
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_REASON);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const kw = keyword.trim().toLowerCase();
  const rows = reasons.filter((r) => (!typeSel || r.reasonType === typeSel) && (!useYnSel || r.useYn === useYnSel)
    && (!kw || [r.reasonCode, r.reasonName, r.reasonGroup, r.remark].some((v) => String(v ?? '').toLowerCase().includes(kw))));
  const setField = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const openCreate = () => {
    setEditing(null);
    const maxSort = reasons.reduce((m, r) => Math.max(m, r.sortOrder ?? 0), 0);
    setForm({ ...EMPTY_REASON, sortOrder: maxSort + 1 });
    setFormError('');
    setFormOpen(true);
  };
  const openEdit = useCallback((row) => {
    if (!permission.canUpdate) return;
    setEditing(row);
    const next = { ...EMPTY_REASON };
    Object.keys(EMPTY_REASON).forEach((k) => { next[k] = row[k] ?? EMPTY_REASON[k]; });
    setForm(next);
    setFormError('');
    setFormOpen(true);
  }, [permission.canUpdate]);

  const submit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.reasonName.trim()) { setFormError('사유명을 입력하세요.'); return; }
    const body = { ...form, sortOrder: Number(form.sortOrder) || 0 };
    setSaving(true);
    try {
      if (editing) {
        await updateReason(editing.reasonId, { ...body, updUserId: user?.loginId ?? '', updUserName: user?.userName ?? '' });
        showToast('수정되었습니다.');
      } else {
        const res = await createReason({ ...body, regUserId: user?.loginId ?? '', regUserName: user?.userName ?? '' });
        showToast(`등록되었습니다. (${res.data?.reasonCode ?? ''})`);
      }
      setFormOpen(false);
      onChanged();
    } catch (err) {
      setFormError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedKeys.size === 0) { showToast('삭제할 사유를 선택해주세요.', 'error'); return; }
    if (!window.confirm(`선택한 ${selectedKeys.size}건을 삭제하시겠습니까?\n이미 쓰인 사유는 삭제 대신 사용여부를 '미사용'으로 바꾸세요.`)) return;
    try {
      await deleteReasons(Array.from(selectedKeys));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      onChanged();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 46, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'reasonCode', title: '사유코드', width: 90, align: 'center', sortValue: (r) => r.reasonCode, render: (r) => <span className="dtm-num">{r.reasonCode}</span> },
    { key: 'reasonName', title: '사유명', width: 170, sortValue: (r) => r.reasonName, render: (r) => <span className="dtm-reason">{r.reasonName}</span> },
    { key: 'reasonType', title: '구분', width: 100, align: 'center', sortValue: (r) => r.reasonType, render: (r) => <TypeText value={r.reasonType} /> },
    { key: 'reasonGroup', title: <span title="CHECK SHEET 비가동 코드표의 큰 분류">점검 그룹</span>, width: 130, sortValue: (r) => r.reasonGroup ?? '', render: (r) => (r.reasonGroup ? <span>{r.reasonGroup}</span> : <span className="dtm-empty">-</span>) },
    { key: 'sortOrder', title: '정렬', width: 64, align: 'center', sortValue: (r) => r.sortOrder, render: (r) => <span className="dtm-num">{r.sortOrder}</span> },
    { key: 'useCount', title: '사용 건수', width: 84, align: 'right', sortValue: (r) => r.useCount, render: (r) => <span className="dtm-num">{(r.useCount ?? 0).toLocaleString()}건</span> },
    {
      key: 'useYn', title: '사용', width: 70, align: 'center', sortValue: (r) => r.useYn,
      render: (r) => <span className={r.useYn === 'Y' ? 'dtr-use' : 'dtr-off'}>{r.useYn === 'Y' ? '사용' : '미사용'}</span>,
    },
    { key: 'remark', title: '비고', width: 180, render: (r) => (r.remark ? <span className="dtm-memo" title={r.remark}>{r.remark}</span> : <span className="dtm-empty">-</span>) },
    { key: 'audit', title: '최근 변경', width: 170, sortValue: (r) => r.updDt ?? r.regDt, render: (r) => <AuditCell row={r} /> },
  ], []);

  return (
    <>
      <header className="bl-top">
        <h2 className="mes-page-title">비가동관리</h2>
        <div className="bl-count">
          <span><b>{rows.length}</b>건</span>
          {rows.length !== reasons.length && <span>전체 {reasons.length}건</span>}
        </div>
      </header>
      <div className="bl-bar">
        <select className="mes-field-inline" value={typeSel} onChange={(e) => setTypeSel(e.target.value)} aria-label="구분">
          <option value="">전체 구분</option>
          {REASON_TYPES.map((t) => <option key={t.value} value={t.value}>{t.value}</option>)}
        </select>
        <select className="mes-field-inline" value={useYnSel} onChange={(e) => setUseYnSel(e.target.value)} aria-label="사용여부">
          <option value="">전체 (사용/미사용)</option>
          <option value="Y">사용</option>
          <option value="N">미사용</option>
        </select>
        <input
          className="mes-field-inline bl-search"
          placeholder="사유코드 · 사유명 · 그룹 · 비고"
          value={keywordSel}
          onChange={(e) => setKeywordSel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') setKeyword(keywordSel); }}
          aria-label="검색어"
        />
        <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setKeyword(keywordSel)}>조회</button>
        <div className="bl-actions bl-bar-actions">
          {permission.canDelete && (
            <button type="button" className="mes-btn mes-btn-secondary" onClick={handleDeleteSelected}>선택 삭제</button>
          )}
          <button type="button" className="mes-btn mes-btn-primary" disabled={!permission.canCreate} onClick={openCreate}>사유 등록</button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="dtm-table-wrap">
          <SimpleTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.reasonId}
            onRowDoubleClick={openEdit}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            loading={loading}
            emptyText="등록된 비가동 사유가 없습니다."
          />
        </div>
      </div>

      {formOpen && (
        <Modal title={editing ? `비가동 사유 수정 — ${editing.reasonCode}` : '비가동 사유 등록'} onClose={() => setFormOpen(false)} large className="dtr-modal">
          <form onSubmit={submit} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="dtr-code">사유코드</label></th>
                  <td>
                    <input id="dtr-code" value={form.reasonCode} onChange={(e) => setField('reasonCode', e.target.value.toUpperCase())} placeholder={editing ? '' : '비우면 자동 채번'} disabled={!!editing} maxLength={20} />
                  </td>
                  <th><label htmlFor="dtr-name">사유명<em>*</em></label></th>
                  <td>
                    <input id="dtr-name" value={form.reasonName} onChange={(e) => setField('reasonName', e.target.value)} maxLength={100} autoFocus />
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="dtr-type">구분</label></th>
                  <td>
                    <select id="dtr-type" value={form.reasonType} onChange={(e) => setField('reasonType', e.target.value)}>
                      {REASON_TYPES.map((t) => <option key={t.value} value={t.value}>{t.value}</option>)}
                    </select>
                  </td>
                  <th><label htmlFor="dtr-group" title="CHECK SHEET 코드표의 큰 분류">그룹</label></th>
                  <td>
                    <input id="dtr-group" list="dtm-reason-groups" value={form.reasonGroup ?? ''} onChange={(e) => setField('reasonGroup', e.target.value)} maxLength={30} title="CHECK SHEET 코드표의 큰 분류 — 없으면 비움" />
                    <datalist id="dtm-reason-groups">{REASON_GROUPS.map((g) => <option key={g} value={g} />)}</datalist>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="dtr-sort">정렬 순서</label></th>
                  <td>
                    <input id="dtr-sort" type="number" min={0} value={form.sortOrder} onChange={(e) => setField('sortOrder', e.target.value)} />
                  </td>
                  <th><label htmlFor="dtr-use">사용</label></th>
                  <td>
                    <select id="dtr-use" value={form.useYn} onChange={(e) => setField('useYn', e.target.value)}>
                      <option value="Y">사용</option>
                      <option value="N">미사용</option>
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="dtr-remark">비고</label></th>
                  <td colSpan={3}>
                    <textarea id="dtr-remark" rows={2} value={form.remark} onChange={(e) => setField('remark', e.target.value)} maxLength={300} />
                  </td>
                </tr>
              </tbody>
            </table>
            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              <span className="fs-foot-note">설비비가동현황 등록 화면의 사유 목록은 정렬 순서대로 보입니다.</span>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
