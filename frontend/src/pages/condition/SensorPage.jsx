import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getList, createSensor, updateSensor, deleteSensors } from '../../api/condition/sensorApi';
import SensorDueAlert, { pickDue, isHiddenToday, ALERT_DAYS } from './SensorDueAlert';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './SensorPage.css';

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 4 }, (_, i) => CURRENT_YEAR - 2 + i);
const SENSOR_TYPES = ['열전대', '센서'];

const EMPTY_FORM = { year: CURRENT_YEAR, equipName: '', sensorType: '열전대', zoneName: '', changeDate: '', nextChangeDate: '', remark: '' };

function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

// 구분별 교체 주기(년) — 열전대는 매년, 센서는 2년
const CYCLE_YEARS = { 열전대: 1, 센서: 2 };
// 존구분 입력 추천
const ZONE_SUGGEST = {
  열전대: ['소입로 1존', '소입로 2존', '소입로 3존', '소입로 4존', '소입로 5존', '소려로 1존', '소려로 2존', '소려로 3존', '소려로 4존', '소려로 5존'],
  센서: ['CP 센서(산소 프로브)', '유조 온도센서', '유조 레벨센서', '로내 압력센서'],
};

function addOneYear(dateStr, years = 1) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return '';
  const dt = new Date(y + years, m - 1, d);
  if (dt.getMonth() !== m - 1) dt.setDate(0); // 2/29 등 → 평년이면 말일로 보정
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

// 표 칸 — 기준정보 화면처럼 글자만(점 · 색 · 배경 없음)
function TypeTag({ value }) {
  return <span className="sen-text">{value || '-'}</span>;
}

function ZoneTag({ value }) {
  if (!value) return <span className="sen-empty">-</span>;
  return <span className="sen-text" title={value}>{value}</span>;
}

// 차기교체일자 — 지난 날짜는 굵게 + '지남', 30일 이내는 조금 굵게 + 'D-n'(글자 색은 쓰지 않는다)
function NextDateText({ value }) {
  if (!value) return <span className="sen-empty">-</span>;
  const d = daysUntil(value);
  if (d !== null && d < 0) return <span className="bl-st is-red sen-date">{value} <small>지남</small></span>;
  if (d !== null && d <= 30) return <span className="bl-st is-amber sen-date">{value} <small>D-{d}</small></span>;
  return <span className="sen-date">{value}</span>;
}

function DateText({ value }) {
  return value ? <span className="sen-date">{value}</span> : <span className="sen-empty">-</span>;
}

function MetaText({ value }) {
  return value ? <span className="sen-meta-text" title={value}>{value}</span> : <span className="sen-empty">-</span>;
}

