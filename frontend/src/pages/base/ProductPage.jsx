import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import SimpleTable from '../../components/ui/SimpleTable';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import ImageViewer from '../../components/ui/ImageViewer';
import ComboSelect from '../../components/ui/ComboSelect';
import LoadingOverlay from '../../components/ui/LoadingOverlay';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getList as getVendorList } from '../../api/base/vendorApi';
import {
  getList, createProduct, updateProduct, deleteProducts, uploadImage, deleteImage, reorderImages, imageUrl,
} from '../../api/base/productApi';
import { makeThumbnail, isAllowedImage, IMAGE_ACCEPT, MAX_IMAGE_BYTES } from '../../utils/imageThumb';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './ProductPage.css';
import { createGhostCursor, wait } from '../../utils/ghostCursor';

const MAX_IMAGES = 5;
const HARDNESS_UNITS = ['HRC', 'HV', 'HB', 'HRB'];

const EMPTY_FORM = {
  productCode: '', vendorId: '', partNo: '', productName: '', material: '', spec: '', useYn: 'Y',
  chargeWeightKg: '', unitWeightG: '', unitPrice: '', priceUnit: 'KG',
  surfaceHardMin: '', surfaceHardMax: '', surfaceHardUnit: 'HRC',
  coreHardMin: '', coreHardMax: '', coreHardUnit: 'HRC',
  caseDepthMin: '', caseDepthMax: '',
  remark: '',
};

const NUMBER_FIELDS = [
  'chargeWeightKg', 'unitWeightG', 'unitPrice', 'surfaceHardMin', 'surfaceHardMax', 'coreHardMin', 'coreHardMax',
  'caseDepthMin', 'caseDepthMax',
];

