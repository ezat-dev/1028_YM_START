import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FURNACES, STATUS_LABEL, fetchMockPatterns } from '../../mocks/furnaceMock';
import { getActive, getHistoryRange } from '../../api/monitoring/alarmApi';
import { initLots } from '../monitoring/integrated/lotDemo';
import { createPowerMock } from '../../mocks/powerMock';
import { buildGroups, tempAt } from '../monitoring/mbf1/mbf1Data';
import { LAYOUT_MBF1, LAYOUT_MBF2, LAYOUT_MBF3, LAYOUT_MBF4, LAYOUT_MBF5, LAYOUT_MBF6 } from '../monitoring/mbf1/mbf1Layout3d';

/*
 * 모바일 > 요약 — 지금 상태를 한눈에.
 *   [온도 이탈(있을 때만)] / [호기별 상태] / [최근 완료 LOT 3줄] / [발생 중 알람 3줄] / [금일 전력량: 위 MBF1~6 · 아래 kWh]
 *   LOT · 알람은 '펼치기'로 10줄까지.
 * LOT · 온도는 설비 화면과 같은 예시(lotDemo · mbf1Data), 알람은 실제 DB.
 * '알람' 상태는 실제 알람 DB로만 정한다(예시 호기 상태의 알람은 쓰지 않음).
 */
