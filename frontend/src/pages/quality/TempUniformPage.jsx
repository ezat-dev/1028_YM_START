import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import {
  getList, getEquipNames, getById, createTempUniform, updateTempUniform,
  deleteTempUniform, previewFileUrl, downloadFileUrl,
} from '../../api/quality/tempUniformApi';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './TempUniformPage.css';

/*
 * 품질관리 > 온도균일성보고서 — 로 유효작업구역 온도균일성조사(TUS) 기록.
 * 제목 한 줄(건수 · 합격 · 불합격) | 조회 줄 | 표 면 하나. 색 없는 글씨(먹색 · 회색)와 가는 선만 —
 * 판정은 불합격만 굵은 먹색, 합격은 옅은 글씨.
 */
const EMPTY_FORM = {
  equipName: '', surveyDate: '', setTemp: '', maxTemp: '', minTemp: '', tolerance: '10',
  inspector: '', remark: '',
};

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatFileSize(bytes) {
  if (!bytes) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const Empty = () => <span className="tu-faint">-</span>;

function TempText({ value }) {
  if (value === null || value === undefined) return <Empty />;
  return <span className="tu-num">{Number(value).toFixed(1)}</span>;
}

function DeviationText({ value }) {
  if (value === null || value === undefined) return <Empty />;
  return <span className="tu-num tu-dev">±{Number(value).toFixed(1)}</span>;
}

function JudgmentText({ value }) {
  if (!value) return <Empty />;
  return <span className={value === '합격' ? 'tu-pass' : 'tu-fail'}>{value}</span>;
}

function MetaText({ value }) {
  return value ? <span className="tu-meta" title={value}>{value}</span> : <Empty />;
}

function FileCell({ row, onView }) {
  if (!row.fileName) return <Empty />;
  return (
    <button type="button" className="tu-file-link" title={`${row.origFileName} 열기`} onClick={() => onView(row)}>
      {row.origFileName}
    </button>
  );
}

export default function TempUniformPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [equipOptions, setEquipOptions] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(new Set());

  const [equipSel, setEquipSel] = useState('');
  const [judgmentSel, setJudgmentSel] = useState('');
  const [fromSel, setFromSel] = useState('');
  const [toSel, setToSel] = useState('');
  const [equipName, setEquipName] = useState('');
  const [judgment, setJudgment] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [fileKept, setFileKept] = useState(null);
  const [fileNew, setFileNew] = useState(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [viewerFile, setViewerFile] = useState(null);
  const [printOpen, setPrintOpen] = useState(false);

  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/quality/tempUniform');
  const fileInputRef = useRef(null);

  const fetchList = useCallback(() => {
    setLoading(true);
    getList(equipName || undefined, judgment || undefined, from || undefined, to || undefined)
      .then((res) => setRows(res.data ?? []))
      .catch(() => showToast('목록을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [equipName, judgment, from, to]);

  const fetchEquipNames = useCallback(() => {
    getEquipNames().then((res) => setEquipOptions(res.data ?? [])).catch(() => {});
  }, []);

  useEffect(() => { fetchList(); }, [fetchList]);
  useEffect(() => { fetchEquipNames(); }, [fetchEquipNames]);

  const handleSearch = () => {
    setEquipName(equipSel);
    setJudgment(judgmentSel);
    setFrom(fromSel);
    setTo(toSel);
  };

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, surveyDate: todayStr() });
    setFileKept(null);
    setFileNew(null);
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = useCallback(async (id) => {
    try {
      const res = await getById(id);
      const d = res.data;
      setEditing(d);
      setForm({
        equipName: d.equipName ?? '',
        surveyDate: d.surveyDate ?? '',
        setTemp: d.setTemp ?? '',
        maxTemp: d.maxTemp ?? '',
        minTemp: d.minTemp ?? '',
        tolerance: d.tolerance ?? '10',
        inspector: d.inspector ?? '',
        remark: d.remark ?? '',
      });
      setFileKept(d.fileName ? { fileName: d.fileName, origFileName: d.origFileName, fileSize: d.fileSize } : null);
      setFileNew(null);
      setFormError('');
      setFormOpen(true);
    } catch (err) {
      showToast('상세 조회에 실패했습니다.', 'error');
    }
  }, [showToast]);

  const handleRowDblClick = useCallback((rowData) => {
    if (!permission.canUpdate) return;
    openEdit(rowData.id);
  }, [permission.canUpdate, openEdit]);

  const deviationPreview = useMemo(() => {
    const set = parseFloat(form.setTemp);
    const max = parseFloat(form.maxTemp);
    const min = parseFloat(form.minTemp);
    const tol = parseFloat(form.tolerance);
    if ([set, max, min].some(Number.isNaN)) return null;
    const dev = Math.max(Math.abs(max - set), Math.abs(min - set));
    const pass = Number.isNaN(tol) ? null : dev <= tol;
    return { dev, pass };
  }, [form.setTemp, form.maxTemp, form.minTemp, form.tolerance]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.equipName.trim()) { setFormError('설비명을 입력하세요.'); return; }
    if (!form.surveyDate) { setFormError('조사일자를 입력하세요.'); return; }
    if (form.setTemp === '' || form.maxTemp === '' || form.minTemp === '') {
      setFormError('설정온도·최고·최저 측정값을 입력하세요.');
      return;
    }

    const fd = new FormData();
    fd.append('equipName', form.equipName.trim());
    fd.append('surveyDate', form.surveyDate);
    fd.append('setTemp', form.setTemp);
    fd.append('maxTemp', form.maxTemp);
    fd.append('minTemp', form.minTemp);
    fd.append('tolerance', form.tolerance === '' ? '10' : form.tolerance);
    fd.append('inspector', form.inspector.trim());
    fd.append('remark', form.remark.trim());
    if (fileNew) fd.append('file', fileNew);

    setSaving(true);
    try {
      if (editing) {
        await updateTempUniform(editing.id, fd);
        showToast('수정되었습니다.');
      } else {
        fd.append('regUserName', user?.userName ?? '');
        await createTempUniform(fd);
        showToast('등록되었습니다.');
      }
      setFormOpen(false);
      fetchList();
      fetchEquipNames();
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
      await Promise.all(Array.from(selectedKeys).map((id) => deleteTempUniform(id)));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchList();
    } catch (err) {
      showToast('삭제에 실패했습니다.', 'error');
    }
  };

  const handleExportExcel = () => {
    const sheetData = rows.map((r) => ({
      설비명: r.equipName,
      조사일자: r.surveyDate,
      설정온도: r.setTemp,
      최고: r.maxTemp,
      최저: r.minTemp,
      허용오차: r.tolerance,
      편차: r.deviation,
      판정: r.judgment,
      검사자: r.inspector,
      등록일: (r.regDt || '').slice(0, 10),
      등록자: r.regUserName,
      비고: r.remark,
    }));
    const ws = XLSX.utils.json_to_sheet(sheetData);
    ws['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 9 },
      { wch: 8 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 10 }, { wch: 24 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '온도균일성조사');
    XLSX.writeFile(wb, `온도균일성조사보고서_${todayStr()}.xlsx`);
  };

  const summary = useMemo(() => {
    const pass = rows.filter((r) => r.judgment === '합격').length;
    const fail = rows.length - pass;
    return { total: rows.length, pass, fail };
  }, [rows]);

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 50, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'equipName', title: '설비명', width: 150, sortValue: (r) => r.equipName, render: (r) => <span className="tu-equip">{r.equipName}</span> },
    { key: 'surveyDate', title: '조사일자', width: 100, align: 'center', sortValue: (r) => r.surveyDate, render: (r) => <span className="tu-num">{r.surveyDate || '-'}</span> },
    { key: 'setTemp', title: '설정(℃)', width: 86, align: 'right', render: (r) => <TempText value={r.setTemp} /> },
    { key: 'maxTemp', title: '최고(℃)', width: 80, align: 'right', render: (r) => <TempText value={r.maxTemp} /> },
    { key: 'minTemp', title: '최저(℃)', width: 80, align: 'right', render: (r) => <TempText value={r.minTemp} /> },
    { key: 'deviation', title: '편차(℃)', width: 84, align: 'right', render: (r) => <DeviationText value={r.deviation} /> },
    { key: 'tolerance', title: '허용(±℃)', width: 80, align: 'right', render: (r) => <TempText value={r.tolerance} /> },
    { key: 'judgment', title: '판정', width: 76, align: 'center', sortValue: (r) => r.judgment, render: (r) => <JudgmentText value={r.judgment} /> },
    { key: 'inspector', title: '검사자', width: 90, align: 'center', render: (r) => <MetaText value={r.inspector} /> },
    { key: 'fileName', title: '성적서', width: 200, render: (r) => <FileCell row={r} onView={(row) => setViewerFile(row)} /> },
    { key: 'regDt', title: '등록일', width: 100, align: 'center', sortValue: (r) => r.regDt, render: (r) => <MetaText value={(r.regDt || '').slice(0, 10)} /> },
    { key: 'remark', title: '비고', width: 200, render: (r) => <MetaText value={r.remark} /> },
  ], []);

  const pickFile = (f) => {
    if (!f) return;
    if (f.type && f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) {
      setFormError('성적서는 PDF 파일만 첨부할 수 있습니다.');
      return;
    }
    setFormError('');
    setFileNew(f);
  };
  const setF = (k) => (e) => setForm((s) => ({ ...s, [k]: e.target.value }));

  return (
    <div className="mes-page bl-page tu-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">온도균일성보고서</h2>
        <div className="bl-count">
          <span><b>{summary.total}</b>건</span>
          <span>합격 <b>{summary.pass}</b></span>
          <span>불합격 <b>{summary.fail}</b></span>
        </div>
      </header>

      <div className="bl-bar">
        <select className="mes-field-inline" value={equipSel} onChange={(e) => setEquipSel(e.target.value)} aria-label="설비">
          <option value="">전체 설비</option>
          {equipOptions.map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <select className="mes-field-inline" value={judgmentSel} onChange={(e) => setJudgmentSel(e.target.value)} aria-label="판정">
          <option value="">전체 판정</option>
          <option value="합격">합격</option>
          <option value="불합격">불합격</option>
        </select>
        <span className="bl-sep" aria-hidden="true" />
        <span className="bl-text">조사일자</span>
        <input type="date" className="mes-field-inline" value={fromSel} max={toSel || undefined} onChange={(e) => setFromSel(e.target.value)} aria-label="시작일" />
        <span className="bl-text" aria-hidden="true">~</span>
        <input type="date" className="mes-field-inline" value={toSel} min={fromSel || undefined} onChange={(e) => setToSel(e.target.value)} aria-label="종료일" />
        <button type="button" className="mes-btn mes-btn-secondary" onClick={handleSearch}>조회</button>
        <div className="bl-actions bl-bar-actions">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setPrintOpen(true)}>인쇄</button>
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
            조사 기록 등록
          </button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="tu-table-wrap">
          <SimpleTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.id}
            onRowDoubleClick={handleRowDblClick}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            loading={loading}
            emptyText="등록된 온도균일성조사 기록이 없습니다."
          />
        </div>
      </div>

      {formOpen && (
        <Modal title={editing ? `온도균일성조사 수정 — ${editing.equipName} · ${editing.surveyDate}` : '온도균일성조사 등록'} onClose={() => setFormOpen(false)} large className="tu-modal">
          <form onSubmit={handleSubmit} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="tu-equip">설비명<em>*</em></label></th>
                  <td>
                    <input id="tu-equip" list="tu-equip-list" value={form.equipName} onChange={setF('equipName')} placeholder="예) 소입로 1호기" maxLength={50} />
                    <datalist id="tu-equip-list">{equipOptions.map((e) => <option key={e} value={e} />)}</datalist>
                  </td>
                  <th><label htmlFor="tu-date">조사일자<em>*</em></label></th>
                  <td><input id="tu-date" type="date" value={form.surveyDate} onChange={setF('surveyDate')} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="tu-set">설정온도<em>*</em></label></th>
                  <td><div className="fs-unit"><input id="tu-set" type="number" step="0.1" inputMode="decimal" value={form.setTemp} onChange={setF('setTemp')} /><span>℃</span></div></td>
                  <th><label htmlFor="tu-tol">허용오차</label></th>
                  <td><div className="fs-unit"><input id="tu-tol" type="number" step="0.1" inputMode="decimal" value={form.tolerance} onChange={setF('tolerance')} /><span>±℃</span></div></td>
                </tr>
                <tr>
                  <th><label htmlFor="tu-max">최고 측정값<em>*</em></label></th>
                  <td><div className="fs-unit"><input id="tu-max" type="number" step="0.1" inputMode="decimal" value={form.maxTemp} onChange={setF('maxTemp')} /><span>℃</span></div></td>
                  <th><label htmlFor="tu-min">최저 측정값<em>*</em></label></th>
                  <td><div className="fs-unit"><input id="tu-min" type="number" step="0.1" inputMode="decimal" value={form.minTemp} onChange={setF('minTemp')} /><span>℃</span></div></td>
                </tr>
                <tr>
                  <th>편차 · 판정</th>
                  <td className="fs-ro">
                    {deviationPreview ? (
                      <>
                        <b className="tu-num">±{deviationPreview.dev.toFixed(1)}℃</b>
                        {deviationPreview.pass !== null && (
                          <span className={deviationPreview.pass ? 'tu-pass' : 'tu-fail'}>{deviationPreview.pass ? '합격' : '불합격'}</span>
                        )}
                      </>
                    ) : <span className="fs-faint">측정값을 넣으면 계산됩니다</span>}
                  </td>
                  <th><label htmlFor="tu-insp">검사자</label></th>
                  <td><input id="tu-insp" value={form.inspector} onChange={setF('inspector')} maxLength={50} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="tu-remark">비고</label></th>
                  <td colSpan={3}><input id="tu-remark" value={form.remark} onChange={setF('remark')} maxLength={300} /></td>
                </tr>
                <tr>
                  <th>성적서 (PDF)</th>
                  <td
                    colSpan={3}
                    className="tu-file-cell"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); pickFile(e.dataTransfer.files?.[0]); }}
                  >
                    <div className="tu-file-row">
                      {fileNew ? (
                        <>
                          <span className="tu-file-name" title={fileNew.name}>{fileNew.name}</span>
                          <span className="tu-file-size">{formatFileSize(fileNew.size)} · 새 파일</span>
                          <button type="button" className="fs-link" onClick={() => setFileNew(null)}>빼기</button>
                        </>
                      ) : fileKept ? (
                        <>
                          <span className="tu-file-name" title={fileKept.origFileName}>{fileKept.origFileName}</span>
                          <span className="tu-file-size">{formatFileSize(fileKept.fileSize)}</span>
                        </>
                      ) : <span className="fs-faint">첨부한 파일 없음</span>}
                      <button type="button" className="fs-link tu-file-pick" onClick={() => fileInputRef.current?.click()}>
                        {fileNew || fileKept ? '다른 파일로 바꾸기' : '파일 선택'}
                      </button>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/pdf"
                      hidden
                      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickFile(f); }}
                    />
                  </td>
                </tr>
              </tbody>
            </table>

            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              <span className="fs-foot-note">편차 = 설정온도와 최고 · 최저의 차이 중 큰 값. 허용오차 안이면 합격. PDF는 끌어다 놓아도 됩니다.</span>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      {viewerFile && (
        <Modal title={viewerFile.origFileName} onClose={() => setViewerFile(null)} xl className="tu-viewer">
          <div className="tu-viewer-bar">
            <span>{viewerFile.equipName} · {viewerFile.surveyDate}</span>
            <a className="mes-btn mes-btn-secondary" href={downloadFileUrl(viewerFile.id)}>다운로드</a>
          </div>
          <iframe title="성적서" src={previewFileUrl(viewerFile.id)} className="tu-viewer-iframe" />
        </Modal>
      )}

      {printOpen && (
        <PrintPreview
          rows={rows}
          filters={{ equipName, judgment, from, to }}
          summary={summary}
          onClose={() => setPrintOpen(false)}
        />
      )}

      <Toast toast={toast} />
    </div>
  );
}

