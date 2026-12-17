import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconX, IconPlayerPauseFilled, IconPlayerPlayFilled } from '@tabler/icons-react';
import { fetchMockPatterns } from '../../mocks/furnaceMock';
import { createLotTrackingMock } from '../../mocks/lotTrackingMock';
import { getTrackingSnapshot } from '../../api/monitoring/lotTrackingApi';
import { STAGES, STAGE_GROUPS, SLOT_COUNT, stageOfSlot, slotCenter } from '../../constants/furnaceLayout';
import { FURNACE_ZONES } from '../../constants/furnaceZones';
import { ZONE_SIGNALS } from './mbf1/zoneSignals';
import { tempAt, useMbf1Data } from './mbf1/mbf1Data';
import LotHistoryModal from './LotHistoryModal';
import { getMeasList } from '../../api/quality/hardnessApi';
import './LotTrackingPage.css';
import BigScreenButton from '../../components/BigScreenButton';

/*
 * 모니터링 > LOT 트래킹 — 현황표: 세로 = 연속열처리로 1~6호기, 가로 = 구간(전세척 · 장입 · 소입 1~5존 · 유조 · 유절 · 중간세척 · 소려 1~4존 · 방청 · 배출).
 * 칸마다 그 자리에 있는 LOT(제품 색 띠 · LOT 끝번호 · 품명) + 구간 온도 + 알람 글씨(SCR이상 · 온도이상 · 과열 · 통신이상).
 *
 * 흐름: PLC 트래킹 테이블 → C# PlcApiServer 캐시(2초 주기) → 화면이 POLL_MS마다 스냅샷 조회.
 * 화면은 시간으로 위치를 '추측'하지 않고, 받은 슬롯 번호(칸)에만 LOT를 놓는다. 조회가 늦거나 끊겨도 마지막으로 받은 위치에 멈춰 있다.
 *
 * 지금은 목업(USE_MOCK) — 서버 API가 준비되면 false로 바꾸면 같은 화면이 실데이터로 동작한다.
 */
const USE_MOCK = true;
// 목업 — 최근 배출 위에서 이만큼은 '경도 측정 전', 그 아래는 이미 측정한 것으로(예시 측정, mocks/lotHistoryMock buildDemoHardness)
const DEMO_MEASURED_FROM = 5;
const POLL_MS = 3000;          // 스냅샷 조회 주기 (C# PlcMonitor 2초 캐시보다 약간 길게)
const MOVE_MS = 1800;          // 한 피치 이동 표시 길이(이송 중 여부)
const LEAVE_KEEP_MS = 2400;    // 배출된 트레이를 화면에 남겨 두는 시간(빠져나가는 애니메이션용)
const STALE_MS = POLL_MS * 4;  // 이만큼 새 데이터가 없으면 '수신 지연'



const pad = (n, l = 2) => String(n).padStart(l, '0');