export default function SensorPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState(new Set());

  const [yearSel, setYearSel] = useState(CURRENT_YEAR);
  const [typeSel, setTypeSel] = useState('');
  const [year, setYear] = useState(CURRENT_YEAR);
  const [sensorType, setSensorType] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/condition/sensor');

  // 차기교체일자 알림 — 들어올 때 한 번 확인한다(작년 행까지 봐야 2년 주기 센서도 잡힌다)
  const [dueItems, setDueItems] = useState([]);
  const [dueOpen, setDueOpen] = useState(false);
  const loadDue = useCallback((openIfAny) => {
    Promise.all([getList(CURRENT_YEAR - 1), getList(CURRENT_YEAR)])
      .then(([prev, cur]) => {
        const due = pickDue([...(prev.data ?? []), ...(cur.data ?? [])]);
        setDueItems(due);
        if (openIfAny && due.length > 0 && !isHiddenToday()) setDueOpen(true);
      })
      .catch(() => {});
  }, []);
  useEffect(() => { loadDue(true); }, [loadDue]);

  const fetchList = useCallback(() => {
    setLoading(true);
    getList(year, sensorType)
      .then((res) => setRows(res.data ?? []))
      .catch(() => showToast('목록을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, sensorType]);

  useEffect(() => { fetchList(); }, [fetchList]);

  const handleSearch = () => {
    setYear(yearSel);
    setSensorType(typeSel);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, year: yearSel });
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = useCallback((rowData) => {
    if (!permission.canUpdate) return;
    setEditing(rowData);
    setForm({
      year: rowData.year,
      equipName: rowData.equipName || '',
      sensorType: rowData.sensorType || '열전대',
      zoneName: rowData.zoneName || '',
      changeDate: rowData.changeDate || '',
      nextChangeDate: rowData.nextChangeDate || '',
      remark: rowData.remark || '',
    });
    setFormError('');
    setFormOpen(true);
  }, [permission.canUpdate]);

  // 교체일자를 넣으면 차기교체일자를 구분별 주기(열전대 1년·센서 2년)로 채운다
  const handleChangeDateInput = (value) => {
    setForm((prev) => ({ ...prev, changeDate: value, nextChangeDate: addOneYear(value, CYCLE_YEARS[prev.sensorType] ?? 1) }));
  };
  const setNextAfter = (years) => {
    setForm((prev) => (prev.changeDate ? { ...prev, nextChangeDate: addOneYear(prev.changeDate, years) } : prev));
  };
  // 설비명 추천 — 지금 목록에 있는 설비명
  const equipSuggest = useMemo(() => [...new Set(rows.map((r) => r.equipName).filter(Boolean))].sort(), [rows]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.equipName.trim()) { setFormError('설비명을 입력하세요.'); return; }
    if (!form.zoneName.trim()) { setFormError('존구분(설치위치)을 입력하세요.'); return; }

    const payload = {
      year: form.year,
      equipName: form.equipName.trim(),
      sensorType: form.sensorType,
      zoneName: form.zoneName.trim(),
      changeDate: form.changeDate,
      nextChangeDate: form.nextChangeDate,
      remark: form.remark,
    };

    setSaving(true);
    try {
      if (editing) {
        await updateSensor(editing.id, payload);
        showToast('수정되었습니다.');
      } else {
        await createSensor({ ...payload, regUserName: user?.userName ?? '' });
        showToast('등록되었습니다.');
      }
      setFormOpen(false);
      fetchList();
      loadDue(false);
    } catch (err) {
      setFormError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedKeys.size === 0) {
      showToast('삭제할 행을 선택해주세요.', 'error');
      return;
    }
    if (!window.confirm(`선택한 ${selectedKeys.size}건을 삭제하시겠습니까?`)) return;
    try {
      await deleteSensors(Array.from(selectedKeys));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchList();
      loadDue(false);
    } catch (err) {
      showToast('삭제에 실패했습니다.', 'error');
    }
  };

  const handleExportExcel = () => {
    const sheetData = rows.map((r) => ({
      연도: r.year,
      설비명: r.equipName,
      구분: r.sensorType,
      존구분: r.zoneName,
      이전교체일자: r.prevChangeDate || '',
      교체일자: r.changeDate || '',
      차기교체일자: r.nextChangeDate || '',
      등록자: r.regUserName || '',
      비고: r.remark || '',
    }));
    const ws = XLSX.utils.json_to_sheet(sheetData);
    ws['!cols'] = [{ wch: 8 }, { wch: 14 }, { wch: 8 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 24 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `${year}년`);
    XLSX.writeFile(wb, `열전대센서관리_${year}.xlsx`);
  };

  const typeCount = useMemo(() => {
    const m = { 열전대: 0, 센서: 0 };
    rows.forEach((r) => { if (m[r.sensorType] != null) m[r.sensorType] += 1; });
    return m;
  }, [rows]);

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 50, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'equipName', title: '설비명', width: 150, sortValue: (r) => r.equipName, render: (r) => <span className="sen-equip-name" title={r.equipName}>{r.equipName}</span> },
    { key: 'sensorType', title: '구분', width: 100, align: 'center', sortValue: (r) => r.sensorType, render: (r) => <TypeTag value={r.sensorType} /> },
    { key: 'zoneName', title: '존구분', width: 160, sortValue: (r) => r.zoneName, render: (r) => <ZoneTag value={r.zoneName} /> },
    { key: 'prevChangeDate', title: '이전교체일자', width: 120, align: 'center', render: (r) => <MetaText value={r.prevChangeDate} /> },
    { key: 'changeDate', title: '교체일자', width: 120, align: 'center', sortValue: (r) => r.changeDate, render: (r) => <DateText value={r.changeDate} /> },
    { key: 'nextChangeDate', title: '차기교체일자', width: 150, align: 'center', sortValue: (r) => r.nextChangeDate, render: (r) => <NextDateText value={r.nextChangeDate} /> },
    { key: 'regUserName', title: '등록자', width: 100, align: 'center', render: (r) => <MetaText value={r.regUserName} /> },
    { key: 'remark', title: '비고', width: 220, render: (r) => <MetaText value={r.remark} /> },
  ], []);

  return (
    <div className="mes-page bl-page sen-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">열전대/센서 관리</h2>
        <div className="bl-count">
          <span>{year}년 <b>{rows.length}</b>건</span>
          <span>열전대 <b>{typeCount.열전대}</b></span>
          <span>센서 <b>{typeCount.센서}</b></span>
          {dueItems.length > 0 && <span>교체 시기 <b>{dueItems.length}</b></span>}
        </div>
      </header>

      <div className="bl-bar">
        <select className="mes-field-inline" value={yearSel} onChange={(e) => setYearSel(Number(e.target.value))} aria-label="연도">
          {YEARS.map((y) => <option key={y} value={y}>{y}년</option>)}
        </select>
        <select className="mes-field-inline" value={typeSel} onChange={(e) => setTypeSel(e.target.value)} aria-label="구분">
          <option value="">전체 구분</option>
          {SENSOR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <button type="button" className="mes-btn mes-btn-secondary" onClick={handleSearch}>조회</button>
        <div className="bl-actions bl-bar-actions">
          <button
            type="button"
            className="mes-btn mes-btn-secondary"
            onClick={() => setDueOpen(true)}
            disabled={dueItems.length === 0}
            title={dueItems.length ? `차기교체일자가 ${ALERT_DAYS}일 이내이거나 지난 항목` : '교체 시기가 다가온 항목이 없습니다'}
          >
            교체 알림{dueItems.length > 0 ? ` ${dueItems.length}` : ''}
          </button>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={handleExportExcel} disabled={!rows.length}>엑셀</button>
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
            교체이력 등록
          </button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="sen-table-wrap">
          <SimpleTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.id}
            onRowDoubleClick={openEdit}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            loading={loading}
            emptyText="등록된 교체이력이 없습니다."
          />
        </div>
      </div>

      {formOpen && (
        <Modal title={editing ? '열전대/센서 교체이력 수정' : '열전대/센서 교체이력 등록'} onClose={() => setFormOpen(false)} large className="sen-modal">
          <form onSubmit={handleSubmit} className="fs-form sen-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="sen-year">연도<em>*</em></label></th>
                  <td>
                    <select id="sen-year" value={form.year} onChange={(e) => setForm({ ...form, year: Number(e.target.value) })}>
                      {YEARS.map((y) => <option key={y} value={y}>{y}년</option>)}
                    </select>
                  </td>
                  <th><span className="sen-label">구분<em>*</em></span></th>
                  <td>
                    <div className="sen-pick" role="radiogroup" aria-label="구분">
                      {SENSOR_TYPES.map((t) => (
                        <button
                          key={t}
                          type="button"
                          role="radio"
                          aria-checked={form.sensorType === t}
                          className={`sen-pick-opt${form.sensorType === t ? ' is-on' : ''}`}
                          onClick={() => setForm({ ...form, sensorType: t })}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="sen-equip">설비명<em>*</em></label></th>
                  <td>
                    <input id="sen-equip" list="sen-equip-list" value={form.equipName} onChange={(e) => setForm({ ...form, equipName: e.target.value })} placeholder="예) 연속열처리로 1호기" />
                    <datalist id="sen-equip-list">{equipSuggest.map((n) => <option key={n} value={n} />)}</datalist>
                  </td>
                  <th><label htmlFor="sen-zone">존구분(위치)<em>*</em></label></th>
                  <td>
                    <input id="sen-zone" list="sen-zone-list" value={form.zoneName} onChange={(e) => setForm({ ...form, zoneName: e.target.value })} placeholder={form.sensorType === '센서' ? '예) 유조 온도센서' : '예) 소입로 1존'} />
                    <datalist id="sen-zone-list">{(ZONE_SUGGEST[form.sensorType] ?? []).map((z) => <option key={z} value={z} />)}</datalist>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="sen-change">교체일자</label></th>
                  <td>
                    <input id="sen-change" type="date" value={form.changeDate} onChange={(e) => handleChangeDateInput(e.target.value)} title={editing ? `이전 교체 ${editing.prevChangeDate || '없음'}` : undefined} />
                  </td>
                  <th><label htmlFor="sen-next">차기교체일자</label></th>
                  <td>
                    <div className="sen-next">
                      <input id="sen-next" type="date" value={form.nextChangeDate} onChange={(e) => setForm({ ...form, nextChangeDate: e.target.value })} />
                      <span className="sen-cycle" role="group" aria-label="교체일자 기준으로 채우기">
                        {[1, 2].map((n) => (
                          <button key={n} type="button" disabled={!form.changeDate} onClick={() => setNextAfter(n)} title={`교체일자 + ${n}년`}>+{n}년</button>
                        ))}
                      </span>
                    </div>
                  </td>
                </tr>
                {editing && (
                  <tr>
                    <th>이전 교체</th>
                    <td colSpan={3} className="sen-prev">{editing.prevChangeDate || '없음'}</td>
                  </tr>
                )}
                <tr>
                  <th><label htmlFor="sen-remark">비고</label></th>
                  <td colSpan={3}>
                    <textarea id="sen-remark" rows={3} value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} placeholder="예) K타입 Φ8×600 교체, 보호관 함께 교체" />
                  </td>
                </tr>
              </tbody>
            </table>
            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      {dueOpen && (
        <SensorDueAlert
          items={dueItems}
          canEdit={permission.canUpdate}
          onPick={(row) => {
            setDueOpen(false);
            if (row.year === CURRENT_YEAR) { openEdit(row); return; }
            // 작년 행(2년 주기 센서 등)이면 올해 교체 행을 새로 만든다 — 작년 기록은 그대로 둔다
            setEditing(null);
            setForm({ ...EMPTY_FORM, year: CURRENT_YEAR, equipName: row.equipName, sensorType: row.sensorType, zoneName: row.zoneName });
            setFormError('');
            setFormOpen(true);
          }}
          onClose={() => setDueOpen(false)}
        />
      )}

      <Toast toast={toast} />
    </div>
  );
}