function PrintPreview({ rows, filters, summary, onClose }) {
  const now = useMemo(() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, []);

  const scopeLabel = useMemo(() => {
    const parts = [];
    parts.push(filters.equipName ? filters.equipName : '전체 설비');
    if (filters.judgment) parts.push(filters.judgment);
    if (filters.from || filters.to) parts.push(`${filters.from || '전체'} ~ ${filters.to || '전체'}`);
    return parts.join(' · ');
  }, [filters]);

  return (
    <Modal title="온도균일성조사보고서 인쇄 미리보기" onClose={onClose} xl className="tu-print-modal">
      <div className="tu-print-toolbar">
        <span>지금 조회된 {rows.length}건을 인쇄합니다.</span>
        <button type="button" className="mes-btn mes-btn-primary" onClick={() => window.print()}>인쇄</button>
      </div>

      <div className="tu-print-sheet">
        <div className="tu-print-header">
          <h1>온도균일성조사보고서 관리대장</h1>
        </div>

        <div className="tu-print-meta">
          <div><span>조회 범위</span><strong>{scopeLabel}</strong></div>
          <div><span>총 건수</span><strong>{summary.total}건 (합격 {summary.pass} · 불합격 {summary.fail})</strong></div>
          <div><span>출력일시</span><strong>{now}</strong></div>
        </div>

        <table className="tu-print-table">
          <thead>
            <tr>
              <th style={{ width: '5%' }}>No</th>
              <th style={{ width: '16%' }}>설비명</th>
              <th style={{ width: '10%' }}>조사일자</th>
              <th style={{ width: '9%' }}>설정온도</th>
              <th style={{ width: '8%' }}>최고</th>
              <th style={{ width: '8%' }}>최저</th>
              <th style={{ width: '8%' }}>편차</th>
              <th style={{ width: '8%' }}>판정</th>
              <th style={{ width: '10%' }}>검사자</th>
              <th>비고</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={10} className="tu-print-empty">조회된 기록이 없습니다.</td></tr>
            )}
            {rows.map((r, idx) => (
              <tr key={r.id}>
                <td className="tu-print-center">{idx + 1}</td>
                <td>{r.equipName}</td>
                <td className="tu-print-center">{r.surveyDate}</td>
                <td className="tu-print-num">{Number(r.setTemp).toFixed(1)}</td>
                <td className="tu-print-num">{Number(r.maxTemp).toFixed(1)}</td>
                <td className="tu-print-num">{Number(r.minTemp).toFixed(1)}</td>
                <td className="tu-print-num">±{Number(r.deviation).toFixed(1)}</td>
                <td className={`tu-print-center${r.judgment === '합격' ? '' : ' tu-print-fail'}`}>{r.judgment}</td>
                <td className="tu-print-center">{r.inspector}</td>
                <td>{r.remark}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="tu-print-sign">
          <div><span>작성</span><em /></div>
          <div><span>검토</span><em /></div>
          <div><span>승인</span><em /></div>
        </div>
      </div>
    </Modal>
  );
}