function timeText(ms) {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtDuration(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return `${h}시간 ${m}분`;
  if (m) return `${m}분 ${sec % 60}초`;
  return `${sec}초`;
}

/**
 * 새 스냅샷을 화면용 트레이 목록으로 — 이전 목록과 LOT번호로 맞춰 본다.
 * 같은 LOT는 같은 트레이(같은 key)로 남겨야 슬롯이 바뀔 때 CSS transition으로 미끄러진다.
 */
function reconcile(prevView, snap, now) {
  return snap.furnaces.map((f) => {
    const prev = prevView?.find((p) => p.code === f.code);
    const prevTrays = new Map((prev?.trays ?? []).map((t) => [t.lotNo, t]));
    const onBelt = new Set();
    const trays = [];

    f.slots.forEach((lotNo, slot) => {
      if (!lotNo) return;
      onBelt.add(lotNo);
      const old = prevTrays.get(lotNo);
      trays.push({ ...f.lots[lotNo], slot, leaving: false, fresh: Boolean(prev) && !old });
    });

    // 이번 스냅샷에서 사라진 트레이 = 배출. 레인 밖 칸(SLOT_COUNT)으로 보내 빠져나가게 하고 잠시 뒤 지운다.
    (prev?.trays ?? []).forEach((t) => {
      if (onBelt.has(t.lotNo)) return;
      if (t.leaving) {
        if (now - t.leftAt < LEAVE_KEEP_MS) trays.push(t);
        return;
      }
      trays.push({ ...t, slot: SLOT_COUNT, leaving: true, fresh: false, leftAt: now });
    });

    const moved = Boolean(prev) && prev.moveCount !== f.moveCount;
    return { ...f, trays, movingUntil: moved ? now + MOVE_MS : (prev?.movingUntil ?? 0) };
  });
}

export default function LotTrackingPage() {
  const [source, setSource] = useState(null);   // { fetchSnapshot }
  const [view, setView] = useState(null);       // 레인별 화면 상태
  const [polledAt, setPolledAt] = useState(null);
  const [lastOkAt, setLastOkAt] = useState(null);
  const [error, setError] = useState(false);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [selected, setSelected] = useState(null); // { lotNo, code, snap }
  const [patterns, setPatterns] = useState([]);   // 패턴 설정값(이력 팝업의 설정 온도 · 조건)
  const [history, setHistory] = useState(null);   // 이력 팝업을 연 배출 LOT(목록에서 밀려나도 팝업은 유지)

  // 데이터 출처 — 목업은 패턴관리의 제품으로 가짜 스냅샷을 만들고, 실서버는 API를 그대로 부른다
  useEffect(() => {
    if (!USE_MOCK) {
      setSource({ fetchSnapshot: getTrackingSnapshot });
      return;
    }
    fetchMockPatterns().then((list) => {
      setPatterns(list);
      setSource(createLotTrackingMock(list));
    });
  }, []);

  // ── 조회 루프: 응답이 와야 다음 조회를 예약한다(느린 응답이 겹쳐 쌓이지 않게) ──
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    if (!source || paused) return undefined;
    let alive = true;
    let timer;
    const poll = () => {
      source.fetchSnapshot()
        .then((snap) => {
          if (!alive) return;
          const t = Date.now();
          const next = reconcile(viewRef.current, snap, t);
          viewRef.current = next;
          setView(next);
          setPolledAt(snap.polledAt ?? t);
          setLastOkAt(t);
          setError(false);
        })
        .catch(() => { if (alive) setError(true); })
        .finally(() => { if (alive) timer = setTimeout(poll, POLL_MS); });
    };
    poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [source, paused]);

  // 경도 측정 기록 — 최근 배출 '결과' 칸용(LOT 번호 → 측정 상태). 30초마다 + 이력 팝업을 닫을 때(거기서 입력했을 수 있으니)
  const [hardBy, setHardBy] = useState(() => new Map());
  const loadHard = useCallback(() => {
    const d = new Date(Date.now() - 3 * 86400000);
    const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T00:00:00`;
    getMeasList({ from })
      .then((res) => {
        const m = new Map();
        (res.data ?? []).forEach((x) => {
          if (!x.lotNo) return;
          const cur = m.get(x.lotNo);
          if (!cur || (cur.status !== '완료' && x.status === '완료')) m.set(x.lotNo, { status: x.status, judgement: x.judgement });
        });
        setHardBy(m);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadHard();
    const id = setInterval(loadHard, 30000);
    return () => clearInterval(id);
  }, [loadHard]);

  // 1초 시계 — 경과 시간, '이송 n초 전', 수신 지연 판단용
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Esc로 선택 해제
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) setSelected(null); }; // 이력 팝업이 열려 있으면 팝업만 닫힌다
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!view) {
    return (
      <div className="mes-page lt-page mes-page-fill">
        <div className="lt-loading">{error ? '트래킹 데이터를 받지 못했습니다. 잠시 후 다시 시도합니다.' : 'LOT 위치를 불러오는 중…'}</div>
      </div>
    );
  }

  const onBelt = view.flatMap((l) => l.trays.filter((t) => !t.leaving).map((t) => ({ tray: t, lane: l })));
  const summary = {
    running: view.filter((l) => l.status !== 'idle').length,
    inFurnace: onBelt.length,
    inToday: view.reduce((a, l) => a + (l.inToday ?? 0), 0),
    outToday: view.reduce((a, l) => a + (l.outToday ?? 0), 0),
  };
  const stale = !paused && lastOkAt && now - lastOkAt > STALE_MS;
  // 최근 배출 — 모든 호기의 배출 LOT를 배출 시각 최신 순으로(LOT 현황의 '최근 완료'와 같은 자리)
  const recentOut = view
    .flatMap((l) => (l.recentOut ?? []).map((r) => ({ ...r, code: l.code })))
    .sort((a, b) => b.outAt - a.outAt)
    .slice(0, 40);
  const linkState = paused ? 'paused' : (error || stale) ? 'stale' : 'live';

  // 선택한 LOT — 배출되어 사라져도 마지막 모습으로 상세를 남긴다
  let sel = null;
  if (selected) {
    const lane = view.find((l) => l.code === selected.code);
    const tray = lane?.trays.find((t) => t.lotNo === selected.lotNo && !t.leaving);
    sel = tray ? { tray, lane } : { tray: selected.snap, lane, gone: true };
  }

  const pick = (tray, lane) => {
    setSelected((cur) => (cur?.lotNo === tray.lotNo ? null : { lotNo: tray.lotNo, code: lane.code, snap: tray }));
  };

  return (
    <div className={`mes-page lt-page mes-page-fill${paused ? ' is-paused' : ''}`}>
      {/* ── 위: 제목 · 요약 · 수신 상태(한 줄, 상자 없이) ── */}
      <header className="lt-top">
        <h2 className="mes-page-title">LOT 트래킹</h2>
        {USE_MOCK && <span className="lt-top-note" title="PLC 연동 전 예시 데이터입니다. 이송 간격은 실제보다 짧게 잡았습니다.">예시 데이터</span>}
        <dl className="lt-top-kpi">
          <div><dt>가동</dt><dd>{summary.running}<small>/{view.length}</small></dd></div>
          <div><dt>로 내 LOT</dt><dd>{summary.inFurnace}</dd></div>
          <div><dt>금일 투입</dt><dd>{summary.inToday.toLocaleString()}</dd></div>
          <div><dt>금일 배출</dt><dd>{summary.outToday.toLocaleString()}</dd></div>
        </dl>
        <div className={`lt-top-link is-${linkState}`} title={`${POLL_MS / 1000}초마다 위치를 조회합니다`}>
          <span>{linkState === 'paused' ? '조회 멈춤' : linkState === 'stale' ? '수신 지연' : '실시간'}</span>
          <strong>{polledAt ? timeText(polledAt) : '-'}</strong>
          <button
            type="button"
            className="lt-top-pause"
            onClick={() => setPaused((v) => !v)}
            aria-pressed={paused}
            title={paused ? '조회 다시 시작' : '조회 멈춤(화면 고정)'}
            aria-label={paused ? '조회 다시 시작' : '조회 멈춤'}
          >
            {paused ? <IconPlayerPlayFilled size={13} /> : <IconPlayerPauseFilled size={13} />}
          </button>
          <BigScreenButton page="/monitoring/lotTracking" className="lt-top-pause" size={15} />
        </div>
      </header>

      <div className="lt-board">
      {/* ── 표: 세로 = 1~6호기, 가로 = 존 · 구간. 칸마다 온도 · 알람 글씨, 줄마다 LOT가 옆으로 이동 ── */}
      <div className={`lt-table${sel ? ' is-focusing' : ''}`} style={{ '--n': STAGES.length }}>
        <div className="lt-row lt-row-head" aria-hidden="true">
          <span className="lt-name">설비</span>
          <span className="lt-sub" />
          <div className="lt-cols lt-head">
            {STAGE_GROUPS.map((g) => (
              <span key={g.kind} className={`${g.kind === 'q' || g.kind === 't' ? 'is-group' : 'is-stage'} is-gstart`} style={{ gridColumn: `${g.from} / ${g.to}` }}>{g.label}</span>
            ))}
            {STAGES.map((st, i) => st.zone && <span key={st.key} className={`is-zone${GROUP_START.has(i) ? ' is-gstart' : ''}`} style={{ gridColumn: i + 1 }}>{st.zone}</span>)}
          </div>
        </div>
        {view.map((lane) => (
          <Row key={lane.code} lane={lane} selectedLot={sel?.tray.lotNo} onPick={pick} />
        ))}
      </div>

      {/* ── 오른쪽: 최근 배출 LOT — LOT 현황의 '최근 완료'처럼 모든 호기를 배출 시각 순으로 ── */}
      <section className="lt-done" aria-label="최근 배출 LOT">
        <header className="lt-done-head">
          <h3>최근 배출</h3>
          <span>{recentOut.length}건</span>
        </header>
        <div className="lt-done-cols" aria-hidden="true">
          <span>배출</span><span>LOT · 설비 · 품명</span><span className="is-r">결과</span>
        </div>
        <ol className="lt-done-list">
          {recentOut.length === 0 && <li className="lt-done-empty">배출된 LOT가 없습니다</li>}
          {recentOut.map((r0, i) => {
            const r = USE_MOCK && i >= DEMO_MEASURED_FROM ? { ...r0, demoMeasured: true } : r0;
            return (
            <li
              key={`${r.code}-${r.lotNo}`}
              className={`lt-done-row${sel?.tray.lotNo === r.lotNo || history?.lotNo === r.lotNo ? ' is-on' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => setHistory(r)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setHistory(r); } }}
              title={[
                `${r.lotNo} · ${r.partNo} ${r.productName} · ${r.company}`,
                `투입 ${timeText(r.enterAt)} → 배출 ${timeText(r.outAt)} (${fmtDuration(r.outAt - r.enterAt)})`,
                r.alarmPass ? '알람 중 알람 구간 통과 — 품질 확인' : '',
                hardBy.get(r.lotNo)?.status === '완료' || r.demoMeasured ? `경도 ${hardBy.get(r.lotNo)?.judgement ?? '합격'}` : '경도 측정 전 — 눌러서 입력',
                '눌러서 이력 보기',
              ].filter(Boolean).join('\n')}
            >
              <span className="lt-done-time">{timeText(r.outAt).slice(0, 5)}</span>
              <span className="lt-done-two">
                <b>{r.lotNo}</b>
                <small><span className="lt-done-code">{r.code}</span> · {r.productName}</small>
              </span>
              {(() => {
                // 결과 — 경도 측정이 끝나지 않았으면 '경도 측정'(눌러서 이력 팝업에서 바로 입력), 끝났으면 판정
                const hd = hardBy.get(r.lotNo) ?? (r.demoMeasured ? { status: '완료', judgement: '합격' } : null);
                if (hd?.status !== '완료') return <span className={`lt-done-res is-todo${r.alarmPass ? ' is-check' : ''}`}>경도 측정</span>;
                if (hd.judgement === '불합격') return <span className="lt-done-res is-check">불합격</span>;
                return <span className="lt-done-res">{r.alarmPass ? '품질 확인' : '정상'}</span>;
              })()}
            </li>
            );
          })}
        </ol>
      </section>
      </div>

      {/* ── 아래: 선택한 LOT 상세(한 줄) ── */}
      <footer className="lt-bottom" aria-live="polite">
        {sel
          ? <LotDetail sel={sel} now={now} onClose={() => setSelected(null)} />
          : null}
      </footer>

      {history && (
        <LotHistoryModal
          lot={history}
          lane={view.find((l) => l.code === history.code)}
          pattern={patterns.find((p) => p.patternCode === history.patternCode)}
          onClose={() => { setHistory(null); loadHard(); }}
        />
      )}
    </div>
  );
}

