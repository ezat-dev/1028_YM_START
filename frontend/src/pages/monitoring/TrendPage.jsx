import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { vh } from '../../utils/uiScale';
import Highcharts from 'highcharts/esm/highcharts';
import HighchartsReact from 'highcharts-react-official';
import 'highcharts/esm/modules/exporting';
import 'highcharts/esm/modules/offline-exporting';
import 'highcharts/esm/modules/export-data';
import html2canvas from 'html2canvas';
import { IconSearch } from '@tabler/icons-react';
import Toast from '../../components/ui/Toast';
import Modal from '../../components/ui/Modal';
import DataTable from '../../components/ui/DataTable';
import { useToast } from '../../hooks/useToast';
import { useAuth } from '../../context/AuthContext';
import { getTags, getSnapshotRange, getMemos, createMemo, deleteMemo, getTrendCfg, saveTrendCfg } from '../../api/monitoring/trendApi';
import TrendSettingModal, { parseCfg, defaultAxisOf, X_FORMATS } from './TrendSettingModal';
import { getFullList as getFullTagList, createTag as createTrendTag, updateTag as updateTrendTag, deleteTag as deleteTrendTag } from '../../api/monitoring/trendSettingsApi';
import {
  getEquipFromTag, isCpTag, isFlowTag, isSpTag,
  applyValueCorrection, buildTagColorMap, tagColor, CALM_COLORS, getSnapshotValue, parseTs,
} from '../../utils/trendScale';
import { DEMO_TAGS, DEMO_RAMP_LEAD, makeDemoRows, makeDemoMemos } from '../../mocks/trendMock';
import '../../styles/formSheet.css';
import './TrendPage.css';
import BigScreenButton from '../../components/BigScreenButton';
import { useMonitorSlot } from '../../context/MonitorSlotContext';

