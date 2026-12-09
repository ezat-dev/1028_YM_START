import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import {
  getList, getEquipNames, getById, createPart, updatePart, deleteParts,
  getHistory, createHistory, deleteHistory,
} from '../../api/equipment/sparePartApi';
import { AttachEditor, ATTACH_COLUMN, applyAttachChanges } from './equipHistShared';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './equipRecords.css';

const REPLACE_TYPES = ['상시', '정기'];
const BUY_CYCLES = ['월', '반기', '년', '수시'];

const EMPTY_FORM = {
  partName: '', equipName: '', standard: '', maker: '', unit: 'EA', safeStock: 0,
  replaceType: '상시', buyCycle: '년', storageLocation: '', rackNo: '', remark: '',
};
const EMPTY_HISTORY_FORM = { sparePartId: '', type: 'IN', qty: 1, workDesc: '' };

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDateTime(v) {
  return v ? v.replace('T', ' ').slice(0, 16) : '';
}

function MetaText({ value }) {
  return value ? <span className="eqr-ell eqr-sub" title={value}>{value}</span> : <span className="eqr-faint">-</span>;
}

// 재고 상태 — 색 없이: 재고없음 · 부족은 굵은 먹색, 정상은 옅게
function StatusTag({ value }) {
  return <span className={`eqr-st${value === '정상' ? ' is-faint' : ' is-strong'}`}>{value}</span>;
}

function StockValue({ value, unit, status }) {
  return <span className={status === '정상' ? 'eqr-num' : 'eqr-strong'}>{value}{unit}</span>;
}

function TypeTag({ value }) {
  return <span className="eqr-st">{value === 'OUT' ? '사용' : '입고'}</span>;
}

