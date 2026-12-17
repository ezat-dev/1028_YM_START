import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconHistory } from '@tabler/icons-react';
import DataTable from '../../components/ui/DataTable';
import ComboSelect from '../../components/ui/ComboSelect';
import LoadingOverlay from '../../components/ui/LoadingOverlay';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { useAuth } from '../../context/AuthContext';
import { getList as getVendorList } from '../../api/base/vendorApi';
import { getList as getProductList } from '../../api/base/productApi';
import { getList as getEquipmentList } from '../../api/base/equipmentApi';
import { FURNACE_ZONES, zonesOf } from '../../constants/furnaceZones';
import { getList, createPattern, updatePattern, deletePatterns, getHistory, bulkSavePatterns } from '../../api/base/patternApi';
import { downloadPatternExcel, parsePatternExcel } from './patternExcel';
import '../../styles/formSheet.css';
import '../../styles/baseList.css';
import './PatternPage.css';

const SPEED_UNITS = ['Hz', 'mm/min', 'm/h'];
const ZONES = [1, 2, 3, 4, 5];
// 엑셀 업로드 미리보기 — 거래처 → 제품 → 패턴 순서
const UPLOAD_KINDS = [['vendor', '거래처'], ['product', '제품'], ['pattern', '패턴']];
const UPLOAD_KIND_LABEL = Object.fromEntries(UPLOAD_KINDS);

const EMPTY_FORM = {
  equipCode: '', vendorId: '', productId: '', patternCode: '', patternName: '', chargeWeightKg: '', speedUnit: 'Hz', useYn: 'Y',
  q1Zone: '', q2Zone: '', q3Zone: '', q4Zone: '', q5Zone: '', quenchSpeed: '', cp: '',
  t1Zone: '', t2Zone: '', t3Zone: '', t4Zone: '', t5Zone: '', temperSpeed: '',
  remark: '',
};

