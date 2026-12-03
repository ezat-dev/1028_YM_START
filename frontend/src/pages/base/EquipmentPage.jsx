import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getList, createEquipment, updateEquipment, deleteEquipments, getUnits } from '../../api/base/equipmentApi';
import { UnitPanel, UnitForm, SeedForm } from './EquipmentUnits';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './EquipmentPage.css';

// 설비 상태 — 화면 표시 순서. tone = 글씨 굵기(색 없음): red 고장 = 굵게, amber 점검/유지보수 = 조금 굵게, green 가동 = 보통, faint 정지 = 옅게
const STATUSES = [
  { value: '가동', tone: 'green' },
  { value: '정지', tone: 'faint' },
  { value: '고장', tone: 'red' },
  { value: '점검', tone: 'amber' },
  { value: '유지보수', tone: 'amber' },
];
const TONE = Object.fromEntries(STATUSES.map((s) => [s.value, s.tone]));

// 입력 도움 목록(자유 입력도 된다)
const EQUIP_TYPES = ['연속열처리로', '배치로', '템퍼링로', '세정기', '침탄로', '기타'];
const PLC_PROTOCOLS = ['MC Protocol (TCP)', 'MC Protocol (UDP)', 'LS XGT FEnet', 'Modbus TCP', 'OPC UA', 'EtherNet/IP'];

const EMPTY_FORM = {
  equipCode: '', equipName: '', equipType: '연속열처리로', equipStatus: '가동', useYn: 'Y',
  maker: '', modelName: '', managerName: '', installDate: '', startDate: '',
  plcModel: '', plcIp: '', plcProtocol: '',
  remark: '',
};

const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 상태 — 점 · 배경 없이 글자 색만
function StatusBadge({ value }) {
  return <span className={`bl-st is-${TONE[value] ?? 'faint'}`}>{value || '-'}</span>;
}

function TwoLine({ main, sub }) {
  if (!main && !sub) return <span className="eqp-empty">-</span>;
  return (
    <span className="eqp-two">
      <span className="eqp-two-main" title={main}>{main || '-'}</span>
      {sub && <span className="eqp-two-sub" title={sub}>{sub}</span>}
    </span>
  );
}