/* ── 존별 온도 · 알람(모니터링 포인트 목록 261119 — mbf1/zoneSignals.js) ──
 * 레인의 소입 · 소려 존 칸 위쪽에 「온도 + SCR · 온도 이상 표시」. 호기에 없는 존(예: 1호기 4 · 5존)은 비움.
 * 온도는 PLC 연결 전까지 예시(통합모니터링과 같은 값), 알람은 레인 알람(목업)과 같은 존이면 켜짐 */
const zoneCfg = (code) => {
  const zc = FURNACE_ZONES[code] ?? { quench: 5, temper: 5 };
  const ranges = [[730, 900], [830, 890]];
  return {
    quenchZones: Array.from({ length: zc.quench }, (_, i) => {
      const [min, max] = ranges[i] ?? [870, 890];
      return { name: `${i + 1}존`, zones: [i + 1], min, max };
    }),
    temperCount: zc.temper,
  };
};
// 존 칸 알람 글씨 — 칸이 좁아 짧게(전체 이름 · 주소는 툴팁)
const ALARM_TEXT = { SCR: 'SCR이상', 온도: '온도이상', 과열: '과열', 입력: '입력이상' };
// 구간 칸(존 아닌 칸) 중 온도 · 알람이 있는 곳 — 칸 key → zoneSignals aux key · 예시 온도 묶음(aux) 채널 key
const AUX_STAGE = { fwash: 'fwash', oil: 'oil', wash: 'mwash' };
const sigLine = (r) => `${r[1]} · ${r[0] ?? '주소 미지정'}`;
// 예시 알람(목업일 때만) — 화면에 어떻게 보이는지 확인용. 키 = 호기:로+존:알람(로 전체는 존 대신 F)
const DEMO_ALARMS = new Set(USE_MOCK ? ['MBF1:q2:SCR', 'MBF2:q1:SCR', 'MBF2:t3:온도', 'MBF5:qF:과열', 'MBF1:q1:통신', 'MBF3:oil:온도', 'MBF6:fwash:통신'] : []);