const LAYOUTS = [LAYOUT_MBF1, LAYOUT_MBF2, LAYOUT_MBF3, LAYOUT_MBF4, LAYOUT_MBF5, LAYOUT_MBF6];
const ACTIVE_MS = 5000;
const TODAY_MS = 60000;
const TEMP_MS = 3000;   // 설비 화면 온도와 같은 주기
const LOT_MS = 30000;
const DEV_SHOW = 5;     // 온도 이탈은 5건까지(나머지는 건수만)
const FOLD = 3;         // 최근 완료 LOT · 발생 중 알람 — 처음엔 3줄, 펼치면 10줄
const UNFOLD = 10;
const POWER_MS = 60000;
const WARN_GAP = 10;    // 설비 화면 온도 칸과 같은 기준 — SP와 10℃ 넘게 벌어지면 이탈, 가열로는 관리 범위 밖이면 이탈

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (s) => String(s ?? '').replace('T', ' ').slice(11, 16);
const hmOf = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
// 오늘이면 '11:19', 아니면 '10/30 11:19'
const when = (s) => {
  const d = new Date(String(s ?? '').replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return hm(s);
  const now = new Date();
  const today = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return today ? hm(s) : `${d.getMonth() + 1}/${d.getDate()} ${hm(s)}`;
};
const sinceText = (d) => {
  const m = Math.max(0, Math.floor((Date.now() - d.getTime()) / 60000));
  const h = Math.floor(m / 60);
  return `${hmOf(d)}부터 · ${h ? `${h}시간${m % 60 ? ` ${m % 60}분` : ''}` : `${m}분`}째`;
};
const f1 = (v) => v.toFixed(1);
const signed = (d) => `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(1)}`;

export default function MobileHome() {
  const [active, setActive] = useState(null);
  const [todayCount, setTodayCount] = useState(null);
  const [patterns, setPatterns] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [lotTick, setLotTick] = useState(0);
  const [power, setPower] = useState(null); // 금일 설비별 전력량 { MBF1: kWh, ... }
  const [openLot, setOpenLot] = useState(false);
  const [openAlarm, setOpenAlarm] = useState(false);
  const [powerSrc] = useState(() => createPowerMock());

  const loadActive = useCallback(() => {
    getActive(100).then((r) => setActive(r.data ?? [])).catch(() => setActive((a) => a ?? []));
  }, []);
  const loadToday = useCallback(() => {
    const d = ymd(new Date());
    getHistoryRange(`${d} 00:00:00`, `${d} 23:59:59`).then((r) => setTodayCount((r.data ?? []).length)).catch(() => {});
  }, []);
  // 금일 전력량 — 오늘 0시 ~ 지금, 설비별 합계(kWh). PC · 모바일 전력량과 같은 예시 데이터
  const loadPower = useCallback(() => {
    const now0 = Date.now();
    const from = new Date(now0); from.setHours(0, 0, 0, 0);
    powerSrc.getPowerSeries({ from: from.getTime(), to: now0, unit: 'day' })
      .then((r) => {
        const m = {};
        (r.rows ?? []).forEach((x) => { m[x.code] = (m[x.code] ?? 0) + x.wh / 1000; });
        setPower(m);
      })
      .catch(() => {});
  }, [powerSrc]);
  useEffect(() => {
    loadPower();
    const id = setInterval(loadPower, POWER_MS);
    return () => clearInterval(id);
  }, [loadPower]);

  useEffect(() => {
    loadActive();
    loadToday();
    fetchMockPatterns().then(setPatterns);
    const a = setInterval(loadActive, ACTIVE_MS);
    const b = setInterval(loadToday, TODAY_MS);
    const c = setInterval(() => setNow(Date.now()), TEMP_MS);
    const e = setInterval(() => setLotTick((n) => n + 1), LOT_MS);
    return () => { clearInterval(a); clearInterval(b); clearInterval(c); clearInterval(e); };
  }, [loadActive, loadToday]);

  const activeCount = new Map();
  (active ?? []).forEach((a) => activeCount.set(a.folderName, (activeCount.get(a.folderName) ?? 0) + 1));

  // 호기별 LOT · 온도 그룹(패턴이 오면 한 번, LOT은 30초마다 다시)
  const perFurnace = useMemo(() => {
    if (!patterns?.length) return null;
    return FURNACES.map((f, i) => {
      const pattern = patterns[i % patterns.length];
      return { f, pattern, lots: initLots(f, i + 1, pattern), groups: buildGroups(pattern, LAYOUTS[i].TEMP_CFG) };
    });
  }, [patterns, lotTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const totalLots = perFurnace?.reduce((s, x) => s + x.lots.processed, 0);
  const recentLots = (perFurnace ?? [])
    .flatMap(({ f, lots }) => lots.done.map((l) => ({ ...l, code: f.code })))
    .sort((a, b) => b.doneAt - a.doneAt)
    .slice(0, UNFOLD);

  // 온도 이탈 — 가동 중인 호기만
  const deviations = [];
  (perFurnace ?? []).forEach(({ f, groups }) => {
    if (f.status === 'idle') return;
    Object.values(groups).forEach((g) => {
      g.channels.forEach((c) => {
        const pv = tempAt(c.target, c.seed, now);
        const name = g.key === 'aux' ? c.name : `${g.name} ${c.name}`;
        if (c.range) {
          if (pv < c.range.min || pv > c.range.max) deviations.push({ key: `${f.code}-${c.key}`, code: f.code, name, pv, ref: `범위 ${c.range.min}~${c.range.max}` });
        } else if (c.sp != null && Math.abs(pv - c.sp) > WARN_GAP) {
          deviations.push({ key: `${f.code}-${c.key}`, code: f.code, name, pv, ref: `SP ${c.sp} ${signed(pv - c.sp)}` });
        }
      });
    });
  });

  return (
    <>
      {deviations.length > 0 && (
        <section className="mo-card" aria-label="온도 이탈">
          <header className="mo-card-head"><h2>온도 이탈</h2><span>{deviations.length}건</span></header>
          {deviations.slice(0, DEV_SHOW).map((d) => (
            <Link key={d.key} to={`/m/equip?equip=${d.code}`} className="mo-row mo-dev-row">
              <span className="mo-row-main"><b>{d.code} {d.name}</b><small>{d.ref}</small></span>
              <span className="mo-dev-val">{f1(d.pv)}<small>℃</small></span>
            </Link>
          ))}
          {deviations.length > DEV_SHOW && <p className="mo-empty mo-dev-more">외 {deviations.length - DEV_SHOW}건</p>}
        </section>
      )}

      <section className="mo-card" aria-label="호기별 상태">
        <header className="mo-card-head">
          <h2>호기별 상태</h2>
          <span>{totalLots != null ? `금일 처리 ${totalLots.toLocaleString()} LOT` : ''}</span>
          <Link className="mo-more" to="/m/equip">설비 보기</Link>
        </header>
        {FURNACES.map((f, i) => {
          const x = perFurnace?.[i];
          const n = activeCount.get(f.code) ?? 0;
          const idle = f.status === 'idle';
          const st = n ? 'alarm' : idle ? 'idle' : 'run';
          const quench = x?.groups.quench.channels ?? [];
          const top = !idle && quench.length ? Math.max(...quench.map((c) => tempAt(c.target, c.seed, now))) : null;
          let info = f.name;
          if (x) {
            info = idle
              ? `${f.idleReason ?? '정지'} · ${x.lots.stoppedAt ? sinceText(x.lots.stoppedAt) : ''}`
              : `${x.pattern.partNo} · 금일 ${x.lots.processed} LOT`;
          }
          return (
            <Link key={f.code} to={`/m/equip?equip=${f.code}`} className={`mo-row mo-line-row mo-eq1${n ? ' is-alarm' : ''}`}>
              <b>{f.code}</b>
              <small>{info}</small>
              {top != null && <em title="가열로 최고 온도">{f1(top)}<i>℃</i></em>}
              <span className={`mo-state is-${st}`}>{n ? `알람 ${n}` : STATUS_LABEL[st]}</span>
            </Link>
          );
        })}
      </section>

      <section className="mo-card" aria-label="최근 완료 LOT">
        <header className="mo-card-head">
          <h2>최근 완료 LOT</h2>
          {recentLots.length > FOLD && <button type="button" className="mo-more mo-fold" onClick={() => setOpenLot((v) => !v)}>{openLot ? '접기' : '펼치기'}</button>}
        </header>
        {!perFurnace && <p className="mo-empty">불러오는 중…</p>}
        {recentLots.slice(0, openLot ? UNFOLD : FOLD).map((l) => (
          <Link key={`${l.code}-${l.seq}`} to={`/m/equip?equip=${l.code}`} className="mo-row mo-line-row">
            <b>{l.code} · {String(l.lotNo).split('-').pop()}</b>
            <small>{l.partNo} {l.productName}</small>
            <span className="mo-row-side">{hmOf(l.doneAt)}</span>
          </Link>
        ))}
      </section>

      <section className="mo-card" aria-label="발생 중 알람">
        <header className="mo-card-head">
          <h2>발생 중 알람</h2>
          <span>{active ? `${active.length}건` : ''}{todayCount != null ? ` · 오늘 ${todayCount}건` : ''}</span>
          {(active?.length ?? 0) > FOLD && <button type="button" className="mo-more mo-fold" onClick={() => setOpenAlarm((v) => !v)}>{openAlarm ? '접기' : '펼치기'}</button>}
        </header>
        {active === null && <p className="mo-empty">불러오는 중…</p>}
        {active?.length === 0 && <p className="mo-empty">지금 발생 중인 알람이 없습니다.</p>}
        {(active ?? []).slice(0, openAlarm ? UNFOLD : FOLD).map((a) => (
          <Link key={a.historyId} to="/m/alarm" className="mo-row mo-line-row mo-al-line">
            {a.folderName && <b>{a.folderName}</b>}
            <small>{a.folderName ? '· ' : ''}{a.alarmMsg}</small>
            <span className="mo-row-side">{when(a.occurTime)}</span>
          </Link>
        ))}
      </section>

      <section className="mo-card" aria-label="금일 전력량">
        <header className="mo-card-head">
          <h2>금일 전력량</h2>
          <span>{power ? `합계 ${Math.round(Object.values(power).reduce((x, y) => x + y, 0)).toLocaleString()} kWh` : ''}</span>
          <Link className="mo-more" to="/m/power">전력량</Link>
        </header>
        <Link to="/m/power" className="mo-pw-grid" aria-label="설비별 금일 전력량(kWh)">
          {FURNACES.map((f) => <span key={f.code} className="mo-pw-code">{f.code}</span>)}
          {FURNACES.map((f) => <b key={f.code}>{power ? Math.round(power[f.code] ?? 0).toLocaleString() : '-'}</b>)}
        </Link>
      </section>
    </>
  );
}
