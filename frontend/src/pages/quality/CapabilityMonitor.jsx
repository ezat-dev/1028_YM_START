import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { IconSettings, IconChevronUp, IconChevronDown, IconChevronLeft, IconChevronRight, IconPlayerPause, IconPlayerPlay, IconRefresh, IconLogout } from '@tabler/icons-react';
import { getSpecList, getCapability } from '../../api/quality/hardnessApi';
import logo from '../../assets/logo.svg';
import MENU_DATA from '../../constants/menuData';
import menuRoutes from '../../router/routes';
import { usePermissions } from '../../context/PermissionContext';
import { SidebarProvider } from '../../context/SidebarContext';
import { MonitorSlotContext } from '../../context/MonitorSlotContext';
import PermissionGate from '../../components/PermissionGate';
import {
  ChartViewContext, XbarChart, RChart, HistogramChart, RunChart, useBoxHeight, verdict, fmt, TARGET, equipLabel, subgroupText, groupByProduct, productKey,
} from './capability';
import { expectedPpm } from './capabilityInsights';
import './capabilityMonitor.css';

/*
 * 대형 모니터링 — 사이드바 없이 전체 화면. 설정에서 고른 화면(모니터링 메뉴 · CPK · PPK)을 차례로 돌려 보여 준다.
 *  - CPK · PPK는 최근에 측정한 규격부터 항목마다 한 장, 다른 모니터링 화면은 그 화면 그대로 한 장.
 *  - 한 바퀴 돌 때마다(그리고 5분마다) 규격·분석을 다시 불러와 새 측정이 바로 반영된다.
 *  - 모니터 크기에 맞춰 글자·차트를 키운다(화면 비율이 세로면 위아래로 쌓는다).
 *  - 키: Space 멈춤/재생 · ←/→ 이전/다음 · F 전체 화면
 */