/** 레인 하나의 존 정보 — { q: [{ temp, alarms: [{ short, on, rows }] }], t: [...], furnace: { q: [...], t: [...] } } */
function useZoneMeta(lane) {
  const no = Number(lane.code.replace(/\D/g, '')) || 1;
  const cfg = useMemo(() => zoneCfg(lane.code), [lane.code]);
  const data = useMbf1Data(no, cfg);
  const sig = ZONE_SIGNALS[lane.code];
  const alarmZone = lane.status === 'alarm' ? lane.alarm?.zone : null; // 예: 'q3'
  const temps = (g) => data.groups?.[g]?.channels.map((c) => tempAt(c.target, c.seed, data.now)) ?? [];
  const side = (k, g) => (sig?.[k] ?? []).map((z, i) => ({
    temp: temps(g)[i],
    tempRow: z.temp,
    // 온도조절계 통신에러 — 켜지면 그 존 온도값을 믿을 수 없다(값 대신 ---, 주황 「통」)
    comm: z.comm ? { row: z.comm, on: DEMO_ALARMS.has(`${lane.code}:${k[0]}${i + 1}:통신`) } : null,
    alarms: z.alarms.map(([short, rows]) => ({
      short,
      rows,
      on: (short === '온도' && alarmZone === `${k[0]}${i + 1}`) || DEMO_ALARMS.has(`${lane.code}:${k[0]}${i + 1}:${short}`),
    })),
  }));
  const furn = (k) => (sig?.furnace?.[k] ?? []).map(([short, rows]) => ({ short: `${short}(전체)`, rows, on: DEMO_ALARMS.has(`${lane.code}:${k[0]}F:${short}`) }));
  // 전세척 · 유조 · 중간세척 구간 — 온도는 예시 묶음(aux)의 같은 채널
  const auxCh = new Map((data.groups?.aux?.channels ?? []).map((c) => [c.key, c]));
  const aux = Object.fromEntries(Object.entries(AUX_STAGE).map(([stageKey, chKey]) => {
    const z = sig?.aux?.[stageKey];
    if (!z) return [stageKey, null];
    const ch = auxCh.get(chKey);
    return [stageKey, {
      temp: ch ? tempAt(ch.target, ch.seed, data.now) : null,
      tempRow: z.temp,
      comm: z.comm ? { row: z.comm, on: DEMO_ALARMS.has(`${lane.code}:${stageKey}:통신`) } : null,
      alarms: z.alarms.map(([short, rows]) => ({ short, rows, on: DEMO_ALARMS.has(`${lane.code}:${stageKey}:${short}`) })),
    }];
  }));
  return {
    q: side('quench', 'quench'),
    t: side('temper', 'temper'),
    furnace: { q: furn('quench'), t: furn('temper') },
    aux,
  };
}

