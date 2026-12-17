import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import LoadingOverlay from '../../components/ui/LoadingOverlay';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getList, createVendor, updateVendor, deleteVendors } from '../../api/base/vendorApi';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './VendorPage.css';

const VENDOR_TYPES = ['매출처', '매입처', '외주처', '겸용'];

const EMPTY_FORM = {
  vendorCode: '', vendorName: '', vendorType: '매출처', useYn: 'Y',
  ceoName: '', bizNo: '', bizType: '', bizItem: '',
  tel: '', fax: '',
  zipCode: '', address: '', addressDetail: '',
  managerName: '', managerPhone: '', managerEmail: '',
  remark: '',
};

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 입력하는 대로 000-00-00000 으로 맞춘다
function formatBizNo(v) {
  const d = v.replace(/\D/g, '').slice(0, 10);
  if (d.length <= 3) return d;
  if (d.length <= 5) return `${d.slice(0, 3)}-${d.slice(3)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
}

// 02(서울) / 0xx 지역번호 / 010 휴대폰 / 1588 같은 대표번호를 구분해 하이픈을 넣는다
function formatPhone(v) {
  const d = v.replace(/\D/g, '').slice(0, 11);
  if (d.startsWith('02')) {
    if (d.length <= 2) return d;
    if (d.length <= 5) return `${d.slice(0, 2)}-${d.slice(2)}`;
    if (d.length <= 9) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
    return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6, 10)}`;
  }
  if (/^1[5-9]/.test(d) && d.length <= 8) {
    return d.length <= 4 ? d : `${d.slice(0, 4)}-${d.slice(4)}`;
  }
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}-${d.slice(3)}`;
  if (d.length <= 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
}

function MetaText({ value }) {
  return value ? <span className="vnd-meta-text" title={value}>{value}</span> : <span className="vnd-empty">-</span>;
}

// 구분은 상태가 아니라 분류라 색 없이 글씨만
function TypeTag({ value }) {
  return <span className="vnd-type-tag">{value || '-'}</span>;
}

function ManagerCell({ name, phone }) {
  if (!name && !phone) return <span className="vnd-empty">-</span>;
  return (
    <span className="vnd-manager">
      <span className="vnd-manager-name">{name || '-'}</span>
      <span className="vnd-manager-phone">{phone || ''}</span>
    </span>
  );
}

export default function VendorPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState(new Set());

  // 조회 조건: 화면에서 고르는 값(*Sel)과 실제 조회에 쓰는 값을 나눠, [조회]를 눌렀을 때만 다시 불러온다
  const [typeSel, setTypeSel] = useState('');
  const [useYnSel, setUseYnSel] = useState('');
  const [keywordSel, setKeywordSel] = useState('');
  const [vendorType, setVendorType] = useState('');
  const [useYn, setUseYn] = useState('');
  const [keyword, setKeyword] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/base/vendor');

  // 빠르게 조건을 바꿀 때 먼저 보낸 요청의 답이 나중에 와서 덮어쓰지 않게 마지막 요청만 반영
  const seqRef = useRef(0);
  const fetchRows = useCallback(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    getList(vendorType, useYn, keyword)
      .then((res) => { if (seq === seqRef.current) setRows(res.data ?? []); })
      .catch(() => { if (seq === seqRef.current) showToast('목록을 불러오지 못했습니다.', 'error'); })
      .finally(() => { if (seq === seqRef.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorType, useYn, keyword]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  // [조회]를 안 눌러도 — 고르면 바로, 글자는 치다가 잠깐(0.3초) 멈추면 조회
  useEffect(() => { setVendorType(typeSel); }, [typeSel]);
  useEffect(() => { setUseYn(useYnSel); }, [useYnSel]);
  useEffect(() => {
    const t = setTimeout(() => setKeyword(keywordSel.trim()), 300);
    return () => clearTimeout(t);
  }, [keywordSel]);

  const handleSearch = () => {
    setVendorType(typeSel);
    setUseYn(useYnSel);
    setKeyword(keywordSel.trim());
  };

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = useCallback((row) => {
    if (!permission.canUpdate) return;
    setEditing(row);
    const next = { ...EMPTY_FORM };
    Object.keys(EMPTY_FORM).forEach((k) => { next[k] = row[k] ?? EMPTY_FORM[k]; });
    setForm(next);
    setFormError('');
    setFormOpen(true);
  }, [permission.canUpdate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.vendorName.trim()) { setFormError('거래처명을 입력하세요.'); return; }
    if (form.bizNo && form.bizNo.replace(/\D/g, '').length !== 10) { setFormError('사업자번호는 숫자 10자리입니다.'); return; }
    if (form.managerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.managerEmail.trim())) {
      setFormError('담당자 이메일 형식이 올바르지 않습니다.');
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await updateVendor(editing.vendorId, form);
        showToast('수정되었습니다.');
      } else {
        const res = await createVendor({ ...form, regUserName: user?.userName ?? '' });
        showToast(`등록되었습니다. (${res.data?.vendorCode ?? ''})`);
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
      showToast('삭제할 거래처를 선택해주세요.', 'error');
      return;
    }
    if (!window.confirm(`선택한 ${selectedKeys.size}건을 삭제하시겠습니까?\n거래가 끊긴 업체라면 삭제 대신 사용여부를 '미사용'으로 바꾸는 것을 권장합니다.`)) return;
    try {
      await deleteVendors(Array.from(selectedKeys));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchRows();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const handleExportExcel = () => {
    const sheetData = rows.map((r) => ({
      거래처코드: r.vendorCode, 거래처명: r.vendorName, 구분: r.vendorType, 대표자: r.ceoName,
      사업자번호: r.bizNo, 업태: r.bizType, 종목: r.bizItem, 대표전화: r.tel, 팩스: r.fax,
      우편번호: r.zipCode, 주소: [r.address, r.addressDetail].filter(Boolean).join(' '),
      담당자: r.managerName, 담당자연락처: r.managerPhone, 담당자이메일: r.managerEmail,
      사용여부: r.useYn === 'Y' ? '사용' : '미사용', 등록일: (r.regDt || '').slice(0, 10), 비고: r.remark,
    }));
    const ws = XLSX.utils.json_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '거래처');
    XLSX.writeFile(wb, `거래처목록_${todayStr()}.xlsx`);
  };

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 46, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'vendorCode', title: '거래처코드', width: 100, align: 'center', sortValue: (r) => r.vendorCode, render: (r) => <span className="vnd-code">{r.vendorCode}</span> },
    { key: 'vendorName', title: '거래처명', width: 190, sortValue: (r) => r.vendorName, render: (r) => <span className="vnd-name" title={r.vendorName}>{r.vendorName}</span> },
    { key: 'vendorType', title: '구분', width: 80, sortValue: (r) => r.vendorType, render: (r) => <TypeTag value={r.vendorType} /> },
    { key: 'ceoName', title: '대표자', width: 90, render: (r) => <MetaText value={r.ceoName} /> },
    { key: 'bizNo', title: '사업자번호', width: 120, align: 'center', render: (r) => <span className="vnd-num">{r.bizNo || '-'}</span> },
    { key: 'tel', title: '대표전화', width: 120, align: 'center', render: (r) => <span className="vnd-num">{r.tel || '-'}</span> },
    { key: 'manager', title: '담당자', width: 140, sortValue: (r) => r.managerName, render: (r) => <ManagerCell name={r.managerName} phone={r.managerPhone} /> },
    {
      key: 'useYn', title: '사용', width: 70, align: 'center', sortValue: (r) => r.useYn,
      render: (r) => (
        <span className={`bl-st ${r.useYn === 'Y' ? 'is-green' : 'is-faint'}`}>
          {r.useYn === 'Y' ? '사용' : '미사용'}
        </span>
      ),
    },
    { key: 'regDt', title: '등록일', width: 100, align: 'center', sortValue: (r) => r.regDt, render: (r) => <span className="vnd-num">{(r.regDt || '').slice(0, 10)}</span> },
  ], []);

  return (
    <div className="mes-page vnd-page bl-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">거래처관리</h2>
        <div className="bl-count"><span><b>{rows.length}</b>건</span></div>
      </header>

      <div className="bl-bar">
        <select className="mes-field-inline" value={typeSel} onChange={(e) => setTypeSel(e.target.value)} aria-label="구분">
          <option value="">전체 구분</option>
          {VENDOR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="mes-field-inline" value={useYnSel} onChange={(e) => setUseYnSel(e.target.value)} aria-label="사용여부">
          <option value="">전체 (사용/미사용)</option>
          <option value="Y">사용</option>
          <option value="N">미사용</option>
        </select>
        <input
          className="mes-field-inline bl-search"
          placeholder="거래처명·코드·사업자번호"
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
            거래처 등록
          </button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="vnd-table-wrap">
          <SimpleTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.vendorId}
            onRowDoubleClick={openEdit}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            emptyText={loading ? '' : '등록된 거래처가 없습니다.'}
          />
        </div>
        <LoadingOverlay show={loading} />
      </div>

      {formOpen && (
        <Modal title={editing ? `거래처 수정 — ${editing.vendorCode}` : '거래처 등록'} onClose={() => setFormOpen(false)} large className="vnd-modal">
          <form onSubmit={handleSubmit} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="vd-code">거래처코드</label></th>
                  <td>
                    <input
                      id="vd-code"
                      value={form.vendorCode}
                      onChange={(e) => setField('vendorCode', e.target.value.toUpperCase())}
                      placeholder={editing ? '' : '비우면 자동 채번'}
                      disabled={!!editing}
                      maxLength={20}
                    />
                  </td>
                  <th><label htmlFor="vd-name">거래처명<em>*</em></label></th>
                  <td><input id="vd-name" value={form.vendorName} onChange={(e) => setField('vendorName', e.target.value)} maxLength={100} autoFocus /></td>
                </tr>
                <tr>
                  <th><label htmlFor="vd-type">구분</label></th>
                  <td>
                    <select id="vd-type" value={form.vendorType} onChange={(e) => setField('vendorType', e.target.value)}>
                      {VENDOR_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </td>
                  <th><label htmlFor="vd-use">사용</label></th>
                  <td>
                    <select id="vd-use" value={form.useYn} onChange={(e) => setField('useYn', e.target.value)}>
                      <option value="Y">사용</option>
                      <option value="N">미사용</option>
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="vd-ceo">대표자</label></th>
                  <td><input id="vd-ceo" value={form.ceoName} onChange={(e) => setField('ceoName', e.target.value)} maxLength={50} /></td>
                  <th><label htmlFor="vd-biz">사업자번호</label></th>
                  <td>
                    <input id="vd-biz" value={form.bizNo} onChange={(e) => setField('bizNo', formatBizNo(e.target.value))} placeholder="000-00-00000" inputMode="numeric" />
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="vd-btype">업태</label></th>
                  <td><input id="vd-btype" value={form.bizType} onChange={(e) => setField('bizType', e.target.value)} placeholder="예) 제조업" maxLength={50} /></td>
                  <th><label htmlFor="vd-bitem">종목</label></th>
                  <td><input id="vd-bitem" value={form.bizItem} onChange={(e) => setField('bizItem', e.target.value)} placeholder="예) 금속열처리" maxLength={100} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="vd-tel">대표전화</label></th>
                  <td><input id="vd-tel" value={form.tel} onChange={(e) => setField('tel', formatPhone(e.target.value))} placeholder="055-000-0000" inputMode="tel" /></td>
                  <th><label htmlFor="vd-fax">팩스</label></th>
                  <td><input id="vd-fax" value={form.fax} onChange={(e) => setField('fax', formatPhone(e.target.value))} inputMode="tel" /></td>
                </tr>
                <tr>
                  <th><label htmlFor="vd-zip">주소</label></th>
                  <td colSpan={3}>
                    <div className="vnd-addr">
                      <input
                        id="vd-zip"
                        value={form.zipCode}
                        onChange={(e) => setField('zipCode', e.target.value.replace(/\D/g, '').slice(0, 5))}
                        inputMode="numeric"
                        placeholder="우편번호"
                        aria-label="우편번호"
                      />
                      <input value={form.address} onChange={(e) => setField('address', e.target.value)} maxLength={200} placeholder="기본주소" aria-label="기본주소" />
                      <input value={form.addressDetail} onChange={(e) => setField('addressDetail', e.target.value)} maxLength={200} placeholder="상세주소" aria-label="상세주소" />
                    </div>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="vd-mgr">담당자</label></th>
                  <td><input id="vd-mgr" value={form.managerName} onChange={(e) => setField('managerName', e.target.value)} maxLength={50} /></td>
                  <th><label htmlFor="vd-mphone">담당자 연락처</label></th>
                  <td><input id="vd-mphone" value={form.managerPhone} onChange={(e) => setField('managerPhone', formatPhone(e.target.value))} placeholder="010-0000-0000" inputMode="tel" /></td>
                </tr>
                <tr>
                  <th><label htmlFor="vd-mail">담당자 이메일</label></th>
                  <td><input id="vd-mail" type="email" value={form.managerEmail} onChange={(e) => setField('managerEmail', e.target.value)} maxLength={100} /></td>
                  <th><label htmlFor="vd-remark">비고</label></th>
                  <td><input id="vd-remark" value={form.remark} onChange={(e) => setField('remark', e.target.value)} maxLength={300} /></td>
                </tr>
              </tbody>
            </table>

            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              <span className="fs-foot-note">거래가 끊긴 업체는 삭제 대신 사용을 '미사용'으로 바꿉니다.</span>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      <Toast toast={toast} />
    </div>
  );
}
