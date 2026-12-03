import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { IconRefresh, IconFileSpreadsheet } from '@tabler/icons-react';
import DataTable from '../../components/ui/DataTable';
import { STATUS_LABEL, fetchMockPatterns, FURNACES } from '../../mocks/furnaceMock';
import { createLotStatusMock } from '../../mocks/lotStatusMock';
import { getLotStatus, getLotHistory } from '../../api/monitoring/lotStatusApi';
import { STAGES } from '../../constants/furnaceLayout';
import './LotStatusPage.css';

/*
 * 모니터링 > LOT 현황 — LOT 트래킹과 같은 톤(흰 작업면 · 가는 선 · 글씨, 글자 뒤 배경 없음)
 *  - 현재 현황: 왼쪽 = 진행 중 LOT(호기별 묶음, LOT 한 건 한 줄 · 칸마다 위 주요 값 / 아래 보조 값),
 *              오른쪽 = 최근 완료 LOT(모든 호기, 완료 시각 순)
 *  - 과거 이력: 완료된 LOT를 기간·설비·결과·검색어로 조회 + 엑셀
 * 위쪽 글자 탭으로 두 화면을 오가고, 주소(?view=history)에도 남겨 새로고침·링크 공유 때 그대로 열린다.
 * 지금은 목업(USE_MOCK) — DB API가 준비되면 false로 바꾸면 된다(데이터 형식은 mocks/lotStatusMock.js 주석).
 */
const USE_MOCK = true;
const POLL_MS = 10000;

const pad = (n, l = 2) => String(n).padStart(l, '0');
const hm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const hms = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const mdhm = (ms) => { const d = new Date(ms); return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${hm(ms)}`; };
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };

function fmtDur(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}시간 ${pad(m % 60)}분` : `${m}분`;
}

const fmtTon = (kg) => (kg / 1000).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const range = (arr) => {
  const v = (arr ?? []).filter((x) => x != null);
  if (!v.length) return '-';
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  return lo === hi ? `${lo}` : `${lo}~${hi}`;
};

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function LotStatusPage() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'history' ? 'history' : 'current';
  const [source, setSource] = useState(null);

  useEffect(() => {
    if (!USE_MOCK) {
      setSource({ getLotStatus, getLotHistory });
      return;
    }
    fetchMockPatterns().then((patterns) => setSource(createLotStatusMock(patterns)));
  }, []);

  const switchView = (v) => {
    const next = new URLSearchParams(params);
    if (v === 'history') next.set('view', 'history');
    else next.delete('view');
    setParams(next, { replace: true });
  };

  const tabs = (
    <nav className="ls-tabs" role="tablist" aria-label="보기 전환">
      <button type="button" role="tab" aria-selected={view === 'current'} className={view === 'current' ? 'is-on' : ''} onClick={() => switchView('current')}>현재 현황</button>
      <button type="button" role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'is-on' : ''} onClick={() => switchView('history')}>과거 이력</button>
    </nav>
  );

  return (
    <div className="mes-page lst-page ls-page mes-page-fill mes-page-compact">
      {view === 'history'
        ? <HistoryView source={source} tabs={tabs} />
        : <CurrentView source={source} tabs={tabs} />}
    </div>
  );
}

function Title({ tabs }) {
  return (
    <>
      <h2 className="mes-page-title">LOT 현황</h2>
      {USE_MOCK && <span className="ls-note" title="DB 연동 전 예시 데이터입니다">예시 데이터</span>}
      {tabs}
    </>
  );
}

/* ───────────────────────── 현재 현황 ───────────────────────── */