/** 칸 툴팁 — 구간 이름 · 온도 · 신호 이름 · 주소 */
function cellTitle(stage, meta, alarms, idle) {
  const commErr = meta.comm?.on;
  return [
    `${stage.name} ${idle || commErr || meta.temp == null ? '' : `${Math.round(meta.temp)}℃`}`.trim(),
    ...(commErr ? [`온도조절계 통신에러 — 온도값을 받을 수 없음 (${sigLine(meta.comm.row)})`] : []),
    `온도 — ${sigLine(meta.tempRow)}`,
    ...(meta.comm && !commErr ? [`통신 정상 — ${sigLine(meta.comm.row)}`] : []),
    ...alarms.map((a) => `${a.short} ${a.on ? '이상' : '정상'} — ${a.rows.map(sigLine).join(' / ')}`),
  ].join('\n');
}

// 구간 묶음 첫 칸(진한 세로선) — 전세척 · 장입 · 소입로 · 유조 · 중간세척 · 소려로 · 방청의 시작 칸
const GROUP_START = new Set(STAGE_GROUPS.map((g) => g.from - 1));

/**
 * 칸 하나(호기 × 존/구간)의 값 — 온도 줄 · 알람 줄이 같이 쓴다.
 * 신호가 없는 칸(장입 · 배출)은 비움, 그 호기에 없는 존은 「없음」
 */