export default function SparePartPage() {
  const [tab, setTab] = useState('stock');

  const [parts, setParts] = useState([]);
  const [loadingParts, setLoadingParts] = useState(true);
  const [equipOptions, setEquipOptions] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [equipSel, setEquipSel] = useState('');
  const [keywordSel, setKeywordSel] = useState('');
  const [equipName, setEquipName] = useState('');
  const [keyword, setKeyword] = useState('');

  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [partSel, setPartSel] = useState('');
  const [typeSel, setTypeSel] = useState('');
  const [fromSel, setFromSel] = useState('');
  const [toSel, setToSel] = useState(todayStr());
  const [partId, setPartId] = useState('');
  const [type, setType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(todayStr());

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  // 첨부파일(여러 개) — saved: 서버에 있는 것, removed: 지울 attachId, pending: 새로 올릴 File
  const [attach, setAttach] = useState({ saved: [], removed: new Set(), pending: [] });
  const [attachMsg, setAttachMsg] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [initialQty, setInitialQty] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [historyFormOpen, setHistoryFormOpen] = useState(false);
  const [historyForm, setHistoryForm] = useState(EMPTY_HISTORY_FORM);
  const [historyFormError, setHistoryFormError] = useState('');
  const [historySaving, setHistorySaving] = useState(false);

  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/equipment/sparePart');

  const fetchParts = useCallback(() => {
    setLoadingParts(true);
    getList(equipName, keyword)
      .then((res) => setParts(res.data ?? []))
      .catch(() => showToast('목록을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoadingParts(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [equipName, keyword]);

  const fetchEquipNames = useCallback(() => {
    getEquipNames().then((res) => setEquipOptions(res.data ?? [])).catch(() => {});
  }, []);

  const fetchHistory = useCallback(() => {
    setLoadingHistory(true);
    getHistory(partId || undefined, type || undefined, from || undefined, to || undefined)
      .then((res) => setHistory(res.data ?? []))
      .catch(() => showToast('이력을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoadingHistory(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId, type, from, to]);

  useEffect(() => { fetchParts(); }, [fetchParts]);
  useEffect(() => { fetchEquipNames(); }, [fetchEquipNames]);
  useEffect(() => { fetchHistory(); }, [fetchHistory]);

  const handleSearchParts = () => {
    setEquipName(equipSel);
    setKeyword(keywordSel);
  };

  const handleSearchHistory = () => {
    setPartId(partSel);
    setType(typeSel);
    setFrom(fromSel);
    setTo(toSel);
  };

  const openCreatePart = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setAttach({ saved: [], removed: new Set(), pending: [] });
    setAttachMsg('');
    setInitialQty('');
    setFormError('');
    setFormOpen(true);
  };

  const openEditPart = useCallback((row) => {
    if (!permission.canUpdate) return;
    setEditing(row);
    setForm({
      partName: row.partName || '', equipName: row.equipName || '', standard: row.standard || '',
      maker: row.maker || '', unit: row.unit || 'EA', safeStock: row.safeStock ?? 0,
      replaceType: row.replaceType || '상시', buyCycle: row.buyCycle || '년',
      storageLocation: row.storageLocation || '', rackNo: row.rackNo || '', remark: row.remark || '',
    });
    setFormError('');
    setAttach({ saved: [], removed: new Set(), pending: [] });
    setAttachMsg(row.attachCount ? '첨부파일을 불러오는 중...' : '');
    setFormOpen(true);
    if (row.attachCount) {
      getById(row.id)
        .then((res) => {
          setAttach((st) => ({ ...st, saved: res.data?.attachments ?? [] }));
          setAttachMsg('');
        })
        .catch(() => setAttachMsg('첨부파일 목록을 불러오지 못했습니다.'));
    }
  }, [permission.canUpdate]);

  const handleSubmitPart = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.partName.trim()) { setFormError('품명을 입력하세요.'); return; }
    if (!form.equipName.trim()) { setFormError('적용설비를 입력하세요.'); return; }

    const payload = { ...form, partName: form.partName.trim(), equipName: form.equipName.trim(), safeStock: Number(form.safeStock) || 0 };

    setSaving(true);
    let id = editing?.id;
    try {
      if (editing) {
        await updatePart(editing.id, payload);
      } else {
        const res = await createPart({ ...payload, regUserName: user?.userName ?? '' }, initialQty ? Number(initialQty) : undefined);
        id = res.data?.id;
      }
    } catch (err) {
      setFormError(err.response?.data?.message ?? '저장에 실패했습니다.');
      setSaving(false);
      return;
    }
    try {
      if (id) await applyAttachChanges('SPARE', id, attach, user);
      showToast(editing ? '수정되었습니다.' : '등록되었습니다.');
    } catch (err) {
      showToast(`부품은 저장했지만 첨부파일 처리에 실패했습니다: ${err.response?.data?.message ?? '네트워크 오류'}`, 'error');
    }
    setSaving(false);
    setFormOpen(false);
    fetchParts();
    fetchEquipNames();
  };

  const handleDeleteSelectedParts = async () => {
    if (selectedKeys.size === 0) {
      showToast('삭제할 행을 선택해주세요.', 'error');
      return;
    }
    if (!window.confirm(`선택한 ${selectedKeys.size}건을 삭제하시겠습니까?`)) return;
    try {
      await deleteParts(Array.from(selectedKeys));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchParts();
    } catch (err) {
      showToast('삭제에 실패했습니다.', 'error');
    }
  };

  const openHistoryForm = () => {
    setHistoryForm({ ...EMPTY_HISTORY_FORM, sparePartId: parts[0]?.id ?? '' });
    setHistoryFormError('');
    setHistoryFormOpen(true);
  };

  // 재고 현황 행의 '입고'/'사용' 버튼 — 그 부품과 구분을 미리 골라 둔 채로 연다
  const openRowHistoryForm = useCallback((row, kind) => {
    setHistoryForm({ ...EMPTY_HISTORY_FORM, sparePartId: row.id, type: kind });
    setHistoryFormError('');
    setHistoryFormOpen(true);
  }, []);

  const handleSubmitHistory = async (e) => {
    e.preventDefault();
    setHistoryFormError('');
    if (!historyForm.sparePartId) { setHistoryFormError('부품을 선택하세요.'); return; }
    if (!historyForm.qty || Number(historyForm.qty) <= 0) { setHistoryFormError('수량은 1 이상이어야 합니다.'); return; }
    const target = parts.find((p) => String(p.id) === String(historyForm.sparePartId));
    if (historyForm.type === 'OUT' && target && Number(historyForm.qty) > Number(target.currentStock)) {
      setHistoryFormError(`현재고(${target.currentStock}${target.unit ?? ''})보다 많이 사용할 수 없습니다.`);
      return;
    }

    setHistorySaving(true);
    try {
      await createHistory({
        sparePartId: Number(historyForm.sparePartId),
        type: historyForm.type,
        qty: Number(historyForm.qty),
        workDesc: historyForm.workDesc.trim(),
        regUserName: user?.userName ?? '',
      });
      showToast(historyForm.type === 'OUT' ? '사용 처리되었습니다.' : '입고 처리되었습니다.');
      setHistoryFormOpen(false);
      fetchParts();
      fetchHistory();
    } catch (err) {
      setHistoryFormError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setHistorySaving(false);
    }
  };

  const handleDeleteHistory = useCallback(async (row) => {
    if (!permission.canDelete) return;
    if (!window.confirm(`'${row.partName}' ${row.type === 'OUT' ? '사용' : '입고'} 이력(${row.qty}건)을 삭제하시겠습니까?`)) return;
    try {
      await deleteHistory(row.id);
      showToast('삭제되었습니다.');
      fetchParts();
      fetchHistory();
    } catch (err) {
      showToast('삭제에 실패했습니다.', 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permission.canDelete]);

  const handleExportPartsExcel = () => {
    const sheetData = parts.map((r) => ({
      품명: r.partName, 적용설비: r.equipName, 규격: r.standard, 제작업체: r.maker,
      현재고: r.currentStock, 안전재고: r.safeStock, 단위: r.unit, 재고상태: r.stockStatus,
      교체유형: r.replaceType, 구매주기: r.buyCycle, 보관위치: r.storageLocation, 랙번호: r.rackNo,
      등록자: r.regUserName || '', 비고: r.remark || '',
    }));
    const ws = XLSX.utils.json_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '재고현황');
    XLSX.writeFile(wb, `SPARE부품_재고현황_${todayStr()}.xlsx`);
  };

  const handleExportHistoryExcel = () => {
    const sheetData = history.map((r) => ({
      일시: formatDateTime(r.regDt), 구분: r.type === 'OUT' ? '사용' : '입고', 품명: r.partName,
      수량: r.qty, 작업내용: r.workDesc || '', 담당자: r.regUserName || '',
    }));
    const ws = XLSX.utils.json_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '입출고이력');
    XLSX.writeFile(wb, `SPARE부품_입출고이력_${todayStr()}.xlsx`);
  };

  const partColumns = useMemo(() => [
    { key: 'no', title: 'No', width: 46, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'partName', title: '품명', width: 150, sortValue: (r) => r.partName, render: (r) => <span className="eqr-ell eqr-strong" title={r.partName}>{r.partName}</span> },
    { key: 'equipName', title: '적용설비', width: 116, sortValue: (r) => r.equipName, render: (r) => <MetaText value={r.equipName} /> },
    { key: 'standard', title: '규격', width: 132, render: (r) => <MetaText value={r.standard} /> },
    { key: 'currentStock', title: '현재고', width: 80, align: 'right', render: (r) => <StockValue value={r.currentStock} unit={r.unit} status={r.stockStatus} /> },
    { key: 'safeStock', title: '안전재고', width: 80, align: 'right', render: (r) => <span className="eqr-num">{r.safeStock}{r.unit}</span> },
    { key: 'stockStatus', title: '재고상태', width: 80, align: 'center', render: (r) => <StatusTag value={r.stockStatus} /> },
    { key: 'storageLocation', title: '보관위치', width: 96, render: (r) => <MetaText value={r.storageLocation} /> },
    { key: 'regUserName', title: '등록자', width: 72, align: 'center', render: (r) => <MetaText value={r.regUserName} /> },
    { key: 'remark', title: '비고', width: 200, render: (r) => <MetaText value={r.remark} /> },
    ATTACH_COLUMN,
    {
      key: 'inout', title: '입고 · 사용', width: 110, align: 'center', fixed: true,
      render: (r) => (permission.canCreate ? (
        // 더블클릭(부품 수정)이 같이 열리지 않게 막는다
        <span className="eqr-row-acts" onDoubleClick={(e) => e.stopPropagation()}>
          <button type="button" className="eqr-row-act" onClick={() => openRowHistoryForm(r, 'IN')} aria-label={`${r.partName} 입고 등록`}>입고</button>
          <button
            type="button"
            className="eqr-row-act"
            onClick={() => openRowHistoryForm(r, 'OUT')}
            disabled={Number(r.currentStock) <= 0}
            title={Number(r.currentStock) <= 0 ? '재고가 없습니다' : undefined}
            aria-label={`${r.partName} 사용 등록`}
          >
            사용
          </button>
        </span>
      ) : <span className="eqr-faint">-</span>),
    },
  ], [permission.canCreate, openRowHistoryForm]);

  const historyColumns = useMemo(() => [
    { key: 'no', title: 'No', width: 46, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'regDt', title: '일시', width: 150, align: 'center', sortValue: (r) => r.regDt, render: (r) => <MetaText value={formatDateTime(r.regDt)} /> },
    { key: 'type', title: '구분', width: 90, align: 'center', render: (r) => <TypeTag value={r.type} /> },
    { key: 'partName', title: '품명', width: 150, render: (r) => <span className="eqr-strong">{r.partName}</span> },
    { key: 'qty', title: '수량', width: 90, align: 'right', render: (r) => <span className="eqr-num">{r.type === 'OUT' ? '-' : '+'}{r.qty}</span> },
    { key: 'workDesc', title: '작업내용', width: 220, render: (r) => <MetaText value={r.workDesc} /> },
    {
      key: 'manage', title: '관리', width: 80,
      align: 'center',
      render: () => (permission.canDelete ? <span className="eqr-row-act">삭제</span> : <span className="eqr-faint">-</span>),
      onCellClick: permission.canDelete ? (r) => handleDeleteHistory(r) : undefined,
    },
  ], [permission.canDelete, handleDeleteHistory]);

  // 버튼 묶음 — 두 탭의 조회 줄 맨 오른쪽에 같은 버튼을 둔다
  const actionBtns = (
  <div className="bl-actions bl-bar-actions">
    <button type="button" className="mes-btn mes-btn-secondary" onClick={tab === 'stock' ? handleExportPartsExcel : handleExportHistoryExcel}>엑셀</button>
    {tab === 'stock' && permission.canDelete && (
      <button type="button" className="mes-btn mes-btn-secondary" onClick={handleDeleteSelectedParts}>선택 삭제</button>
    )}
    <button type="button" className="mes-btn mes-btn-secondary" disabled={!permission.canCreate} onClick={openHistoryForm}>입고 · 사용 등록</button>
    <button
      type="button"
      className="mes-btn mes-btn-primary"
      disabled={!permission.canCreate}
      title={!permission.canCreate ? '등록 권한이 없습니다' : undefined}
      onClick={openCreatePart}
    >
      부품 추가
    </button>
  </div>
  );

  return (
    <div className="mes-page bl-page eqr mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">SPARE 부품관리</h2>
        <nav className="eqr-tabs" role="tablist" aria-label="보기 전환">
          <button type="button" role="tab" aria-selected={tab === 'stock'} className={tab === 'stock' ? 'is-on' : ''} onClick={() => setTab('stock')}>재고 현황</button>
          <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'is-on' : ''} onClick={() => setTab('history')}>입출고 이력</button>
        </nav>
        <div className="bl-count">
          {tab === 'stock' ? (
            <>
              <span><b>{parts.length}</b>건</span>
              {parts.some((p) => p.stockStatus !== '정상') && (
                <span>부족 · 재고없음 <b>{parts.filter((p) => p.stockStatus !== '정상').length}</b></span>
              )}
            </>
          ) : <span><b>{history.length}</b>건</span>}
        </div>
      </header>

      {tab === 'stock' ? (
        <div className="bl-bar">
          <select className="mes-field-inline" value={equipSel} onChange={(e) => setEquipSel(e.target.value)} aria-label="적용설비">
            <option value="">전체 설비</option>
            {equipOptions.map((eq) => <option key={eq} value={eq}>{eq}</option>)}
          </select>
          <input
            className="mes-field-inline eqr-search"
            placeholder="품명"
            value={keywordSel}
            onChange={(e) => setKeywordSel(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleSearchParts(); }}
          />
          <button type="button" className="mes-btn mes-btn-secondary" onClick={handleSearchParts}>조회</button>
          {actionBtns}
        </div>
      ) : (
        <div className="bl-bar">
          <select className="mes-field-inline" value={partSel} onChange={(e) => setPartSel(e.target.value)} aria-label="부품">
            <option value="">전체 부품</option>
            {parts.map((p) => <option key={p.id} value={p.id}>{p.partName} ({p.equipName})</option>)}
          </select>
          <select className="mes-field-inline" value={typeSel} onChange={(e) => setTypeSel(e.target.value)} aria-label="구분">
            <option value="">입고 + 사용</option>
            <option value="IN">입고</option>
            <option value="OUT">사용</option>
          </select>
          <div className="eqr-dates">
            <input type="date" className="mes-field-inline" value={fromSel} onChange={(e) => setFromSel(e.target.value)} aria-label="시작일" />
            <span aria-hidden="true">~</span>
            <input type="date" className="mes-field-inline" value={toSel} onChange={(e) => setToSel(e.target.value)} aria-label="종료일" />
          </div>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={handleSearchHistory}>조회</button>
          {actionBtns}
        </div>
      )}

      <div className="mes-card mes-card-fill bl-sheet">
        {/* 입출고 이력은 체크박스 칸이 없어 No가 왼쪽 끝에 붙는다 — 체크박스 폭만큼 띄워 다른 설비 화면과 No 위치를 맞춘다 */}
        <div className={`eqr-table${tab === 'stock' ? '' : ' is-nocheck'}`}>
          {tab === 'stock' ? (
            <SimpleTable
              data={parts}
              columns={partColumns}
              rowKey={(r) => r.id}
              onRowDoubleClick={openEditPart}
              selectable={permission.canDelete}
              selectedKeys={selectedKeys}
              onSelectionChange={setSelectedKeys}
              loading={loadingParts}
              emptyText="등록된 부품이 없습니다."
            />
          ) : (
            <SimpleTable
              data={history}
              columns={historyColumns}
              rowKey={(r) => r.id}
              loading={loadingHistory}
              emptyText="입출고 이력이 없습니다."
            />
          )}
        </div>
      </div>

      {formOpen && (
        <Modal title={editing ? `SPARE 부품 수정 — ${editing.partName}` : 'SPARE 부품 등록'} onClose={() => setFormOpen(false)} large className="eqr-modal">
          <form onSubmit={handleSubmitPart} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="sp-name">품명<em>*</em></label></th>
                  <td><input id="sp-name" value={form.partName} onChange={(e) => setForm({ ...form, partName: e.target.value })} placeholder="예) 열전대 센서" /></td>
                  <th><label htmlFor="sp-equip">적용설비<em>*</em></label></th>
                  <td>
                    <input id="sp-equip" list="sp-equips" value={form.equipName} onChange={(e) => setForm({ ...form, equipName: e.target.value })} placeholder="예) 연속열처리로" />
                    <datalist id="sp-equips">{equipOptions.map((eq) => <option key={eq} value={eq} />)}</datalist>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="sp-std">규격</label></th>
                  <td><input id="sp-std" value={form.standard} onChange={(e) => setForm({ ...form, standard: e.target.value })} /></td>
                  <th><label htmlFor="sp-maker">제작업체</label></th>
                  <td><input id="sp-maker" value={form.maker} onChange={(e) => setForm({ ...form, maker: e.target.value })} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="sp-unit">단위</label></th>
                  <td><input id="sp-unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></td>
                  <th><label htmlFor="sp-safe">안전재고</label></th>
                  <td>
                    <div className="fs-unit">
                      <input id="sp-safe" type="number" min="0" value={form.safeStock} onChange={(e) => setForm({ ...form, safeStock: e.target.value })} />
                      <span>{form.unit}</span>
                    </div>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="sp-replace">교체유형</label></th>
                  <td>
                    <select id="sp-replace" value={form.replaceType} onChange={(e) => setForm({ ...form, replaceType: e.target.value })}>
                      {REPLACE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>
                  <th><label htmlFor="sp-cycle">구매주기</label></th>
                  <td>
                    <select id="sp-cycle" value={form.buyCycle} onChange={(e) => setForm({ ...form, buyCycle: e.target.value })}>
                      {BUY_CYCLES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="sp-loc">보관위치</label></th>
                  <td><input id="sp-loc" value={form.storageLocation} onChange={(e) => setForm({ ...form, storageLocation: e.target.value })} /></td>
                  <th><label htmlFor="sp-rack">랙번호</label></th>
                  <td><input id="sp-rack" value={form.rackNo} onChange={(e) => setForm({ ...form, rackNo: e.target.value })} /></td>
                </tr>
                <tr>
                  {!editing ? (
                    <>
                      <th><label htmlFor="sp-init">초기 재고</label></th>
                      <td>
                        <div className="fs-unit">
                          <input id="sp-init" type="number" min="0" value={initialQty} onChange={(e) => setInitialQty(e.target.value)} placeholder="없으면 비움" />
                          <span>{form.unit}</span>
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                      <th>현재고</th>
                      <td className="fs-ro">{editing.currentStock}{editing.unit} <span className="fs-faint">· 입고 · 사용으로만 바뀝니다</span></td>
                    </>
                  )}
                  <th><label htmlFor="sp-remark">비고</label></th>
                  <td><input id="sp-remark" value={form.remark} maxLength={300} onChange={(e) => setForm({ ...form, remark: e.target.value })} /></td>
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
            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              <span className="fs-foot-note">{editing ? '부품 사진 · 도면 · 사양서 · 견적서를 첨부할 수 있습니다.' : '초기 재고를 넣으면 저장할 때 최초 입고로 기록됩니다.'}</span>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      {historyFormOpen && (
        <Modal title={historyForm.type === 'OUT' ? '사용 등록' : '입고 등록'} onClose={() => setHistoryFormOpen(false)} className="eqr-modal is-small">
          <form onSubmit={handleSubmitHistory} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="sh-part">부품<em>*</em></label></th>
                  <td>
                    <select id="sh-part" value={historyForm.sparePartId} onChange={(e) => setHistoryForm({ ...historyForm, sparePartId: e.target.value })}>
                      <option value="">선택</option>
                      {parts.map((p) => <option key={p.id} value={p.id}>{p.partName} ({p.equipName}) — 현재고 {p.currentStock}{p.unit}</option>)}
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="sh-type">구분<em>*</em></label></th>
                  <td>
                    <select id="sh-type" value={historyForm.type} onChange={(e) => setHistoryForm({ ...historyForm, type: e.target.value })}>
                      <option value="IN">입고</option>
                      <option value="OUT">사용</option>
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="sh-qty">수량<em>*</em></label></th>
                  <td><input id="sh-qty" type="number" min="1" value={historyForm.qty} onChange={(e) => setHistoryForm({ ...historyForm, qty: e.target.value })} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="sh-desc">작업내용</label></th>
                  <td><input id="sh-desc" value={historyForm.workDesc} onChange={(e) => setHistoryForm({ ...historyForm, workDesc: e.target.value })} placeholder="예) 정기 교체 작업" /></td>
                </tr>
              </tbody>
            </table>
            {historyFormError && <div className="mes-error">{historyFormError}</div>}
            <div className="mes-modal-footer">
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setHistoryFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={historySaving}>{historySaving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      <Toast toast={toast} />
    </div>
  );
}