function CurrentView({ source, tabs }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    if (!source) return Promise.resolve();
    setLoading(true);
    return source.getLotStatus()
      .then((d) => { setData(d); setError(false); })
      .catch(() => setError(true))
      .finally(() => setTimeout(() => setLoading(false), 300));
  }, [source]);

  useEffect(() => {
    if (!source) return undefined;
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [source, load]);

  const furnaces = data?.furnaces ?? [];
  const summary = {
    running: furnaces.reduce((a, f) => a + (f.running?.length ?? 0), 0),
    busy: furnaces.filter((f) => f.running?.length).length,
    done: furnaces.reduce((a, f) => a + (f.today?.doneCount ?? 0), 0),
    weight: furnaces.reduce((a, f) => a + (f.today?.weightKg ?? 0), 0),
    check: furnaces.reduce((a, f) => a + (f.today?.checkCount ?? 0) + (f.running ?? []).filter((l) => l.note).length, 0),
  };
  // 최근 완료 — 모든 호기의 직전 LOT를 완료 시각 최신 순으로
  const doneList = furnaces
    .flatMap((f) => (f.previous ?? []).map((l) => ({ ...l, code: f.code })))
    .sort((x, y) => y.endAt - x.endAt);

  return (
    <>
      <header className="ls-top">
        <Title tabs={tabs} />
        <dl className="ls-kpi">
          <div title={`LOT 진행 중인 설비 ${summary.busy}대`}><dt>진행 중</dt><dd>{summary.running}<small>건 · {summary.busy}/{furnaces.length || 6}대</small></dd></div>
          <div><dt>금일 완료</dt><dd>{summary.done}<small>LOT</small></dd></div>
          <div><dt>금일 처리량</dt><dd>{fmtTon(summary.weight)}<small>t</small></dd></div>
          <div className={summary.check ? 'is-red' : ''}><dt>품질 확인</dt><dd>{summary.check}<small>건</small></dd></div>
        </dl>
        <div className={`ls-link${error ? ' is-stale' : ''}`} title={`${POLL_MS / 1000}초마다 갱신`}>
          <span>{error ? '갱신 실패' : '갱신'}</span>
          <strong>{data ? hms(data.updatedAt) : '-'}</strong>
          <button type="button" className={`ls-icon-btn${loading ? ' is-spinning' : ''}`} onClick={load} title="새로고침" aria-label="새로고침">
            <IconRefresh size={14} />
          </button>
        </div>
      </header>

      {!data ? (
        <div className="ls-loading">{error ? 'LOT 현황을 불러오지 못했습니다.' : 'LOT 현황을 불러오는 중…'}</div>
      ) : (
        <div className="ls-board">
          {/* 왼쪽: 진행 중 LOT — 호기별로 묶고, LOT 한 건 = 한 줄(위 큰 글씨 · 아래 작은 글씨 두 단) */}
          <section className="ls-sheet ls-live" aria-label="진행 중 LOT">
            <div className="ls-live-head" aria-hidden="true">
              <span className="ls-name">설비</span>
              <div className="ls-cols">
                <span>LOT 번호</span><span>제품</span><span>현재 위치</span><span className="is-r">진행</span>
                <span>배출 예상</span><span className="ls-col-cond">조건</span><span className="is-r">수량 · 중량</span>
              </div>
            </div>
            <div className="ls-live-body">
              {furnaces.map((f) => <FurnaceGroup key={f.code} f={f} now={data.updatedAt} />)}
            </div>
          </section>

          {/* 오른쪽: 최근 완료 LOT — 모든 호기를 완료 시각 순으로 */}
          <section className="ls-sheet ls-done" aria-label="최근 완료 LOT">
            <header className="ls-done-head">
              <h3>최근 완료</h3>
              <span>호기별 최근 {doneList.length ? Math.max(...furnaces.map((f) => f.previous?.length ?? 0)) : 0}건</span>
            </header>
            <div className="ls-done-cols" aria-hidden="true">
              <span>완료</span><span>LOT · 설비 · 품명</span><span className="is-r">결과</span>
            </div>
            <ol className="ls-done-list">
              {doneList.length === 0 && <li className="ls-empty">완료된 LOT가 없습니다</li>}
              {doneList.map((l) => (
                <li
                  key={l.lotNo}
                  className="ls-done-row"
                  title={[
                    `${l.lotNo} · ${l.partNo} ${l.productName} · ${l.company}`,
                    `${hm(l.startAt)} → ${hm(l.endAt)} (${fmtDur(l.endAt - l.startAt)}) · ${l.weightKg.toLocaleString()} kg`,
                    l.note ? `품질 확인: ${l.note}` : '',
                  ].filter(Boolean).join('\n')}
                >
                  <span className="ls-done-time">{hm(l.endAt)}</span>
                  <span className="ls-two">
                    <b>{l.lotNo}</b>
                    <small><span className="ls-done-code">{l.code}</span> · {l.productName}</small>
                  </span>
                  <span className={`ls-res${l.result === 'check' ? ' is-check' : ''}`}>{l.result === 'check' ? '품질 확인' : '정상'}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </>
  );
}

function FurnaceGroup({ f, now }) {
  const idle = f.status === 'idle';
  const stateText = idle ? (f.idleReason ?? STATUS_LABEL.idle) : STATUS_LABEL[f.status];
  return (
    <section className={`ls-group is-${f.status}${f.running?.length ? '' : ' is-empty'}`} aria-label={`${f.code} ${stateText}`}>
      <div className="ls-name" title={f.name}>
        <strong>{f.code}</strong>
        <span className={`ls-state is-${f.status}`}>{stateText}</span>
        <span className="ls-today">금일 완료 {f.today?.doneCount ?? 0}</span>
      </div>
      <div className="ls-lines">
        {f.alarm && <div className="ls-alarm" title={f.alarm.message}>알람 — {f.alarm.message}</div>}
        {f.running?.length
          ? f.running.map((l) => <RunLine key={l.lotNo} lot={l} now={now} alarm={f.alarm} />)
          : <div className="ls-empty">{idle ? `설비 정지 · ${f.idleReason ?? '정지'}` : '진행 중인 LOT 없음 · 다음 LOT 장입 대기'}</div>}
      </div>
    </section>
  );
}

/** 차지한 구간 이름 — '소입로 2~5존', '유조 · 유절 ~ 소려 2존', '장입' */
function zoneRange(from, to) {
  const a = STAGES[from];
  const b = STAGES[to];
  if (!a || !b) return '-';
  if (from === to) return a.name;
  if (a.kind === b.kind && a.zone && b.zone) return `${a.kind === 'q' ? '소입로' : '소려로'} ${a.zone}~${b.zone}존`;
  const short = (s) => (s.kind === 'q' ? `소입 ${s.zone}존` : s.kind === 't' ? `소려 ${s.zone}존` : s.name);
  return `${short(a)} ~ ${short(b)}`;
}

/** 진행 중 LOT 한 줄 — 칸마다 위(주요 값) · 아래(보조 값) 두 단 */
function RunLine({ lot, now, alarm }) {
  const remain = lot.expectedEndAt - now;
  const pct = Math.round(lot.progress * 100);
  const alarmIdx = alarm ? STAGES.findIndex((s) => s.key === alarm.zone) : -1;
  const cp = lot.sp?.cp != null ? `CP ${Number(lot.sp.cp).toFixed(2)}%` : '';
  return (
    <div className={`ls-line ls-cols${lot.note ? ' is-check' : ''}`} title={lot.note ? `품질 확인: ${lot.note}` : undefined}>
      <span className="ls-two">
        <b className="ls-lot">{lot.lotNo}</b>
        <small>장입 {hm(lot.startAt)}</small>
      </span>
      <span className="ls-two">
        <b>{lot.productName}{lot.note && <i className="ls-flag">품질 확인</i>}</b>
        <small>{lot.partNo} · {lot.company} · {lot.patternCode}</small>
      </span>
      <span className="ls-two">
        <b>{zoneRange(lot.zoneFrom, lot.zoneTo)}</b>
        <span className="ls-mini" style={{ '--n': STAGES.length }} aria-hidden="true">
          {STAGES.map((s, i) => (
            <i key={s.key} className={`${i >= lot.zoneFrom && i <= lot.zoneTo ? 'is-here' : ''}${i === alarmIdx ? ' is-alarm' : ''}`} />
          ))}
        </span>
      </span>
      <span className="ls-pct">{pct}<small>%</small></span>
      <span className="ls-two">
        <b>{remain >= 60000 ? hm(lot.expectedEndAt) : '곧 배출'}</b>
        <small>{remain >= 60000 ? `남은 ${fmtDur(remain)}` : '배출 대기'}</small>
      </span>
      <span className="ls-two ls-col-cond">
        <b>소입 {range(lot.sp?.q)}℃</b>
        <small>소려 {range(lot.sp?.t)}℃{cp ? ` · ${cp}` : ''}</small>
      </span>
      <span className="ls-two is-r">
        <b>{lot.qty.toLocaleString()}<em>ea</em></b>
        <small>{lot.weightKg.toLocaleString()} kg · 트레이 {lot.trayCount}</small>
      </span>
    </div>
  );
}

/* ───────────────────────── 과거 이력 ───────────────────────── */

const QUICK_RANGES = [
  { key: 'today', label: '오늘', from: () => daysAgo(0), to: () => daysAgo(0) },
  { key: 'yday', label: '어제', from: () => daysAgo(1), to: () => daysAgo(1) },
  { key: '7d', label: '7일', from: () => daysAgo(6), to: () => daysAgo(0) },
  { key: '30d', label: '30일', from: () => daysAgo(29), to: () => daysAgo(0) },
];

function HistoryView({ source, tabs }) {
  const [from, setFrom] = useState(() => daysAgo(6));
  const [to, setTo] = useState(() => daysAgo(0));
  const [code, setCode] = useState('');
  const [result, setResult] = useState('');
  const [keyword, setKeyword] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [searchedAt, setSearchedAt] = useState(null);

  // 조회 조건은 '조회'를 눌렀을 때만 반영 — 날짜를 고치는 도중에 표가 바뀌지 않게
  const condRef = useRef({ from, to, code, result, keyword });
  condRef.current = { from, to, code, result, keyword };

  const search = useCallback(() => {
    if (!source) return;
    const c = condRef.current;
    if (c.from > c.to) { setFrom(c.to); setTo(c.from); }
    setLoading(true);
    source.getLotHistory({ from: c.from <= c.to ? c.from : c.to, to: c.from <= c.to ? c.to : c.from, code: c.code, result: c.result, keyword: c.keyword })
      .then((list) => { setRows(list); setError(false); setSearchedAt(Date.now()); })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [source]);

  useEffect(() => { search(); }, [search]);

  const applyQuick = (q) => {
    setFrom(q.from());
    setTo(q.to());
    condRef.current = { ...condRef.current, from: q.from(), to: q.to() };
    search();
  };
  const activeQuick = QUICK_RANGES.find((q) => q.from() === from && q.to() === to)?.key;

  const totals = useMemo(() => ({
    count: rows.length,
    weight: rows.reduce((a, r) => a + r.weightKg, 0),
    qty: rows.reduce((a, r) => a + r.qty, 0),
    check: rows.filter((r) => r.result === 'check').length,
  }), [rows]);

  const columns = useMemo(() => [
    { title: 'No', formatter: 'rownum', width: 56, hozAlign: 'center', headerSort: false },
    { title: '설비', field: 'code', width: 72, hozAlign: 'center', formatter: (c) => `<span class="lst-t-code">${esc(c.getValue())}</span>` },
    { title: 'LOT번호', field: 'lotNo', width: 128, hozAlign: 'center', formatter: (c) => `<span class="lst-t-lot">${esc(c.getValue())}</span>` },
    { title: '회사', field: 'company', width: 96, hozAlign: 'center' },
    { title: '품번', field: 'partNo', width: 116, hozAlign: 'center', formatter: (c) => `<span class="lst-t-mono">${esc(c.getValue())}</span>` },
    { title: '품명', field: 'productName', minWidth: 130, formatter: (c) => `<span class="lst-t-name" title="${esc(c.getValue())}">${esc(c.getValue())}</span>` },
    { title: '패턴', field: 'patternCode', width: 84, hozAlign: 'center' },
    { title: '수량', field: 'qty', width: 80, hozAlign: 'right', formatter: (c) => `${Number(c.getValue()).toLocaleString()}<span class="lst-t-unit">ea</span>` },
    { title: '중량', field: 'weightKg', width: 90, hozAlign: 'right', formatter: (c) => `${Number(c.getValue()).toLocaleString()}<span class="lst-t-unit">kg</span>` },
    { title: '장입', field: 'startAt', width: 104, hozAlign: 'center', formatter: (c) => `<span class="lst-t-time">${mdhm(c.getValue())}</span>` },
    { title: '완료', field: 'endAt', width: 104, hozAlign: 'center', formatter: (c) => `<span class="lst-t-time">${mdhm(c.getValue())}</span>` },
    {
      title: '소요', width: 96, hozAlign: 'center', headerSort: false,
      formatter: (c) => { const d = c.getRow().getData(); return `<span class="lst-t-time">${fmtDur(d.endAt - d.startAt)}</span>`; },
    },
    {
      title: '결과', field: 'result', width: 96, hozAlign: 'center',
      formatter: (c) => (c.getValue() === 'check'
        ? '<span class="ls-res is-check">품질 확인</span>'
        : '<span class="ls-res">정상</span>'),
    },
    { title: '비고', field: 'note', minWidth: 150, formatter: (c) => (c.getValue() ? `<span class="lst-t-note" title="${esc(c.getValue())}">${esc(c.getValue())}</span>` : '<span class="lst-t-empty">-</span>') },
  ], []);

  const tableOptions = useMemo(() => ({
    layout: 'fitColumns',
    pagination: false,
    selectableRows: false,
    placeholder: '조건에 맞는 LOT가 없습니다.',
    initialSort: [{ column: 'endAt', dir: 'desc' }],
  }), []);

  const exportExcel = () => {
    const sheet = rows.map((r, i) => ({
      No: i + 1, 설비: r.code, LOT번호: r.lotNo, 회사: r.company, 품번: r.partNo, 품명: r.productName, 패턴: r.patternCode,
      트레이: r.trayCount, '수량(ea)': r.qty, '중량(kg)': r.weightKg,
      장입: `${ymd(new Date(r.startAt))} ${hm(r.startAt)}`, 완료: `${ymd(new Date(r.endAt))} ${hm(r.endAt)}`,
      소요: fmtDur(r.endAt - r.startAt), 결과: r.result === 'check' ? '품질 확인' : '정상', 비고: r.note ?? '',
    }));
    const ws = XLSX.utils.json_to_sheet(sheet);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'LOT 이력');
    XLSX.writeFile(wb, `LOT이력_${from}_${to}.xlsx`);
  };

  return (
    <>
      <header className="ls-top">
        <Title tabs={tabs} />
        <dl className="ls-kpi">
          <div><dt>조회 LOT</dt><dd>{totals.count.toLocaleString()}<small>건</small></dd></div>
          <div><dt>처리량</dt><dd>{fmtTon(totals.weight)}<small>t</small></dd></div>
          <div><dt>수량</dt><dd>{totals.qty.toLocaleString()}<small>ea</small></dd></div>
          <div className={totals.check ? 'is-red' : ''}><dt>품질 확인</dt><dd>{totals.check}<small>건</small></dd></div>
        </dl>
      </header>

      <div className="ls-filter">
        <div className="ls-quick" role="group" aria-label="기간 빠른 선택">
          {QUICK_RANGES.map((q) => (
            <button key={q.key} type="button" className={activeQuick === q.key ? 'is-on' : ''} aria-pressed={activeQuick === q.key} onClick={() => applyQuick(q)}>{q.label}</button>
          ))}
        </div>
        <div className="ls-dates">
          <input type="date" className="mes-field-inline" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="시작일" />
          <span aria-hidden="true">~</span>
          <input type="date" className="mes-field-inline" value={to} min={from} max={daysAgo(0)} onChange={(e) => setTo(e.target.value)} aria-label="종료일" />
        </div>
        <select className="mes-field-inline" value={code} onChange={(e) => setCode(e.target.value)} aria-label="설비">
          <option value="">전체 설비</option>
          {FURNACES.map((f) => <option key={f.code} value={f.code}>{f.code}</option>)}
        </select>
        <select className="mes-field-inline" value={result} onChange={(e) => setResult(e.target.value)} aria-label="결과">
          <option value="">전체 결과</option>
          <option value="ok">정상</option>
          <option value="check">품질 확인</option>
        </select>
        <input
          className="mes-field-inline ls-keyword"
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') search(); }}
          placeholder="LOT번호 · 품번 · 품명 · 회사"
          aria-label="검색어"
        />
        <button type="button" className="mes-btn mes-btn-primary" onClick={search} disabled={loading}>조회</button>
        <div className="ls-filter-spacer" />
        <span className="ls-filter-info">
          {error ? <span className="is-error">조회 실패</span> : searchedAt ? <>조회 {hms(searchedAt)}</> : null}
        </span>
        <button type="button" className="mes-btn mes-btn-secondary" onClick={exportExcel} disabled={!rows.length}>
          <IconFileSpreadsheet size={15} /> 엑셀
        </button>
      </div>

      <div className="ls-table-card">
        <DataTable data={rows} columns={columns} options={tableOptions} height="100%" />
      </div>
    </>
  );
}