const INTERVALS = [10, 20, 30, 60];
const PERIODS = [{ days: 30, label: '30일' }, { days: 90, label: '90일' }, { days: 180, label: '180일' }];
const REFRESH_MS = 5 * 60 * 1000;
const QUEUE_PAGE = 6; // 아래 목록에 한 번에 보이는 칸 수
const IDLE_MS = 4000;

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T00:00:00`;
const readNum = (key, def, allowed) => {
  try {
    const v = Number(localStorage.getItem(key));
    return allowed.includes(v) ? v : def;
  } catch {
    return def;
  }
};
const saveNum = (key, v) => { try { localStorage.setItem(key, String(v)); } catch { /* 저장 못 해도 동작 */ } };
const fullscreenOn = () => !!document.fullscreenElement;

// 돌릴 화면 — 모니터링 메뉴(사이드바와 같은 목록) + CPK · PPK. 이 PC에 남겨 다음에 열어도 그대로
const KINDS = ['cpk', 'ppk'];
const PAGE_ELEMENT = new Map(menuRoutes.filter((r) => r.path).map((r) => [`/${r.path}`, r.element]));
const PAGE_OPTIONS = [
  ...(MENU_DATA.find((g) => g.category === '모니터링')?.menus ?? [])
    .filter((m) => PAGE_ELEMENT.has(m.path))
    .map((m) => ({ id: m.path, name: m.name, menu: m.path })),
  { id: 'cpk', name: 'CPK 공정능력', kind: 'cpk', menu: '/quality/cpk' },
  { id: 'ppk', name: 'PPK 공정성능', kind: 'ppk', menu: '/quality/ppk' },
];
const PAGE_SECS = [{ sec: 30, label: '30초' }, { sec: 60, label: '1분' }, { sec: 120, label: '2분' }, { sec: 300, label: '5분' }];
// ── 화면별 상세 설정(설정 창 → 화면 옆 톱니바퀴) ──
const EQUIPS = ['MBF1', 'MBF2', 'MBF3', 'MBF4', 'MBF5', 'MBF6'];
const EQUIP_SECS = [{ sec: 10, label: '10초' }, { sec: 20, label: '20초' }, { sec: 30, label: '30초' }, { sec: 60, label: '1분' }];
// 호기 보기 — lap: 한 바퀴 돌 때마다 다음 호기 / each: 1~6호기를 차례로 다 보고 다음 화면 / all: 전체 호기 한 장
const EQUIP_MODES = {
  lap: { label: '바퀴마다 다음 호기', hint: '한 바퀴 돌 때마다 MBF1 → MBF2 → … 순서로 바뀝니다' },
  each: { label: '1~6호기 모두', hint: '1~6호기를 차례로 보여 준 뒤 다음 화면으로 넘어갑니다' },
  all: { label: '전체 호기 한 장', hint: '모든 호기를 한 차트에 같이 그립니다' },
};
const TREND_PERIODS = [{ key: '1h', label: '1시간' }, { key: '6h', label: '6시간' }, { key: '24h', label: '24시간' }, { key: '3d', label: '3일' }, { key: '7d', label: '7일' }];
const RANK_PERIODS = [{ key: 'today', label: '오늘' }, { key: 'd3', label: '3일' }, { key: 'week', label: '7일' }, { key: 'month', label: '1개월' }];
const DETAIL = {
  '/monitoring/integrated': { modes: ['lap', 'each'], def: { equipMode: 'lap', equipSec: 20 } },
  '/monitoring/trend': { modes: ['all', 'lap', 'each'], def: { equipMode: 'all', equipSec: 20, period: '6h' } },
  '/monitoring/alarmRank': { def: { period: 'today', fromHour: 0 } },
};
const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const saveJson = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 저장 못 해도 동작 */ } };
/** 저장된 도는 순서 — 처음이면 메뉴 순서. 목록에 새로 생긴 화면은 뒤에 붙인다 */
const readOrder = () => {
  const v = readJson('hd-mon-order');
  const ids = PAGE_OPTIONS.map((p) => p.id);
  const kept = Array.isArray(v) ? v.filter((id) => ids.includes(id)) : [];
  return [...kept, ...ids.filter((id) => !kept.includes(id))];
};
/**
 * 저장된 화면 목록 — 처음이면 들어온 화면 하나. 어느 화면의 '대형 모니터링' 단추로 들어왔는데
 * 그 화면이 목록에 없으면 넣어 저장한다(누른 화면부터 보여야 하니까)
 */
const readPages = (startId) => {
  const v = readJson('hd-mon-pages');
  const ok = Array.isArray(v) ? v.filter((id) => PAGE_OPTIONS.some((p) => p.id === id)) : [];
  if (!ok.length) return [startId];
  if (ok.includes(startId)) return ok;
  const next = [...ok, startId];
  saveJson('hd-mon-pages', next);
  return next;
};
/** 저장된 상세 설정 — 화면마다 기본값 위에 덮어쓴다 */
const readDetail = () => {
  const v = readJson('hd-mon-detail') ?? {};
  return Object.fromEntries(Object.entries(DETAIL).map(([id, d]) => [id, { ...d.def, ...(v?.[id] ?? {}) }]));
};
/** 이 지수를 계산할 데이터가 있나 — CPK는 부분군, PPK는 측정값 2개 이상 */
const hasKind = (cap, k) => !!cap && (k === 'cpk' ? cap.subgroupCount > 0 : cap.totalCount > 1);
const kindTitle = (k) => `${k.toUpperCase()} ${k === 'cpk' ? '공정능력' : '공정성능'} 모니터링`;

/** 화면 크기 → 차트 글자 배율 (1920×1080 기준, 넓이 비례 — 4:3·세로 모니터도 너무 작아지지 않게) */
const scaleOf = () => Math.min(2.4, Math.max(0.9, Math.sqrt((window.innerWidth * window.innerHeight) / (1920 * 1080)) * 1.2));

export default function CapabilityMonitor() {
  const params = useParams();
  const [search] = useSearchParams();
  // 처음 보여 줄 화면 — /monitor/cpk · /monitor/ppk, 또는 /monitor/show?page=/monitoring/…
  const startId = params.kind === 'cpk' || params.kind === 'ppk'
    ? params.kind
    : (PAGE_OPTIONS.some((p) => p.id === search.get('page')) ? search.get('page') : 'cpk');
  const navigate = useNavigate();
  const { loading: permLoading, byPath } = usePermissions();

  const [pool, setPool] = useState(null); // 불러온 경도 항목 [{ key, spec, cap }]
  const [pages, setPages] = useState(() => readPages(startId)); // 돌릴 화면(id)
  const [order, setOrder] = useState(readOrder); // 도는 순서(id)
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [interval, setIntervalSec] = useState(() => readNum('hd-mon-interval', 20, INTERVALS));
  const [pageSec, setPageSec] = useState(() => readNum('hd-mon-page-sec', 60, PAGE_SECS.map((p) => p.sec)));
  const [days, setDays] = useState(() => readNum('hd-mon-days', 90, PERIODS.map((p) => p.days)));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState(null);
  const [period, setPeriod] = useState(null); // 조회 기간 { from, to }
  const [now, setNow] = useState(() => new Date());
  const [idle, setIdle] = useState(false);
  const [scale, setScale] = useState(scaleOf);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [detail, setDetail] = useState(readDetail); // 화면별 상세 설정
  const [lap, setLap] = useState(0); // 몇 바퀴째 — '바퀴마다 다음 호기'에 쓴다
  const curIdRef = useRef(null);
  const startedRef = useRef(false);

  // 볼 권한이 있는 화면만 고를 수 있고 돈다
  const allowed = useMemo(() => order
    .map((id) => PAGE_OPTIONS.find((p) => p.id === id))
    .filter((p) => p && byPath.get(p.menu)?.canRead), [order, byPath]);
  const chosen = useMemo(() => allowed.filter((p) => pages.includes(p.id)), [allowed, pages]);
  const needCap = chosen.some((p) => p.kind);

  // ── 불러오기: CPK·PPK 화면을 돌릴 때만. 측정이 있는 규격을 최근 측정순으로 ──
  const loadAll = useCallback(async () => {
    if (!needCap) return;
    setLoading(true);
    setError('');
    try {
      const res = await getSpecList('', '');
      // CPK · PPK는 설비로 나누지 않고 제품(품번 · 검사 항목)으로만 — 같은 제품의 호기 규격을 하나로
      const specs = (groupByProduct(res.data ?? []) ?? [])
        .filter((s) => s.measCount > 0)
        .sort((a, b) => String(b.lastMeasDt ?? '').localeCompare(String(a.lastMeasDt ?? '')));
      const from = new Date();
      from.setDate(from.getDate() - (days - 1));
      const to = new Date();
      to.setDate(to.getDate() + 1);
      setPeriod({ from: new Date(from), to: new Date() });
      const caps = await Promise.all(specs.map((s) => getCapability(s.specId, isoDay(from), isoDay(to), 'product')
        .then((r) => r.data).catch(() => null)));
      // 한 번 불러오면 CPK·PPK 값이 같이 온다
      setPool(specs
        .map((spec, i) => ({ key: productKey(spec), spec, cap: caps[i] }))
        .filter((x) => KINDS.some((k) => hasKind(x.cap, k))));
      setUpdatedAt(new Date());
    } catch (err) {
      setError(err?.response?.data?.message ?? '데이터를 불러오지 못했습니다.');
      setPool((v) => v ?? []);
    } finally {
      setLoading(false);
    }
  }, [days, needCap]);

  useEffect(() => { loadAll(); }, [loadAll]);
  useEffect(() => {
    const t = setInterval(loadAll, REFRESH_MS);
    return () => clearInterval(t);
  }, [loadAll]);

  // 돌리는 순서 = 고른 화면 순서. CPK·PPK 화면은 경도 항목마다 한 장씩, 나머지 화면은 한 장
  const items = useMemo(() => {
    if (permLoading) return null;
    if (needCap && !pool) return null;
    return chosen.flatMap((p) => {
      if (p.kind) return pool.filter((x) => hasKind(x.cap, p.kind)).map((x) => ({ ...x, type: 'cap', kind: p.kind, page: p, id: `${p.id}|${x.key}` }));
      // 호기가 있는 화면 — 상세 설정의 호기 보기에 따라 한 장(이번 바퀴 호기 · 전체) 또는 호기마다 한 장
      const d = detail[p.id];
      if (d?.equipMode === 'each') return EQUIPS.map((e) => ({ type: 'page', page: p, id: `${p.id}|${e}`, equip: e, dwell: d.equipSec }));
      if (d?.equipMode === 'lap') return [{ type: 'page', page: p, id: p.id, equip: EQUIPS[lap % EQUIPS.length], lap: true }];
      return [{ type: 'page', page: p, id: p.id, equip: d?.equipMode === 'all' ? 'ALL' : undefined }];
    });
  }, [permLoading, needCap, pool, chosen, detail, lap]);
  const count = items?.length ?? 0;
  const current = count ? items[Math.min(idx, count - 1)] : null;
  const mixed = chosen.length > 1;
  // 목록이 바뀌면(다시 불러옴 · 설정 변경) 보던 화면에서 이어서. 처음엔 주소의 지수(/monitor/ppk 등)부터
  useEffect(() => {
    if (!items) return;
    // 처음 목록이 생기면 들어온 화면(누른 화면)부터. 그 뒤 목록이 바뀌면(데이터 · 권한 로드, 설정 변경) 보던 장을 그대로
    if (!items.length) return;
    const keep = startedRef.current ? items.findIndex((x) => x.id === curIdRef.current) : -1;
    startedRef.current = true;
    const next = keep >= 0 ? keep : Math.max(0, items.findIndex((x) => x.page.id === startId));
    // 고른 장을 바로 적어 둔다 — 개발 모드(StrictMode)는 이 효과를 두 번 돌리는데, 두 번째에 아직 첫 장 값을 보고 되돌아가지 않게
    curIdRef.current = items[next]?.id ?? null;
    setIdx(next);
  }, [items, startId]);
  // 지금 보는 장 — 렌더 때 바로 적어 둔다(효과로 적으면 목록이 연달아 바뀔 때 한 박자 늦은 값을 보고 첫 장으로 돌아감)
  curIdRef.current = current?.id ?? null;

  const togglePage = (id) => {
    const next = pages.includes(id) ? pages.filter((x) => x !== id) : [...pages, id];
    if (!next.some((x) => allowed.some((p) => p.id === x))) return; // 하나는 남긴다
    setPages(next);
    saveJson('hd-mon-pages', next);
  };
  // 순서 바꾸기 — 보이는 목록에서 바로 위/아래 화면과 자리를 맞바꾼다
  const movePage = (id, delta) => {
    const list = allowed.map((p) => p.id);
    const i = list.indexOf(id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    const a = list[i];
    const b = list[j];
    const next = order.map((x) => (x === a ? b : x === b ? a : x));
    setOrder(next);
    saveJson('hd-mon-order', next);
  };

  // ── 자동 전환 — 한 바퀴 돌면 다시 불러온다. CPK·PPK는 '전환 간격', 다른 화면은 '화면 유지' 시간 ──
  const dwell = current?.dwell ?? (current?.type === 'page' ? pageSec : interval);
  // 한 장뿐이어도 '바퀴마다 다음 호기'면 돈다(바퀴가 돌아야 호기가 바뀜)
  const canRun = count > 1 || !!items?.some((x) => x.lap);
  const go = useCallback((delta) => {
    if (!count) return;
    const n = (Math.min(idx, count - 1) + delta + count) % count;
    // 한 바퀴 다 돌면 — 다음 호기로, CPK·PPK는 다시 불러온다
    if (delta > 0 && n === 0) { setLap((l) => l + 1); loadAll(); }
    setIdx(n);
  }, [count, idx, loadAll]);

  useEffect(() => {
    if (paused || !canRun) return undefined;
    const t = setTimeout(() => go(1), dwell * 1000);
    return () => clearTimeout(t);
  }, [paused, canRun, dwell, idx, go, lap]);

  // ── 시계 · 전체 화면 · 화면 크기 · 마우스 안 움직이면 조작부 숨김 ──
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const onResize = () => setScale(scaleOf());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useEffect(() => {
    let t;
    const wake = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), IDLE_MS);
    };
    wake();
    window.addEventListener('pointermove', wake);
    window.addEventListener('keydown', wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
    };
  }, []);

  // F 키로 전체 화면을 끈 건 '창 모드로 보기' — 나가기로 치지 않는다
  const fsOffByKey = useRef(false);
  const toggleFs = useCallback(() => {
    if (fullscreenOn()) { fsOffByKey.current = true; document.exitFullscreen?.(); }
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      // 입력 칸 · 설정 창 · 끼워 넣은 화면 안에서 누른 키는 그 화면 몫
      if (e.target.closest?.('input, select, textarea, .hm-pop, .hm-page')) return;
      if (e.key === ' ') { e.preventDefault(); setPaused((p) => !p); }
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'f' || e.key === 'F') toggleFs();
      // 창 모드일 때 Esc = 나가기(설정 창이 열려 있으면 설정 창만 닫는다)
      if (e.key === 'Escape' && !fullscreenOn() && !settingsOpen) exitRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, toggleFs, settingsOpen]);

  const leaving = useRef(false);
  const exit = () => {
    if (leaving.current) return;
    leaving.current = true;
    if (fullscreenOn()) document.exitFullscreen?.().catch(() => {});
    if (current?.type === 'page') navigate(current.page.menu);
    else navigate(`/quality/${current?.kind ?? 'cpk'}${current ? `?specId=${current.spec.specId}` : ''}`);
  };
  const exitRef = useRef(exit);
  exitRef.current = exit;
  // 전체 화면에서 Esc — 브라우저가 키를 먼저 가져가 전체 화면만 풀리므로, 풀리는 순간을 잡아 나가기로 이어 준다
  useEffect(() => {
    const onFs = () => {
      if (fullscreenOn()) return;
      if (fsOffByKey.current) { fsOffByKey.current = false; return; }
      exitRef.current();
    };
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // 밝은 바탕(앱 기본 차트 색) — 대형 화면이라 글자만 키우고, 그리는 애니메이션은 끈다(still)
  const view = useMemo(() => ({ scale, still: true }), [scale]);
  const startPage = PAGE_OPTIONS.find((p) => p.id === startId);
  const title = current
    ? (current.type === 'page' ? `${current.page.name}${current.equip && current.equip !== 'ALL' ? ` · ${current.equip}` : ''}` : kindTitle(current.kind))
    : (startPage?.kind ? kindTitle(startPage.kind) : startPage?.name ?? '대형 모니터링');

  return (
    <div className={`hm-root${idle && !settingsOpen ? ' is-idle' : ''}${paused && canRun ? ' is-paused' : ''}`}>
      <header className="hm-head">
        <div className="hm-brand">
          <img className="hm-logo" src={logo} alt="YOUNG MOBILITY" />
          <div className="hm-brand-text">
            <h1>{title}</h1>
            {current?.type !== 'page' && <span className="hm-brand-meta">경도 · 최근 {days}일</span>}
          </div>
        </div>

        <div className="hm-clock">
          <b>{pad(now.getHours())}:{pad(now.getMinutes())}<small>:{pad(now.getSeconds())}</small></b>
          <span>{now.getFullYear()}.{pad(now.getMonth() + 1)}.{pad(now.getDate())} {'일월화수목금토'[now.getDay()]}요일</span>
        </div>
      </header>

      {!current ? (
        <div className="hm-empty">
          {items == null || loading
            ? '불러오는 중…'
            : error || (chosen.length
              ? `최근 ${days}일 안에 ${chosen.filter((p) => p.kind).map((p) => p.kind.toUpperCase()).join(' · ')}를 계산할 완료 측정이 없습니다.`
              : '설정(톱니바퀴)에서 돌릴 화면을 골라 주세요.')}
        </div>
      ) : current.type === 'page' ? (
        // 같은 화면의 호기만 바뀔 때는 다시 그리지 않고 호기만 넘긴다(key = 화면)
        <EmbeddedPage key={current.page.id} page={current.page} equip={current.equip} cfg={detail[current.page.id]} />
      ) : (
        <ChartViewContext.Provider value={view}>
          <Slide key={current.id} item={current} kind={current.kind} period={period} days={days} />
        </ChartViewContext.Provider>
      )}

      <footer className="hm-foot">
        {/* 한 번에 QUEUE_PAGE개씩 — 지금 보는 화면이 있는 묶음으로 넘어간다(잘린 칸 없이) */}
        <div className="hm-queue-view">
          <ol className="hm-queue" style={{ transform: `translateX(-${Math.floor(Math.min(idx, Math.max(count - 1, 0)) / QUEUE_PAGE) * 100}%)` }}>
          {items?.map((x, i) => {
            const on = i === idx;
            return (
              <li key={x.id}>
                <button type="button" className={`hm-tile${on ? ' is-on' : ''}${on && !canRun ? ' is-still' : ''}`} onClick={() => setIdx(i)} aria-current={on ? 'true' : undefined}>
                  {x.type === 'page' ? (
                    <>
                      {/* 화면 이름 한 줄만. '1~6호기 모두'로 호기마다 한 칸일 때만 이름 뒤에 호기(칸끼리 구분되게) */}
                      <span className="hm-tile-name is-page">{x.page.name}{x.equip && !x.lap && x.equip !== 'ALL' ? ` · ${x.equip}` : ''}</span>
                    </>
                  ) : (
                    <>
                      <span className="hm-tile-name">{x.spec.partNo}{x.spec.productName ? ` · ${x.spec.productName}` : ''}</span>
                      <span className="hm-tile-item">{x.spec.itemName}{mixed ? ` · ${x.kind.toUpperCase()}` : ''}</span>
                    </>
                  )}
                  {on && canRun && (
                    <i
                      key={`${idx}-${dwell}-${updatedAt?.getTime()}`}
                      className={`hm-progress${paused ? ' is-paused' : ''}`}
                      style={{ animationDuration: `${dwell}s` }}
                    />
                  )}
                </button>
              </li>
            );
          })}
          </ol>
        </div>
          {/* 조작 단추 — 아래 줄 오른쪽 끝(설정 · 이전 · 멈춤 · 다음 · 새로고침 · 나가기). 마우스를 안 움직이면 숨는다 */}
          {/* 두 줄 — 위: 이전 · 멈춤 · 다음, 아래: 설정 · 새로고침 · 나가기 */}
          <div className="hm-controls">
            {/* 마우스가 멈추면 단추 대신 보이는 순서 — 지금 / 전체 */}
            <div className="hm-pos" aria-hidden="true"><span>{count ? Math.min(idx, count - 1) + 1 : 0}<small>/ {count}</small></span></div>
            <div className="hm-seg" role="group" aria-label="전환">
              <button type="button" className="hm-icon" onClick={() => go(-1)} disabled={!canRun} aria-label="이전" title="이전 (←)"><IconChevronLeft stroke={1.8} aria-hidden="true" /></button>
              <button type="button" className={`hm-icon${paused ? ' is-on' : ''}`} onClick={() => setPaused((p) => !p)} disabled={!canRun} aria-label={paused ? '재생' : '멈춤'} aria-pressed={paused} title={paused ? '재생 (Space)' : '멈춤 (Space)'}>
                {paused ? <IconPlayerPlay stroke={1.8} aria-hidden="true" /> : <IconPlayerPause stroke={1.8} aria-hidden="true" />}
              </button>
              <button type="button" className="hm-icon" onClick={() => go(1)} disabled={!canRun} aria-label="다음" title="다음 (→)"><IconChevronRight stroke={1.8} aria-hidden="true" /></button>
            </div>
            <div className="hm-controls-row">
              <MonitorSettings
                open={settingsOpen}
                onOpenChange={setSettingsOpen}
                options={allowed}
                pages={pages}
                onTogglePage={togglePage}
                onMovePage={movePage}
                interval={interval}
                pageSec={pageSec}
                days={days}
                onInterval={(v) => { setIntervalSec(v); saveNum('hd-mon-interval', v); }}
                onPageSec={(v) => { setPageSec(v); saveNum('hd-mon-page-sec', v); }}
                onDays={(v) => { setDays(v); saveNum('hd-mon-days', v); }}
                detail={detail}
                onDetail={(id, patch) => setDetail((all) => {
                  const next = { ...all, [id]: { ...all[id], ...patch } };
                  saveJson('hd-mon-detail', next);
                  return next;
                })}
              />
              {needCap && (
                <button type="button" className="hm-btn hm-icon" onClick={loadAll} disabled={loading} aria-label="새로고침" title={loading ? '불러오는 중' : '새로고침 (CPK · PPK 다시 불러오기)'}>
                  <IconRefresh stroke={1.7} aria-hidden="true" />
                </button>
              )}
              {/* 전체 화면은 F 키로 켜고 끈다. 나가기는 전체 화면을 풀고 보던 화면의 메뉴로 돌아간다 */}
              <button type="button" className="hm-btn hm-icon" onClick={exit} aria-label="나가기" title="나가기 (보던 화면의 메뉴로)">
                <IconLogout stroke={1.6} aria-hidden="true" />
              </button>
            </div>
          </div>
      </footer>
    </div>
  );
}

/**
 * 모니터링 메뉴 화면을 그대로 끼워 넣는다 — 사이드바 없이, 앱과 같은 바탕 · 글자 크기로.
 * 화면이 쓰는 사이드바 상태(전체화면 단추 등)는 여기 안에서만 따로 둔다.
 */
function EmbeddedPage({ page, equip, cfg }) {
  const Element = PAGE_ELEMENT.get(page.id);
  const slot = useMemo(() => ({ equip, cfg }), [equip, cfg]);
  return (
    <main className="hm-page">
      <SidebarProvider embedded>
        <MonitorSlotContext.Provider value={slot}>
          <PermissionGate menuPath={page.menu}>
            {Element ? <Element /> : null}
          </PermissionGate>
        </MonitorSlotContext.Provider>
      </SidebarProvider>
    </main>
  );
}

/**
 * 설정(톱니바퀴) — 돌릴 화면 · 전환 간격 · 화면 유지 · 조회 기간.
 * 고르면 바로 적용되고 이 PC(localStorage)에 남아 다음에 열어도 그대로다. 바깥을 누르거나 Esc로 닫는다.
 */
function MonitorSettings({ open, onOpenChange, options, pages, onTogglePage, onMovePage, interval, pageSec, days, onInterval, onPageSec, onDays, detail, onDetail }) {
  const boxRef = useRef(null);
  const [detailId, setDetailId] = useState(null); // 상세 설정을 펼친 화면
  const detailPage = options.find((p) => p.id === detailId);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!boxRef.current?.contains(e.target)) onOpenChange(false); };
    const onKey = (e) => { if (e.key === 'Escape') onOpenChange(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange]);

  return (
    <div className="hm-settings" ref={boxRef}>
      <button
        type="button"
        className={`hm-btn hm-gear${open ? ' is-open' : ''}`}
        onClick={() => onOpenChange(!open)}
        aria-label="설정"
        aria-expanded={open}
        title="설정 (돌릴 화면 · 전환 간격)"
      >
        <IconSettings stroke={1.6} aria-hidden="true" />
      </button>
      {open && (
        <div className="hm-pop" role="dialog" aria-label="모니터링 설정">
          {/* 상세 설정은 목록 왼쪽에 — 단추가 화면 오른쪽 끝이라 창이 왼쪽으로 넓어진다 */}
          {detailPage && <DetailPanel page={detailPage} cfg={detail[detailPage.id]} onChange={(patch) => onDetail(detailPage.id, patch)} />}
          <div className="hm-pop-main">
          <div className="hm-pick">
            <div className="hm-pick-head">화면 구성</div>
            <ul className="hm-pick-list">
              {options.map((p, i) => (
                <li key={p.id}>
                  {/* 상세 설정이 있는 화면만 톱니바퀴(체크 왼쪽) — 누르면 목록 왼쪽에 상세 설정 */}
                  {DETAIL[p.id] ? (
                    <button type="button" className={`hm-pick-gear${detailId === p.id ? ' is-on' : ''}`} aria-pressed={detailId === p.id}
                      onClick={() => setDetailId((v) => (v === p.id ? null : p.id))} aria-label={`${p.name} 상세 설정`} title="상세 설정">
                      <IconSettings stroke={1.7} aria-hidden="true" />
                    </button>
                  ) : <span className="hm-pick-gear-gap" aria-hidden="true" />}
                  <label>
                    <input type="checkbox" checked={pages.includes(p.id)} onChange={() => onTogglePage(p.id)} />
                    <b>{p.name}</b>
                    {p.kind && <small>경도 항목마다 한 장</small>}
                  </label>
                  <span className="hm-order">
                    <button type="button" onClick={() => onMovePage(p.id, -1)} disabled={i === 0} aria-label={`${p.name} 위로`} title="위로"><IconChevronUp stroke={1.8} aria-hidden="true" /></button>
                    <button type="button" onClick={() => onMovePage(p.id, 1)} disabled={i === options.length - 1} aria-label={`${p.name} 아래로`} title="아래로"><IconChevronDown stroke={1.8} aria-hidden="true" /></button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="hm-pop-row">
            <span>화면 유지</span>
            <div className="hm-seg" role="group" aria-label="모니터링 화면 유지 시간">
              {PAGE_SECS.map((p) => (
                <button key={p.sec} type="button" className={p.sec === pageSec ? 'is-on' : ''} aria-pressed={p.sec === pageSec} onClick={() => onPageSec(p.sec)}>{p.label}</button>
              ))}
            </div>
          </div>
          {/* CPK · PPK 화면에만 쓰는 값 — 다른 모니터링 화면은 각 화면이 원래 불러오는 기간 그대로 */}
          <div className="hm-pop-group" role="group" aria-label="CPK · PPK 설정">
            <div className="hm-pop-group-title">CPK · PPK</div>
            <div className="hm-pop-row">
              <span>전환 간격</span>
              <div className="hm-seg" role="group" aria-label="CPK · PPK 전환 간격">
                {INTERVALS.map((s) => (
                  <button key={s} type="button" className={s === interval ? 'is-on' : ''} aria-pressed={s === interval} onClick={() => onInterval(s)}>{s}초</button>
                ))}
              </div>
            </div>
            <div className="hm-pop-row">
              <span>조회 기간</span>
              <div className="hm-seg" role="group" aria-label="조회 기간">
                {PERIODS.map((p) => (
                  <button key={p.days} type="button" className={p.days === days ? 'is-on' : ''} aria-pressed={p.days === days} onClick={() => onDays(p.days)}>{p.label}</button>
                ))}
              </div>
            </div>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 한 줄 버튼 묶음(하나 고르기) */
function Seg({ label, options, value, onPick }) {
  return (
    <div className="hm-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" className={o.key === value ? 'is-on' : ''} aria-pressed={o.key === value} onClick={() => onPick(o.key)}>{o.label}</button>
      ))}
    </div>
  );
}

/** 화면별 상세 설정 — 설정 창 왼쪽에 붙는 칸 */
function DetailPanel({ page, cfg, onChange }) {
  const d = DETAIL[page.id];
  return (
    <section className="hm-detail" aria-label={`${page.name} 상세 설정`}>
      <div className="hm-pick-head">{page.name}</div>
      {d.modes && (
        <>
          <div className="hm-pop-row">
            <span>호기</span>
            <Seg label="호기 보기" options={d.modes.map((k) => ({ key: k, label: EQUIP_MODES[k].label }))} value={cfg.equipMode} onPick={(k) => onChange({ equipMode: k })} />
          </div>
          <p className="hm-detail-hint">{EQUIP_MODES[cfg.equipMode]?.hint}</p>
          {cfg.equipMode === 'each' && (
            <div className="hm-pop-row">
              <span>호기마다</span>
              <Seg label="호기마다 보여 줄 시간" options={EQUIP_SECS.map((o) => ({ key: o.sec, label: o.label }))} value={cfg.equipSec} onPick={(v) => onChange({ equipSec: v })} />
            </div>
          )}
        </>
      )}
      {page.id === '/monitoring/trend' && (
        <div className="hm-pop-row">
          <span>기간</span>
          <Seg label="TREND 기간" options={TREND_PERIODS} value={cfg.period} onPick={(k) => onChange({ period: k })} />
        </div>
      )}
      {page.id === '/monitoring/alarmRank' && (
        <>
          <div className="hm-pop-row">
            <span>기간</span>
            <Seg label="경보랭킹 기간" options={RANK_PERIODS} value={cfg.period} onPick={(k) => onChange({ period: k })} />
          </div>
          {cfg.period === 'today' && (
            <>
              <div className="hm-pop-row">
                <span>오늘 시작</span>
                <select className="hm-hour" value={cfg.fromHour} onChange={(e) => onChange({ fromHour: Number(e.target.value) })} aria-label="오늘 몇 시부터">
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{pad(h)}시부터</option>)}
                </select>
              </div>
              <p className="hm-detail-hint">그 시각 전이면 어제 같은 시각부터 셉니다</p>
            </>
          )}
        </>
      )}
      {cfg.equipMode !== 'each' && <p className="hm-detail-hint">화면에 머무는 시간은 왼쪽 '화면 유지'를 따릅니다</p>}
    </section>
  );
}

const md = (d) => (d ? `${d.getMonth() + 1}/${d.getDate()}` : '-');
const ymdDot = (d) => (d ? `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}` : '-');
const SCALE_MAX = 2.5;
const TICKS = [0, 0.5, 1, 1.5, 2, 2.5];

/** 규격 하나 — 왼쪽 규격·지수·통계, 오른쪽 차트 두 개 */
function Slide({ item, kind, period, days }) {
  const { spec, cap } = item;
  const isCpk = kind === 'cpk';
  const s = cap.spec ?? {};
  const d = s.decimals ?? 1;
  const unit = s.unit ?? '';
  const value = isCpk ? cap.cpk : cap.ppk;
  const v = verdict(value, kind);
  const target = TARGET[kind];
  const sigma = isCpk ? cap.sigmaWithin : cap.sigmaOverall;
  const ppm = expectedPpm(cap.mean, sigma, s.lsl, s.usl);
  const pct = (x) => `${Math.max(0, Math.min(100, (x / SCALE_MAX) * 100))}%`;
  const few = isCpk ? cap.subgroupCount < cap.minSubgroups : cap.totalCount < 30;
  // 중심값(CL): 목표값이 있으면 목표, 없으면 규격 가운데
  const cl = s.target ?? (s.lsl != null && s.usl != null ? (s.lsl + s.usl) / 2 : null);
  const shift = cl != null && cap.mean != null ? cap.mean - cl : null;
  const ppmText = !ppm ? '-' : ppm.total < 0.1 ? '< 0.1' : ppm.total < 10 ? ppm.total.toFixed(1) : Math.round(ppm.total).toLocaleString('ko-KR');
  const num = (x, dec = d) => (x == null ? '-' : Number(x).toFixed(dec));
  // 실제 측정 기간(첫 측정 ~ 마지막 측정)
  const dts = (cap.subgroups ?? []).map((g) => g.measDt).filter(Boolean).sort();
  const first = dts.length ? new Date(dts[0]) : null;
  const last = dts.length ? new Date(dts[dts.length - 1]) : null;
  const lots = new Set((cap.subgroups ?? []).map((g) => g.measId)).size;
  // 관리 이탈 — CPK: X̄·R 관리도의 UCL/LCL 밖 부분군 수. PPK: 관리 한계가 없으니 평균 ±3σ 밖 개별값 수
  const groups = cap.subgroups ?? [];
  const outCtl = isCpk
    ? groups.filter((g) => (cap.uclX != null && g.mean > cap.uclX) || (cap.lclX != null && g.mean < cap.lclX)
      || (cap.uclR != null && g.range > cap.uclR) || (cap.lclR != null && g.range < cap.lclR)).length
    : (cap.mean != null && sigma ? groups.flatMap((g) => g.values ?? []).filter((x) => Math.abs(x - cap.mean) > 3 * sigma).length : null);
  const outBase = isCpk ? cap.subgroupCount : cap.totalCount;
  // 치우친 쪽 — 상한·하한 쪽 능력 중 작은 쪽(한쪽 규격이면 있는 쪽)
  const up = isCpk ? cap.cpu : cap.ppu;
  const low = isCpk ? cap.cpl : cap.ppl;
  const side = up == null && low == null ? null
    : low == null || (up != null && up <= low)
      ? { name: isCpk ? 'CPU' : 'PPU', val: up, dir: '상한 쪽' }
      : { name: isCpk ? 'CPL' : 'PPL', val: low, dir: '하한 쪽' };

  return (
    <main className="hm-main">
      <section className="hm-side">
        {/* 규격 */}
        <div className="hm-spec">
          <div className="hm-spec-title">
            {!spec.byProduct && <span className="hm-spec-eq">{equipLabel(spec.equipCode, spec.equipName)}</span>}
            <span className="hm-spec-part">{spec.partNo}</span>
            <span className="hm-spec-item">{spec.itemName}{spec.productName ? ` · ${spec.productName}` : ''}</span>
          </div>
          <SpecLine lsl={s.lsl} usl={s.usl} cl={cl} isTarget={s.target != null} mean={cap.mean} min={cap.min} max={cap.max} num={num} unit={unit} />
          <div className="hm-period">
            <span>측정 기간</span>
            <b>{ymdDot(first)} ~ {ymdDot(last)}</b>
            <small>조회 {md(period?.from)} ~ {md(period?.to)} ({days}일) · LOT {lots}개 · 단위 {unit}</small>
          </div>
        </div>

        {/* 지수 — 계기판처럼: 숫자 + 눈금자 */}
        <div className={`hm-hero is-${v.tone}`}>
          <div className="hm-hero-top">
            <span className="hm-hero-name">{kind.toUpperCase()}</span>
            <span className="hm-hero-state">{v.tone === 'good' ? '기준 충족' : v.tone === 'warn' ? '기준 미달' : v.tone === 'bad' ? '능력 부족' : '계산 불가'}</span>
          </div>
          <div className="hm-hero-row">
            <b className="hm-hero-value">{fmt(value)}</b>
            <span className="hm-hero-target">기준<br /><b>≥ {target}</b></span>
          </div>
          <div className="hm-ruler">
            <div className="hm-ruler-bar">
              <span className="z-bad" style={{ width: pct(1) }} />
              <span className="z-warn" style={{ left: pct(1), width: `calc(${pct(target)} - ${pct(1)})` }} />
              <span className="z-good" style={{ left: pct(target), right: 0 }} />
              <span className="hm-ruler-target" style={{ left: pct(target) }} />
              {value != null && <i style={{ left: pct(value) }} />}
            </div>
            <div className="hm-ruler-ticks">
              {TICKS.map((t) => <span key={t} style={{ left: pct(t) }}>{t.toFixed(t % 1 ? 1 : 0)}</span>)}
            </div>
          </div>
        </div>

        {/* 전체 값 */}
        <dl className="hm-stats">
          <div><dt>평균</dt><dd>{num(cap.mean, d + 1)}</dd></div>
          <div><dt>{isCpk ? '범위 평균 R̄' : '범위(최대−최소)'}</dt><dd>{isCpk ? num(cap.rangeBar, d + 1) : num(cap.max != null && cap.min != null ? cap.max - cap.min : null)}</dd></div>
          <div><dt>최대</dt><dd className={s.usl != null && cap.max > s.usl ? 'is-ng' : ''}>{num(cap.max)}</dd></div>
          <div><dt>최소</dt><dd className={s.lsl != null && cap.min < s.lsl ? 'is-ng' : ''}>{num(cap.min)}</dd></div>
          <div><dt>{isCpk ? 'σ 부분군 내 (R̄/d₂)' : 'σ 전체'}</dt><dd>{num(sigma, d + 2)}</dd></div>
          <div><dt>{isCpk ? 'Cp' : 'Pp'}</dt><dd>{fmt(isCpk ? cap.cp : cap.pp)}</dd></div>
          <div><dt title="평균 − CL">중심 치우침</dt><dd>{shift == null ? '-' : `${shift > 0 ? '+' : ''}${shift.toFixed(d + 1)}`}</dd></div>
          <div><dt>예상 규격 밖</dt><dd>{ppmText}<small>ppm</small></dd></div>
          <div><dt>실제 규격 밖</dt><dd className={cap.outOfSpec ? 'is-ng' : ''}>{cap.outOfSpec}<small>/ {cap.totalCount}</small></dd></div>
          <div><dt>{isCpk ? '부분군' : '측정값'}</dt><dd>{isCpk ? cap.subgroupCount : cap.totalCount}<small>{isCpk ? `× ${subgroupText(cap)}` : '개'}</small></dd></div>
          <div>
            <dt title={isCpk ? 'X̄·R 관리도에서 UCL/LCL 밖으로 나간 부분군' : '평균 ±3σ 밖 개별값'}>{isCpk ? '관리 이탈' : '±3σ 밖'}</dt>
            <dd className={outCtl ? 'is-ng' : ''}>{outCtl ?? '-'}<small>/ {outBase}</small></dd>
          </div>
          <div>
            <dt title="상한·하한 쪽 능력 중 작은 쪽">치우친 쪽</dt>
            <dd>{side ? <>{fmt(side.val)}<small>{side.name} · {side.dir}</small></> : '-'}</dd>
          </div>
        </dl>
        {few && <p className="hm-note">데이터가 적어({isCpk ? `부분군 ${cap.minSubgroups}개 미만` : '측정값 30개 미만'}) 참고용입니다.</p>}
      </section>

      <section className="hm-charts">
        {isCpk ? (
          <>
            <ChartPanel title="X̄ 관리도" sub="부분군 평균" grow={3} render={(h) => <XbarChart cap={cap} height={h} />} />
            <ChartPanel title="R 관리도" sub="부분군 범위" grow={2} render={(h) => <RChart cap={cap} height={h} />} />
          </>
        ) : (
          <>
            <ChartPanel title="분포" sub="히스토그램 · 정규분포 곡선" grow={1} render={(h) => <HistogramChart cap={cap} sigma={cap.sigmaOverall} height={h} />} />
            <ChartPanel title="측정값 추이" sub={`측정 순서대로 ${cap.totalCount}개`} grow={1} render={(h) => <RunChart cap={cap} height={h} />} />
          </>
        )}
      </section>
    </main>
  );
}

/**
 * 규격 선 — LSL · CL · USL을 한 줄 눈금 위에 놓고, 실제 값의 최소~최대(막대)와 평균(점)을 겹쳐
 * 공정이 규격 안 어디에 있는지 한눈에. 한쪽 규격(하한만/상한만)도 그린다.
 */
function SpecLine({ lsl, usl, cl, isTarget, mean, min, max, num, unit }) {
  const pts = [lsl, usl, cl, min, max].filter((x) => x != null);
  if (!pts.length) return null;
  let lo = Math.min(...pts);
  let hi = Math.max(...pts);
  const span = hi - lo || Math.abs(hi) || 1;
  lo -= span * 0.08;
  hi += span * 0.08;
  const at = (x) => `${((x - lo) / (hi - lo)) * 100}%`;
  const out = (x) => x != null && ((lsl != null && x < lsl) || (usl != null && x > usl));
  return (
    <div className="hm-specline">
      <div className="hm-specline-labels">
        {lsl != null && <span className="is-lsl" style={{ left: at(lsl) }}><em>LSL</em>{num(lsl)}</span>}
        {cl != null && <span className="is-cl" style={{ left: at(cl) }}><em>{isTarget ? 'CL·목표' : 'CL'}</em>{num(cl)}</span>}
        {usl != null && <span className="is-usl" style={{ left: at(usl) }}><em>USL</em>{num(usl)}</span>}
        {lsl == null && <span className="is-lsl is-none" style={{ left: 0 }}><em>LSL</em>하한 없음</span>}
        {usl == null && <span className="is-usl is-none" style={{ left: '100%' }}><em>USL</em>상한 없음</span>}
      </div>
      <div className="hm-specline-track">
        {/* 규격 안 구간 */}
        <span className="hm-specline-ok" style={{ left: lsl != null ? at(lsl) : 0, right: usl != null ? `calc(100% - ${at(usl)})` : 0 }} />
        {lsl != null && <span className="hm-specline-tick is-limit" style={{ left: at(lsl) }} />}
        {usl != null && <span className="hm-specline-tick is-limit" style={{ left: at(usl) }} />}
        {cl != null && <span className="hm-specline-tick is-cl" style={{ left: at(cl) }} />}
        {min != null && max != null && (
          <span className={`hm-specline-range${out(min) || out(max) ? ' is-out' : ''}`} style={{ left: at(min), width: `calc(${at(max)} - ${at(min)})` }} />
        )}
        {mean != null && <i className="hm-specline-mean" style={{ left: at(mean) }} />}
      </div>
      <div className="hm-specline-legend">
        <span><i className="is-range" />실제 범위 {num(min)} ~ {num(max)}</span>
        <span><i className="is-mean" />평균 {num(mean, 2)}</span>
        <span className="hm-unit">{unit}</span>
      </div>
    </div>
  );
}

/** 남은 높이를 재서 차트를 꽉 채운다 */
function ChartPanel({ title, sub, grow, render }) {
  const [ref, h] = useBoxHeight(true);
  return (
    <div className="hm-panel" style={{ flexGrow: grow }}>
      <h4>{title}<small>{sub}</small></h4>
      <div className="hm-panel-body" ref={ref}>
        {h > 40 && <div>{render(h)}</div>}
      </div>
    </div>
  );
}
