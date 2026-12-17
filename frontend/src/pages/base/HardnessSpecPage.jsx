import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getSpecList, createSpec, updateSpec, deleteSpecs } from '../../api/quality/hardnessApi';
import { getList as getProductList } from '../../api/base/productApi';
import { AuditCell } from '../equipment/equipHistShared';
import { fmtSpecRange } from '../quality/capability';
import '../../styles/downtime.css';
import '../../styles/hardness.css';
import '../../styles/formSheet.css';
import '../../styles/baseList.css';
import './HardnessSpecPage.css';

/*
 * 기준정보 > 경도관리 — 품번 × 검사 항목별 경도 규격(하한·상한·단위, 세트당 측정 개수).
 * 호기 구분 없이 품번으로 하나(2026-12-01). 경도측정 · CHECK SHEET · CPK·PPK가 모두 이 규격을 쓴다.
 * 품번은 기준정보 > 제품관리에서 고른다(품명·업체·재질은 제품관리 값). 하한·상한은 제품의 검사 기준(표면·심부 경도 · 침탄깊이)을 불러와 고칠 수 있다.
 */

const ITEMS = ['표면 경도', '심부 경도', '침탄깊이', '비경화부 경도'];
const DEPTH_ITEM = '침탄깊이'; // 단위 mm · 소수 2자리 · 경도계가 아니라 현미경 등으로 재서 손으로 입력
const UNITS = ['HV', 'HRC', 'HRA', 'HRB', 'HB', 'mm'];
const EMPTY = {
  productId: null, partNo: '', productName: '', itemName: '표면 경도', unit: 'HV', lsl: '', usl: '', target: '',
  decimals: 0, sampleSize: 5, useYn: 'Y', remark: '',
};
const num = (v) => (v === '' || v == null ? null : Number(v));
// 제품관리의 검사 기준(표면·심부 경도 · 침탄깊이) → 이 규격의 하한·상한·단위
const productHard = (p, item) => {
  if (!p) return null;
  if (item === '표면 경도' && (p.surfaceHardMin != null || p.surfaceHardMax != null)) return { lsl: p.surfaceHardMin, usl: p.surfaceHardMax, unit: p.surfaceHardUnit };
  if (item === '심부 경도' && (p.coreHardMin != null || p.coreHardMax != null)) return { lsl: p.coreHardMin, usl: p.coreHardMax, unit: p.coreHardUnit };
  if (item === DEPTH_ITEM && (p.caseDepthMin != null || p.caseDepthMax != null)) return { lsl: p.caseDepthMin, usl: p.caseDepthMax, unit: 'mm' };
  return null;
};