function pad(n) {
  return String(n).padStart(2, '0');
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function num(v) {
  return v === null || v === undefined || v === '' ? null : Number(v);
}

function fmtNum(v) {
  return v === null || v === undefined ? '' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

// 58~62 HRC / 58 이상 / 62 이하
function fmtHardness(min, max, unit) {
  if (min == null && max == null) return '';
  if (min != null && max != null) return `${fmtNum(min)}~${fmtNum(max)} ${unit}`;
  if (min != null) return `${fmtNum(min)} ${unit} 이상`;
  return `${fmtNum(max)} ${unit} 이하`;
}

// 1회 장입량(kg) ÷ 개당 중량(g) → 1회에 들어가는 개수
function chargeCount(kg, g) {
  const k = num(kg);
  const w = num(g);
  if (!k || !w) return null;
  return Math.floor((k * 1000) / w);
}

function MetaText({ value }) {
  return value ? <span className="prd-meta-text" title={value}>{value}</span> : <span className="prd-empty">-</span>;
}

// 저장된 이미지 → 뷰어/미리보기용 객체
function savedToView(img) {
  return {
    src: imageUrl(img.imageId),
    thumbSrc: imageUrl(img.imageId, { thumb: true }),
    downloadUrl: imageUrl(img.imageId, { download: true }),
    name: img.origFileName,
  };
}

function HardnessCell({ product: r }) {
  const surface = fmtHardness(r.surfaceHardMin, r.surfaceHardMax, r.surfaceHardUnit);
  const core = fmtHardness(r.coreHardMin, r.coreHardMax, r.coreHardUnit);
  const depth = fmtHardness(r.caseDepthMin, r.caseDepthMax, 'mm');
  if (!surface && !core && !depth) return <span className="prd-empty">-</span>;
  return (
    <span className="prd-hard-cell">
      <span><em>표면</em>{surface || <i className="prd-empty">-</i>}</span>
      <span><em>심부</em>{core || <i className="prd-empty">-</i>}</span>
      <span><em>침탄</em>{depth || <i className="prd-empty">-</i>}</span>
    </span>
  );
}

function ThumbCell({ product, onOpen }) {
  const images = product.images ?? [];
  if (images.length === 0) return null; // 사진 없는 제품은 칸을 비운다(회색 '-'와 사진이 섞여 보이지 않게)
  return (
    <span className="prd-thumb-cell">
      <button
        type="button"
        className="prd-thumb"
        onClick={(e) => { e.stopPropagation(); onOpen(product, 0); }}
        onDoubleClick={(e) => e.stopPropagation()}
        aria-label={`${product.productName} 이미지 ${images.length}장 보기`}
      >
        <img src={imageUrl(images[0].imageId, { thumb: true })} alt="" loading="lazy" />
      </button>
      {images.length > 1 && <span className="prd-thumb-count">+{images.length - 1}</span>}
    </span>
  );
}

// 팝업 경도 한 칸 — 항목 | 하한 ~ 상한 단위 (서식 표의 th + td 한 쌍). fixedUnit이면 단위 선택 없이 글자로(침탄깊이 mm)
function HardnessInputs({ label, lo, hi, unit, fixedUnit, form, setField }) {
  return (
    <>
      <th>{label}</th>
      <td>
        <div className="prd-hard">
          <input data-hard={lo} type="number" min="0" step="any" inputMode="decimal" value={form[lo]} onChange={(e) => setField(lo, e.target.value)} placeholder="하한" aria-label={`${label} 하한`} />
          <span aria-hidden="true">~</span>
          <input type="number" min="0" step="any" inputMode="decimal" value={form[hi]} onChange={(e) => setField(hi, e.target.value)} placeholder="상한" aria-label={`${label} 상한`} />
          {fixedUnit
            ? <span className="prd-hard-unit">{fixedUnit}</span>
            : (
              <select value={form[unit]} onChange={(e) => setField(unit, e.target.value)} aria-label={`${label} 단위`}>
                {HARDNESS_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            )}
        </div>
      </td>
    </>
  );
}

export default function ProductPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [vendors, setVendors] = useState([]);
  const [selectedKeys, setSelectedKeys] = useState(new Set());

  const [vendorSel, setVendorSel] = useState('');
  const [useYnSel, setUseYnSel] = useState('');
  const [keywordSel, setKeywordSel] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [useYn, setUseYn] = useState('');
  const [keyword, setKeyword] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  // 이미지 칸 5개: null | { type: 'saved', image } | { type: 'new', file, preview, thumb }
  const [slots, setSlots] = useState(Array(MAX_IMAGES).fill(null));
  const [dragOverSlot, setDragOverSlot] = useState(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [viewer, setViewer] = useState(null); // { images, index, title }
  const fileInputRef = useRef(null);
  const pickTargetRef = useRef(0);

  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/base/product');

  // 빠르게 조건을 바꿀 때 먼저 보낸 요청의 답이 나중에 와서 덮어쓰지 않게 마지막 요청만 반영
  const seqRef = useRef(0);
  const fetchRows = useCallback(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    getList(vendorId, useYn, keyword)
      .then((res) => { if (seq === seqRef.current) setRows(res.data ?? []); })
      .catch(() => { if (seq === seqRef.current) showToast('목록을 불러오지 못했습니다.', 'error'); })
      .finally(() => { if (seq === seqRef.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId, useYn, keyword]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  // [조회]를 안 눌러도 — 고르면 바로, 글자는 치다가 잠깐(0.3초) 멈추면 조회
  useEffect(() => { setVendorId(vendorSel); }, [vendorSel]);
  useEffect(() => { setUseYn(useYnSel); }, [useYnSel]);
  useEffect(() => {
    const t = setTimeout(() => setKeyword(keywordSel.trim()), 300);
    return () => clearTimeout(t);
  }, [keywordSel]);

  useEffect(() => {
    getVendorList().then((res) => setVendors(res.data ?? [])).catch(() => {});
  }, []);

  // 새로 고른 이미지의 미리보기 URL은 모달을 닫거나 칸을 비울 때 정리
  const revokeSlots = (list) => list.forEach((s) => { if (s?.type === 'new') URL.revokeObjectURL(s.preview); });

  // 등록 화면의 거래처 목록: 사용 중인 매출처·겸용 + (수정 중이면) 지금 연결된 거래처
  const vendorOptions = useMemo(() => {
    const list = vendors.filter((v) => v.useYn === 'Y' && (v.vendorType === '매출처' || v.vendorType === '겸용'));
    if (editing && !list.some((v) => v.vendorId === editing.vendorId)) {
      const cur = vendors.find((v) => v.vendorId === editing.vendorId);
      if (cur) list.push(cur);
    }
    return list.sort((a, b) => a.vendorName.localeCompare(b.vendorName, 'ko'));
  }, [vendors, editing]);

  const filterVendors = useMemo(
    () => [...vendors].sort((a, b) => a.vendorName.localeCompare(b.vendorName, 'ko')),
    [vendors],
  );

  // 검색되는 드롭다운용 — 이름 · 코드로 찾는다
  const filterVendorOpts = useMemo(
    () => filterVendors.map((v) => ({ value: String(v.vendorId), label: v.vendorName, search: [v.vendorName, v.vendorCode] })),
    [filterVendors],
  );
  const formVendorOpts = useMemo(
    () => vendorOptions.map((v) => ({
      value: String(v.vendorId),
      label: `${v.vendorName} (${v.vendorCode})${v.useYn !== 'Y' ? ' · 미사용' : ''}`,
      search: [v.vendorName, v.vendorCode],
    })),
    [vendorOptions],
  );

  const handleSearch = () => {
    setVendorId(vendorSel);
    setUseYn(useYnSel);
    setKeyword(keywordSel.trim());
  };

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const openViewer = useCallback((product, index) => {
    setViewer({
      images: (product.images ?? []).map(savedToView),
      index,
      title: `${product.productName} · ${product.partNo}`,
    });
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setSlots(Array(MAX_IMAGES).fill(null));
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = useCallback((row) => {
    if (!permission.canUpdate) return;
    setEditing(row);
    const next = { ...EMPTY_FORM };
    Object.keys(EMPTY_FORM).forEach((k) => { next[k] = row[k] ?? EMPTY_FORM[k]; });
    next.vendorId = String(row.vendorId);
    setForm(next);
    const s = Array(MAX_IMAGES).fill(null);
    (row.images ?? []).forEach((img) => { if (img.slot >= 1 && img.slot <= MAX_IMAGES) s[img.slot - 1] = { type: 'saved', image: img }; });
    setSlots(s);
    setFormError('');
    setFormOpen(true);
  }, [permission.canUpdate]);

  // 다른 화면에서 ?focus=품번(&item=surface|core|case)로 넘어오면 — 그 제품까지 스크롤 → 더블클릭 → 수정 팝업 → 경도 하한 칸.
  // 사람이 하듯 가짜 커서로 보여 준다(LOT 이력 > 경도 검사 '제품 기준정보' 링크). 한 번만 하고 주소의 focus는 지운다.
  const [searchParams, setSearchParams] = useSearchParams();
  const focusRef = useRef(searchParams.get('focus') ? { partNo: searchParams.get('focus'), item: searchParams.get('item') } : null);
  const aliveRef = useRef(true);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; }; }, []); // 개발 모드(StrictMode)의 두 번 실행에도 맞게
  useEffect(() => {
    const f = focusRef.current;
    if (!f || loading) return;
    focusRef.current = null;
    setSearchParams({}, { replace: true });
    const row = rows.find((r) => r.partNo === f.partNo && r.useYn !== 'N') ?? rows.find((r) => r.partNo === f.partNo);
    if (!row) { showToast(`품번 ${f.partNo} 제품이 기준정보에 없습니다.`, 'error'); return; }
    (async () => {
      await wait(350);
      const rowEl = document.querySelector(`.prd-table-wrap .stbl-row[data-key="${row.productId}"]`);
      if (!rowEl || !aliveRef.current) { openEdit(row); return; }
      rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await wait(600);
      const g = createGhostCursor();
      const cells = rowEl.querySelectorAll('.stbl-cell:not(.stbl-check-cell)');
      const hardCell = cells[columns.findIndex((c) => c.key === 'hardness')] ?? rowEl;
      rowEl.classList.add('ghost-target');
      await g.clickOn(hardCell, { clicks: 2, ax: 0.35 });
      if (!aliveRef.current) { g.done(); return; }
      openEdit(row);
      await wait(380);
      const focusKey = f.item === 'core' ? 'coreHardMin' : f.item === 'case' ? 'caseDepthMin' : 'surfaceHardMin';
      const input = document.querySelector(`.prd-modal [data-hard="${focusKey}"]`);
      if (input && aliveRef.current) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        await wait(300);
        await g.clickOn(input, { ax: 0.5 });
        input.focus();
        input.select?.();
      }
      g.done();
      setTimeout(() => rowEl.classList.remove('ghost-target'), 1200);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, rows]);

  const closeForm = () => {
    revokeSlots(slots);
    setFormOpen(false);
  };

  // 파일 여러 장을 startIndex 칸부터 빈 칸에 차례로 채운다(첫 칸은 비어 있지 않아도 교체)
  const addFiles = async (fileList, startIndex = 0) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;
    const rejected = files.filter((f) => !isAllowedImage(f) || f.size > MAX_IMAGE_BYTES);
    if (rejected.length) {
      showToast('jpg·png·webp·gif, 장당 10MB 이하만 올릴 수 있습니다.', 'error');
    }
    const ok = files.filter((f) => isAllowedImage(f) && f.size <= MAX_IMAGE_BYTES);
    if (ok.length === 0) return;

    const prepared = await Promise.all(ok.map(async (file) => ({
      type: 'new', file, preview: URL.createObjectURL(file), thumb: await makeThumbnail(file),
    })));

    setSlots((prev) => {
      const next = [...prev];
      let i = startIndex;
      for (const item of prepared) {
        // 시작 칸은 교체, 그 다음부터는 빈 칸만 찾아 들어간다
        if (i !== startIndex) {
          while (i < MAX_IMAGES && next[i]) i += 1;
        }
        if (i >= MAX_IMAGES) {
          URL.revokeObjectURL(item.preview);
          continue;
        }
        if (next[i]?.type === 'new') URL.revokeObjectURL(next[i].preview);
        next[i] = item;
        i += 1;
      }
      return next;
    });
  };

  const pickFiles = (slotIndex) => {
    pickTargetRef.current = slotIndex;
    fileInputRef.current?.click();
  };

  const removeSlot = (i) => {
    setSlots((prev) => {
      const next = [...prev];
      if (next[i]?.type === 'new') URL.revokeObjectURL(next[i].preview);
      next[i] = null;
      return next;
    });
  };

  const makeMain = (i) => {
    setSlots((prev) => {
      const next = [...prev];
      [next[0], next[i]] = [next[i], next[0]];
      return next;
    });
  };

  const slotView = (s) => (s.type === 'saved'
    ? savedToView(s.image)
    : { src: s.preview, thumbSrc: s.preview, name: s.file.name });

  const openSlotViewer = (i) => {
    const filled = slots.map((s, idx) => (s ? { s, idx } : null)).filter(Boolean);
    setViewer({
      images: filled.map(({ s }) => slotView(s)),
      index: filled.findIndex((f) => f.idx === i),
      title: form.productName || '제품 이미지',
    });
  };

  const handlePaste = (e) => {
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;
    e.preventDefault();
    const firstEmpty = slots.findIndex((s) => !s);
    if (firstEmpty === -1) {
      showToast('이미지 칸이 가득 찼습니다. 하나를 지운 뒤 붙여넣어 주세요.', 'error');
      return;
    }
    // 붙여넣은 이미지는 이름이 image.png라 구분이 안 돼서 시각을 붙인다
    const named = files.map((f, n) => new File([f], `붙여넣기_${Date.now()}_${n + 1}.png`, { type: f.type }));
    addFiles(named, firstEmpty);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.vendorId) { setFormError('거래처를 선택하세요.'); return; }
    if (!form.partNo.trim()) { setFormError('품번을 입력하세요.'); return; }
    if (!form.productName.trim()) { setFormError('품명을 입력하세요.'); return; }
    for (const [lo, hi, label] of [['surfaceHardMin', 'surfaceHardMax', '표면경도'], ['coreHardMin', 'coreHardMax', '심부경도'], ['caseDepthMin', 'caseDepthMax', '침탄깊이']]) {
      if (form[lo] !== '' && form[hi] !== '' && Number(form[lo]) > Number(form[hi])) {
        setFormError(`${label} 하한이 상한보다 큽니다.`);
        return;
      }
    }

    const payload = { ...form, vendorId: Number(form.vendorId) };
    NUMBER_FIELDS.forEach((k) => { payload[k] = num(form[k]); });

    setSaving(true);
    let productId;
    try {
      const res = editing
        ? await updateProduct(editing.productId, payload)
        : await createProduct({ ...payload, regUserName: user?.userName ?? '' });
      productId = res.data.productId;
    } catch (err) {
      setFormError(err.response?.data?.message ?? '저장에 실패했습니다.');
      setSaving(false);
      return;
    }

    // 이미지: ① 뺀 것 삭제 → ② 남긴 것 칸 재배치 → ③ 새 파일 업로드
    let failed = 0;
    try {
      const original = editing?.images ?? [];
      const kept = new Map();
      slots.forEach((s, i) => { if (s?.type === 'saved') kept.set(s.image.imageId, i + 1); });
      for (const img of original) {
        if (!kept.has(img.imageId)) await deleteImage(productId, img.imageId);
      }
      const order = [...kept].map(([imageId, slot]) => ({ imageId, slot }));
      if (order.some((o) => original.find((x) => x.imageId === o.imageId)?.slot !== o.slot)) {
        await reorderImages(productId, order);
      }
      for (let i = 0; i < MAX_IMAGES; i += 1) {
        const s = slots[i];
        if (s?.type !== 'new') continue;
        try {
          await uploadImage(productId, i + 1, s.file, s.thumb);
        } catch {
          failed += 1;
        }
      }
    } catch {
      failed += 1;
    }

    setSaving(false);
    revokeSlots(slots);
    setFormOpen(false);
    fetchRows();
    if (failed) {
      showToast(`제품은 저장됐지만 이미지 ${failed}건을 처리하지 못했습니다. 다시 시도해주세요.`, 'error');
    } else {
      showToast(editing ? '수정되었습니다.' : '등록되었습니다.');
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedKeys.size === 0) {
      showToast('삭제할 제품을 선택해주세요.', 'error');
      return;
    }
    if (!window.confirm(`선택한 ${selectedKeys.size}건과 등록된 이미지를 삭제하시겠습니까?\n단종된 제품이라면 삭제 대신 사용여부를 '미사용'으로 바꾸는 것을 권장합니다.`)) return;
    try {
      await deleteProducts(Array.from(selectedKeys));
      showToast('삭제되었습니다.');
      setSelectedKeys(new Set());
      fetchRows();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const handleExportExcel = () => {
    const sheetData = rows.map((r) => ({
      제품코드: r.productCode, 거래처코드: r.vendorCode, 거래처명: r.vendorName, 품번: r.partNo, 품명: r.productName,
      재질: r.material, 규격: r.spec, '장입량(kg)': r.chargeWeightKg ?? '', '중량(g)': r.unitWeightG ?? '',
      단가: r.unitPrice ?? '', 단가기준: r.priceUnit === 'EA' ? '개당' : 'kg당',
      표면경도: fmtHardness(r.surfaceHardMin, r.surfaceHardMax, r.surfaceHardUnit),
      심부경도: fmtHardness(r.coreHardMin, r.coreHardMax, r.coreHardUnit),
      침탄깊이: fmtHardness(r.caseDepthMin, r.caseDepthMax, 'mm'),
      이미지수: r.images?.length ?? 0, 사용여부: r.useYn === 'Y' ? '사용' : '미사용',
      등록일: (r.regDt || '').slice(0, 10), 비고: r.remark,
    }));
    const ws = XLSX.utils.json_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '제품');
    XLSX.writeFile(wb, `제품목록_${todayStr()}.xlsx`);
  };

  const columns = useMemo(() => [
    { key: 'no', title: 'No', width: 44, align: 'center', render: (r, idx) => idx + 1 },
    { key: 'image', title: '이미지', width: 76, align: 'center', render: (r) => <ThumbCell product={r} onOpen={openViewer} /> },
    { key: 'productCode', title: '제품코드', width: 76, align: 'center', sortValue: (r) => r.productCode, render: (r) => <span className="prd-code">{r.productCode}</span> },
    { key: 'vendorName', title: '거래처', width: 104, sortValue: (r) => r.vendorName, render: (r) => <MetaText value={r.vendorName} /> },
    { key: 'partNo', title: '품번', width: 116, sortValue: (r) => r.partNo, render: (r) => <span className="prd-part" title={r.partNo}>{r.partNo}</span> },
    { key: 'productName', title: '품명', width: 136, sortValue: (r) => r.productName, render: (r) => <span className="prd-name" title={r.productName}>{r.productName}</span> },
    { key: 'material', title: '재질', width: 90, sortValue: (r) => r.material, render: (r) => <MetaText value={r.material} /> },
    { key: 'spec', title: '규격', width: 132, render: (r) => <MetaText value={r.spec} /> },
    // 표면/심부 경도 · 침탄깊이를 한 칸에 세 줄로 — 칸 3개로 나누면 표가 화면보다 넓어져 재질·규격이 잘린다
    { key: 'hardness', title: '검사 기준', width: 160, render: (r) => <HardnessCell product={r} /> },
    { key: 'unitPrice', title: '단가', width: 92, align: 'right', sortValue: (r) => r.unitPrice, render: (r) => (r.unitPrice == null ? <span className="prd-empty">-</span> : (
      // 숫자끼리 오른쪽 끝이 맞도록 단위는 작은 옅은 글씨로 뒤에
      <span className="prd-price">{fmtNum(r.unitPrice)}<small>원/{r.priceUnit === 'EA' ? '개' : 'kg'}</small></span>
    )) },
    {
      key: 'useYn', title: '사용', width: 60, align: 'center', sortValue: (r) => r.useYn,
      render: (r) => (
        <span className={r.useYn === 'Y' ? 'prd-use-on' : 'prd-badge-off'}>
          {r.useYn === 'Y' ? '사용' : '미사용'}
        </span>
      ),
    },
    { key: 'regDt', title: '등록일', width: 90, align: 'center', sortValue: (r) => r.regDt, render: (r) => <span className="prd-num">{(r.regDt || '').slice(0, 10)}</span> },
  ], [openViewer]);

  const count = chargeCount(form.chargeWeightKg, form.unitWeightG);

  return (
    <div className="mes-page bl-page prd-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">제품관리</h2>
        <div className="bl-count">
          <span><b>{rows.length}</b>건</span>
        </div>
      </header>

      <div className="bl-bar">
        <ComboSelect
          className="prd-vendor-filter"
          inputClassName="mes-field-inline"
          ariaLabel="거래처"
          allLabel="전체 거래처"
          placeholder="거래처 검색"
          value={vendorSel}
          onChange={setVendorSel}
          options={filterVendorOpts}
        />
        <select className="mes-field-inline" value={useYnSel} onChange={(e) => setUseYnSel(e.target.value)} aria-label="사용여부">
          <option value="">전체 (사용/미사용)</option>
          <option value="Y">사용</option>
          <option value="N">미사용</option>
        </select>
        <input
          className="mes-field-inline bl-search"
          placeholder="품번·품명·제품코드"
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
            제품 등록
          </button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="prd-table-wrap">
          <SimpleTable
            data={rows}
            columns={columns}
            rowKey={(r) => r.productId}
            onRowDoubleClick={openEdit}
            selectable={permission.canDelete}
            selectedKeys={selectedKeys}
            onSelectionChange={setSelectedKeys}
            chunk={300}
            emptyText={loading ? '' : '등록된 제품이 없습니다.'}
          />
        </div>
        <LoadingOverlay show={loading} />
      </div>

      {formOpen && (
        <Modal title={editing ? `제품 수정 — ${editing.productCode}` : '제품 등록'} onClose={closeForm} large className="prd-modal">
          <form onSubmit={handleSubmit} onPaste={handlePaste} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="prd-vendor">거래처<em>*</em></label></th>
                  <td>
                    <ComboSelect
                      id="prd-vendor"
                      value={form.vendorId}
                      onChange={(v) => setField('vendorId', v)}
                      options={formVendorOpts}
                      placeholder="거래처 검색 · 선택"
                    />
                  </td>
                  <th><label htmlFor="prd-code">제품코드</label></th>
                  <td>
                    <input
                      id="prd-code"
                      value={form.productCode}
                      onChange={(e) => setField('productCode', e.target.value.toUpperCase())}
                      placeholder={editing ? '' : '비우면 자동 채번 (P0001)'}
                      disabled={!!editing}
                      maxLength={20}
                    />
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="prd-part">품번<em>*</em></label></th>
                  <td><input id="prd-part" value={form.partNo} onChange={(e) => setField('partNo', e.target.value)} maxLength={50} autoFocus={!editing} /></td>
                  <th><label htmlFor="prd-name">품명<em>*</em></label></th>
                  <td><input id="prd-name" value={form.productName} onChange={(e) => setField('productName', e.target.value)} maxLength={100} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="prd-material">재질</label></th>
                  <td><input id="prd-material" value={form.material} onChange={(e) => setField('material', e.target.value.toUpperCase())} placeholder="예) SCM415" maxLength={50} /></td>
                  <th><label htmlFor="prd-spec">규격</label></th>
                  <td><input id="prd-spec" value={form.spec} onChange={(e) => setField('spec', e.target.value)} placeholder="예) Ø32 × 120" maxLength={100} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="prd-charge">1회 장입량</label></th>
                  <td>
                    <div className="fs-unit">
                      <input id="prd-charge" type="number" min="0" step="any" inputMode="decimal" value={form.chargeWeightKg} onChange={(e) => setField('chargeWeightKg', e.target.value)} />
                      <span>kg</span>
                    </div>
                  </td>
                  <th><label htmlFor="prd-weight">개당 중량</label></th>
                  <td>
                    <div className="fs-unit">
                      <input id="prd-weight" type="number" min="0" step="any" inputMode="decimal" value={form.unitWeightG} onChange={(e) => setField('unitWeightG', e.target.value)} />
                      <span>g</span>
                    </div>
                  </td>
                </tr>
                <tr>
                  <th>1회 장입 수량</th>
                  <td className="fs-ro" aria-live="polite">
                    {count != null ? <b>{count.toLocaleString()} 개</b> : <span className="fs-faint">장입량 · 중량을 넣으면 계산</span>}
                  </td>
                  <th><label htmlFor="prd-price">단가</label></th>
                  <td>
                    <div className="prd-price-row">
                      <div className="fs-unit">
                        <input id="prd-price" type="number" min="0" step="any" inputMode="decimal" value={form.unitPrice} onChange={(e) => setField('unitPrice', e.target.value)} />
                        <span>원</span>
                      </div>
                      <select value={form.priceUnit} onChange={(e) => setField('priceUnit', e.target.value)} aria-label="단가 기준">
                        <option value="KG">kg당</option>
                        <option value="EA">개당</option>
                      </select>
                    </div>
                  </td>
                </tr>
                <tr>
                  {[
                    ['표면경도 (소입)', 'surfaceHardMin', 'surfaceHardMax', 'surfaceHardUnit'],
                    ['심부경도', 'coreHardMin', 'coreHardMax', 'coreHardUnit'],
                  ].map(([label, lo, hi, unit]) => (
                    <HardnessInputs key={lo} label={label} lo={lo} hi={hi} unit={unit} form={form} setField={setField} />
                  ))}
                </tr>
                <tr>
                  <HardnessInputs label="침탄깊이" lo="caseDepthMin" hi="caseDepthMax" fixedUnit="mm" form={form} setField={setField} />
                  <th><label htmlFor="prd-use">사용여부</label></th>
                  <td>
                    <select id="prd-use" value={form.useYn} onChange={(e) => setField('useYn', e.target.value)}>
                      <option value="Y">사용</option>
                      <option value="N">미사용</option>
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="prd-remark">비고</label></th>
                  <td colSpan={3}><input id="prd-remark" value={form.remark} onChange={(e) => setField('remark', e.target.value)} maxLength={300} /></td>
                </tr>
                <tr>
                  <th>제품 사진</th>
                  <td
                    colSpan={3}
                    className={`prd-photos${dragOverSlot === 'area' ? ' is-dragover' : ''}`}
                    onDragOver={(e) => { e.preventDefault(); if (dragOverSlot == null) setDragOverSlot('area'); }}
                    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOverSlot(null); }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverSlot(null);
                      const firstEmpty = slots.findIndex((x) => !x);
                      if (firstEmpty === -1) { showToast('사진은 5장까지입니다. 하나를 지운 뒤 넣어 주세요.', 'error'); return; }
                      addFiles(e.dataTransfer.files, firstEmpty);
                    }}
                  >
                    <div className="prd-photo-row">
                      {slots.map((s, i) => (s ? (
                        <figure
                          key={i}
                          className={`prd-photo${dragOverSlot === i ? ' is-dragover' : ''}`}
                          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOverSlot(i); }}
                          onDragLeave={() => setDragOverSlot((d) => (d === i ? 'area' : d))}
                          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDragOverSlot(null); addFiles(e.dataTransfer.files, i); }}
                        >
                          <button type="button" className="prd-photo-img" onClick={() => openSlotViewer(i)} title="크게 보기" aria-label={`${i + 1}번 사진 크게 보기`}>
                            <img src={s.type === 'saved' ? imageUrl(s.image.imageId, { thumb: true }) : s.preview} alt="" />
                          </button>
                          <figcaption>
                            {i === 0
                              ? <b>대표</b>
                              : <button type="button" className="fs-link" onClick={() => makeMain(i)} title="대표 사진으로">대표로</button>}
                            <button type="button" className="fs-link" onClick={() => pickFiles(i)} title="다른 사진으로 바꾸기">바꾸기</button>
                            <button type="button" className="fs-link prd-photo-del" onClick={() => removeSlot(i)}>삭제</button>
                          </figcaption>
                          {s.type === 'new' && <span className="prd-photo-new">새 사진</span>}
                        </figure>
                      ) : null))}
                      {slots.some((s) => !s) && (
                        <button type="button" className="fs-link is-accent prd-photo-add" onClick={() => pickFiles(slots.findIndex((s) => !s))}>
                          사진 추가 <small>{slots.filter(Boolean).length}/{MAX_IMAGES}</small>
                        </button>
                      )}
                    </div>
                    <span className="fs-hint">최대 {MAX_IMAGES}장 · 첫 사진이 대표 · 끌어다 놓기나 Ctrl+V 붙여넣기도 됩니다</span>
                  </td>
                </tr>
              </tbody>
            </table>
            <input
              ref={fileInputRef}
              type="file"
              accept={IMAGE_ACCEPT}
              multiple
              hidden
              onChange={(e) => { addFiles(e.target.files, pickTargetRef.current); e.target.value = ''; }}
            />

            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              <span className="fs-foot-note">표면경도 · 심부경도 · 침탄깊이 기준은 경도관리에서 규격을 등록할 때 불러올 수 있습니다.</span>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={closeForm}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      {viewer && (
        <ImageViewer images={viewer.images} startIndex={viewer.index} title={viewer.title} onClose={() => setViewer(null)} />
      )}

      <Toast toast={toast} />
    </div>
  );
}