const NUMBER_FIELDS = [
  'chargeWeightKg', 'q1Zone', 'q2Zone', 'q3Zone', 'q4Zone', 'q5Zone', 'quenchSpeed', 'cp',
  't1Zone', 't2Zone', 't3Zone', 't4Zone', 't5Zone', 'temperSpeed',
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

// 860.0 → 860, 860.5 → 860.5
function fmtNum(v, digits = 1) {
  if (v === null || v === undefined || v === '') return '';
  return Number(v).toLocaleString(undefined, { maximumFractionDigits: digits });
}

function fmtHardness(min, max, unit) {
  if (min == null && max == null) return '';
  if (min != null && max != null) return `${fmtNum(min)}~${fmtNum(max)} ${unit}`;
  return min != null ? `${fmtNum(min)} ${unit} 이상` : `${fmtNum(max)} ${unit} 이하`;
}

// Tabulator formatter는 문자열을 innerHTML로 넣으므로 사용자 입력은 반드시 이스케이프
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const EMPTY_CELL = '<span class="pat-null">-</span>';

const fmtTemp = (cell) => {
  const v = cell.getValue();
  return v == null ? EMPTY_CELL : fmtNum(v);
};

// 속도 단위 — 가장 많이 쓰는 단위는 칸 머리에 한 번만 쓰고, 그와 다른 줄에만 칸 안에 단위를 붙인다
let commonSpeedUnit = 'Hz';
const fmtSpeed = (cell) => {
  const v = cell.getValue();
  if (v == null) return EMPTY_CELL;
  const u = cell.getRow().getData().speedUnit;
  return `${fmtNum(v, 2)}${u && u !== commonSpeedUnit ? `<span class="pat-unit">${esc(u)}</span>` : ''}`;
};

// 같은 시각·같은 사람·같은 동작으로 남은 줄들을 "한 번의 변경"으로 묶는다 (서버는 최신 순으로 준다)
function groupHistory(rows) {
  const groups = [];
  rows.forEach((h) => {
    const last = groups[groups.length - 1];
    if (last && last.regDt === h.regDt && last.userName === h.userName && last.action === h.action) {
      last.items.push(h);
    } else {
      groups.push({ regDt: h.regDt, userName: h.userName, action: h.action, items: [h] });
    }
  });
  groups.forEach((g) => g.items.reverse()); // 한 번의 변경 안에서는 화면 항목 순서대로
  return groups;
}

export default function PatternPage() {
  const [rows, setRows] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [products, setProducts] = useState([]);
  const [equipments, setEquipments] = useState([]);

  const [vendorSel, setVendorSel] = useState('');
  const [useYnSel, setUseYnSel] = useState('');
  const [keywordSel, setKeywordSel] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [useYn, setUseYn] = useState('');
  const [keyword, setKeyword] = useState('');
  // 호기 — 처음에는 1호기만 불러온다(패턴이 호기마다 수천~만 건이라 전체를 한 번에 받으면 느리다). '' 전체, '-' 공통, 그 외 호기 코드
  const [equipSel, setEquipSel] = useState('MBF1');
  const [equipF, setEquipF] = useState('MBF1');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null); // 엑셀 만들기 · 검사처럼 오래 걸리는 일 — { text, sub }

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState('form');
  const [history, setHistory] = useState(null);

  const tableRef = useRef(null);
  const [tableWidth, setTableWidth] = useState(0);
  const wrapObRef = useRef(null);
  const tableWrapRef = useCallback((el) => {
    wrapObRef.current?.disconnect();
    wrapObRef.current = null;
    if (!el) return;
    // 폭은 CSS 픽셀(offsetWidth)로 — 큰 모니터에서 html에 zoom이 걸리면 getBoundingClientRect는 배율이 곱해진 값을 줘서
    // 칸 폭 합이 실제보다 커지고 오른쪽 끝(속도 · 수정일)이 잘렸다(2026-12-01)
    const measure = () => { const w = Math.floor(el.offsetWidth); if (w) setTableWidth(w); };
    measure();
    wrapObRef.current = new ResizeObserver(measure); // 사이드바 접기 · 창 크기
    wrapObRef.current.observe(el);
  }, []);
  const openEditRef = useRef(null);
  const equipNameRef = useRef((c) => c);

  const { toast, showToast } = useToast();
  const { user } = useAuth();
  const permission = usePermission('/base/pattern');
  // 엑셀로 거래처 · 제품도 등록 · 수정하므로 그 화면 권한도 본다
  const vendorPerm = usePermission('/base/vendor');
  const productPerm = usePermission('/base/product');

  // 빠르게 조건을 바꿀 때 먼저 보낸 요청의 답이 나중에 와서 덮어쓰지 않게 마지막 요청만 반영
  const seqRef = useRef(0);
  const fetchRows = useCallback(() => {
    const seq = ++seqRef.current;
    setLoading(true);
    getList(vendorId, null, useYn, keyword, equipF)
      .then((res) => { if (seq === seqRef.current) setRows(res.data ?? []); })
      .catch(() => { if (seq === seqRef.current) showToast('목록을 불러오지 못했습니다.', 'error'); })
      .finally(() => { if (seq === seqRef.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId, useYn, keyword, equipF]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  // [조회]를 안 눌러도 — 고르면 바로, 글자는 치다가 잠깐(0.3초) 멈추면 조회
  useEffect(() => { setVendorId(vendorSel); }, [vendorSel]);
  useEffect(() => { setEquipF(equipSel); }, [equipSel]);
  useEffect(() => {
    const t = setTimeout(() => setKeyword(keywordSel.trim()), 300);
    return () => clearTimeout(t);
  }, [keywordSel]);

  useEffect(() => {
    getVendorList().then((res) => setVendors(res.data ?? [])).catch(() => {});
    getProductList().then((res) => setProducts(res.data ?? [])).catch(() => {});
    getEquipmentList('', 'Y', '').then((res) => setEquipments(res.data ?? [])).catch(() => {});
  }, []);

  const sortedVendors = useMemo(
    () => [...vendors].sort((a, b) => a.vendorName.localeCompare(b.vendorName, 'ko')),
    [vendors],
  );

  // 등록 화면: 제품이 있는 거래처만, 고른 거래처의 사용 중인 제품만 (수정 중이면 지금 연결된 것도 포함)
  const formVendors = useMemo(() => {
    const ids = new Set(products.map((p) => p.vendorId));
    return sortedVendors.filter((v) => ids.has(v.vendorId));
  }, [sortedVendors, products]);

  const formProducts = useMemo(() => {
    const keepId = editing?.productId;
    return products
      .filter((p) => String(p.vendorId) === String(form.vendorId) && (p.useYn === 'Y' || p.productId === keepId))
      .sort((a, b) => a.partNo.localeCompare(b.partNo, 'ko'));
  }, [products, form.vendorId, editing]);

  // 설비 — 존 수를 아는 연속로(1~6호기)만. 설비관리에 없으면 호기 코드로 채운다
  const formEquips = useMemo(() => {
    const listed = equipments.filter((e) => FURNACE_ZONES[e.equipCode]);
    if (listed.length) return listed.map((e) => ({ code: e.equipCode, name: e.equipName }));
    return Object.keys(FURNACE_ZONES).map((code) => ({ code, name: `${code.replace(/\D/g, '')}호기` }));
  }, [equipments]);
  const equipName = useMemo(() => {
    const m = new Map(formEquips.map((e) => [e.code, e.name]));
    return (code) => (code ? (m.get(code) ?? code) : '공통');
  }, [formEquips]);
  // 호기는 서버에서 걸러 받는다(공통 패턴은 '공통'을 고를 때만)
  const viewRows = rows;

  // 검색되는 드롭다운용 — 거래처는 이름 · 코드, 제품은 품번 · 품명으로 찾는다
  const filterVendorOpts = useMemo(
    () => sortedVendors.map((v) => ({ value: String(v.vendorId), label: v.vendorName, search: [v.vendorName, v.vendorCode] })),
    [sortedVendors],
  );
  const formVendorOpts = useMemo(
    () => formVendors.map((v) => ({ value: String(v.vendorId), label: v.vendorName, search: [v.vendorName, v.vendorCode] })),
    [formVendors],
  );
  const formProductOpts = useMemo(
    () => formProducts.map((p) => ({
      value: String(p.productId),
      label: `${p.partNo} · ${p.productName}${p.useYn !== 'Y' ? ' (미사용)' : ''}`,
      search: [p.partNo, p.productName, p.productCode],
    })),
    [formProducts],
  );
  equipNameRef.current = equipName;
  // 고른 설비의 존 수 — 설비를 안 고르면 5존 모두 입력
  const zoneCount = form.equipCode ? zonesOf(form.equipCode) : { quench: ZONES.length, temper: ZONES.length };

  const selectedProduct = useMemo(
    () => products.find((p) => String(p.productId) === String(form.productId)),
    [products, form.productId],
  );

  const handleSearch = () => {
    setVendorId(vendorSel);
    setUseYn(useYnSel);
    setKeyword(keywordSel.trim());
    setEquipF(equipSel);
  };

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const reloadMasters = () => {
    getVendorList().then((res) => setVendors(res.data ?? [])).catch(() => {});
    getProductList().then((res) => setProducts(res.data ?? [])).catch(() => {});
  };

  const openCreate = () => {
    reloadMasters();
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setTab('form');
    setHistory(null);
    setFormOpen(true);
  };

  const openEdit = (row) => {
    if (!permission.canUpdate) return;
    reloadMasters();
    setEditing(row);
    const next = { ...EMPTY_FORM };
    Object.keys(EMPTY_FORM).forEach((k) => { next[k] = row[k] ?? EMPTY_FORM[k]; });
    next.vendorId = String(row.vendorId);
    next.productId = String(row.productId);
    setForm(next);
    setFormError('');
    setTab('form');
    setHistory(null);
    setFormOpen(true);
    getHistory(row.patternId).then((res) => setHistory(res.data ?? [])).catch(() => setHistory([]));
  };
  // Tabulator 이벤트는 표를 만들 때 한 번만 붙으므로, 항상 최신 openEdit(권한 반영)을 부르도록 ref로 넘긴다
  openEditRef.current = openEdit;

  // 설비를 고르면 그 설비에 없는 존(막힌 칸)의 값을 비운다 — 저장하면 빈 값으로 남는다
  const handleEquipChange = (code) => {
    const zc = code ? zonesOf(code) : null;
    setForm((f) => {
      const next = { ...f, equipCode: code };
      if (zc) {
        ZONES.forEach((z) => {
          if (z > zc.quench) next[`q${z}Zone`] = '';
          if (z > zc.temper) next[`t${z}Zone`] = '';
        });
      }
      return next;
    });
  };

  const handleVendorChange = (value) => {
    setForm((f) => ({ ...f, vendorId: value, productId: '' }));
  };

  // 제품을 고르면 장입량이 비어 있을 때 제품의 장입량을 기본값으로 채운다
  const handleProductChange = (value) => {
    const p = products.find((x) => String(x.productId) === value);
    setForm((f) => ({
      ...f,
      productId: value,
      chargeWeightKg: f.chargeWeightKg === '' && p?.chargeWeightKg != null ? String(p.chargeWeightKg) : f.chargeWeightKg,
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.productId) { setFormError('제품을 선택하세요.'); return; }

    const payload = { ...form, productId: Number(form.productId) };
    delete payload.vendorId;
    NUMBER_FIELDS.forEach((k) => { payload[k] = num(form[k]); });

    setSaving(true);
    try {
      if (editing) {
        await updatePattern(editing.patternId, { ...payload, updUserName: user?.userName ?? '' });
        showToast('수정되었습니다.');
      } else {
        const res = await createPattern({ ...payload, regUserName: user?.userName ?? '' });
        showToast(`등록되었습니다. (${res.data?.patternCode ?? ''})`);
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
    const selected = tableRef.current?.getSelectedData() ?? [];
    if (selected.length === 0) {
      showToast('삭제할 패턴을 선택해주세요.', 'error');
      return;
    }
    if (!window.confirm(`선택한 패턴 ${selected.length}건을 삭제하시겠습니까?\n변경 이력은 지워지지 않고 남습니다.`)) return;
    try {
      await deletePatterns(selected.map((r) => r.patternId), user?.userName);
      showToast('삭제되었습니다.');
      fetchRows();
    } catch (err) {
      showToast(err.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  // 화면이 그릴 틈을 줘서, 막히는 일(엑셀 만들기 · 검사)을 시작하기 전에 "하는 중" 표시가 먼저 나오게
  const letPaint = (ms = 450) => new Promise((resolve) => { setTimeout(resolve, ms); });

  const handleExportExcel = async () => {
    setBusy({ text: '엑셀을 만드는 중…', sub: '패턴이 많으면 1분 넘게 걸릴 수 있습니다. 끝날 때까지 기다려 주세요.' });
    try {
      // 호기 필터와 상관없이 지금 조회 조건(거래처 · 검색어)의 패턴을 호기 시트로 나눠 담는다 — 화면에는 한 호기만 있으므로 전체를 새로 받는다
      const [pat, prod, vend] = await Promise.all([getList(vendorId, null, useYn, keyword, ''), getProductList(), getVendorList()]);
      const all = pat.data ?? [];
      if (all.length > 2000) await letPaint();
      await downloadPatternExcel({ rows: all, equips: formEquips, products: prod.data ?? products, vendors: vend.data ?? vendors, todayStr: todayStr() });
    } catch {
      showToast('엑셀을 만들지 못했습니다.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const fileRef = useRef(null);
  const [upload, setUpload] = useState(null); // { fileName, errors, changes, unchanged, sheets }
  const [uploadSaving, setUploadSaving] = useState(false);
  const handleUploadPick = () => fileRef.current?.click();
  const handleUploadFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy({ text: '엑셀을 검사하는 중…', sub: '지금 등록된 거래처 · 제품 · 패턴을 모두 불러와 비교합니다. 오래 걸릴 수 있습니다.' });
    try {
      // 검사는 늘 최신 기준으로 — 전체 패턴 · 제품 · 거래처를 새로 받아서
      const [pat, prod, vend] = await Promise.all([getList('', null, '', '', ''), getProductList(), getVendorList()]);
      if (file.size > 300 * 1024) await letPaint();
      const res = await parsePatternExcel(file, {
        patterns: pat.data ?? [], products: prod.data ?? [], vendors: vend.data ?? [], equips: formEquips,
        perm: { vendor: vendorPerm, product: productPerm, pattern: permission },
      });
      setUpload({ fileName: file.name, ...res });
    } catch {
      showToast('엑셀을 읽지 못했습니다.', 'error');
    } finally {
      setBusy(null);
    }
  };
  const handleUploadSave = async () => {
    if (!upload?.changes.length) return;
    setUploadSaving(true);
    try {
      const pick = (kind) => upload.changes.filter((c) => c.kind === kind).map((c) => c.payload);
      const res = await bulkSavePatterns({ vendors: pick('vendor'), products: pick('product'), patterns: pick('pattern') }, user?.userName ?? '');
      const d = res.data ?? {};
      const part = (label, c, u) => (c || u ? `${label} ${[c ? `새로 ${c}` : '', u ? `수정 ${u}` : ''].filter(Boolean).join(' · ')}` : '');
      showToast(`엑셀 반영 완료 — ${[part('거래처', d.vendorCreated, d.vendorUpdated), part('제품', d.productCreated, d.productUpdated), part('패턴', d.created, d.updated)].filter(Boolean).join(' / ')}`);
      if (d.vendorCreated || d.vendorUpdated || d.productCreated || d.productUpdated) reloadMasters();
      setUpload(null);
      fetchRows();
    } catch (err) {
      // 서버에서 막히면 아무것도 저장되지 않는다 — 어느 줄인지 담긴 메시지를 오류 목록으로
      const msg = err.response?.data?.message ?? '저장에 실패했습니다.';
      const m = msg.match(/^\[(.+?)\] (\d+)행: (.*)$/);
      setUpload((u) => ({ ...u, changes: [], errors: [{ sheet: m ? m[1] : '-', cell: m ? `${m[2]}행` : '-', row: m ? Number(m[2]) : 0, field: '저장', problem: m ? m[3] : msg, fix: '이 줄을 고친 뒤 다시 올려 주세요. (아무것도 저장되지 않았습니다)' }] }));
    } finally {
      setUploadSaving(false);
    }
  };

  // 좌우 스크롤 없이 화면 폭에 맞춤 — 칸마다 최소 폭(MIN_W)은 지키고, 남는 폭은 알맞은 폭(IDEAL)에 모자란 만큼 비율로 나눠 준다.
  // 마지막 칸만 폭을 안 정해서 Tabulator가 나머지(세로 스크롤바 유무 차이 포함)를 채우게 한다.
  // 최소 폭 합보다도 좁으면 수정일, 그래도 좁으면 No 칸을 뺀다.
  const MIN_W = { check: 36, no: 40, code: 76, equip: 48, vendor: 72, part: 90, name: 90, charge: 66, zone: 30, speed: 62, cp: 50, upd: 86 };
  const IDEAL = { code: 116, equip: 64, vendor: 112, part: 120, name: 220, charge: 84, zone: 54, speed: 80, cp: 64, upd: 96 };
  const COUNT = { code: 1, equip: 1, vendor: 1, part: 1, name: 1, charge: 1, zone: ZONES.length * 2, speed: 2, cp: 1, upd: 1 };
  const avail = tableWidth ? tableWidth - 20 - (permission.canDelete ? MIN_W.check : 0) : 0; // 20 = 세로 스크롤바 + 테두리
  const sumOf = (o, keys) => keys.reduce((n, k) => n + o[k] * COUNT[k], 0);
  const growKeys = Object.keys(IDEAL);
  const showUpd = !avail || avail >= MIN_W.no + sumOf(MIN_W, growKeys);
  const showNo = !avail || avail >= MIN_W.no + sumOf(MIN_W, growKeys) - MIN_W.upd;
  const colW = {};
  const shownKeys = growKeys.filter((k) => k !== 'upd' || showUpd);
  // 최소 폭으로라도 다 들어가면 좌우 스크롤을 아예 막는다 — 윈도우 배율(125% · 150%)에서는 칸 폭 합이
  // 소수점(0.3px 등)만큼 넘쳐 스크롤바가 생기므로. 이보다 좁은 화면에서만 스크롤을 허용한다.
  const fitsAll = !avail || avail >= (showNo ? MIN_W.no : 0) + sumOf(MIN_W, shownKeys);
  if (avail) {
    const keys = shownKeys;
    const free = Math.max(0, avail - (showNo ? MIN_W.no : 0) - sumOf(MIN_W, keys));
    const want = keys.reduce((n, k) => n + (IDEAL[k] - MIN_W[k]) * COUNT[k], 0);
    const over = Math.max(0, free - want);
    const idealSum = sumOf(IDEAL, keys);
    keys.forEach((k) => {
      colW[k] = Math.floor(MIN_W[k] + (IDEAL[k] - MIN_W[k]) * Math.min(1, free / want) + (over * IDEAL[k]) / idealSum);
    });
  }
  const widthKey = JSON.stringify(colW);
  // 마지막 칸(last)은 width 없이 — 남는 1~20px을 받아 오른쪽 끝까지 맞는다
  const fit = (k, last = false) => ({ minWidth: MIN_W[k], ...(colW[k] && !last ? { width: colW[k] } : {}), ...(last || !colW[k] ? { widthGrow: IDEAL[k] } : {}) });

  // 목록에서 가장 많이 쓰는 속도 단위(칸 머리에 표시)
  const speedUnit = useMemo(() => {
    const n = new Map();
    rows.forEach((r) => { if (r.speedUnit) n.set(r.speedUnit, (n.get(r.speedUnit) ?? 0) + 1); });
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Hz';
  }, [rows]);
  commonSpeedUnit = speedUnit;

  const zoneCols = (prefix, groupClass, lastSpeed = false) => [
    ...ZONES.map((z, i) => ({
      title: `${z}존`, field: `${prefix}${z}Zone`, ...fit('zone'), hozAlign: 'center', headerSort: false,
      formatter: fmtTemp, cssClass: `pat-z ${groupClass}${i === 0 ? ' pat-sep' : ''}`,
    })),
    {
      title: `속도(${speedUnit})`, field: prefix === 'q' ? 'quenchSpeed' : 'temperSpeed', ...fit('speed', lastSpeed), hozAlign: 'center',
      headerSort: false, formatter: fmtSpeed, cssClass: `pat-z ${groupClass}`,
    },
  ];

  const columns = useMemo(() => {
    const cols = [];
    if (permission.canDelete) {
      cols.push({
        formatter: 'rowSelection', titleFormatter: 'rowSelection', hozAlign: 'center', headerHozAlign: 'center',
        headerSort: false, width: MIN_W.check, minWidth: MIN_W.check, cssClass: 'pat-check',
        cellClick: (e, cell) => cell.getRow().toggleSelect(),
      });
    }
    if (showNo) cols.push({ title: 'No', formatter: 'rownum', width: MIN_W.no, minWidth: MIN_W.no, hozAlign: 'center', headerSort: false });
    cols.push(
      {
        title: '패턴', field: 'patternCode', ...fit('code'),
        formatter: (cell) => {
          const d = cell.getRow().getData();
          return `<span class="pat-code">${esc(d.patternCode)}</span>${d.patternName ? `<span class="pat-sub" title="${esc(d.patternName)}">${esc(d.patternName)}</span>` : ''}`;
        },
      },
      {
        title: '호기', field: 'equipCode', ...fit('equip'), hozAlign: 'center',
        formatter: (c) => (c.getValue() ? `<span class="pat-text" title="${esc(equipNameRef.current(c.getValue()))}">${esc(equipNameRef.current(c.getValue()).replace(/^.*?(\d+호기)$/, '$1'))}</span>` : '<span class="pat-null">공통</span>'),
      },
      { title: '거래처', field: 'vendorName', ...fit('vendor'), formatter: (c) => `<span class="pat-text" title="${esc(c.getValue())}">${esc(c.getValue())}</span>` },
      { title: '품번', field: 'partNo', ...fit('part'), formatter: (c) => `<span class="pat-text" title="${esc(c.getValue())}">${esc(c.getValue())}</span>` },
      {
        title: '품명', field: 'productName', ...fit('name'),
        formatter: (c) => `<span class="pat-name" title="${esc(c.getValue())}">${esc(c.getValue())}</span>`,
      },
      {
        title: '장입량(kg)', field: 'chargeWeightKg', ...fit('charge'), hozAlign: 'center', headerHozAlign: 'center', cssClass: 'pat-charge',
        formatter: (c) => (c.getValue() == null ? EMPTY_CELL : `<span class="pat-num">${fmtNum(c.getValue(), 2)}</span>`),
      },
      { title: '소입로 (℃)', cssClass: 'pat-grp pat-grp-q', columns: zoneCols('q', 'pat-q') },
      {
        title: 'CP(%)', field: 'cp', ...fit('cp'), hozAlign: 'center', headerSort: false, cssClass: 'pat-z pat-q pat-sep',
        formatter: (c) => (c.getValue() == null ? EMPTY_CELL : `<span class="pat-num">${Number(c.getValue()).toFixed(2)}</span>`),
      },
      { title: '소려로 (℃)', cssClass: 'pat-grp pat-grp-t', columns: zoneCols('t', 'pat-t', !showUpd) },
    );
    if (showUpd) {
      cols.push({
        title: '수정일', field: 'updDt', ...fit('upd', true), hozAlign: 'center', cssClass: 'pat-sep',
        formatter: (c) => `<span class="pat-num">${esc((c.getValue() || '').slice(0, 10))}</span>`,
      });
    }
    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permission.canDelete, showNo, showUpd, widthKey, speedUnit]);

  const tableOptions = useMemo(() => ({
    layout: 'fitColumns',
    pagination: false,
    // 행을 눌러도 선택되지 않게(더블클릭 수정과 겹치지 않도록) — 선택은 왼쪽 체크박스로만
    selectableRows: 'highlight',
    placeholder: '등록된 패턴이 없습니다.',
  }), [permission.canDelete]);

  const handleTableReady = useCallback((table) => {
    tableRef.current = table;
    table.on('rowDblClick', (e, row) => openEditRef.current?.(row.getData()));
  }, []);

  const historyGroups = useMemo(() => (history ? groupHistory(history) : []), [history]);

  return (
    <div className="mes-page pat-page bl-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">패턴관리</h2>
        <div className="bl-count"><span><b>{viewRows.length}</b>건</span></div>
      </header>

      <div className="bl-bar">
        <ComboSelect
          className="pat-vendor-filter"
          inputClassName="mes-field-inline"
          ariaLabel="거래처"
          allLabel="전체 거래처"
          placeholder="거래처 검색"
          value={vendorSel}
          onChange={setVendorSel}
          options={filterVendorOpts}
        />
        <select className="mes-field-inline pat-equip-filter" value={equipSel} onChange={(e) => setEquipSel(e.target.value)} aria-label="호기">
          <option value="">전체 호기</option>
          <option value="-">공통</option>
          {formEquips.map((e) => <option key={e.code} value={e.code}>{e.name}</option>)}
        </select>
        <input
          className="mes-field-inline bl-search"
          placeholder="품번·품명·패턴코드·패턴명"
          value={keywordSel}
          onChange={(e) => setKeywordSel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') handleSearch(); }}
        />
        <button type="button" className="mes-btn mes-btn-secondary" onClick={handleSearch}>조회</button>
        <div className="bl-actions bl-bar-actions">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={handleExportExcel} title="엑셀 다운로드 — 거래처 · 제품 · 호기별 패턴 시트로 나눈 엑셀(수정 · 새로 등록용 양식, [사용 방법] 시트 포함)">
            엑셀 받기
          </button>
          {(permission.canCreate || permission.canUpdate) && (
            <button type="button" className="mes-btn mes-btn-secondary" onClick={handleUploadPick} title="엑셀 업로드 — 받은 엑셀을 고쳐서 올리면 거래처 → 제품 → 패턴 순서로 바뀐 줄만 저장">
              엑셀 올리기
            </button>
          )}
          <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={handleUploadFile} />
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
            패턴 등록
          </button>
        </div>
      </div>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className={`pat-table-wrap${fitsAll ? ' pat-fit' : ''}`} ref={tableWrapRef}>
          <DataTable data={viewRows} columns={columns} options={tableOptions} height="100%" onTableReady={handleTableReady} />
        </div>
        <LoadingOverlay show={loading} sub={equipF === '' ? '전체 호기는 건수가 많아 오래 걸립니다. 호기를 고르면 빨라집니다.' : undefined} />
      </div>
      <LoadingOverlay fixed delay={300} show={!!busy || uploadSaving} text={busy?.text ?? '저장하는 중…'} sub={busy?.sub} />

      {formOpen && (
        <Modal title={editing ? `패턴 수정 — ${editing.patternCode}` : '패턴 등록'} onClose={() => setFormOpen(false)} large className="pat-modal">
          {editing && (
            <div className="pat-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === 'form'} className={tab === 'form' ? 'is-on' : ''} onClick={() => setTab('form')}>
                조건
              </button>
              <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'is-on' : ''} onClick={() => setTab('history')}>
                <IconHistory size={14} /> 변경 이력{history ? ` ${historyGroups.length}` : ''}
              </button>
            </div>
          )}

          {tab === 'history' && editing ? (
            <div className="pat-history">
              {!history && <div className="pat-history-empty">불러오는 중...</div>}
              {history && historyGroups.length === 0 && <div className="pat-history-empty">변경 이력이 없습니다.</div>}
              {history && historyGroups.length > 0 && (
                <div className="pat-history-scroll">
                  <table className="pat-cond pat-hist-table">
                    <thead>
                      <tr><th>일시</th><th>구분</th><th>작업자</th><th>항목</th><th>변경 전</th><th>변경 후</th></tr>
                    </thead>
                    <tbody>
                      {historyGroups.map((g, gi) => {
                        const items = g.action === '수정' ? g.items : [g.items[0]];
                        return items.map((h, hi) => (
                          <tr key={`${gi}-${h.histId}`} className={hi === 0 ? 'is-first' : undefined}>
                            {hi === 0 && (
                              <>
                                <td rowSpan={items.length} className="pat-hist-when">{(g.regDt || '').replace('T', ' ').slice(0, 16)}</td>
                                <td rowSpan={items.length} className={`pat-hist-act is-${g.action === '등록' ? 'create' : g.action === '삭제' ? 'delete' : 'update'}`}>{g.action}</td>
                                <td rowSpan={items.length}>{g.userName || '-'}</td>
                              </>
                            )}
                            <td>{g.action === '수정' ? h.fieldLabel : '-'}</td>
                            <td className="pat-hist-before">{g.action === '수정' ? (h.beforeValue || '(없음)') : (h.beforeValue || '-')}</td>
                            <td className="pat-hist-after">{g.action === '수정' ? (h.afterValue || '(없음)') : '-'}</td>
                          </tr>
                        ));
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="mes-modal-footer">
                <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>닫기</button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="pat-form">
              <table className="pat-sheet">
                <colgroup><col className="pat-sheet-th" /><col /><col className="pat-sheet-th" /><col /></colgroup>
                <tbody>
                  <tr>
                    <th><label htmlFor="pat-vendor">거래처<em>*</em></label></th>
                    <td>
                      <ComboSelect
                        id="pat-vendor"
                        value={form.vendorId}
                        onChange={handleVendorChange}
                        options={formVendorOpts}
                        placeholder="거래처 검색 · 선택"
                      />
                    </td>
                    <th><label htmlFor="pat-product">제품<em>*</em></label></th>
                    <td>
                      <ComboSelect
                        id="pat-product"
                        value={form.productId}
                        onChange={handleProductChange}
                        options={formProductOpts}
                        placeholder={form.vendorId ? '품번 · 품명 검색 · 선택' : '거래처 먼저 선택'}
                        disabled={!form.vendorId}
                      />
                    </td>
                  </tr>
                  {selectedProduct && (
                    <tr className="pat-sheet-ro">
                      <th>규격 / 재질</th>
                      <td>{selectedProduct.spec || '-'} / {selectedProduct.material || '-'}</td>
                      <th>검사 기준</th>
                      <td title="표면 경도 / 심부 경도 / 침탄깊이">
                        표면 {fmtHardness(selectedProduct.surfaceHardMin, selectedProduct.surfaceHardMax, selectedProduct.surfaceHardUnit) || '-'}
                        {' · '}
                        심부 {fmtHardness(selectedProduct.coreHardMin, selectedProduct.coreHardMax, selectedProduct.coreHardUnit) || '-'}
                        {' · '}
                        침탄 {fmtHardness(selectedProduct.caseDepthMin, selectedProduct.caseDepthMax, 'mm') || '-'}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <th><label htmlFor="pat-equip">호기</label></th>
                    <td>
                      <select id="pat-equip" value={form.equipCode} onChange={(e) => handleEquipChange(e.target.value)}>
                        <option value="">공통 (모든 호기)</option>
                        {formEquips.map((e) => (
                          <option key={e.code} value={e.code}>{e.name} (소입 {zonesOf(e.code).quench}존 · 소려 {zonesOf(e.code).temper}존)</option>
                        ))}
                      </select>
                    </td>
                    <th><label htmlFor="pat-code">패턴코드</label></th>
                    <td>
                      <input
                        id="pat-code"
                        value={form.patternCode}
                        onChange={(e) => setField('patternCode', e.target.value.toUpperCase())}
                        placeholder={editing ? '' : '비우면 자동 채번'}
                        disabled={!!editing}
                        maxLength={20}
                      />
                    </td>
                  </tr>
                  <tr>
                    <th><label htmlFor="pat-name">패턴명</label></th>
                    <td colSpan={3}>
                      <input id="pat-name" value={form.patternName} onChange={(e) => setField('patternName', e.target.value)} placeholder="예: 1라인 기본" maxLength={100} />
                    </td>
                  </tr>
                  <tr>
                    <th><label htmlFor="pat-charge">장입량</label></th>
                    <td>
                      <div className="pat-unit-input">
                        <input id="pat-charge" type="number" min="0" step="any" inputMode="decimal" value={form.chargeWeightKg} onChange={(e) => setField('chargeWeightKg', e.target.value)} />
                        <span>kg</span>
                      </div>
                    </td>
                    <th><label htmlFor="pat-speed-unit">속도 단위</label></th>
                    <td>
                      <select id="pat-speed-unit" value={form.speedUnit} onChange={(e) => setField('speedUnit', e.target.value)}>
                        {SPEED_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                      </select>
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="pat-cond-title">
                <span>로 조건</span>
                {form.equipCode && <small>{equipName(form.equipCode)}에 없는 존은 입력할 수 없습니다.</small>}
              </div>
              <table className="pat-cond">
                <thead>
                  <tr>
                    <th className="pat-cond-label">구분</th>
                    {ZONES.map((z) => <th key={z} className={z > zoneCount.quench && z > zoneCount.temper ? 'is-off' : undefined}>{z}존 (℃)</th>)}
                    <th>속도 ({form.speedUnit})</th>
                    <th>CP (%)</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { key: 'q', label: '소입로', speed: 'quenchSpeed', cp: true },
                    { key: 't', label: '소려로', speed: 'temperSpeed', cp: false },
                  ].map((f) => (
                    <tr key={f.key}>
                      <th className="pat-cond-label">{f.label}</th>
                      {ZONES.map((z) => {
                        const off = z > zoneCount[f.key === 'q' ? 'quench' : 'temper'];
                        return (
                          <td key={z} className={off ? 'is-off' : undefined}>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              inputMode="decimal"
                              value={off ? '' : form[`${f.key}${z}Zone`]}
                              onChange={(e) => setField(`${f.key}${z}Zone`, e.target.value)}
                              disabled={off}
                              title={off ? '이 호기에는 없는 존' : undefined}
                              aria-label={`${f.label} ${z}존 온도${off ? ' (이 호기에 없음)' : ''}`}
                            />
                          </td>
                        );
                      })}
                      <td>
                        <input type="number" min="0" step="any" inputMode="decimal" value={form[f.speed]} onChange={(e) => setField(f.speed, e.target.value)} aria-label={`${f.label} 속도`} />
                      </td>
                      <td className={f.cp ? undefined : 'is-none'}>
                        {f.cp && <input type="number" min="0" max="3" step="0.01" inputMode="decimal" value={form.cp} onChange={(e) => setField('cp', e.target.value)} aria-label="카본포텐셜 CP" />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <table className="pat-sheet pat-sheet-remark">
                <colgroup><col className="pat-sheet-th" /><col /></colgroup>
                <tbody>
                  <tr>
                    <th><label htmlFor="pat-remark">비고</label></th>
                    <td><textarea id="pat-remark" rows={2} value={form.remark} onChange={(e) => setField('remark', e.target.value)} maxLength={300} /></td>
                  </tr>
                </tbody>
              </table>

              {formError && <div className="mes-error" style={{ marginTop: 8 }}>{formError}</div>}
              <div className="mes-modal-footer pat-footer">
                {editing && <span className="pat-hist-note">저장하면 바뀐 항목이 변경 이력에 남습니다.</span>}
                <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
                <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
              </div>
            </form>
          )}
        </Modal>
      )}

      {upload && (
        <Modal title={`엑셀 업로드 — ${upload.fileName}`} onClose={() => setUpload(null)} large className="pat-modal pat-upload-modal">
          {upload.errors.length > 0 ? (
            <div className="pat-upload">
              <div className="pat-upload-banner is-error">
                <div>
                  <strong>{upload.errors.length}곳을 고쳐야 합니다. 아무것도 저장되지 않았습니다.</strong>
                  <span>엑셀에서 아래 위치를 고친 뒤 다시 올려 주세요.</span>
                </div>
              </div>
              <div className="pat-history-scroll">
                <table className="pat-cond pat-upload-table">
                  <thead><tr><th>시트</th><th>위치</th><th>항목</th><th>문제</th><th>고치는 방법</th></tr></thead>
                  <tbody>
                    {upload.errors.map((e, i) => (
                      <tr key={i}>
                        <td>{e.sheet}</td>
                        <td className="pat-upload-cell">{e.cell}</td>
                        <td>{e.field || '-'}</td>
                        <td className="pat-upload-problem">{e.problem}</td>
                        <td>{e.fix}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mes-modal-footer">
                <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setUpload(null)}>닫기</button>
                <button type="button" className="mes-btn mes-btn-primary" onClick={handleUploadPick}>고친 파일 다시 올리기</button>
              </div>
            </div>
          ) : (
            <div className="pat-upload">
              <div className="pat-upload-banner">
                <div>
                  <strong>
                    검사 통과 —{' '}
                    {UPLOAD_KINDS.map(([kind, label]) => {
                      const c = upload.changes.filter((x) => x.kind === kind && x.type === 'create').length;
                      const u = upload.changes.filter((x) => x.kind === kind && x.type === 'update').length;
                      return `${label} 새로 ${c} · 수정 ${u}`;
                    }).join('  /  ')}
                  </strong>
                  <span>바뀐 것이 없는 {upload.unchanged}건은 그대로 둡니다. 읽은 시트: {upload.sheets.join(', ') || '-'}</span>
                  {upload.skipped?.length > 0 && <span>양식이 아니라서 읽지 않은 시트: {upload.skipped.join(', ')}</span>}
                  {upload.stale > 0 && <span>엑셀을 받은 뒤 다른 사람이 화면에서 고친 {upload.stale}건은 엑셀에서 손대지 않아 그대로 둡니다(화면 쪽 값 유지).</span>}
                </div>
              </div>
              {upload.changes.length > 0 ? (
                <div className="pat-history-scroll">
                  <table className="pat-cond pat-upload-table pat-upload-preview">
                    <thead><tr><th>구분</th><th>위치 · 내용</th></tr></thead>
                    <tbody>
                      {upload.changes.map((c, i) => (
                        <tr key={i}>
                          <td className={`pat-hist-act is-${c.type === 'create' ? 'create' : 'update'}`}>{UPLOAD_KIND_LABEL[c.kind]} {c.type === 'create' ? '새로' : '수정'}</td>
                          <td>{c.label}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <div className="pat-history-empty">바뀐 내용이 없습니다.</div>}
              <div className="mes-modal-footer">
                <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setUpload(null)}>취소</button>
                <button type="button" className="mes-btn mes-btn-primary" onClick={handleUploadSave} disabled={uploadSaving || upload.changes.length === 0}>
                  {uploadSaving ? '저장 중...' : `${upload.changes.length}건 저장`}
                </button>
              </div>
            </div>
          )}
        </Modal>
      )}

      <Toast toast={toast} />
    </div>
  );
}