export default function EquipmentPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState(new Set());

  // 조회 조건: 고르는 값(*Sel)과 실제 조회 값을 나눠 [조회]를 눌렀을 때만 다시 불러온다
  const [statusSel, setStatusSel] = useState('');
  const [useYnSel, setUseYnSel] = useState('');
  const [keywordSel, setKeywordSel] = useState('');
  const [query, setQuery] = useState({ status: '', useYn: '', keyword: '' });

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/base/equipment');

  // 하위 설비 — 설비 팝업의 '하위 설비' 탭에서 관리(더블클릭으로 연 설비)
  const [tab, setTab] = useState('info'); // info | units
  const [units, setUnits] = useState({}); // equipId → 목록(null = 불러오는 중)
  const [unitForm, setUnitForm] = useState(null); // { equip, unit }
  const [seedFor, setSeedFor] = useState(null); // equip

  const loadUnits = useCallback((equipId) => {
    setUnits((m) => ({ ...m, [equipId]: m[equipId] ?? null }));
    return getUnits(equipId)
      .then((res) => setUnits((m) => ({ ...m, [equipId]: res.data ?? [] })))
      .catch(() => { setUnits((m) => ({ ...m, [equipId]: [] })); showToast('하위 설비를 불러오지 못했습니다.', 'error'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const afterUnitChange = (equipId, msg) => {
    setUnitForm(null);
    setSeedFor(null);
    showToast(msg);
    loadUnits(equipId);
    fetchRows();
  };

  const fetchRows = useCallback(() => {
    setLoading(true);
    getList(query.status, query.useYn, query.keyword)
      .then((res) => setRows(res.data ?? []))
      .catch(() => showToast('목록을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  const handleSearch = () => setQuery({ status: statusSel, useYn: useYnSel, keyword: keywordSel.trim() });

  // 상태별 대수 — 헤더 요약
  const statusCount = useMemo(() => {
    const m = Object.fromEntries(STATUSES.map((s) => [s.value, 0]));
    rows.forEach((r) => { if (m[r.equipStatus] != null) m[r.equipStatus] += 1; });
    return m;
  }, [rows]);

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const openCreate = () => {
    setTab('info');
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setFormOpen(true);
  };

  // 더블클릭 = 설비 정보 탭, 하위 설비 수를 누르면 하위 설비 탭으로 바로
  const openEdit = useCallback((row, startTab = 'info') => {
    if (!permission.canUpdate && startTab === 'info') return;
    setTab(startTab);
    loadUnits(row.equipId);
    setEditing(row);
    const next = { ...EMPTY_FORM };
    Object.keys(EMPTY_FORM).forEach((k) => { next[k] = row[k] ?? EMPTY_FORM[k]; });
    setForm(next);
    setFormError('');
    setFormOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permission.canUpdate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.equipCode.trim()) { setFormError('설비코드를 입력하세요.'); return; }
    if (!form.equipName.trim()) { setFormError('설비명을 입력하세요.'); return; }
    if (form.plcIp && !IPV4.test(form.plcIp.trim())) { setFormError('PLC IP 형식이 올바르지 않습니다. (예: 192.168.10.11)'); return; }
    if (form.installDate && form.startDate && form.startDate < form.installDate) { setFormError('가동 개시일은 설치일보다 빠를 수 없습니다.'); return; }

    // 날짜는 비어 있으면 null로(서버 LocalDate)
    const body = { ...form, installDate: form.installDate || null, startDate: form.startDate || null };
    setSaving(true);
    try {
      if (editing) {
        await updateEquipment(editing.equipId, body);
        showToast('수정되었습니다.');
      } else {
        await createEquipment({ ...body, regUserName: user?.userName ?? '' });
        showToast(`등록되었습니다. (${form.equipCode.trim().toUpperCase()})`);
      }
      setFormOpen(false);
      fetchRows();
    } catch (err) {
      setFormError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedKeys.size === 0) {
      showToast('삭제할 설비를 선택해주세요.', 'error');
      return;
    }
    if (!window.confirm(`선택한 ${selectedKeys.size}대를 삭제하시겠습니까?\n쓰지 않는 설비라면 삭제 대신 사용여부를 '미사용'으로 바꾸는 것을 권장합니다.`)) return;
    try {
      await deleteEquipments(Array.from(selectedKeys));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchRows();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const handleExportExcel = () => {
    const sheet = rows.map((r) => ({
      설비코드: r.equipCode, 설비명: r.equipName, 설비유형: r.equipType, 제조사: r.maker, 모델명: r.modelName,
      관리담당자: r.managerName, 설치일: r.installDate ?? '', 가동개시일: r.startDate ?? '', 설비상태: r.equipStatus,
      PLC모델: r.plcModel, PLC_IP: r.plcIp, 통신방식: r.plcProtocol,
      사용여부: r.useYn === 'Y' ? '사용' : '미사용', 비고: r.remark,
    }));
    const ws = XLSX.utils.json_to_sheet(sheet);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '설비');
    XLSX.writeFile(wb, `설비목록_${todayStr()}.xlsx`);
  };

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 46, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'equipCode', title: '설비코드', width: 90, align: 'center', sortValue: (r) => r.equipCode, render: (r) => <span className="eqp-code">{r.equipCode}</span> },
    { key: 'equipName', title: '설비명', width: 140, sortValue: (r) => r.equipName, render: (r) => <span className="eqp-name" title={r.equipName}>{r.equipName}</span> },
    {
      key: 'unitCount', title: '하위 설비', width: 74, align: 'center', sortValue: (r) => r.unitCount ?? 0,
      render: (r) => (
        <button type="button" className="eqp-unit-count" onClick={(e) => { e.stopPropagation(); openEdit(r, 'units'); }} onDoubleClick={(e) => e.stopPropagation()} title="하위 설비 관리">
          {r.unitCount ?? 0}개
        </button>
      ),
    },
    { key: 'equipType', title: '설비 유형', width: 92, sortValue: (r) => r.equipType, render: (r) => <span className="eqp-sub">{r.equipType || '-'}</span> },
    { key: 'maker', title: '제조사 / 모델', width: 132, sortValue: (r) => r.maker, render: (r) => <TwoLine main={r.maker} sub={r.modelName} /> },
    { key: 'managerName', title: '담당자', width: 72, sortValue: (r) => r.managerName, render: (r) => <span className="eqp-sub">{r.managerName || '-'}</span> },
    { key: 'installDate', title: '설치일', width: 96, align: 'center', sortValue: (r) => r.installDate, render: (r) => <span className="eqp-num">{r.installDate || '-'}</span> },
    { key: 'startDate', title: '가동 개시일', width: 96, align: 'center', sortValue: (r) => r.startDate, render: (r) => <span className="eqp-num">{r.startDate || '-'}</span> },
    { key: 'equipStatus', title: '상태', width: 84, sortValue: (r) => STATUSES.findIndex((s) => s.value === r.equipStatus), render: (r) => <StatusBadge value={r.equipStatus} /> },
    {
      key: 'plc', title: 'PLC', width: 168, sortValue: (r) => r.plcIp,
      render: (r) => <TwoLine main={r.plcModel} sub={[r.plcIp, r.plcProtocol].filter(Boolean).join(' · ')} />,
    },
    {
      key: 'useYn', title: '사용', width: 70, align: 'center', sortValue: (r) => r.useYn,
      render: (r) => (
        <span className={`bl-st ${r.useYn === 'Y' ? 'is-green' : 'is-faint'}`}>{r.useYn === 'Y' ? '사용' : '미사용'}</span>
      ),
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [openEdit]);

  return (
    <div className="mes-page eqp-page bl-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">설비관리</h2>
        {/* 전체 대수 + 0이 아닌 상태만 글자로 */}
        <div className="bl-count" aria-label="상태별 설비 수">
          <span><b>{rows.length}</b>대</span>
          {STATUSES.filter((s) => statusCount[s.value]).map((s) => (
            <span key={s.value}>{s.value} <b>{statusCount[s.value]}</b></span>
          ))}
        </div>
      </header>

      <div className="bl-bar">
        <select className="mes-field-inline" value={statusSel} onChange={(e) => setStatusSel(e.target.value)} aria-label="설비 상태">
          <option value="">전체 상태</option>
          {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.value}</option>)}
        </select>
        <select className="mes-field-inline" value={useYnSel} onChange={(e) => setUseYnSel(e.target.value)} aria-label="사용여부">
          <option value="">전체 (사용/미사용)</option>
          <option value="Y">사용</option>
          <option value="N">미사용</option>
        </select>
        <input
          className="mes-field-inline bl-search"
          placeholder="설비코드·설비명·모델명·PLC IP"
          value={keywordSel}
          onChange={(e) => setKeywordSel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSearch(); }}
          aria-label="검색어"
        />
        <button type="button" className="mes-btn mes-btn-secondary" onClick={handleSearch}>조회</button>
        <div className="bl-actions bl-bar-actions">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={handleExportExcel} disabled={rows.length === 0}>엑셀</button>
          {permission.canDelete && (
            <button type="button" className="mes-btn mes-btn-secondary" onClick={handleDeleteSelected}>선택 삭제</button>
          )}
          <button
            type="button"
            className="mes-btn mes-btn-primary"
            disabled={!permission.canCreate}
            title={!permission.canCreate ? '등록 권한이 없습니다' : undefined}
            onClick={openCreate}
          >
            설비 등록
          </button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="eqp-table-wrap">
          <SimpleTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.equipId}
            onRowDoubleClick={openEdit}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            loading={loading}
            emptyText="등록된 설비가 없습니다."
          />
        </div>
      </div>

      {formOpen && (
        <Modal title={editing ? `설비 — ${editing.equipCode} ${editing.equipName ?? ''}` : '설비 등록'} onClose={() => setFormOpen(false)} large className="eqp-modal">
          {editing && (
            <div className="fs-tabs eqp-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'info'} className={tab === 'info' ? 'is-on' : ''} onClick={() => setTab('info')}>설비 정보</button>
              <button type="button" role="tab" aria-selected={tab === 'units'} className={tab === 'units' ? 'is-on' : ''} onClick={() => setTab('units')}>
                하위 설비<em>{units[editing.equipId]?.length ?? editing.unitCount ?? 0}</em>
              </button>
            </div>
          )}
          {editing && tab === 'units' ? (
            <div className="fs-form">
              <UnitPanel
                equip={editing}
                units={units[editing.equipId]}
                permission={permission}
                onAdd={() => setUnitForm({ equip: editing, unit: null })}
                onEdit={(u) => setUnitForm({ equip: editing, unit: u })}
                onSeed={() => setSeedFor(editing)}
                showHead={false}
              />
              <div className="mes-modal-footer">
                {permission.canCreate && units[editing.equipId]?.length === 0 && (
                  <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setSeedFor(editing)}>기본 구성 넣기</button>
                )}
                {permission.canCreate && (
                  <button type="button" className="mes-btn mes-btn-secondary eqp-foot-del" onClick={() => setUnitForm({ equip: editing, unit: null })}>하위 설비 추가</button>
                )}
                <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>닫기</button>
              </div>
            </div>
          ) : (
          <form onSubmit={handleSubmit} className="fs-form">
            <datalist id="eqp-types">{EQUIP_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
            <datalist id="eqp-protocols">{PLC_PROTOCOLS.map((t) => <option key={t} value={t} />)}</datalist>

            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="eq-code">설비코드<em>*</em></label></th>
                  <td>
                    <input
                      id="eq-code"
                      value={form.equipCode}
                      onChange={(e) => setField('equipCode', e.target.value.toUpperCase())}
                      placeholder="예) MBF7"
                      disabled={!!editing}
                      maxLength={20}
                      autoFocus={!editing}
                    />
                  </td>
                  <th><label htmlFor="eq-name">설비명<em>*</em></label></th>
                  <td><input id="eq-name" value={form.equipName} onChange={(e) => setField('equipName', e.target.value)} placeholder="예) 연속열처리로 7호기" maxLength={100} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="eq-type">설비 유형</label></th>
                  <td><input id="eq-type" list="eqp-types" value={form.equipType} onChange={(e) => setField('equipType', e.target.value)} maxLength={50} /></td>
                  <th><label htmlFor="eq-status">설비 상태</label></th>
                  <td>
                    <select id="eq-status" value={form.equipStatus} onChange={(e) => setField('equipStatus', e.target.value)}>
                      {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.value}</option>)}
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="eq-maker">제조사</label></th>
                  <td><input id="eq-maker" value={form.maker} onChange={(e) => setField('maker', e.target.value)} maxLength={100} /></td>
                  <th><label htmlFor="eq-model">모델명</label></th>
                  <td><input id="eq-model" value={form.modelName} onChange={(e) => setField('modelName', e.target.value)} maxLength={100} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="eq-mgr">관리 담당자</label></th>
                  <td><input id="eq-mgr" value={form.managerName} onChange={(e) => setField('managerName', e.target.value)} maxLength={50} /></td>
                  <th><label htmlFor="eq-use">사용</label></th>
                  <td>
                    <select id="eq-use" value={form.useYn} onChange={(e) => setField('useYn', e.target.value)}>
                      <option value="Y">사용</option>
                      <option value="N">미사용</option>
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="eq-install">설치일</label></th>
                  <td><input id="eq-install" type="date" value={form.installDate} onChange={(e) => setField('installDate', e.target.value)} max={todayStr()} /></td>
                  <th><label htmlFor="eq-start">가동 개시일</label></th>
                  <td><input id="eq-start" type="date" value={form.startDate} onChange={(e) => setField('startDate', e.target.value)} min={form.installDate || undefined} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="eq-plc">PLC 모델</label></th>
                  <td><input id="eq-plc" value={form.plcModel} onChange={(e) => setField('plcModel', e.target.value)} placeholder="예) MELSEC Q03UDV" maxLength={100} /></td>
                  <th><label htmlFor="eq-ip">PLC IP</label></th>
                  <td><input id="eq-ip" value={form.plcIp} onChange={(e) => setField('plcIp', e.target.value.replace(/[^\d.]/g, ''))} placeholder="192.168.10.11" inputMode="decimal" maxLength={15} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="eq-proto">통신방식</label></th>
                  <td><input id="eq-proto" list="eqp-protocols" value={form.plcProtocol} onChange={(e) => setField('plcProtocol', e.target.value)} maxLength={50} /></td>
                  <th><label htmlFor="eq-remark">비고</label></th>
                  <td><input id="eq-remark" value={form.remark} onChange={(e) => setField('remark', e.target.value)} maxLength={300} /></td>
                </tr>
              </tbody>
            </table>

            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              <span className="fs-foot-note">쓰지 않는 설비는 삭제 대신 사용을 '미사용'으로 바꿉니다.</span>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
          )}
        </Modal>
      )}

      {unitForm && (
        <UnitForm
          equip={unitForm.equip}
          unit={unitForm.unit}
          units={units[unitForm.equip.equipId]}
          permission={permission}
          user={user}
          onClose={() => setUnitForm(null)}
          onSaved={(msg) => afterUnitChange(unitForm.equip.equipId, msg)}
        />
      )}
      {seedFor && (
        <SeedForm
          equip={seedFor}
          user={user}
          onClose={() => setSeedFor(null)}
          onSaved={(msg) => afterUnitChange(seedFor.equipId, msg)}
        />
      )}

      <Toast toast={toast} />
    </div>
  );
}