function cellInfo(stage, index, meta, furnace, idle) {
  const gstart = GROUP_START.has(index);
  if (!meta) return { gstart, none: Boolean(stage.zone), empty: true };
  const alarms = [...meta.alarms, ...(furnace ?? [])];
  const commErr = meta.comm?.on;
  const active = [
    ...alarms.filter((a) => a.on).map((a) => ALARM_TEXT[a.short.replace('(전체)', '')] ?? a.short),
    ...(commErr ? ['통신이상'] : []),
  ];
  return {
    gstart,
    state: alarms.some((a) => a.on) ? 'alarm' : commErr ? 'comm' : '',
    temp: idle ? null : commErr ? '---' : meta.temp == null ? null : Math.round(meta.temp),
    active,
    title: cellTitle(stage, meta, alarms, idle),
  };
}

const cellClass = (c, extra = '') => `lt-cell${c.gstart ? ' is-gstart' : ''}${c.state ? ` is-${c.state}` : ''}${extra}`;

/**
 * 호기 하나 = 3줄 — ① 온도 ② 구간 알람 ③ LOT 위치. 세 줄 모두 같은 칸(구간) 선에 맞춰서,
 * 위에서 아래로 읽으면 「이 존 온도 · 이 존 알람 · 지금 이 존에 있는 LOT」가 한 세로줄로 읽힌다.
 */