// 태그 색 — 원래 팔레트는 어두운 차트용 형광 톤이라 흰 바탕에선 들뜨고 흐리다.
// 색상(hue)은 그대로 두고 채도 · 밝기만 눌러 차분한 잉크 톤으로 바꾼다(태그별 색 구분은 유지).
const muteCache = new Map();
function muteColor(hex) {
  if (!hex || hex[0] !== '#' || hex.length !== 7) return hex;
  if (CALM_COLORS.has(hex)) return hex; // 기본 단정 색은 그대로
  if (muteCache.has(hex)) return muteCache.get(hex);
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let sat = 0;
  const l0 = (max + min) / 2;
  const d = max - min;
  if (d) {
    sat = l0 > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  // 노랑~연두(밝게 보이는 색)는 조금 더 어둡게
  const yellowish = h > 0.1 && h < 0.24;
  const s2 = Math.min(sat, 0.58);
  const l2 = Math.min(Math.max(l0, 0.34), yellowish ? 0.38 : 0.46);
  const q = l2 < 0.5 ? l2 * (1 + s2) : l2 + s2 - l2 * s2;
  const p = 2 * l2 - q;
  const ch = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const out = '#' + [ch(h + 1 / 3), ch(h), ch(h - 1 / 3)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  muteCache.set(hex, out);
  return out;
}
const lineColorOf = (t, map, all) => muteColor(tagColor(t, map, all));

const EMPTY_SETTINGS_FORM = {
  tagName: '', address: '', plcId: '', colName: '', trendName: '', equipId: '', scale: '', enabled: 1,
};

// highcharts/modules/* (레거시 UMD 빌드)는 window._Highcharts 전역에 기대 실행되는데,
// Vite가 코어 highcharts는 esm/highcharts.js로 resolve하면서 그 전역을 채우지 않아
// "Cannot read properties of undefined (reading 'AST')"로 모듈 로드 시점에 죽는다.
// 코어/서브모듈을 전부 esm/ 트리에서 가져오면 진짜 ES import로 같은 인스턴스를 공유해서
// 별도 초기화 호출 없이 자동으로 등록된다.

const PERIOD_LABEL = { '1h': '최근 1시간', '6h': '최근 6시간', '24h': '최근 24시간', '3d': '최근 3일', '7d': '최근 7일' };
const PERIOD_MS = { '1h': 3600000, '6h': 21600000, '24h': 86400000, '3d': 259200000, '7d': 604800000 };
const EQUIP_TABS = ['ALL', 'MBF1', 'MBF2', 'MBF3', 'MBF4', 'MBF5', 'MBF6'];
// Highcharts는 기본이 UTC라 축·툴팁 시각이 9시간 어긋난다 — 브라우저 시간대로 맞춘다
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

function pad(n) { return String(n).padStart(2, '0'); }
function toLocalInput(dt) {
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}
function toSqlDateTime(dt) {
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}:00`;
}
function isKgTag(t) {
  const n = (t.colName || t.tagName || '').toLowerCase();
  return /11.*kg|kg.*11/.test(n) || n.indexOf('11_kg') !== -1;
}
function isDefaultTag(t) {
  const name = `${t.trendName || t.tagName || t.colName || ''}`.toLowerCase();
  return !name.split(/[\s\-_]+/).some((s) => s === 'sp');
}
// 모바일(좁은 화면 · 손가락 입력)에서는 메모를 남기지 않는다 — 보기만
const MEMO_BLOCKED = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 900px), (pointer: coarse)').matches;
function esc(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

export default function TrendPage() {
  const { user } = useAuth();
  // 실데이터가 아직 없어서 처음에는 예시 데이터를 켠 상태로 연다(툴바 버튼으로 끌 수 있음)
  const [tags, setTags] = useState(DEMO_TAGS);
  const [selectedCols, setSelectedCols] = useState(() => Object.fromEntries(
    DEMO_TAGS.filter((t) => t.equipId === 'MBF1').map((t) => [t.colName, t.demoDefault]),
  ));
  // 대형 모니터링에서 돌 때 — 그쪽 상세 설정의 호기 · 기간으로 연다
  const mon = useMonitorSlot();
  const [curEquip, setCurEquip] = useState('MBF1');
  const [curPeriod, setCurPeriod] = useState(() => (PERIOD_MS[mon?.cfg?.period] ? mon.cfg.period : '6h'));
  const [isCustom, setIsCustom] = useState(false);
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const [chartRows, setChartRows] = useState([]);
  const [loadError, setLoadError] = useState(false);
  const [memos, setMemos] = useState([]);
  const [memoVisible, setMemoVisible] = useState({});
  const [tagPanelTab, setTagPanelTab] = useState('tags'); // 'tags' | 'memo' — 좌측 패널 탭
  const [kpiOpen, setKpiOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const [countdown, setCountdown] = useState(15);
  const [memoModalOpen, setMemoModalOpen] = useState(false);
  const [memoForm, setMemoForm] = useState({ name: '', desc: '', time: '' });
  const [avgResult, setAvgResult] = useState(null); // { x0Pct, widthPct, rows: [{name,color,avg}] }
  // 트렌드 설정(펜 색 · Y축 배정 · 축) — 설비별, ez_scada.tb_trend_cfg
  const [cfgMap, setCfgMap] = useState({});
  const [penSetOpen, setPenSetOpen] = useState(false);
  const [penSaving, setPenSaving] = useState(false);

  // ── 트렌드 설정(태그 관리) 팝업 — 더 이상 별도 메뉴가 아니라 이 화면의 버튼에서 연다 ──
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTags, setSettingsTags] = useState([]);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsKeyword, setSettingsKeyword] = useState('');
  const [settingsFormOpen, setSettingsFormOpen] = useState(false);
  const [settingsEditing, setSettingsEditing] = useState(null);
  const [settingsForm, setSettingsForm] = useState(EMPTY_SETTINGS_FORM);
  const [settingsFormError, setSettingsFormError] = useState('');
  const [settingsSaving, setSettingsSaving] = useState(false);
  // 예시 데이터 보기 — 켜면 실제 태그·스냅샷 대신 1~6호기 예시 태그와 값을 보여준다(DB에는 아무것도 쓰지 않음)
  const [demo, setDemo] = useState(true);
  const demoRef = useRef(true); // 비동기 태그 로드에서 현재 예시 여부를 보기 위해
  demoRef.current = demo;
  const realTagsRef = useRef(null); // 실제 태그·선택 상태(예시를 끄면 이걸로 돌아간다)
  const demoAnchorRef = useRef(Date.now() - DEMO_RAMP_LEAD); // 예시 승온 시작 시각(켠 시각 기준으로 잡아 6시간 화면에 승온~안정이 보이게)

  const { toast, showToast } = useToast();
  const chartRef = useRef(null);
  const chartBoxRef = useRef(null);
  const [chartBoxW, setChartBoxW] = useState(0); // 메모 라벨이 오른쪽에 들어갈지 판단용
  const dragRef = useRef({ active: false, x0: 0, x1: 0 });
  const curFromRef = useRef('');
  const curToRef = useRef('');

  // ── 초기 로드 ──
  useEffect(() => {
    const now = new Date();
    setFromTime(toLocalInput(new Date(now.getTime() - PERIOD_MS['6h'])));
    setToTime(toLocalInput(now));

    getTags().then((res) => {
      const list = (res.data ?? []).filter((t) => t.enabled === 1);
      let firstEquip = null;
      list.forEach((t) => { const eq = getEquipFromTag(t); if (eq && !firstEquip) firstEquip = eq; });
      const eq = list.length ? (firstEquip || 'ALL') : 'ALL';
      const sel = {};
      if (eq !== 'ALL') {
        list.forEach((t) => { if (getEquipFromTag(t) === eq) sel[t.colName] = isDefaultTag(t); });
        if (!Object.values(sel).some(Boolean)) {
          let cnt = 0;
          list.forEach((t) => { if (getEquipFromTag(t) === eq && cnt < 2) { sel[t.colName] = true; cnt += 1; } });
        }
      }
      // 예시를 보고 있는 동안에는 실제 태그를 따로 보관만 하고, 예시를 끄면 그때 적용한다
      realTagsRef.current = { tags: list, selectedCols: sel, curEquip: eq };
      if (demoRef.current) return;
      setTags(list);
      setCurEquip(eq);
      setSelectedCols(sel);
    }).catch(() => showToast('태그 목록을 불러오지 못했습니다.', 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tagColorMap = useMemo(() => buildTagColorMap(tags), [tags]);

  useEffect(() => {
    getTrendCfg()
      .then((res) => setCfgMap(Object.fromEntries((res.data ?? []).map((r) => [r.equipId, parseCfg(r.cfgJson)]))))
      .catch(() => {});
  }, []);

  // 펜 색 · 이름 · Y축 — 트렌드 설정이 있으면 그걸, 없으면 원래 규칙
  const cfgOfTag = (t) => cfgMap[getEquipFromTag(t)];
  const penColor = (t) => cfgOfTag(t)?.pens?.[t.colName]?.color ?? lineColorOf(t, tagColorMap, tags);
  const penName = (t) => (String(t.tempId ?? '').startsWith('demo-') && cfgOfTag(t)?.names?.[t.colName]) || t.trendName || t.tagName || t.colName;

  // ── 데이터 조회 (시간 범위가 바뀔 때만 재조회 — 태그 선택은 클라이언트에서만 재계산) ──
  const fetchData = useCallback(async () => {
    if (!fromTime || !toTime) return;
    const from = toSqlDateTime(new Date(fromTime));
    const to = toSqlDateTime(new Date(toTime));
    curFromRef.current = from;
    curToRef.current = to;
    if (demo) {
      setChartRows(makeDemoRows(from, to, demoAnchorRef.current));
      setLoadError(false);
      // 예시 메모 + DB에 저장된 실제 메모(예시를 보면서 남긴 메모도 DB에 저장돼 같이 보인다)
      let saved = [];
      try { saved = (await getMemos(from, to)).data ?? []; } catch (e) { saved = []; }
      const memoList = [...makeDemoMemos(from, to, demoAnchorRef.current), ...saved];
      setMemos(memoList);
      setMemoVisible((prev) => {
        const next = { ...prev };
        memoList.forEach((m) => { if (next[m.tcCnt] === undefined) next[m.tcCnt] = true; });
        return next;
      });
      return;
    }
    try {
      const [snapRes, memoRes] = await Promise.all([
        getSnapshotRange(from, to),
        getMemos(from, to),
      ]);
      setChartRows(Array.isArray(snapRes.data) ? snapRes.data : []);
      setLoadError(false);
      const memoList = memoRes.data ?? [];
      setMemos(memoList);
      setMemoVisible((prev) => {
        const next = { ...prev };
        memoList.forEach((m) => { if (next[m.tcCnt] === undefined) next[m.tcCnt] = true; });
        return next;
      });
    } catch (e) {
      setLoadError(true);
    }
  }, [fromTime, toTime, demo]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // ── 실시간 15초 카운트다운(커스텀 범위가 아닐 때만 자동 새로고침) ──
  useEffect(() => {
    if (isCustom) return undefined;
    setCountdown(15);
    const t = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          const now = new Date();
          setFromTime(toLocalInput(new Date(now.getTime() - PERIOD_MS[curPeriod])));
          setToTime(toLocalInput(now));
          return 15;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [isCustom, curPeriod]);

  const selList = useMemo(
    () => tags.filter((t) => selectedCols[t.colName] && !isKgTag(t)),
    [tags, selectedCols]
  );
  // 축 설정 — 보고 있는 설비(전체면 고른 첫 펜의 설비)
  const viewCfg = cfgMap[curEquip] ?? (selList[0] && cfgOfTag(selList[0])) ?? parseCfg(null);
  const penAxis = (t) => Math.min(viewCfg.axisCount, cfgOfTag(t)?.pens?.[t.colName]?.axis ?? defaultAxisOf(t));

  // 차트 컨테이너 높이가 (고정 px가 아니라) flex로 정해지다 보니, Highcharts가 최초 마운트
  // 시점에 레이아웃이 채 안 잡힌 컨테이너를 측정해 기본값(400px)으로 굳어버리는 경우가 있다.
  // ResizeObserver로 실제 컨테이너 크기 변화(최초 레이아웃 확정 포함)를 감지해 매번 reflow.
  // chartBoxRef가 매달린 div는 tags/selList/loadError 조건에 따라 마운트·언마운트되므로,
  // 그 시점이 바뀔 때마다 옵저버를 다시 붙여야 최초 렌더 이후에도 안정적으로 동작한다.
  useEffect(() => {
    const el = chartBoxRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      // reflow()는 옵션에 height가 명시되지 않으면 높이는 다시 측정하지 않고 폭만 반응하는
      // 경우가 있어(하이차트 특유 동작), 관찰된 실제 크기를 setSize로 직접 지정한다.
      chartRef.current?.chart?.setSize(rect.width, rect.height, false);
      setChartBoxW(Math.round(rect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [tags.length, selList.length, loadError]);

  const filteredTagList = useMemo(() => {
    const q = tagSearch.toLowerCase();
    return tags
      .filter((t) => (curEquip === 'ALL' || getEquipFromTag(t) === curEquip))
      .filter((t) => !isKgTag(t))
      .filter((t) => {
        if (!q) return true;
        const disp = (t.trendName || t.tagName || t.colName || '').toLowerCase();
        const sub = (t.colName || t.tagName || '').toLowerCase();
        return disp.includes(q) || sub.includes(q) || (t.address || '').toLowerCase().includes(q);
      })
      .slice()
      .sort((a, b) => {
        const aN = (a.colName || a.tagName || '').toLowerCase();
        const bN = (b.colName || b.tagName || '').toLowerCase();
        return (/pv/.test(aN) ? 0 : 1) - (/pv/.test(bN) ? 0 : 1);
      });
  }, [tags, curEquip, tagSearch]);

  // 좌측 태그 목록에 최근값을 같이 보여주기 위한 태그별 최신값 — 선택 여부와 무관하게
  // 이미 받아온 chartRows(현재 조회 기간)에서 각 태그의 마지막 유효값만 뽑는다.
  const latestValueByTag = useMemo(() => {
    const map = {};
    filteredTagList.forEach((t) => {
      const vals = chartRows
        .map((row) => applyValueCorrection(parseFloat(getSnapshotValue(row, t)), t))
        .filter((v) => !isNaN(v));
      if (!vals.length) return;
      const cp = !isFlowTag(t) && isCpTag(t);
      const dec = cp ? 3 : (isFlowTag(t) ? 2 : 1);
      map[t.colName] = vals[vals.length - 1].toFixed(dec);
    });
    return map;
  }, [filteredTagList, chartRows]);

  const toggleTag = (colName) => setSelectedCols((prev) => ({ ...prev, [colName]: !prev[colName] }));

  const applyDefaultSelFor = (equipId, list) => {
    const sel = {};
    list.forEach((t) => { if (getEquipFromTag(t) === equipId) sel[t.colName] = t.demoDefault ?? isDefaultTag(t); });
    if (!Object.values(sel).some(Boolean)) {
      let cnt = 0;
      list.forEach((t) => { if (getEquipFromTag(t) === equipId && cnt < 2) { sel[t.colName] = true; cnt += 1; } });
    }
    return sel;
  };

  const setEquip = (eq) => {
    setCurEquip(eq);
    if (eq === 'ALL') {
      let firstEquip = null;
      tags.forEach((t) => { const teq = getEquipFromTag(t); if (teq && !firstEquip) firstEquip = teq; });
      setSelectedCols(firstEquip ? applyDefaultSelFor(firstEquip, tags) : {});
    } else {
      setSelectedCols(applyDefaultSelFor(eq, tags));
    }
  };

  // 대형 모니터링이 넘긴 호기 · 기간을 따른다(호기가 바뀌면 그 호기 기본 태그로)
  const monEquip = mon?.equip;
  const monPeriod = mon?.cfg?.period;
  useEffect(() => {
    if (monEquip && tags.length) setEquip(monEquip);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monEquip, tags]);
  useEffect(() => {
    if (PERIOD_MS[monPeriod]) setPeriod(monPeriod);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monPeriod]);

  const selectAll = (v) => {
    setSelectedCols((prev) => {
      const next = { ...prev };
      tags.forEach((t) => {
        const teq = getEquipFromTag(t);
        if (curEquip === 'ALL' || teq === curEquip) next[t.colName] = v;
      });
      return next;
    });
  };

  const setPeriod = (p) => {
    setCurPeriod(p);
    setIsCustom(false);
    const now = new Date();
    setFromTime(toLocalInput(new Date(now.getTime() - PERIOD_MS[p])));
    setToTime(toLocalInput(now));
  };

  const applyCustomRange = () => setIsCustom(true);

  const toggleDemo = () => {
    if (!demo) {
      realTagsRef.current = { tags, selectedCols, curEquip };
      demoAnchorRef.current = Date.now() - DEMO_RAMP_LEAD;
      setTags(DEMO_TAGS);
      setCurEquip('MBF1');
      setSelectedCols(applyDefaultSelFor('MBF1', DEMO_TAGS));
      setDemo(true);
    } else {
      const saved = realTagsRef.current;
      setTags(saved?.tags ?? []);
      setSelectedCols(saved?.selectedCols ?? {});
      setCurEquip(saved?.curEquip ?? 'ALL');
      setMemos([]);
      setDemo(false);
    }
  };

  // ── 현재 값 카드(최근값·평균·최소·최대) ──
  const kpiData = useMemo(() => selList.map((t) => {
    const vals = chartRows
      .map((row) => applyValueCorrection(parseFloat(getSnapshotValue(row, t)), t))
      .filter((v) => !isNaN(v));
    const color = penColor(t);
    const name = penName(t);
    const cp = !isFlowTag(t) && isCpTag(t);
    const dec = cp ? 3 : (isFlowTag(t) ? 2 : 1);
    if (!vals.length) return { key: t.colName, name, color, na: true };
    const last = vals[vals.length - 1];
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return { key: t.colName, name, color, last: last.toFixed(dec), avg: avg.toFixed(dec), min: Math.min(...vals).toFixed(dec), max: Math.max(...vals).toFixed(dec) };
  }), [selList, chartRows, tagColorMap, tags, cfgMap]);

  // ── 메인 차트 옵션 ──
  const chartOptions = useMemo(() => {
    const series = selList.map((t) => {
      const color = penColor(t);
      const flow = isFlowTag(t);
      const cp = !flow && isCpTag(t);
      const sp = isSpTag(t);
      const data = [];
      chartRows.forEach((row) => {
        const ts = parseTs(row.record_time || row.recordTime);
        if (!ts) return;
        const v = applyValueCorrection(parseFloat(getSnapshotValue(row, t)), t);
        if (!isNaN(v)) data.push([ts, v]);
      });
      return {
        name: penName(t),
        data, color, lineWidth: 1.5, type: 'line',
        yAxis: penAxis(t) - 1,
        custom: { isCp: cp, isFlow: flow },
        dashStyle: sp ? 'Dash' : 'Solid',
        marker: { enabled: data.length < 40, radius: 2, symbol: 'circle' },
        states: { hover: { lineWidth: 2 } },
      };
    });

    // 라벨 폭을 글자 수로 어림해 시간 폭으로 바꾼다 — 오른쪽에 안 들어가면 선 왼쪽으로 펼치고,
    // 메모끼리 겹치면 아래 줄로 내린다
    const firstTs = parseTs(chartRows[0]?.record_time || chartRows[0]?.recordTime);
    const lastTs = parseTs(chartRows[chartRows.length - 1]?.record_time || chartRows[chartRows.length - 1]?.recordTime);
    const span = firstTs && lastTs ? lastTs - firstTs : 0;
    // 플롯 폭 — 이미 그려진 차트가 있으면 실제 값, 없으면 상자 폭에서 좌우 축 라벨 폭을 뺀 어림값
    const plotPx = chartRef.current?.chart?.plotWidth || Math.max(600, (chartBoxW || 1200) - 130);
    // 한글은 영문·숫자보다 넓다(제목 11px, 내용 10px 기준 어림)
    const textPx = (str, size) => [...String(str || '')].reduce((w, ch) => w + (/[가-힣]/.test(ch) ? size : size * 0.6), 0);
    const labelPx = (m) => Math.max(textPx(`${m.tcUserName || ''}  ${m.tcName || ''}`, 11.5), textPx(m.tcDesc, 10)) + 22;
    const labelSpan = (m) => (span * labelPx(m)) / plotPx;
    const rowsUsed = []; // 줄마다 차지한 [시작, 끝] 목록
    const plotLines = memos
      .filter((m) => memoVisible[m.tcCnt] !== false)
      .slice()
      .sort((a, b) => (parseTs(a.tcRegtime) ?? 0) - (parseTs(b.tcRegtime) ?? 0))
      .map((m) => {
        const ts = parseTs(m.tcRegtime);
        if (!ts) return null;
        const labelW = labelSpan(m);
        const flip = Boolean(span) && ts + labelW > lastTs;
        // 메모 색 — 기본 보라, 이상(tone: 'alert', 예: 통신 재연결)은 연빨강
        const alert = m.tone === 'alert';
        const lineColor = alert ? '#b4544f' : '#7d8793';
        const box = flip ? [ts - labelW, ts] : [ts, ts + labelW];
        let row = 0;
        while (span && (rowsUsed[row] ?? []).some(([a, b]) => box[0] < b && box[1] > a)) row += 1;
        // 사용자 · 제목 · 내용 순 — 사용자는 옅게 앞에
        (rowsUsed[row] = rowsUsed[row] ?? []).push(box);
        return {
          id: `memo-${m.tcCnt}`,
          value: ts, color: lineColor, width: 1, dashStyle: 'ShortDash', zIndex: 5,
          label: {
            useHTML: true,
            // 글씨만(배경 상자 없음) — 선과 겹쳐도 읽히게 흰 테두리 그림자만 아주 얇게
            text: `<div style="color:#1d2733;font-size:11px;font-weight:500;white-space:nowrap;line-height:1.4;text-shadow:0 0 2px #fff,0 0 2px #fff,0 0 2px #fff">${m.tcUserName ? `<span style="font-weight:400;color:#7d8793;margin-right:6px">${esc(m.tcUserName)}</span>` : ''}${esc(m.tcName || '')}${m.tcDesc ? `<div style="font-weight:400;font-size:10.5px;color:#5b6672">${esc(m.tcDesc)}</div>` : ''}</div>`,
            // 플롯 맨 위에 붙지 않게 조금 내린다
            rotation: 0, align: flip ? 'right' : 'left', textAlign: flip ? 'right' : 'left', x: flip ? -4 : 4, y: 34 + row * 40,
          },
        };
      })
      .filter(Boolean);

    return {
      chart: {
        type: 'line', animation: false, zoomType: 'x',
        backgroundColor: '#ffffff', plotBackgroundColor: null, spacing: [18, 12, 8, 8],
        panning: { enabled: true, type: 'x' }, panKey: 'shift',
        style: { fontFamily: "'Segoe UI','Malgun Gothic',sans-serif" },
      },
      title: { text: null },
      time: { timezone: LOCAL_TZ },
      xAxis: {
        type: 'datetime', lineColor: '#b3bcc6', tickColor: '#b3bcc6', tickLength: 4, gridLineWidth: 0,
        labels: { format: X_FORMATS[viewCfg.xAxis.format] ?? X_FORMATS.mdhm, style: { fontSize: '11px', color: '#5b6672' } },
        tickInterval: viewCfg.xAxis.tick ? viewCfg.xAxis.tick * 60000 : undefined,
        gridLineWidth: viewCfg.xAxis.grid ? 1 : 0, gridLineColor: '#eceef1',
        crosshair: { color: '#9aa3ad', width: 1 },
        plotLines,
      },
      // Y축 1~3개 — 트렌드 설정 값(비우면 자동). 첫 축은 왼쪽, 나머지는 오른쪽
      yAxis: viewCfg.yAxes.slice(0, viewCfg.axisCount).map((ax, i) => {
        const dec = ax.tick == null ? null : (ax.tick < 0.1 ? 2 : ax.tick < 1 ? 1 : 0);
        return {
          min: ax.min ?? undefined, max: ax.max ?? undefined, tickInterval: ax.tick || undefined,
          endOnTick: false, maxPadding: ax.max == null ? 0.05 : 0, opposite: i > 0,
          title: { text: ax.title || `Y${i + 1}`, align: 'high', rotation: 0, offset: 0, y: -10, x: i === 0 ? -4 : 4, textAlign: i === 0 ? 'right' : 'left', style: { fontSize: '10.5px', color: '#7d8793', fontWeight: '400' } },
          gridLineColor: i === 0 ? '#eceef1' : 'transparent',
          labels: { format: dec == null ? undefined : `{value:.${dec}f}`, style: { fontSize: '10.5px', color: '#7d8793' } },
        };
      }),
      tooltip: {
        shared: true, useHTML: true, backgroundColor: '#ffffff', borderColor: '#c7cdd4', borderRadius: 2, borderWidth: 1, padding: 8,
        shadow: { offsetX: 0, offsetY: 1, opacity: 0.06, width: 4 },
        style: { color: '#1d2733', fontSize: '12px' },
        formatter() {
          const d = new Date(this.x);
          const p2 = (n) => String(n).padStart(2, '0');
          const when = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
          let s = `<div style="font-size:11px;color:#7d8793;margin-bottom:4px;font-variant-numeric:tabular-nums">${when}</div>`;
          this.points.forEach((p) => {
            const dec = p.series.userOptions.custom?.isCp ? 3 : (p.series.userOptions.custom?.isFlow ? 2 : 1);
            const dash = p.series.options.dashStyle && p.series.options.dashStyle !== 'Solid' ? 'dashed' : 'solid';
            s += `<div style="display:flex;align-items:center;gap:6px;line-height:1.65"><span style="width:12px;border-top:2px ${dash} ${p.series.color}"></span><span style="flex:1">${esc(p.series.name)}</span><span style="margin-left:14px;font-variant-numeric:tabular-nums;font-weight:500">${p.y.toFixed(dec)}</span></div>`;
          });
          return s;
        },
      },
      legend: { enabled: true, backgroundColor: 'transparent', symbolWidth: 16, itemDistance: 18, itemStyle: { fontSize: '12px', fontWeight: '400', color: '#4d5966' }, itemHoverStyle: { color: '#1d2733' }, itemHiddenStyle: { color: '#b3bcc6' } },
      plotOptions: { series: { turboThreshold: 10000 } },
      // 우측 상단 메뉴 버튼은 숨긴다 — 툴바에 이미 PNG/XLS 버튼이 따로 있어 중복이다.
      // exporting 자체는 켜둬야 downloadXLS() 등 export-data 모듈 API를 그대로 쓸 수 있다.
      exporting: { enabled: true, fallbackToExportServer: false, buttons: { contextButton: { enabled: false } } },
      credits: { enabled: false },
      series,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selList, chartRows, memos, memoVisible, tagColorMap, tags, chartBoxW, cfgMap, curEquip]);

  // ── Alt+드래그 구간 평균 ──
  useEffect(() => {
    const el = chartBoxRef.current;
    if (!el) return undefined;

    const onDown = (e) => {
      if (!e.altKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      dragRef.current = { active: true, x0: e.clientX - rect.left, x1: e.clientX - rect.left };
      setAvgResult({ dragging: true, x0: dragRef.current.x0, x1: dragRef.current.x1 });
    };
    const onMove = (e) => {
      if (!dragRef.current.active) return;
      const rect = el.getBoundingClientRect();
      dragRef.current.x1 = e.clientX - rect.left;
      setAvgResult({ dragging: true, x0: dragRef.current.x0, x1: dragRef.current.x1 });
    };
    const onUp = () => {
      if (!dragRef.current.active) return;
      dragRef.current.active = false;
      const chart = chartRef.current?.chart;
      const x0px = Math.min(dragRef.current.x0, dragRef.current.x1);
      const x1px = Math.max(dragRef.current.x0, dragRef.current.x1);
      if (!chart || x1px - x0px < 5) { setAvgResult(null); return; }
      const t0 = chart.xAxis[0].toValue(x0px - chart.plotLeft);
      const t1 = chart.xAxis[0].toValue(x1px - chart.plotLeft);
      const inRange = chartRows.filter((row) => {
        const ts = parseTs(row.record_time || row.recordTime);
        return ts !== null && ts >= t0 && ts <= t1;
      });
      const rows = selList.map((t) => {
        const vals = inRange.map((row) => applyValueCorrection(parseFloat(getSnapshotValue(row, t)), t)).filter((v) => !isNaN(v));
        if (!vals.length) return null;
        return { name: penName(t), color: penColor(t), avg: (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2) };
      }).filter(Boolean);
      setAvgResult(rows.length ? { x0: x0px, x1: x1px, count: inRange.length, rows } : null);
    };

    el.addEventListener('mousedown', onDown);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    return () => {
      el.removeEventListener('mousedown', onDown);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
  }, [chartRows, selList, tagColorMap, tags, cfgMap]);

  // ── 메모 ──
  const openMemoModal = (at = new Date()) => {
    if (MEMO_BLOCKED) return;
    setMemoForm({ name: '', desc: '', time: toLocalInput(at) });
    setMemoModalOpen(true);
  };
  // 차트 안을 더블클릭하면 그 시각으로 메모 창을 바로 연다
  const onChartDoubleClick = (e) => {
    const chart = chartRef.current?.chart;
    if (!chart || e.altKey || MEMO_BLOCKED) return;
    const ev = chart.pointer.normalize(e.nativeEvent);
    if (!chart.isInsidePlot(ev.chartX - chart.plotLeft, ev.chartY - chart.plotTop)) return;
    const ts = chart.xAxis[0].toValue(ev.chartX);
    if (!Number.isFinite(ts)) return;
    window.getSelection?.().removeAllRanges();
    openMemoModal(new Date(ts));
  };
  const saveMemo = async () => {
    if (!memoForm.name.trim()) { showToast('메모 제목을 입력하세요', 'error'); return; }
    if (!memoForm.time) { showToast('메모 시각을 입력하세요', 'error'); return; }
    try {
      // tb_temp_memo의 tc_user_code/tc_user_name은 NOT NULL이라 반드시 채워서 보내야 한다.
      // 이 앱은 서버 세션이 없어서(로그인 성공 시 사용자 정보만 내려주고 프론트가 브라우저에
      // 들고 있는 구조) 원본(sample_pro)처럼 세션에서 채울 수 없어 클라이언트가 직접 실어 보낸다.
      await createMemo({
        tcName: memoForm.name.trim(),
        tcDesc: memoForm.desc.trim(),
        tcRegtime: memoForm.time.replace('T', ' ') + ':00',
        tcUserCode: user?.userId,
        tcUserName: user?.userName,
      });
      setMemoModalOpen(false);
      fetchData();
    } catch (e) {
      showToast('메모 저장에 실패했습니다.', 'error');
    }
  };
  const toggleMemo = (tcCnt) => setMemoVisible((prev) => ({ ...prev, [tcCnt]: prev[tcCnt] === false }));
  const removeMemo = async (tcCnt) => {
    if (String(tcCnt).startsWith('demo-')) { showToast('예시 메모는 삭제할 수 없습니다.', 'error'); return; }
    if (!window.confirm('메모를 삭제하시겠습니까?')) return;
    try {
      await deleteMemo(tcCnt);
      fetchData();
    } catch (e) {
      showToast('메모 삭제에 실패했습니다.', 'error');
    }
  };

  // ── 트렌드 설정 저장 — 설비별 설정(JSON) + 바뀐 펜 이름(tb_temp_tag.trend_name) ──
  const savePenSettings = async ({ cfgs, renamed }) => {
    setPenSaving(true);
    try {
      await Promise.all(Object.entries(cfgs).map(([eq, c]) => saveTrendCfg(eq, JSON.stringify(c), user?.userName)));
      for (const r of renamed) {
        const t = r.tag;
        // eslint-disable-next-line no-await-in-loop
        await updateTrendTag(t.tempId, {
          tagName: t.tagName ?? '', address: t.address ?? '', plcId: t.plcId ?? '', colName: t.colName ?? '',
          trendName: r.name, equipId: t.equipId ?? '', scale: t.scale ?? '', enabled: t.enabled ?? 1,
        });
      }
      setCfgMap((prev) => ({ ...prev, ...cfgs }));
      if (renamed.length) {
        const nm = Object.fromEntries(renamed.map((r) => [r.tag.colName, r.name]));
        const apply = (list) => list.map((t) => (nm[t.colName] ? { ...t, trendName: nm[t.colName] } : t));
        setTags((prev) => apply(prev));
        if (realTagsRef.current) realTagsRef.current = { ...realTagsRef.current, tags: apply(realTagsRef.current.tags) };
      }
      setPenSetOpen(false);
      showToast('트렌드 설정을 저장했습니다.');
    } catch (e) {
      showToast(e.response?.data?.message ?? '트렌드 설정 저장에 실패했습니다.', 'error');
    } finally {
      setPenSaving(false);
    }
  };

  // ── PNG / CSV·XLS 내보내기 ──
  const savePng = () => {
    if (!chartBoxRef.current) return;
    html2canvas(chartBoxRef.current, { backgroundColor: '#ffffff', scale: 2, useCORS: true, logging: false }).then((canvas) => {
      const a = document.createElement('a');
      const now = new Date();
      a.href = canvas.toDataURL('image/png');
      a.download = `trend_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.png`;
      a.click();
    });
  };
  const saveXls = () => { chartRef.current?.chart?.downloadXLS(); };

  // ── 트렌드 설정(태그 관리) 팝업 ──
  // 켤 때마다 활성/비활성 태그를 전부 새로 받아온다(메인 태그 목록은 enabled=1만 걸러둬서 재사용 불가).
  const fetchSettingsTags = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const res = await getFullTagList();
      setSettingsTags(res.data ?? []);
    } catch (e) {
      showToast('트렌드 태그 목록을 불러오지 못했습니다.', 'error');
    } finally {
      setSettingsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openSettings = () => {
    setSettingsOpen(true);
    fetchSettingsTags();
  };

  // 팝업을 닫을 때 메인 화면의 태그 목록만 가볍게 다시 받는다 — 현재 보고 있는 설비 탭/선택은
  // 그대로 두고(마운트 시 초기 로직과 달리 첫 설비로 되돌리지 않는다) 목록만 최신화한다.
  const closeSettings = () => {
    setSettingsOpen(false);
    getTags().then((res) => setTags((res.data ?? []).filter((t) => t.enabled === 1))).catch(() => {});
  };

  const filteredSettingsTags = useMemo(() => {
    if (!settingsKeyword.trim()) return settingsTags;
    const k = settingsKeyword.trim().toLowerCase();
    return settingsTags.filter((t) =>
      t.tagName?.toLowerCase().includes(k) || t.trendName?.toLowerCase().includes(k) ||
      t.equipId?.toLowerCase().includes(k) || t.address?.toLowerCase().includes(k));
  }, [settingsTags, settingsKeyword]);

  const openSettingsCreate = () => {
    setSettingsEditing(null);
    setSettingsForm(EMPTY_SETTINGS_FORM);
    setSettingsFormError('');
    setSettingsFormOpen(true);
  };
  const openSettingsEdit = (tag) => {
    setSettingsEditing(tag);
    setSettingsForm({
      tagName: tag.tagName ?? '', address: tag.address ?? '', plcId: tag.plcId ?? '',
      colName: tag.colName ?? '', trendName: tag.trendName ?? '', equipId: tag.equipId ?? '',
      scale: tag.scale ?? '', enabled: tag.enabled ?? 1,
    });
    setSettingsFormError('');
    setSettingsFormOpen(true);
  };
  const handleSettingsDelete = async (tag) => {
    if (!window.confirm(`'${tag.tagName}' 태그를 삭제하시겠습니까? (스냅샷 컬럼은 데이터 보존을 위해 남습니다)`)) return;
    try {
      await deleteTrendTag(tag.tempId);
      showToast('삭제되었습니다.');
      fetchSettingsTags();
    } catch (e) {
      showToast(e.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };
  const handleSettingsToggleEnabled = async (tag) => {
    try {
      await updateTrendTag(tag.tempId, { ...tag, enabled: tag.enabled === 1 ? 0 : 1 });
      fetchSettingsTags();
    } catch (e) {
      showToast('상태 변경에 실패했습니다.', 'error');
    }
  };
  const handleSettingsSubmit = async (e) => {
    e.preventDefault();
    setSettingsFormError('');
    if (!settingsForm.tagName.trim()) { setSettingsFormError('태그 이름은 필수입니다.'); return; }
    if (!settingsForm.address.trim()) { setSettingsFormError('PLC 주소는 필수입니다.'); return; }
    if (!settingsForm.plcId.trim()) { setSettingsFormError('PLC ID는 필수입니다.'); return; }
    setSettingsSaving(true);
    try {
      if (settingsEditing) {
        await updateTrendTag(settingsEditing.tempId, settingsForm);
        showToast('수정되었습니다.');
      } else {
        await createTrendTag(settingsForm);
        showToast('등록되었습니다.');
      }
      setSettingsFormOpen(false);
      fetchSettingsTags();
    } catch (e) {
      setSettingsFormError(e.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSettingsSaving(false);
    }
  };

  const settingsColumns = useMemo(
    () => [
      {
        title: '태그', field: 'tagName', minWidth: 180,
        formatter: (cell) => {
          const row = cell.getRow().getData();
          return `<div class="mes-identity-cell"><div class="mes-identity-text">
              <div class="mes-identity-name">${row.trendName || row.tagName || ''}</div>
              <div class="mes-identity-sub">${row.tagName ?? ''}</div>
            </div></div>`;
        },
      },
      { title: '설비', field: 'equipId', width: 80, hozAlign: 'center' },
      { title: '주소', field: 'address', width: 80 },
      { title: 'PLC', field: 'plcId', width: 130 },
      { title: '보정식', field: 'scale', width: 80, hozAlign: 'center' },
      {
        title: '사용', field: 'enabled', width: 70, hozAlign: 'center',
        formatter: (cell) => {
          const on = cell.getValue() === 1;
          return `<span class="mes-badge ${on ? 'mes-badge-success' : 'mes-badge-danger'}" style="cursor:pointer">${on ? 'ON' : 'OFF'}</span>`;
        },
        cellClick: (e, cell) => handleSettingsToggleEnabled(cell.getRow().getData()),
      },
      {
        title: '관리', field: 'tempId', width: 110, hozAlign: 'center', headerSort: false,
        formatter: () => '<div class="mes-row-actions"><button class="mes-btn mes-btn-ghost tbl-edit">수정</button><button class="mes-btn mes-btn-ghost tbl-delete">삭제</button></div>',
        cellClick: (e, cell) => {
          const btn = e.target.closest('button');
          if (!btn) return;
          const row = cell.getRow().getData();
          if (btn.classList.contains('tbl-edit')) openSettingsEdit(row);
          if (btn.classList.contains('tbl-delete')) handleSettingsDelete(row);
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const periodLabel = isCustom
    ? `${fromTime.replace('T', ' ').slice(0, 16)} ~ ${toTime.replace('T', ' ').slice(0, 16)}`
    : PERIOD_LABEL[curPeriod];

  return (
    <div className="mes-page trend-page">
      {/* 머리 한 줄 — 제목 | 조회 기간 · 예시 데이터(글씨만) | 오른쪽 실시간 표시. 아이콘 · 알약 없음 */}
      <header className="trend-top">
        <h2 className="mes-page-title">TREND</h2>
        <span className="trend-top-info">
          <span>{periodLabel}</span>
          {demo && <span className="trend-top-note" title="1~6호기 예시 값으로 그린 차트입니다(저장되지 않음)">예시 데이터</span>}
        </span>
        {!isCustom && <span className="trend-top-live">실시간</span>}
      </header>

      <div className="trend-toolbar-card">
        <div className="trend-toolbar-row">
          <div className="trend-segmented">
            {Object.keys(PERIOD_LABEL).map((p) => (
              <button key={p} className={`trend-seg-btn${!isCustom && curPeriod === p ? ' active' : ''}`} onClick={() => setPeriod(p)}>
                {PERIOD_LABEL[p].replace('최근 ', '')}
              </button>
            ))}
          </div>

          <div className="trend-divider" />

          <div className="trend-range-group">
            <input type="datetime-local" className="trend-input" value={fromTime} onChange={(e) => setFromTime(e.target.value)} />
            <span>~</span>
            <input type="datetime-local" className="trend-input" value={toTime} onChange={(e) => setToTime(e.target.value)} />
            <button className="trend-btn" onClick={applyCustomRange}>적용</button>
            <button type="button" className="trend-btn" onClick={fetchData}>새로고침</button>
            <button
              type="button"
              className={`trend-btn trend-demo-btn${demo ? ' is-on' : ''}`}
              aria-pressed={demo}
              title={demo ? '실제 데이터로 돌아갑니다' : '1~6호기 예시 값으로 차트를 그려 봅니다(저장되지 않음)'}
              onClick={toggleDemo}
            >
              {demo ? '예시 데이터 끄기' : '예시 데이터 보기'}
            </button>
            <BigScreenButton page="/monitoring/trend" className="trend-btn" size={15} />
          </div>
        </div>

        <div className="trend-toolbar-sep" />

        <div className="trend-toolbar-row trend-equip-row">
          <span className="trend-row-label">설비</span>
          <div className="trend-tabs">
            {EQUIP_TABS.map((eq) => (
              <button key={eq} className={`trend-tab${curEquip === eq ? ' active' : ''}`} onClick={() => setEquip(eq)}>
                {eq === 'ALL' ? '전체' : eq}
              </button>
            ))}
          </div>
          <div className="trend-actions">
            <button className="trend-btn" onClick={() => setKpiOpen((v) => !v)}>
              {kpiOpen ? '현재 값 접기' : '현재 값'}
            </button>
            <button className="trend-btn" onClick={openSettings} disabled={demo} title={demo ? '예시 데이터 보기 중에는 설정할 수 없습니다' : undefined}>태그 관리</button>
            {!MEMO_BLOCKED && <button className="trend-btn" onClick={() => openMemoModal()} title="차트 안을 더블클릭해도 그 시각으로 메모를 남길 수 있습니다">메모</button>}
            <button className="trend-btn" onClick={savePng}>PNG</button>
            <button className="trend-btn" onClick={saveXls}>XLS</button>
          </div>
        </div>
      </div>

      {kpiOpen && (
        <div className="trend-kpi-card">
          <div className="trend-kpi-header">현재 값{kpiData.length > 0 ? ` · ${kpiData.length}` : ''}</div>
          <div className="trend-kpi-grid">
            {kpiData.length === 0 && <div className="trend-chart-empty" style={{ padding: '10px 0', gridColumn: '1 / -1' }}>선택된 태그가 없습니다.</div>}
            {kpiData.map((k) => (
              <div key={k.key} className="trend-kpi-item">
                <div className="trend-kpi-name" title={k.name}><span className="trend-tag-line" style={{ borderTopColor: k.color }} aria-hidden="true" />{k.name}</div>
                {k.na ? <div className="trend-kpi-na">값 없음</div> : (
                  <>
                    <div className="trend-kpi-last">{k.last}</div>
                    <div className="trend-kpi-meta">
                      <span><i>평균</i>{k.avg}</span><span><i>최저</i>{k.min}</span><span><i>최고</i>{k.max}</span>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="trend-body-grid">
        <div className="trend-tag-panel">
          <div className="trend-panel-tabs">
            <button
              type="button"
              className={`trend-panel-tab${tagPanelTab === 'tags' ? ' active' : ''}`}
              onClick={() => setTagPanelTab('tags')}
            >
              표시 태그<span className="trend-tag-count">{selList.length}</span>
            </button>
            <button
              type="button"
              className={`trend-panel-tab${tagPanelTab === 'memo' ? ' active' : ''} memo`}
              onClick={() => setTagPanelTab('memo')}
            >
              메모<span className="trend-tag-count memo">{memos.length}</span>
            </button>
          </div>

          {tagPanelTab === 'tags' ? (
            <>
              <div className="trend-search-box">
                <input placeholder="태그 검색" value={tagSearch} onChange={(e) => setTagSearch(e.target.value)} />
              </div>
              <div className="trend-tag-bulk">
                <button onClick={() => selectAll(true)}>전체선택</button>
                <button onClick={() => selectAll(false)}>전체해제</button>
              </div>
              <button type="button" className="trend-set-btn" onClick={() => setPenSetOpen(true)}>트렌드 설정</button>
              <div className="trend-tag-list">
                {filteredTagList.length === 0 && <div className="trend-tag-empty">태그 없음</div>}
                {filteredTagList.map((t) => {
                  const sel = !!selectedCols[t.colName];
                  const color = penColor(t);
                  return (
                    <div key={t.colName} className={`trend-tag-item${sel ? ' selected' : ''}`} onClick={() => toggleTag(t.colName)}>
                      {/* 차트 선과 같은 모양 — 짧은 선(설정값 SP 태그는 점선) */}
                      <span className={`trend-tag-line${isSpTag(t) ? ' is-dash' : ''}`} style={{ borderTopColor: color }} aria-hidden="true" />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="trend-tag-name">{penName(t)}</div>
                        <div className="trend-tag-sub">{t.colName || t.tagName}</div>
                      </div>
                      <span className="trend-tag-value">{latestValueByTag[t.colName] ?? '—'}</span>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="trend-tag-list">
              {memos.length === 0 && <div className="trend-tag-empty">등록된 메모가 없습니다.</div>}
              {memos.map((m) => {
                const vis = memoVisible[m.tcCnt] !== false;
                return (
                  <div key={m.tcCnt} className={`trend-memo-item${vis ? ' visible' : ' hidden'}`} onClick={() => toggleMemo(m.tcCnt)}>
                    <div className="trend-memo-item-top">
                      {m.tcUserName && <span className="trend-memo-item-user">{m.tcUserName}</span>}
                      <span className="trend-memo-item-title">{m.tcName}</span>
                      <button type="button" className="trend-memo-item-x" onClick={(e) => { e.stopPropagation(); removeMemo(m.tcCnt); }}>삭제</button>
                    </div>
                    {m.tcDesc && <div className="trend-memo-item-desc">{m.tcDesc}</div>}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="trend-chart-card">
          {tags.length === 0 ? (
            <div className="trend-chart-empty">
              등록된 태그가 없습니다.<br />상단 "태그 관리" 버튼에서 태그를 먼저 등록하세요.
            </div>
          ) : selList.length === 0 ? (
            <div className="trend-chart-empty">좌측에서 태그를 선택하세요</div>
          ) : loadError ? (
            <div className="trend-chart-error">데이터 로드 실패</div>
          ) : (
            <div ref={chartBoxRef} style={{ position: 'relative', flex: 1, minHeight: 0 }} onDoubleClick={onChartDoubleClick}>
              <HighchartsReact highcharts={Highcharts} options={chartOptions} ref={chartRef} containerProps={{ style: { height: '100%' } }} />
              {avgResult && !avgResult.dragging && (
                <div style={{
                  position: 'absolute', left: avgResult.x1 + 8, top: 40, zIndex: 10,
                  background: '#fff', border: '1px solid #c7cdd4', borderRadius: 2, padding: '8px 10px', minWidth: 190,
                  boxShadow: '0 1px 2px rgba(20,28,38,.06), 0 2px 6px rgba(20,28,38,.05)',
                }}>
                  <div style={{ fontWeight: 500, marginBottom: 6, fontSize: 12, color: '#1d2733' }}>구간 평균 <span style={{ fontWeight: 400, color: '#7d8793' }}>{avgResult.count}개 값</span></div>
                  {avgResult.rows.map((r) => (
                    <div key={r.name} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                      <div style={{ width: 12, borderTop: `2px solid ${r.color}`, flexShrink: 0 }} />
                      <span style={{ flex: 1, fontSize: 11.5, color: '#4d5966', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                      <span style={{ fontWeight: 500, fontVariantNumeric: 'tabular-nums', fontSize: 11.5, color: '#1d2733' }}>{r.avg}</span>
                    </div>
                  ))}
                  <div style={{ fontSize: 11, color: '#7d8793', marginTop: 6, borderTop: '1px solid #e1e4e8', paddingTop: 5, cursor: 'pointer' }} onClick={() => setAvgResult(null)}>닫기</div>
                </div>
              )}
              {avgResult?.dragging && (
                <div style={{ position: 'absolute', left: Math.min(avgResult.x0, avgResult.x1), top: 0, width: Math.abs(avgResult.x1 - avgResult.x0), height: '100%', background: 'rgba(52,59,69,.06)', borderLeft: '1px solid #7d8793', borderRight: '1px solid #7d8793', pointerEvents: 'none' }} />
              )}
            </div>
          )}
        </div>
      </div>

      {memoModalOpen && (
        <Modal
          title="메모 추가"
          onClose={() => setMemoModalOpen(false)}
          className="trend-memo-modal"
          footer={(
            <>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setMemoModalOpen(false)}>취소</button>
              <button type="submit" form="trend-memo-form" className="mes-btn mes-btn-primary">저장</button>
            </>
          )}
        >
          <form id="trend-memo-form" className="trend-memo-form" onSubmit={(e) => { e.preventDefault(); saveMemo(); }}>
            <label htmlFor="trend-memo-time">시각</label>
            <input id="trend-memo-time" type="datetime-local" value={memoForm.time} onChange={(e) => setMemoForm({ ...memoForm, time: e.target.value })} />
            {/* 사용자 — 로그인한 계정의 이름으로 고정(바꿀 수 없음) */}
            <label htmlFor="trend-memo-user">사용자</label>
            <input id="trend-memo-user" value={user?.userName ?? ''} readOnly tabIndex={-1} className="is-fixed" />
            <label htmlFor="trend-memo-name">제목</label>
            <input id="trend-memo-name" autoFocus value={memoForm.name} maxLength={10} placeholder="10자 이내" onChange={(e) => setMemoForm({ ...memoForm, name: e.target.value })} />
            <label htmlFor="trend-memo-desc">내용</label>
            <input id="trend-memo-desc" value={memoForm.desc} maxLength={100} onChange={(e) => setMemoForm({ ...memoForm, desc: e.target.value })} />
          </form>
        </Modal>
      )}

      {settingsOpen && (
        <Modal title="태그 관리" onClose={closeSettings} xl>
          <div className="mes-toolbar">
            <div className="mes-search">
              <IconSearch size={15} />
              <input placeholder="태그명·설비·주소 검색" value={settingsKeyword} onChange={(e) => setSettingsKeyword(e.target.value)} />
            </div>
            <span className="mes-page-desc">{settingsLoading ? '불러오는 중...' : `총 ${filteredSettingsTags.length}개`}</span>
            <button className="mes-btn mes-btn-primary" onClick={openSettingsCreate}>태그 등록</button>
          </div>
          <DataTable data={filteredSettingsTags} columns={settingsColumns} height={vh(58)} />
        </Modal>
      )}

      {settingsFormOpen && (
        <Modal title={settingsEditing ? '태그 수정' : '태그 등록'} onClose={() => setSettingsFormOpen(false)} large>
          <form onSubmit={handleSettingsSubmit} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="tr-tag-name">태그 이름<em>*</em></label></th>
                  <td><input id="tr-tag-name" value={settingsForm.tagName} onChange={(e) => setSettingsForm({ ...settingsForm, tagName: e.target.value })} /></td>
                  <th><label htmlFor="tr-tag-trend">트렌드 표시명</label></th>
                  <td><input id="tr-tag-trend" value={settingsForm.trendName} onChange={(e) => setSettingsForm({ ...settingsForm, trendName: e.target.value })} placeholder="예) 침탄_PV_1" /></td>
                </tr>
                <tr>
                  <th><label htmlFor="tr-tag-addr">PLC 주소<em>*</em></label></th>
                  <td><input id="tr-tag-addr" value={settingsForm.address} onChange={(e) => setSettingsForm({ ...settingsForm, address: e.target.value })} placeholder="예) D0" /></td>
                  <th><label htmlFor="tr-tag-plc">PLC ID<em>*</em></label></th>
                  <td><input id="tr-tag-plc" value={settingsForm.plcId} onChange={(e) => setSettingsForm({ ...settingsForm, plcId: e.target.value })} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="tr-tag-equip">설비</label></th>
                  <td><input id="tr-tag-equip" value={settingsForm.equipId} onChange={(e) => setSettingsForm({ ...settingsForm, equipId: e.target.value })} placeholder="예) MBF1" /></td>
                  <th><label htmlFor="tr-tag-col">컬럼명</label></th>
                  <td><input id="tr-tag-col" value={settingsForm.colName} onChange={(e) => setSettingsForm({ ...settingsForm, colName: e.target.value })} placeholder="비우면 자동 생성" /></td>
                </tr>
                <tr>
                  <th><label htmlFor="tr-tag-scale">보정식</label></th>
                  <td><input id="tr-tag-scale" value={settingsForm.scale} onChange={(e) => setSettingsForm({ ...settingsForm, scale: e.target.value })} placeholder="+50 / -100 / *0.01 / /2" /></td>
                  <th><label htmlFor="tr-tag-use">사용 여부</label></th>
                  <td>
                    <select id="tr-tag-use" value={settingsForm.enabled} onChange={(e) => setSettingsForm({ ...settingsForm, enabled: Number(e.target.value) })}>
                      <option value={1}>사용</option>
                      <option value={0}>중지</option>
                    </select>
                  </td>
                </tr>
              </tbody>
            </table>
            {settingsFormError && <div className="mes-error" style={{ marginTop: 4 }}>{settingsFormError}</div>}
            <div className="mes-modal-footer">
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setSettingsFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={settingsSaving}>{settingsSaving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      {penSetOpen && (
        <TrendSettingModal
          tags={tags.filter((t) => !isKgTag(t))}
          cfgMap={cfgMap}
          initialEquip={curEquip}
          colorOf={(t) => lineColorOf(t, tagColorMap, tags)}
          saving={penSaving}
          onSave={savePenSettings}
          onClose={() => setPenSetOpen(false)}
        />
      )}

      <Toast toast={toast} />
    </div>
  );
}