export default function HardnessSpecPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState(new Set());
  const [keywordSel, setKeywordSel] = useState('');
  const [useSel, setUseSel] = useState('');
  const [query, setQuery] = useState({ keyword: '', useYn: '' });
  const [products, setProducts] = useState([]);
  const [form, setForm] = useState(null); // { editing }
  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/base/hardnessSpec');

  const fetchRows = useCallback(() => {
    setLoading(true);
    getSpecList(query.keyword, query.useYn)
      .then((res) => setRows(res.data ?? []))
      .catch(() => showToast('경도 규격을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useEffect(() => { fetchRows(); }, [fetchRows]);
  useEffect(() => {
    getProductList(null, 'Y', '').then((res) => setProducts(res.data ?? [])).catch(() => {});
  }, []);

  const partCount = useMemo(() => new Set(rows.map((r) => r.partNo)).size, [rows]);

  const openEdit = useCallback((row) => {
    if (!permission.canUpdate) return;
    setForm({ editing: row });
  }, [permission.canUpdate]);

  const handleDelete = async () => {
    if (selectedKeys.size === 0) { showToast('삭제할 규격을 선택해주세요.', 'error'); return; }
    if (!window.confirm(`선택한 ${selectedKeys.size}건을 삭제하시겠습니까?`)) return;
    try {
      await deleteSpecs([...selectedKeys]);
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchRows();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const handleExcel = () => {
    const ws = XLSX.utils.json_to_sheet(rows.map((r, i) => ({
      No: i + 1, 품번: r.partNo, 품명: r.productName, 검사항목: r.itemName, 단위: r.unit,
      하한: r.lsl, 목표: r.target, 상한: r.usl, 세트당개수: r.sampleSize, 소수자리: r.decimals,
      사용: r.useYn === 'Y' ? '사용' : '미사용', 측정건수: r.measCount, 비고: r.remark,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '경도규격');
    XLSX.writeFile(wb, '경도규격.xlsx');
  };

  // 정렬 — 기본은 품번 → 검사 항목. 머리를 누르면 그 칸으로(다시 누르면 반대 · 한 번 더 누르면 기본)
  const [sort, setSort] = useState(null); // { key, dir }
  const SORTS = {
    part: (r) => r.partNo ?? '',
    vendor: (r) => r.vendorName ?? '',
    item: (r) => r.itemName ?? '',
    meas: (r) => r.measCount ?? 0,
    use: (r) => r.useYn ?? '',
  };
  const viewRows = useMemo(() => {
    const byDefault = (x, y) => (x.partNo ?? '').localeCompare(y.partNo ?? '')
      || (x.itemName ?? '').localeCompare(y.itemName ?? '');
    const list = [...rows];
    if (!sort) list.sort(byDefault);
    else {
      const f = SORTS[sort.key];
      list.sort((x, y) => {
        const av = f(x);
        const bv = f(y);
        const c = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), 'ko');
        return (c || byDefault(x, y)) * (c ? sort.dir : 1);
      });
    }
    // 품번이 바뀌는 첫 줄 표시 — 기본 정렬이거나 품번 정렬일 때만 묶음으로 보여 준다
    const grouped = !sort || sort.key === 'part';
    return list.map((r, i) => ({ ...r, grpFirst: !grouped || i === 0 || list[i - 1].partNo !== r.partNo, grouped }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const toggleSort = (key) => setSort((cur) => (!cur || cur.key !== key ? { key, dir: 1 } : cur.dir === 1 ? { key, dir: -1 } : null));
  const head = (key, label) => (
    <button type="button" className="hss-sort" onClick={() => toggleSort(key)} aria-label={`${label} 정렬`}>
      {label}
      {sort?.key === key && <i className={`hss-tri is-${sort.dir === 1 ? 'asc' : 'desc'}`} aria-hidden="true" />}
    </button>
  );

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 46, align: 'center', render: (r, i) => <span className={r.grpFirst ? 'hss-first' : undefined}>{i + 1}</span> },
    // 품번 · 품명 각각 칸(2026-12-01) — 같은 품번의 두 번째 줄부터는 품번을 옅게, 품명은 비운다
    {
      key: 'part', title: head('part', '품번'), width: 120,
      render: (r) => (r.grpFirst
        ? <b className="hss-part" title={r.partNo}>{r.partNo}</b>
        : <span className="hss-cont" title={r.partNo}>{r.partNo}</span>),
    },
    {
      key: 'name', title: '품명', width: 180,
      render: (r) => (r.grpFirst
        ? <span className="hss-pname" title={r.productName || undefined}>{r.productName || '-'}</span>
        : <span className="hss-cont" />),
    },
    {
      key: 'vendor', title: head('vendor', '업체 · 재질'), width: 150,
      render: (r) => (r.grpFirst
        ? <span className="hss-two" title={`${r.vendorName ?? '-'} · ${r.material ?? '-'}`}><span>{r.vendorName || '-'}</span><small>{r.material || '-'}</small></span>
        : <span className="hss-cont" />),
    },
    { key: 'item', title: head('item', '검사 항목'), width: 100, render: (r) => <span className="hd-item">{r.itemName}</span> },
    {
      key: 'range', title: '규격', width: 160,
      render: (r) => (
        <span className="hss-two">
          <span className="hss-range">{fmtSpecRange(r)}</span>
          {r.target != null && <small>목표 {Number(r.target).toFixed(r.decimals ?? 0)}</small>}
        </span>
      ),
    },
    // 세트당 개수는 거의 모든 줄이 같아(경도1~5) 칸을 따로 두지 않고 측정 건수 옆에 옅게 — 넓어진 폭은 비고로
    {
      key: 'meas', title: head('meas', '측정 · 세트당'), width: 96, align: 'right',
      render: (r) => (
        <span className="hd-num" title={`측정 ${r.measCount}건 · 세트마다 경도1~${r.sampleSize}`}>
          {r.measCount}건<span className="hss-set"> · {r.sampleSize}개</span>
        </span>
      ),
    },
    { key: 'use', title: head('use', '사용'), width: 64, align: 'center', render: (r) => (r.useYn === 'Y' ? <span className="hss-use">사용</span> : <span className="hss-off">미사용</span>) },
    { key: 'remark', title: '비고', width: 130, render: (r) => (r.remark ? <span className="dtm-memo" title={r.remark}>{r.remark}</span> : <span className="dtm-empty">-</span>) },
    { key: 'audit', title: '등록 / 수정', width: 140, render: (r) => <AuditCell row={r} /> },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [sort]);

  return (
    <div className="mes-page dtm-page hd-page bl-page hss-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">경도관리</h2>
        <div className="bl-count">
          <span><b>{partCount}</b>품번</span>
          <span><b>{rows.length}</b>규격</span>
        </div>
      </header>
      <div className="bl-bar">
        <select className="mes-field-inline" value={useSel} onChange={(e) => setUseSel(e.target.value)} aria-label="사용 여부">
          <option value="">전체 (사용/미사용)</option>
          <option value="Y">사용</option>
          <option value="N">미사용</option>
        </select>
        <input
          className="mes-field-inline bl-search"
          placeholder="품번·품명·검사 항목"
          value={keywordSel}
          onChange={(e) => setKeywordSel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') setQuery((q) => ({ ...q, keyword: keywordSel.trim(), useYn: useSel })); }}
        />
        <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setQuery((q) => ({ ...q, keyword: keywordSel.trim(), useYn: useSel }))}>조회</button>
        <div className="bl-actions bl-bar-actions">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={handleExcel} disabled={!rows.length}>엑셀</button>
          {permission.canDelete && <button type="button" className="mes-btn mes-btn-secondary" onClick={handleDelete}>선택 삭제</button>}
          <button type="button" className="mes-btn mes-btn-primary" disabled={!permission.canCreate} onClick={() => setForm({ editing: null })}>규격 등록</button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="dtm-table-wrap">
          <SimpleTable
            data={viewRows}
            columns={columns}
            rowKey={(r) => r.specId}
            onRowDoubleClick={openEdit}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            loading={loading}
            emptyText="등록된 경도 규격이 없습니다."
          />
        </div>
      </div>

      {form && (
        <SpecForm
          editing={form.editing}
          products={products}
          user={user}
          onClose={() => setForm(null)}
          onSaved={(msg) => { setForm(null); showToast(msg); fetchRows(); }}
        />
      )}
      <Toast toast={toast} />
    </div>
  );
}

function SpecForm({ editing, products, user, onClose, onSaved }) {
  const [f, setF] = useState(() => (editing ? {
    ...EMPTY, ...editing,
    lsl: editing.lsl ?? '', usl: editing.usl ?? '', target: editing.target ?? '', productName: editing.productName ?? '', remark: editing.remark ?? '',
  } : { ...EMPTY }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // 측정이 쌓인 규격은 단위·세트당 개수·품번을 못 바꾼다(지난 값과 섞이면 CPK·PPK가 틀어짐)
  const locked = Boolean(editing?.measCount);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const product = products.find((p) => p.productId === f.productId) ?? (f.productId == null ? products.find((p) => p.partNo === f.partNo) : null);

  // 거래처 → 제품 순서로 고른다(패턴관리 팝업과 같은 순서). 거래처 목록은 제품에 붙은 거래처로 만든다
  const [vendorId, setVendorId] = useState(() => (product?.vendorId != null ? String(product.vendorId) : ''));
  const vendors = useMemo(() => {
    const m = new Map();
    products.forEach((p) => { if (p.vendorId != null && !m.has(p.vendorId)) m.set(p.vendorId, p.vendorName || `거래처 ${p.vendorId}`); });
    return [...m].map(([id, name]) => ({ id: String(id), name })).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [products]);
  const vendorProducts = useMemo(
    () => products.filter((p) => String(p.vendorId) === vendorId).sort((a, b) => a.partNo.localeCompare(b.partNo, 'ko')),
    [products, vendorId],
  );
  // 목록을 늦게 받아 와 처음에 거래처를 못 정했으면, 제품이 정해진 뒤 채운다
  useEffect(() => {
    if (!vendorId && product?.vendorId != null) setVendorId(String(product.vendorId));
  }, [product, vendorId]);

  // 하한·상한이 비어 있으면 제품관리의 경도 기준으로 채운다
  const fillHard = (s, p, item) => {
    const h = productHard(p, item);
    if (!h || num(s.lsl) != null || num(s.usl) != null) return s;
    return { ...s, lsl: h.lsl ?? '', usl: h.usl ?? '', unit: locked ? s.unit : (h.unit || s.unit) };
  };
  const pickVendor = (e) => {
    setVendorId(e.target.value);
    setF((s) => ({ ...s, productId: null, partNo: '', productName: '' }));
  };
  const pickProduct = (e) => {
    const p = products.find((x) => String(x.productId) === e.target.value);
    setF((s) => fillHard({ ...s, productId: p?.productId ?? null, partNo: p?.partNo ?? '', productName: p?.productName ?? '' }, p, s.itemName));
  };
  const pickItem = (e) => {
    const it = e.target.value;
    setF((s) => {
      if (!ITEMS.includes(it)) return { ...s, itemName: it };
      let next = { ...s, itemName: it };
      // 앞 항목에서 제품 기준으로 자동으로 채워진 하한·상한은 새 항목 기준으로 다시 채운다(손으로 고친 값은 그대로)
      const prevH = productHard(product, s.itemName);
      const autoFilled = prevH && num(s.lsl) === num(prevH.lsl) && num(s.usl) === num(prevH.usl);
      if (autoFilled) next = { ...next, lsl: '', usl: '' };
      if (!locked) {
        // 침탄깊이는 mm · 소수 2자리, 경도 항목으로 돌아오면 mm를 경도 단위로
        if (it === DEPTH_ITEM) next = { ...next, unit: 'mm', decimals: 2 };
        else if (s.unit === 'mm' && it !== '비경화부 경도') next = { ...next, unit: 'HV', decimals: s.decimals === 2 ? 0 : s.decimals };
      }
      return fillHard(next, product, it);
    });
  };
  const loadHard = () => {
    const h = productHard(product, f.itemName);
    if (h) setF((s) => ({ ...s, lsl: h.lsl ?? '', usl: h.usl ?? '', unit: locked ? s.unit : (h.unit || s.unit) }));
  };
  const hardHint = productHard(product, f.itemName);
  const productHardText = product
    ? [
      `표면 ${fmtSpecRange({ lsl: product.surfaceHardMin, usl: product.surfaceHardMax, unit: product.surfaceHardUnit, decimals: 1 }) || '-'}`,
      `심부 ${fmtSpecRange({ lsl: product.coreHardMin, usl: product.coreHardMax, unit: product.coreHardUnit, decimals: 1 }) || '-'}`,
      `침탄 ${fmtSpecRange({ lsl: product.caseDepthMin, usl: product.caseDepthMax, unit: 'mm', decimals: 2 }) || '-'}`,
    ].join(' · ')
    : '';

  const preview = fmtSpecRange({ lsl: num(f.lsl), usl: num(f.usl), unit: f.unit, decimals: Number(f.decimals) });
  const lockTitle = locked ? `측정 ${editing.measCount}건이 있어 바꿀 수 없습니다` : undefined;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!f.partNo.trim()) { setError('제품을 고르세요.'); return; }
    if (!f.itemName.trim()) { setError('검사 항목을 입력하세요.'); return; }
    if (num(f.lsl) == null && num(f.usl) == null) { setError('하한이나 상한 중 하나는 입력하세요.'); return; }
    if (num(f.lsl) != null && num(f.usl) != null && num(f.lsl) >= num(f.usl)) { setError('하한은 상한보다 작아야 합니다.'); return; }
    const body = {
      ...f, productId: product?.productId ?? f.productId, partNo: f.partNo.trim(), itemName: f.itemName.trim(),
      lsl: num(f.lsl), usl: num(f.usl), target: num(f.target), decimals: Number(f.decimals), sampleSize: Number(f.sampleSize),
    };
    setSaving(true);
    try {
      if (editing) {
        await updateSpec(editing.specId, { ...body, updUserId: user?.loginId ?? '', updUserName: user?.userName ?? '' });
        onSaved('수정되었습니다.');
      } else {
        await createSpec({ ...body, regUserId: user?.loginId ?? '', regUserName: user?.userName ?? '' });
        onSaved('등록되었습니다.');
      }
    } catch (err) {
      setError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const productLabel = (p) => `${p.partNo} · ${p.productName}${p.useYn && p.useYn !== 'Y' ? ' (미사용)' : ''}`;

  return (
    <Modal title={editing ? `경도 규격 수정 — ${editing.partNo} · ${editing.itemName}` : '경도 규격 등록'} onClose={onClose} large className="hd-modal">
      <form onSubmit={submit} className="fs-form">
        <table className="fs-sheet">
          <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
          <tbody>
            <tr>
              <th><label htmlFor="hs-vendor">거래처<em>*</em></label></th>
              <td>
                <select id="hs-vendor" value={vendorId} onChange={pickVendor} disabled={locked} title={lockTitle}>
                  <option value="">선택</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </td>
              <th><label htmlFor="hs-part">제품<em>*</em></label></th>
              <td>
                <select id="hs-part" value={product?.productId ?? ''} onChange={pickProduct} disabled={locked || !vendorId} title={lockTitle ?? (product ? productLabel(product) : undefined)}>
                  <option value="">{vendorId ? '선택' : '거래처 먼저 선택'}</option>
                  {vendorProducts.map((p) => <option key={p.productId} value={p.productId}>{productLabel(p)}</option>)}
                </select>
              </td>
            </tr>
            {product && (
              <>
                <tr>
                  <th>규격 / 재질</th>
                  <td className="fs-ro" colSpan={3} title={`${product.spec || '-'} / ${product.material || '-'}`}>{product.spec || '-'} / {product.material || '-'}</td>
                </tr>
                <tr>
                  <th>검사 기준</th>
                  <td className="fs-ro" colSpan={3} title="제품관리에 등록된 표면 경도 · 심부 경도 · 침탄깊이">{productHardText}</td>
                </tr>
              </>
            )}
            <tr>
              <th><label htmlFor="hs-item">검사 항목<em>*</em></label></th>
              <td>
                <input id="hs-item" list="hs-items" value={f.itemName} maxLength={30} onChange={pickItem} />
                <datalist id="hs-items">{ITEMS.map((it) => <option key={it} value={it} />)}</datalist>
              </td>
              <th><label htmlFor="hs-unit">단위<em>*</em></label></th>
              <td>
                <select id="hs-unit" value={f.unit} onChange={set('unit')} disabled={locked} title={lockTitle}>
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </td>
            </tr>
            <tr>
              <th><label htmlFor="hs-lsl">하한 (LSL)</label></th>
              <td>
                <div className="fs-unit">
                  <input id="hs-lsl" type="number" step="any" inputMode="decimal" value={f.lsl} onChange={set('lsl')} />
                  <span>{f.unit}</span>
                </div>
              </td>
              <th><label htmlFor="hs-usl">상한 (USL)</label></th>
              <td>
                <div className="fs-unit">
                  <input id="hs-usl" type="number" step="any" inputMode="decimal" value={f.usl} onChange={set('usl')} />
                  <span>{f.unit}</span>
                </div>
              </td>
            </tr>
            <tr>
              <th><label htmlFor="hs-target">목표값</label></th>
              <td>
                <div className="fs-unit">
                  <input id="hs-target" type="number" step="any" inputMode="decimal" value={f.target} onChange={set('target')} />
                  <span>{f.unit}</span>
                </div>
              </td>
              <th>규격</th>
              <td className="fs-ro">
                {preview ? <b>{preview}</b> : <span className="fs-faint">하한 · 상한 입력</span>}
                {hardHint && (
                  <button type="button" className="fs-link is-accent hd-load-link" onClick={loadHard} title={`제품관리 기준 ${fmtSpecRange({ lsl: hardHint.lsl, usl: hardHint.usl, unit: hardHint.unit, decimals: f.itemName === DEPTH_ITEM ? 2 : 1 })}을 넣습니다`}>
                    제품관리 기준 넣기
                  </button>
                )}
              </td>
            </tr>
            <tr>
              <th><label htmlFor="hs-n" title="경도측정 화면은 세트마다 이 개수만큼 칸을 씁니다">세트당 측정 개수</label></th>
              <td>
                <select id="hs-n" value={f.sampleSize} onChange={set('sampleSize')} disabled={locked} title={lockTitle}>
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}개 (경도1~{n})</option>)}
                </select>
              </td>
              <th><label htmlFor="hs-dec">소수 자리</label></th>
              <td>
                <select id="hs-dec" value={f.decimals} onChange={set('decimals')}>
                  {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}자리</option>)}
                </select>
              </td>
            </tr>
            <tr>
              <th><label htmlFor="hs-use">사용</label></th>
              <td>
                <select id="hs-use" value={f.useYn} onChange={set('useYn')}>
                  <option value="Y">사용</option>
                  <option value="N">미사용</option>
                </select>
              </td>
              <th><label htmlFor="hs-remark">비고</label></th>
              <td>
                <input id="hs-remark" value={f.remark} maxLength={300} onChange={set('remark')} placeholder="예) 침탄 후 표면, HV10" />
              </td>
            </tr>
          </tbody>
        </table>

        {error && <div className="mes-error">{error}</div>}
        <div className="mes-modal-footer">
          <span className="fs-foot-note">
            {locked
              ? `측정 ${editing.measCount}건이 있어 거래처 · 제품 · 호기 · 단위 · 세트당 개수는 바꿀 수 없습니다.`
              : '경도측정 · CHECK SHEET · CPK·PPK가 이 규격으로 판정합니다.'}
          </span>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>취소</button>
          <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : editing ? '저장' : '등록'}</button>
        </div>
      </form>
    </Modal>
  );
}