function Row({ lane, selectedLot, onPick }) {
  const zmeta = useZoneMeta(lane);
  const idle = lane.status === 'idle';
  const cells = STAGES.map((st, i) => cellInfo(
    st, i,
    st.zone ? zmeta[st.kind]?.[st.zone - 1] : zmeta.aux[st.key] ?? null,
    st.zone === 1 ? zmeta.furnace[st.kind] : null,
    idle,
  ));
  return (
    <section className={`lt-row${idle ? ' is-idle' : ''}`} aria-label={`${lane.code} ${idle ? '정지' : '가동'}`}>
      <div className="lt-name" title={idle ? (lane.idleReason ?? '정지') : `이송 주기 약 ${lane.pitchSec}초`}>
        <strong>{lane.code}</strong>
        <span className={`lt-run${idle ? ' is-idle' : ''}`}>{idle ? (lane.idleReason ?? '정지') : '가동'}</span>
      </div>
      <div className="lt-sub" aria-hidden="true">
        <span>온도</span>
        <span>알람</span>
        <span>LOT</span>
      </div>
      <div className="lt-body">
        {/* ① 온도 */}
        <div className="lt-cols lt-line is-temp">
          {cells.map((c, i) => (
            <div key={STAGES[i].key} className={cellClass(c)} title={c.title}>
              {c.empty
                ? null /* 그 호기에 없는 존은 비워 둔다(머리줄 존 번호로 충분) */
                : <span className="lt-temp">{c.temp ?? '—'}{typeof c.temp === 'number' && <small>℃</small>}</span>}
            </div>
          ))}
        </div>
        {/* ② 구간 알람 — 없으면 비움 */}
        <div className="lt-cols lt-line is-alarm">
          {cells.map((c, i) => (
            <div key={STAGES[i].key} className={cellClass(c)} title={c.title}>
              {c.active?.length > 0 && (
                <span className="lt-alarm">{c.active[0]}{c.active.length > 1 && <small> 외 {c.active.length - 1}</small>}</span>
              )}
            </div>
          ))}
        </div>
        {/* ③ LOT 위치 — 칸 선은 위 두 줄과 같고, LOT는 받은 칸 가운데에 놓인다 */}
        <div className="lt-line is-lot">
          <div className="lt-cols lt-grid" aria-hidden="true">
            {cells.map((c, i) => <span key={STAGES[i].key} className={cellClass({ gstart: c.gstart })} />)}
          </div>
          <div className="lt-track">
          {lane.trays.map((t) => (
            <button
              key={t.lotNo}
              type="button"
              className={`lt-lot${t.leaving ? ' is-leaving' : ''}${t.fresh ? ' is-new' : ''}${selectedLot === t.lotNo ? ' is-selected' : ''}${t.alarmPass ? ' is-flag' : ''}`}
              style={{ '--x': (t.slot + 0.5) / SLOT_COUNT }}
              onClick={() => onPick(t, lane)}
              tabIndex={t.leaving ? -1 : 0}
              aria-pressed={selectedLot === t.lotNo}
              title={`${t.lotNo} · ${t.partNo} ${t.productName}${t.alarmPass ? '\n알람 구간 통과 · 품질 확인' : ''}`}
            >
              <i aria-hidden="true" />{t.lotNo.slice(-4)}
            </button>
          ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function LotDetail({ sel, now, onClose }) {
  const { tray, lane, gone } = sel;
  const st = gone ? null : stageOfSlot(tray.slot);
  const remainSlots = gone ? 0 : SLOT_COUNT - tray.slot;
  // 남은 시간 = 남은 이송 횟수 × 이송 주기 − 마지막 이송 뒤 지난 시간 (실데이터에서도 같은 계산)
  const remainMs = lane?.lastMoveAt ? remainSlots * lane.pitchSec * 1000 - (now - lane.lastMoveAt) : null;
  const markX = gone ? 1 : slotCenter(tray.slot);

  return (
    <div className="lt-detail">
      <div className="lt-detail-id">
        <span className="lt-detail-lot">{tray.lotNo}</span>
        <span className="lt-detail-sub">{lane?.code} · {tray.company}</span>
      </div>
      <div className="lt-detail-prod">
        <strong>{tray.productName}</strong>
        <span>{tray.partNo} · 패턴 {tray.patternCode}</span>
      </div>
      <div className="lt-detail-where">
        <span className="lt-detail-stage">{gone ? '배출 완료' : st.name}</span>
        <div className="lt-mini" style={{ '--n': STAGES.length }} aria-hidden="true">
          {STAGES.map((s) => <i key={s.key} className={`is-${s.kind}${st?.key === s.key ? ' is-here' : ''}`} />)}
          <b style={{ left: `${markX * 100}%` }} />
        </div>
        <span className="lt-detail-pos">{gone ? `${SLOT_COUNT}/${SLOT_COUNT}` : `${tray.slot + 1}/${SLOT_COUNT}`}<small>칸</small></span>
      </div>
      <dl className="lt-detail-time">
        <div><dt>장입</dt><dd>{timeText(tray.enterAt)}</dd></div>
        <div><dt>경과</dt><dd>{gone ? '-' : fmtDuration(now - tray.enterAt)}</dd></div>
        <div><dt>배출 예상</dt><dd>{gone ? '-' : remainMs != null ? `약 ${fmtDuration(Math.max(0, remainMs))} 후` : '-'}</dd></div>
      </dl>
      {tray.alarmPass && lane?.alarm && (
        <span className="lt-detail-flag">
          알람 구간 통과 · 품질 확인
        </span>
      )}
      <button type="button" className="lt-detail-close" onClick={onClose} aria-label="선택 해제" title="선택 해제 (Esc)">
        <IconX size={15} />
      </button>
    </div>
  );
}
