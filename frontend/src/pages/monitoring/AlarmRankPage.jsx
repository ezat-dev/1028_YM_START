import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import * as XLSX from 'xlsx';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { getFolders, getHistoryRange } from '../../api/monitoring/alarmApi';
import { useMonitorSlot } from '../../context/MonitorSlotContext';
import { useAuth } from '../../context/AuthContext';
import './AlarmRankPage.css';
import BigScreenButton from '../../components/BigScreenButton';

/*
 * 모니터링 > 경보랭킹 — "무엇이 자주 · 오래 문제인가"를 보는 분석 화면(이력 목록은 경보모니터링이 맡는다).
 *   위: 조회 줄(기간 · 설비 · 이력 보기 · 엑셀)
 *   아래 2×2: ① 발생 추이(날짜별 · 시간대별)  ② 설비별(건수 · 증감 · 평균 조치 · 미해제)
 *            ③ 메시지 × 설비 교차표            ④ 먼저 손볼 알람(자주 · 오래)
 * 숫자 · 막대 · 칸을 누르면 그 조건이 걸린 채 경보모니터링 이력으로 넘어간다.
 * 모든 값은 알람 이력(발생 · 해제 시각)으로 이 화면에서 계산한다 — 서버 · DB 변경 없음.
 */

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sqlDt = (d) => `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function monthsAgo(now, n) {
  const d = new Date(now);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() - n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return startOfDay(d);
}
const toMs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : NaN);
const dayKey = (s) => String(s ?? '').replace('T', ' ').slice(0, 10);
const hm16 = (s) => String(s ?? '').replace('T', ' ').slice(0, 16);

/** 걸린 시간 — 2일 3시간 · 1시간 5분 · 12분 */
function dur(ms) {
  if (!Number.isFinite(ms)) return '-';
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mi = m % 60;
  if (d) return `${d}일 ${h}시간`;
  if (h) return `${h}시간 ${mi}분`;
  return `${mi}분`;
}
const fmtN = (n) => Number(n || 0).toLocaleString('ko-KR');
function delta(cur, prev) {
  if (prev == null) return '';
  const d = cur - prev;
  if (d === 0) return '±0';
  return d > 0 ? `+${fmtN(d)}` : `−${fmtN(-d)}`;
}
const avgOf = (list) => (list.length ? list.reduce((s, x) => s + x, 0) / list.length : NaN);
const dursOf = (list) => list.filter((a) => a.clearTime).map((a) => toMs(a.clearTime) - toMs(a.occurTime)).filter((x) => Number.isFinite(x) && x >= 0);
const byName = (x, y) => String(x).localeCompare(String(y), 'ko', { numeric: true });

const PERIODS = [
  { key: 'today', label: '오늘' },
  { key: 'd3', label: '3일', monOnly: true }, // 대형 모니터링 상세 설정에서 고른 경우에만 보인다
  { key: 'week', label: '7일' },
  { key: 'month', label: '1개월' },
  { key: 'quarter', label: '3개월' },
];

/**
 * 기간 → [시작, 끝) 과 바로 앞 같은 길이의 기간.
 * fromHour: '오늘'을 몇 시부터 셀지(작업 시작 시각) — 아직 그 시각 전이면 어제 같은 시각부터
 */
function rangeOf(key, customFrom, customTo, fromHour = 0) {
  const now = new Date();
  const today = startOfDay(now);
  let from;
  let to = now;
  if (key === 'today') {
    from = new Date(today.getTime() + fromHour * 3600000);
    if (from > now) from = addDays(from, -1);
  } else if (key === 'd3') from = addDays(today, -2);
  else if (key === 'week') from = addDays(today, -6);
  else if (key === 'month') from = monthsAgo(now, 1);
  else if (key === 'quarter') from = monthsAgo(now, 3);
  else {
    const a = customFrom <= customTo ? customFrom : customTo;
    const b = customFrom <= customTo ? customTo : customFrom;
    from = new Date(`${a}T00:00:00`);
    to = addDays(new Date(`${b}T00:00:00`), 1);
    if (to > now) to = now;
  }
  const span = to - from;
  return { from, to, prevFrom: new Date(from.getTime() - span), prevTo: from };
}

const REPEAT_MIN = 2; // 같은 설비에서 같은 알람이 하루 2번 이상 = 반복

/** 막대 그래프 Y축 — 가장 큰 값을 1·2·5 단위 눈금으로 올려 잡고, 막대가 맨 위에 닿지 않게 한 칸 여유 */
function niceScale(topValue) {
  const top = Math.max(1, topValue);
  const rough = top / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const n = rough / mag;
  const step = Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag);
  let max = Math.ceil(top / step) * step;
  if (top / max > 0.9) max += step;
  const ticks = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  return { max, ticks };
}

const pctOf = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null);
function pctText(cur, prev) {
  const p = pctOf(cur, prev);
  if (p == null) return cur > 0 ? '신규' : '-';
  if (p === 0) return '0%';
  return `${p > 0 ? '+' : '−'}${Math.abs(p)}%`;
}

const LONG_MIN = 30; // 조치가 이만큼(분) 넘게 걸리면 장시간 조치
const isDay = (s) => { const h = Number(String(s ?? '').replace('T', ' ').slice(11, 13)); return h >= 8 && h < 20; }; // 주간 08~20시

/** 경보 발생 현황 보고 — 화면에 걸린 조건(기간 · 설비)의 이번 · 지난 기간 이력으로 계산 */
function buildReport({ rows, prows, range, folders, byHour }) {
  const minsOf = (a) => (a.clearTime ? (toMs(a.clearTime) - toMs(a.occurTime)) : NaN);
  const sumUp = (list) => {
    const d = dursOf(list);
    return {
      total: list.length,
      open: list.filter((a) => !a.clearTime).length,
      avg: avgOf(d),
      max: d.length ? Math.max(...d) : NaN,
      long: d.filter((x) => x >= LONG_MIN * 60000).length,
      kinds: new Set(list.map((a) => `${a.folderId}|${a.alarmMsg}`)).size,
    };
  };
  const cur = sumUp(rows);
  const prev = sumUp(prows);

  // 설비별
  const equips = folders.map((f) => {
    const mine = rows.filter((a) => String(a.folderId) === String(f.folderId));
    const s = sumUp(mine);
    const cnt = new Map();
    mine.forEach((a) => cnt.set(a.alarmMsg, (cnt.get(a.alarmMsg) || 0) + 1));
    const top = [...cnt.entries()].sort((x, y) => y[1] - x[1] || byName(x[0], y[0]))[0];
    return { id: f.folderId, name: f.folderName, ...s, prev: prows.filter((a) => String(a.folderId) === String(f.folderId)).length, topMsg: top ? top[0] : '', topCnt: top ? top[1] : 0 };
  }).sort((a, b) => b.total - a.total || byName(a.name, b.name));

  // 알람(설비 + 메시지)별 — 많은 순, 누적 비율
  const prevCnt = new Map();
  prows.forEach((a) => { const k = `${a.folderId}|${a.alarmMsg}`; prevCnt.set(k, (prevCnt.get(k) || 0) + 1); });
  const gm = new Map();
  rows.forEach((a) => {
    const k = `${a.folderId}|${a.alarmMsg}`;
    if (!gm.has(k)) gm.set(k, { key: k, folder: a.folderName, msg: a.alarmMsg, list: [] });
    gm.get(k).list.push(a);
  });
  let cum = 0;
  const alarms = [...gm.values()]
    .map((g) => {
      const d = dursOf(g.list);
      const days = new Map();
      g.list.forEach((a) => { const k = dayKey(a.occurTime); days.set(k, (days.get(k) || 0) + 1); });
      return { ...g, count: g.list.length, prev: prevCnt.get(g.key) || 0, avg: avgOf(d), max: d.length ? Math.max(...d) : NaN, repeatDays: [...days.values()].filter((n) => n >= REPEAT_MIN).length };
    })
    .sort((a, b) => b.count - a.count || byName(a.msg, b.msg))
    .map((g) => { cum += g.count; return { ...g, cum: cur.total ? cum / cur.total : 0 }; });

  // 주간 · 야간
  const shifts = [
    { label: '주간 (08~20시)', list: rows.filter((a) => isDay(a.occurTime)) },
    { label: '야간 (20~08시)', list: rows.filter((a) => !isDay(a.occurTime)) },
  ].map((x) => ({ label: x.label, ...sumUp(x.list) }));

  // 추이 — 오늘이면 시간대별, 아니면 날짜별
  let trend;
  if (byHour) {
    const c = new Map();
    rows.forEach((a) => { const h = Number(String(a.occurTime ?? '').replace('T', ' ').slice(11, 13)); c.set(h, (c.get(h) || 0) + 1); });
    trend = Array.from({ length: 24 }, (_, h) => ({ key: h, label: `${h}시`, cnt: c.get(h) || 0 }));
  } else {
    const c = new Map();
    rows.forEach((a) => { const k = dayKey(a.occurTime); c.set(k, (c.get(k) || 0) + 1); });
    trend = [];
    for (let i = 0; i < 400; i += 1) {
      const d = addDays(range.from, i);
      if (d >= range.to) break;
      trend.push({ key: ymd(d), label: `${d.getMonth() + 1}/${d.getDate()}`, cnt: c.get(ymd(d)) || 0 });
    }
  }

  const longList = rows
    .map((a) => ({ ...a, ms: minsOf(a) }))
    .filter((a) => Number.isFinite(a.ms) && a.ms >= LONG_MIN * 60000)
    .sort((a, b) => b.ms - a.ms);
  const openList = rows.filter((a) => !a.clearTime).sort((a, b) => String(a.occurTime).localeCompare(String(b.occurTime)));

  return { cur, prev, equips, alarms, shifts, trend, longList, openList };
}

function durDelta(c, p) {
  if (!Number.isFinite(c) || !Number.isFinite(p)) return '-';
  if (Math.round(c / 60000) === Math.round(p / 60000)) return '±0';
  return `${c > p ? '+' : '−'}${dur(Math.abs(c - p))}`;
}

/** 보고서 본문 — 팝업과 인쇄(PDF)가 같은 것을 쓴다. onNote가 있으면 특이사항을 입력 칸으로 */
// 설비 선 색 — 먹색 · 남색 3단계(4~6번째는 같은 색 점선). 설비 순서로 고정

function ReportSheet({ rep, scope, fromDay, toDay, days, prevFromDay, prevToDay, writer, madeAt, byHour, multi, note, onNote }) {
  const scale = niceScale(Math.max(0, ...rep.trend.map((t) => t.cnt)));
  const xStep = Math.max(1, Math.ceil(rep.trend.length / 15));
  const { cur, prev } = rep;
  let no = 0;
  const sec = (title) => { no += 1; return <h2>{no}. {title}</h2>; };
  const top = rep.alarms.slice(0, 10);

  return (
    <article className="arr-doc">
      <header className="arr-doc-top">
        <div className="arr-doc-title">
          <h1>경보 발생 현황 보고</h1>
          <p>{scope} · {fromDay} ~ {toDay}</p>
        </div>
        <table className="arr-sign" aria-label="결재">
          <tbody>
            <tr><th rowSpan={2} className="arr-sign-side">결<br />재</th><th>담당</th><th>검토</th><th>승인</th></tr>
            <tr><td /><td /><td /></tr>
          </tbody>
        </table>
      </header>

      <table className="arr-t arr-info">
        <colgroup><col style={{ width: '13%' }} /><col style={{ width: '37%' }} /><col style={{ width: '13%' }} /><col /></colgroup>
        <tbody>
          <tr><th>대상 설비</th><td>{scope}</td><th>조회 기간</th><td>{fromDay} ~ {toDay} ({days}일)</td></tr>
          <tr><th>작성자</th><td>{writer || '-'}</td><th>비교 기간</th><td>{prevFromDay} ~ {prevToDay}</td></tr>
          <tr><th>작성 일시</th><td>{madeAt}</td><th>기준</th><td>조치 시간 = 발생 ~ 해제 · 장시간 = {LONG_MIN}분 이상</td></tr>
        </tbody>
      </table>

      <section className="arr-sec">
        {sec('발생 현황')}
        <table className="arr-t arr-num">
          <thead><tr><th>구분</th><th>발생</th><th>알람 종류</th><th>평균 조치</th><th>최장 조치</th><th>장시간 조치</th><th>미해제</th></tr></thead>
          <tbody>
            <tr><th>이번 기간</th><td className="is-b">{fmtN(cur.total)}건</td><td>{cur.kinds}종</td><td>{dur(cur.avg)}</td><td>{dur(cur.max)}</td><td>{cur.long}건</td><td>{cur.open}건</td></tr>
            <tr><th>지난 기간</th><td>{fmtN(prev.total)}건</td><td>{prev.kinds}종</td><td>{dur(prev.avg)}</td><td>{dur(prev.max)}</td><td>{prev.long}건</td><td>{prev.open}건</td></tr>
            <tr className="is-diff"><th>증감</th><td>{delta(cur.total, prev.total)} ({pctText(cur.total, prev.total)})</td><td>{delta(cur.kinds, prev.kinds)}</td><td>{durDelta(cur.avg, prev.avg)}</td><td>{durDelta(cur.max, prev.max)}</td><td>{delta(cur.long, prev.long)}</td><td>{delta(cur.open, prev.open)}</td></tr>
          </tbody>
        </table>
      </section>

      <section className="arr-sec">
        {sec(byHour ? '시간대별 발생' : '일자별 발생')}
        <div className="arr-chart">
          <div className="arr-yaxis" style={{ width: `${String(scale.max).length + 1}ch` }}>
            {scale.ticks.map((v) => <span key={v} style={{ bottom: `${(v / scale.max) * 100}%` }}>{v}</span>)}
          </div>
          <div className="arr-plot">
            <div className="arr-bars" style={{ '--grid': `${100 / (scale.ticks.length - 1)}%` }}>
              {rep.trend.map((t) => <i key={t.key} style={{ '--h': `${(t.cnt / scale.max) * 100}%` }} title={`${t.label} ${t.cnt}건`} />)}
            </div>
            <div className="arr-xaxis">
              {rep.trend.map((t, i) => <span key={t.key}>{i % xStep === 0 || i === rep.trend.length - 1 ? t.label : ''}</span>)}
            </div>
          </div>
        </div>
      </section>

      {multi && (
        <section className="arr-sec">
          {sec('설비별 현황')}
          <table className="arr-t arr-num">
            <colgroup><col style={{ width: '9%' }} /><col style={{ width: '8%' }} /><col style={{ width: '8%' }} /><col style={{ width: '8%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /><col style={{ width: '8%' }} /><col style={{ width: '7%' }} /><col /></colgroup>
            <thead><tr><th>설비</th><th>발생</th><th>지난 기간</th><th>증감</th><th>평균 조치</th><th>최장 조치</th><th>장시간</th><th>미해제</th><th>가장 많은 알람</th></tr></thead>
            <tbody>
              {rep.equips.map((e) => (
                <tr key={e.id}>
                  <th>{e.name}</th>
                  <td className="is-b">{e.total}</td>
                  <td>{e.prev}</td>
                  <td>{delta(e.total, e.prev)}</td>
                  <td>{dur(e.avg)}</td>
                  <td>{dur(e.max)}</td>
                  <td>{e.long || '-'}</td>
                  <td>{e.open || '-'}</td>
                  <td className="is-l">{e.topMsg ? `${e.topMsg} (${e.topCnt})` : '-'}</td>
                </tr>
              ))}
              <tr className="is-sum">
                <th>합계</th><td className="is-b">{cur.total}</td><td>{prev.total}</td><td>{delta(cur.total, prev.total)}</td><td>{dur(cur.avg)}</td><td>{dur(cur.max)}</td><td>{cur.long || '-'}</td><td>{cur.open || '-'}</td><td />
              </tr>
            </tbody>
          </table>
        </section>
      )}

      <section className="arr-sec">
        {sec(`주요 알람 (발생 상위 ${top.length || 10})`)}
        <table className="arr-t arr-num">
          <colgroup><col style={{ width: '5%' }} />{multi && <col style={{ width: '8%' }} />}<col /><col style={{ width: '7%' }} /><col style={{ width: '8%' }} /><col style={{ width: '7%' }} /><col style={{ width: '7%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /><col style={{ width: '7%' }} /></colgroup>
          <thead><tr><th>순위</th>{multi && <th>설비</th>}<th>알람</th><th>발생</th><th>누적 비율</th><th>지난</th><th>증감</th><th>평균 조치</th><th>최장 조치</th><th title={`하루 ${REPEAT_MIN}번 이상 난 날`}>반복일</th></tr></thead>
          <tbody>
            {top.map((g, i) => (
              <tr key={g.key}>
                <td>{i + 1}</td>
                {multi && <td>{g.folder}</td>}
                <td className="is-l">{g.msg}</td>
                <td className="is-b">{g.count}</td>
                <td>{Math.round(g.cum * 100)}%</td>
                <td>{g.prev}</td>
                <td>{delta(g.count, g.prev)}</td>
                <td>{dur(g.avg)}</td>
                <td>{dur(g.max)}</td>
                <td>{g.repeatDays || '-'}</td>
              </tr>
            ))}
            {!top.length && <tr><td colSpan={multi ? 10 : 9} className="arr-none">해당 기간에 발생한 알람이 없습니다.</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="arr-sec">
        {sec('근무 시간대별')}
        <table className="arr-t arr-num">
          <thead><tr><th>구분</th><th>발생</th><th>비율</th><th>평균 조치</th><th>최장 조치</th><th>장시간 조치</th><th>미해제</th></tr></thead>
          <tbody>
            {rep.shifts.map((s) => (
              <tr key={s.label}>
                <th>{s.label}</th>
                <td className="is-b">{s.total}</td>
                <td>{cur.total ? `${Math.round((s.total / cur.total) * 100)}%` : '-'}</td>
                <td>{dur(s.avg)}</td>
                <td>{dur(s.max)}</td>
                <td>{s.long}</td>
                <td>{s.open}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="arr-sec">
        {sec(`장시간 조치 내역 (${LONG_MIN}분 이상)`)}
        <table className="arr-t arr-num">
          <colgroup><col style={{ width: '17%' }} /><col style={{ width: '8%' }} /><col /><col style={{ width: '17%' }} /><col style={{ width: '11%' }} /><col style={{ width: '10%' }} /></colgroup>
          <thead><tr><th>발생</th><th>설비</th><th>알람</th><th>해제</th><th>조치 시간</th><th>확인자</th></tr></thead>
          <tbody>
            {rep.longList.slice(0, 15).map((a, i) => (
              <tr key={a.historyId ?? `${a.occurTime}-${i}`}>
                <td>{hm16(a.occurTime)}</td>
                <td>{a.folderName}</td>
                <td className="is-l">{a.alarmMsg}</td>
                <td>{hm16(a.clearTime)}</td>
                <td className="is-b">{dur(a.ms)}</td>
                <td>{a.ackUser || '-'}</td>
              </tr>
            ))}
            {!rep.longList.length && <tr><td colSpan={6} className="arr-none">{LONG_MIN}분 이상 걸린 조치가 없습니다.</td></tr>}
          </tbody>
        </table>
        {rep.longList.length > 15 && <p className="arr-more">외 {rep.longList.length - 15}건</p>}
      </section>

      <section className="arr-sec">
        {sec('미해제 알람')}
        <table className="arr-t arr-num">
          <colgroup><col style={{ width: '17%' }} /><col style={{ width: '8%' }} /><col /><col style={{ width: '14%' }} /></colgroup>
          <thead><tr><th>발생</th><th>설비</th><th>알람</th><th>경과</th></tr></thead>
          <tbody>
            {rep.openList.slice(0, 15).map((a, i) => (
              <tr key={a.historyId ?? `${a.occurTime}-${i}`}>
                <td>{hm16(a.occurTime)}</td>
                <td>{a.folderName}</td>
                <td className="is-l">{a.alarmMsg}</td>
                <td className="is-b">{dur(Date.now() - toMs(a.occurTime))}</td>
              </tr>
            ))}
            {!rep.openList.length && <tr><td colSpan={4} className="arr-none">미해제 알람이 없습니다.</td></tr>}
          </tbody>
        </table>
        {rep.openList.length > 15 && <p className="arr-more">외 {rep.openList.length - 15}건</p>}
      </section>

      <section className="arr-sec">
        {sec('특이사항 및 조치 계획')}
        {onNote
          ? <textarea className="arr-note" value={note} onChange={(e) => onNote(e.target.value)} rows={5} aria-label="특이사항 및 조치 계획" />
          : <div className="arr-note is-print">{note}</div>}
      </section>
    </article>
  );
}

/** 내용 요약 팝업 — PDF 출력은 브라우저 인쇄 창의 "PDF로 저장" */
function ReportModal({ rows, prows, range, folders, scope, byHour, writer, onClose }) {
  const rep = useMemo(() => buildReport({ rows, prows, range, folders, byHour }), [rows, prows, range, folders, byHour]);
  const madeAt = useMemo(() => hm16(sqlDt(new Date())), []);
  const [note, setNote] = useState('');
  const fromDay = ymd(range.from);
  const toDay = ymd(new Date(range.to.getTime() - 1));
  const sheet = {
    rep, scope, fromDay, toDay, byHour, writer, madeAt, note,
    days: Math.max(1, Math.round((startOfDay(new Date(range.to.getTime() - 1)) - startOfDay(range.from)) / 86400000) + 1),
    prevFromDay: ymd(range.prevFrom),
    prevToDay: ymd(new Date(range.prevTo.getTime() - 1)),
    multi: folders.length > 1,
  };

  // 인쇄 창의 기본 파일 이름이 보고서 이름이 되게 잠깐 문서 제목을 바꾼다
  const printPdf = () => {
    const old = document.title;
    document.title = `경보발생현황_${scope}_${fromDay}_${toDay}`;
    window.print();
    document.title = old;
  };

  return (
    <>
      <Modal
        title="내용 요약"
        onClose={onClose}
        xl
        className="arr-modal"
        footer={(
          <>
            <span className="arr-foot-note">특이사항 칸은 PDF에 함께 들어갑니다. 저장되지는 않습니다.</span>
            <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>닫기</button>
            <button type="button" className="mes-btn mes-btn-primary" onClick={printPdf}>PDF 출력</button>
          </>
        )}
      >
        <ReportSheet {...sheet} onNote={setNote} />
      </Modal>
      {createPortal(<div className="arr-print-root"><ReportSheet {...sheet} /></div>, document.body)}
    </>
  );
}

export default function AlarmRankPage() {
  const navigate = useNavigate();
  const { toast, showToast } = useToast();

  // 대형 모니터링에서 돌 때 — 그쪽 상세 설정의 기간(오늘 몇 시부터 · 3일 · 7일 · 1개월)
  const mon = useMonitorSlot();
  const monPeriod = mon?.cfg?.period;
  const hourRef = useRef(mon?.cfg?.fromHour ?? 0);
  hourRef.current = mon?.cfg?.fromHour ?? 0;
  const [period, setPeriod] = useState(() => monPeriod ?? 'month');
  const [customFrom, setCustomFrom] = useState(() => ymd(monthsAgo(new Date(), 1)));
  const [customTo, setCustomTo] = useState(() => ymd(new Date()));
  const [folderSel, setFolderSel] = useState(''); // folderId
  const [folders, setFolders] = useState([]);
  const [cur, setCur] = useState([]);
  const [prev, setPrev] = useState([]);
  const [loading, setLoading] = useState(false);
  const [trendMode, setTrendMode] = useState('date'); // date | hour
  const [fixSort, setFixSort] = useState('count'); // count | long
  const [reportOpen, setReportOpen] = useState(false); // 내용 요약(보고서) 팝업
  const { user } = useAuth();
  const rangeRef = useRef(rangeOf(monPeriod ?? 'month', undefined, undefined, mon?.cfg?.fromHour ?? 0));
  const reqRef = useRef(0);

  const load = useCallback(async (key, cf, ct) => {
    const r = rangeOf(key, cf, ct, hourRef.current);
    rangeRef.current = r;
    const req = ++reqRef.current;
    setLoading(true);
    try {
      const [a, b] = await Promise.all([
        getHistoryRange(sqlDt(r.from), sqlDt(new Date(r.to.getTime() - 1000))),
        getHistoryRange(sqlDt(r.prevFrom), sqlDt(new Date(r.prevTo.getTime() - 1000))),
      ]);
      if (req !== reqRef.current) return;
      setCur(a.data ?? []);
      setPrev(b.data ?? []);
    } catch (e) {
      if (req === reqRef.current) showToast('알람 이력을 불러오지 못했습니다.', 'error');
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    getFolders().then((res) => setFolders((res.data ?? []).slice().sort((x, y) => byName(x.folderName, y.folderName)))).catch(() => {});
    load(monPeriod ?? 'month');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 대형 모니터링 설정을 바꾸면 바로 다시 불러온다
  const monHour = mon?.cfg?.fromHour;
  const firstMon = useRef(true);
  useEffect(() => {
    if (firstMon.current) { firstMon.current = false; return; }
    if (monPeriod) { setPeriod(monPeriod); load(monPeriod); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monPeriod, monHour]);

  const pickPeriod = (key) => { setPeriod(key); load(key); };
  const applyCustom = () => { setPeriod('custom'); load('custom', customFrom, customTo); };

  const r = rangeRef.current;
  const fromDay = ymd(r.from);
  const toDay = ymd(new Date(r.to.getTime() - 1));
  const isHourly = period === 'today';
  const byHour = isHourly || trendMode === 'hour';

  // 설비 거르기
  const rows = useMemo(() => (folderSel ? cur.filter((a) => String(a.folderId) === String(folderSel)) : cur), [cur, folderSel]);
  const prows = useMemo(() => (folderSel ? prev.filter((a) => String(a.folderId) === String(folderSel)) : prev), [prev, folderSel]);
  const shownFolders = useMemo(() => (folderSel ? folders.filter((f) => String(f.folderId) === String(folderSel)) : folders), [folders, folderSel]);

  // ── 요약 ──
  const stats = useMemo(() => {
    const calc = (list) => ({ total: list.length, avg: avgOf(dursOf(list)), open: list.filter((a) => !a.clearTime).length, folders: new Set(list.map((a) => a.folderId)).size });
    return { c: calc(rows), p: calc(prows) };
  }, [rows, prows]);

  // ── 알람별(설비 + 메시지) 묶음 — ④와 요약의 반복 수 ──
  const groups = useMemo(() => {
    const m = new Map();
    rows.forEach((a) => {
      const k = `${a.folderId}|${a.alarmMsg}`;
      if (!m.has(k)) m.set(k, { key: k, folderId: a.folderId, folderName: a.folderName, msg: a.alarmMsg, count: 0, days: new Map(), list: [], open: 0, last: '' });
      const g = m.get(k);
      g.count += 1;
      g.list.push(a);
      const dk = dayKey(a.occurTime);
      g.days.set(dk, (g.days.get(dk) || 0) + 1);
      if (!a.clearTime) g.open += 1;
      const oc = String(a.occurTime ?? '');
      if (oc > g.last) g.last = oc;
    });
    return [...m.values()].map((g) => {
      const durs = dursOf(g.list);
      return {
        ...g,
        repeatDays: [...g.days.values()].filter((n) => n >= REPEAT_MIN).length,
        avg: avgOf(durs),
        max: durs.length ? Math.max(...durs) : NaN,
      };
    });
  }, [rows]);
  const repeatKinds = groups.filter((g) => g.repeatDays > 0).length;

  // ── ① 발생 추이 ──
  const trend = useMemo(() => {
    const countBy = (list, keyFn) => { const m = new Map(); list.forEach((a) => { const k = keyFn(a); m.set(k, (m.get(k) || 0) + 1); }); return m; };
    if (byHour) {
      const hourOf = (a) => Number(String(a.occurTime ?? '').replace('T', ' ').slice(11, 13));
      const c = countBy(rows, hourOf);
      const p = countBy(prows, hourOf);
      return Array.from({ length: 24 }, (_, h) => ({ key: h, label: `${h}시`, cnt: c.get(h) || 0, prev: p.get(h) || 0, day: null }));
    }
    const c = countBy(rows, (a) => dayKey(a.occurTime));
    const p = countBy(prows, (a) => dayKey(a.occurTime));
    const out = [];
    for (let i = 0; i < 400; i += 1) {
      const d = addDays(r.from, i);
      if (d >= r.to) break;
      const k = ymd(d);
      out.push({ key: k, label: `${d.getMonth() + 1}/${d.getDate()}`, cnt: c.get(k) || 0, prev: p.get(ymd(addDays(r.prevFrom, i))) || 0, day: k });
    }
    return out;
  }, [rows, prows, byHour, r]);
  // Y축 자동 — 가장 큰 값(이번·지난 기간)을 1·2·5 단위 눈금으로
  const trendScale = useMemo(() => niceScale(Math.max(0, ...trend.map((t) => Math.max(t.cnt, t.prev)))), [trend]);
  const trendMax = trendScale.max;
  const peak = trend.reduce((mx, t) => (t.cnt > (mx?.cnt ?? 0) ? t : mx), null);

  // ── ② 설비별 ──
  const byFolder = useMemo(() => shownFolders.map((f) => {
    const mine = rows.filter((a) => String(a.folderId) === String(f.folderId));
    return {
      folderId: f.folderId,
      name: f.folderName,
      count: mine.length,
      prev: prows.filter((a) => String(a.folderId) === String(f.folderId)).length,
      avg: avgOf(dursOf(mine)),
      open: mine.filter((a) => !a.clearTime).length,
    };
  }).sort((a, b) => byName(a.name, b.name)), [shownFolders, rows, prows]); // MBF1~MBF6 순서
  const folderMax = Math.max(1, ...byFolder.map((f) => f.count));
  // 표 아래 선 그래프 — 위 ① 추이와 같은 칸(날짜 · 시간대)으로 설비마다 한 줄. 표는 합계, 선은 언제 몰렸는지
  const foldTrend = useMemo(() => {
    const keyOf = byHour
      ? (a) => Number(String(a.occurTime ?? '').replace('T', ' ').slice(11, 13))
      : (a) => dayKey(a.occurTime);
    return byFolder.map((f) => {
      const m = new Map();
      rows.forEach((a) => { if (String(a.folderId) === String(f.folderId)) { const k = keyOf(a); m.set(k, (m.get(k) || 0) + 1); } });
      return { ...f, pts: trend.map((t) => m.get(t.key) || 0) };
    });
  }, [byFolder, rows, trend, byHour]);
  // 그래프용 가공 — 날짜별일 때 발생이 없던 앞쪽 날을 잘라 몰린 구간이 보이게(최소 7일은 남김), 설비마다 최다 발생 칸
  const foldView = useMemo(() => {
    const n = trend.length;
    let start = 0;
    if (!byHour) {
      const first = trend.findIndex((_, i) => foldTrend.some((f) => f.pts[i] > 0));
      if (first > 0) start = Math.max(0, Math.min(first - 1, n - 7));
    }
    const labels = trend.slice(start).map((t) => t.label);
    const rowsV = foldTrend.map((f) => {
      const pts = f.pts.slice(start);
      let pi = -1;
      pts.forEach((v, i) => { if (v > 0 && (pi < 0 || v > pts[pi])) pi = i; });
      return { ...f, pts, peak: pi >= 0 ? { label: labels[pi], v: pts[pi] } : null };
    });
    return { cut: start, labels, rows: rowsV };
  }, [foldTrend, trend, byHour]);
  const foldScale = useMemo(() => niceScale(Math.max(1, ...foldView.rows.flatMap((f) => f.pts))), [foldView]);

  // ── ③ 메시지 × 설비 ──
  const matrix = useMemo(() => {
    const byMsg = new Map();
    rows.forEach((a) => {
      if (!byMsg.has(a.alarmMsg)) byMsg.set(a.alarmMsg, { msg: a.alarmMsg, total: 0, cells: new Map() });
      const m = byMsg.get(a.alarmMsg);
      m.total += 1;
      m.cells.set(String(a.folderId), (m.cells.get(String(a.folderId)) || 0) + 1);
    });
    return [...byMsg.values()].sort((a, b) => b.total - a.total || byName(a.msg, b.msg));
  }, [rows]);
  const matrixMax = Math.max(0, ...matrix.flatMap((m) => [...m.cells.values()]));

  // ── ④ 먼저 손볼 알람 ──
  const fixList = useMemo(() => {
    const list = groups.slice();
    const mx = (g) => (Number.isFinite(g.max) ? g.max : -1);
    if (fixSort === 'long') list.sort((a, b) => mx(b) - mx(a) || b.count - a.count);
    else list.sort((a, b) => b.count - a.count || b.repeatDays - a.repeatDays || mx(b) - mx(a));
    return list;
  }, [groups, fixSort]);

  // ── 경보모니터링으로 — 조건을 걸고 ──
  const goHistory = ({ from = fromDay, to = toDay, folderId = folderSel, msg } = {}) => {
    const q = new URLSearchParams({ from, to });
    if (folderId) q.set('folder', folderId);
    if (msg) q.set('msg', msg);
    navigate(`/monitoring/alarm?${q.toString()}`);
  };

  // ── 엑셀 ──
  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([
      { 항목: '기간', 이번: `${fromDay} ~ ${toDay}`, 지난: `${ymd(r.prevFrom)} ~ ${ymd(new Date(r.prevTo.getTime() - 1))}` },
      { 항목: '발생(건)', 이번: stats.c.total, 지난: stats.p.total },
      { 항목: '평균 조치', 이번: dur(stats.c.avg), 지난: dur(stats.p.avg) },
      { 항목: '미해제(건)', 이번: stats.c.open, 지난: stats.p.open },
      { 항목: '반복 알람(종류)', 이번: repeatKinds },
    ]), '요약');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byFolder.map((f) => ({
      설비: f.name, '발생(건)': f.count, '지난 같은 기간': f.prev, 증감: f.count - f.prev, '평균 조치': dur(f.avg), 미해제: f.open,
    }))), '설비별');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(matrix.map((m) => {
      const row = { 메시지: m.msg };
      shownFolders.forEach((f) => { row[f.folderName] = m.cells.get(String(f.folderId)) || 0; });
      row.합계 = m.total;
      return row;
    })), '메시지x설비');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fixList.map((g, i) => ({
      순위: i + 1, 메시지: g.msg, 설비: g.folderName, '발생(회)': g.count, '반복된 날': g.repeatDays, '평균 조치': dur(g.avg), '최장 조치': dur(g.max), 미해제: g.open, '마지막 발생': hm16(g.last),
    }))), '알람별');
    XLSX.writeFile(wb, `경보분석_${fromDay}_${toDay}.xlsx`);
  };

  const prevLabel = period === 'today' ? '어제' : '지난 같은 기간';
  const empty = !loading && rows.length === 0;
  const xStep = Math.max(1, Math.ceil(trend.length / 10));

  return (
    <div className="mes-page mes-page-fill ar-page">
      {/* ── 조회 줄 ── */}
      <header className="ar-top">
        <h2 className="mes-page-title">경보랭킹</h2>
        <div className="ar-seg" role="group" aria-label="기간">
          {PERIODS.filter((p) => !p.monOnly || period === p.key).map((p) => (
            <button key={p.key} type="button" className={period === p.key ? 'is-on' : ''} aria-pressed={period === p.key} onClick={() => pickPeriod(p.key)}>
              {p.key === 'today' && hourRef.current ? `오늘 ${String(hourRef.current).padStart(2, '0')}시~` : p.label}
            </button>
          ))}
        </div>
        <input type="date" className="mes-field-inline ar-date" value={period === 'custom' ? customFrom : fromDay} max={ymd(new Date())}
          onChange={(e) => { setCustomFrom(e.target.value); if (period !== 'custom') setCustomTo(toDay); setPeriod('custom'); }} aria-label="시작일" />
        <span className="ar-tilde" aria-hidden="true">~</span>
        <input type="date" className="mes-field-inline ar-date" value={period === 'custom' ? customTo : toDay} max={ymd(new Date())}
          onChange={(e) => { setCustomTo(e.target.value); if (period !== 'custom') setCustomFrom(fromDay); setPeriod('custom'); }} aria-label="종료일" />
        {period === 'custom' && <button type="button" className="mes-btn mes-btn-secondary ar-btn" onClick={applyCustom} disabled={loading}>조회</button>}
        <select className="mes-field-inline ar-sel" value={folderSel} onChange={(e) => setFolderSel(e.target.value)} aria-label="설비">
          <option value="">전체 설비</option>
          {folders.map((f) => <option key={f.folderId} value={f.folderId}>{f.folderName}</option>)}
        </select>
        <span className="ar-top-gap" />
        <button type="button" className="mes-btn mes-btn-secondary ar-btn" onClick={() => setReportOpen(true)} disabled={loading}>내용 요약</button>
        <button type="button" className="mes-btn mes-btn-secondary ar-btn" onClick={() => goHistory()}>이력 보기</button>
        <button type="button" className="mes-btn mes-btn-secondary ar-btn" onClick={exportExcel} disabled={!rows.length}>엑셀</button>
        <BigScreenButton page="/monitoring/alarmRank" className="mes-btn mes-btn-secondary ar-btn" />
      </header>

      {/* ── 2×2 ── */}
      <div className="ar-grid">
        {/* ① 발생 추이 */}
        <section className="ar-card" aria-label="발생 추이">
          <header className="ar-card-head">
            <h3>{byHour ? '시간대별 발생' : '날짜별 발생'}</h3>
            <span className="ar-card-meta">{peak && peak.cnt ? `가장 많은 ${byHour ? '시간' : '날'} ${peak.label} · ${peak.cnt}건` : ''}</span>
            {!isHourly && (
              <div className="ar-seg is-sm" role="group" aria-label="추이 단위">
                <button type="button" className={trendMode === 'date' ? 'is-on' : ''} aria-pressed={trendMode === 'date'} onClick={() => setTrendMode('date')}>날짜별</button>
                <button type="button" className={trendMode === 'hour' ? 'is-on' : ''} aria-pressed={trendMode === 'hour'} onClick={() => setTrendMode('hour')}>시간대별</button>
              </div>
            )}
          </header>
          <div className="ar-chart">
            <div className="ar-yaxis" aria-hidden="true" style={{ width: `${String(trendMax).length + 1}ch` }}>
              {trendScale.ticks.map((v) => <span key={v} style={{ bottom: `${(v / trendMax) * 100}%` }}>{v}</span>)}
            </div>
            <div className="ar-plot">
              <div className="ar-bars" style={{ '--grid': `${100 / (trendScale.ticks.length - 1)}%` }} role="img" aria-label={`${byHour ? '시간대별' : '날짜별'} 발생 건수`}>
                {trend.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`ar-bar${peak && t.key === peak.key && t.cnt ? ' is-peak' : ''}`}
                    style={{ '--h': `${(t.cnt / trendMax) * 100}%`, '--p': `${(t.prev / trendMax) * 100}%` }}
                    title={`${t.label} ${t.cnt}건 · ${prevLabel} ${t.prev}건`}
                    onClick={() => (t.day ? goHistory({ from: t.day, to: t.day }) : goHistory())}
                    disabled={!t.cnt}
                  >
                    <i className="ar-prev" />
                  </button>
                ))}
              </div>
              <div className="ar-xaxis" aria-hidden="true">
                {trend.map((t, i) => <span key={t.key}>{i % xStep === 0 || i === trend.length - 1 ? t.label : ''}</span>)}
              </div>
            </div>
          </div>
          <p className="ar-legend"><span className="ar-key is-bar" />이번 기간<span className="ar-key is-prev" />{prevLabel}</p>
        </section>

        {/* ② 설비별 */}
        <section className="ar-card ar-fold" aria-label="설비별 발생">
          <header className="ar-card-head">
            <h3>설비별 발생</h3>
            <span className="ar-card-meta">줄을 누르면 그 설비 이력</span>
          </header>
          <div className="ar-scroll">
            <table className="ar-table">
              <colgroup><col style={{ width: 68 }} /><col /><col style={{ width: 58 }} /><col style={{ width: 58 }} /><col style={{ width: 96 }} /><col style={{ width: 62 }} /></colgroup>
              <thead><tr><th>설비</th><th>발생</th><th>건수</th><th>증감</th><th>평균 조치</th><th>미해제</th></tr></thead>
              <tbody>
                {byFolder.map((f) => (
                  <tr key={f.folderId} className="is-link" onClick={() => goHistory({ folderId: f.folderId })}>
                    <td className="is-c is-strong">{f.name}</td>
                    <td><span className="ar-hbar"><i style={{ width: `${(f.count / folderMax) * 100}%` }} /></span></td>
                    <td className="is-r is-strong">{fmtN(f.count)}</td>
                    <td className="is-r is-sub">{delta(f.count, f.prev)}</td>
                    <td className="is-r">{dur(f.avg)}</td>
                    <td className={`is-r${f.open ? ' is-strong' : ' is-sub'}`}>{f.open || '-'}</td>
                  </tr>
                ))}
                {!byFolder.length && <tr><td colSpan={6} className="ar-empty">설비 목록이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
          {byFolder.length > 0 && foldView.labels.length > 0 && (
            <div className="ar-fold-chart" aria-label={`설비별 ${byHour ? '시간대별' : '날짜별'} 발생 추이`}>
              <div className="ar-fold-inner">
                <div className="ar-fold-legend">
                  <span className="ar-fold-cap">
                    {byHour ? '시간대별' : '날짜별'} 추이
                    <small>
                      {foldView.labels[0]} ~ {foldView.labels[foldView.labels.length - 1]}
                      {foldView.cut > 0 && ` · 앞 ${foldView.cut}일 발생 없음`}
                      {` · 같은 눈금(최대 ${foldScale.max}건)`}
                    </small>
                  </span>
                </div>
                {/* 설비마다 작은 그래프 한 칸 — 여섯 줄을 겹치지 않고 같은 눈금으로 나란히 */}
                <div className="ar-sm">
                  {foldView.rows.map((f) => {
                    const n = f.pts.length;
                    const xy = f.pts.map((v, i) => [n === 1 ? 50 : (i / (n - 1)) * 100, 40 - (v / foldScale.max) * 36]);
                    const line = xy.map(([x, y]) => `${x},${y}`).join(' ');
                    return (
                      <button key={f.folderId} type="button" className="ar-sm-cell" onClick={() => goHistory({ folderId: f.folderId })} title={`${f.name} 이력 보기`}>
                        <span className="ar-sm-head">
                          <b>{f.name}</b>
                          <span>{fmtN(f.count)}건{f.peak && <small> · 최다 {f.peak.label} {f.peak.v}건</small>}</span>
                        </span>
                        <span className="ar-sm-plot">
                          <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
                            <polygon points={`0,40 ${line} 100,40`} />
                            <polyline points={line} />
                          </svg>
                          <span className="ar-sm-hit">
                            {f.pts.map((v, i) => <span key={foldView.labels[i]} title={`${f.name} · ${foldView.labels[i]} ${v}건`} />)}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* ③ 메시지 × 설비 */}
        <section className="ar-card" aria-label="메시지별 설비별 발생">
          <header className="ar-card-head">
            <h3>메시지 × 설비</h3>
            <span className="ar-card-meta">{matrix.length}종 · 칸을 누르면 그 설비 · 메시지 이력</span>
          </header>
          <div className="ar-scroll">
            <table className="ar-table ar-mx">
              <colgroup><col className="ar-mx-c-msg" />{shownFolders.map((f) => <col key={f.folderId} />)}<col /></colgroup>
              <thead>
                <tr>
                  <th>메시지</th>
                  {shownFolders.map((f) => <th key={f.folderId}>{f.folderName}</th>)}
                  <th>합계</th>
                </tr>
              </thead>
              <tbody>
                {matrix.map((m) => (
                  <tr key={m.msg}>
                    <td className="ar-mx-msg" title={m.msg}>{m.msg}</td>
                    {shownFolders.map((f) => {
                      const n = m.cells.get(String(f.folderId)) || 0;
                      return (
                        <td
                          key={f.folderId}
                          className={`is-c${n ? ' is-link' : ' is-zero'}${n && n === matrixMax ? ' is-max' : ''}`}
                          onClick={n ? () => goHistory({ folderId: f.folderId, msg: m.msg }) : undefined}
                          title={n ? `${f.folderName} · ${m.msg} ${n}건` : undefined}
                        >
                          {n || '·'}
                        </td>
                      );
                    })}
                    <td className="is-c is-strong is-link" onClick={() => goHistory({ folderId: '', msg: m.msg })}>{m.total}</td>
                  </tr>
                ))}
                {empty && <tr><td colSpan={shownFolders.length + 2} className="ar-empty">이 기간에 알람이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        {/* ④ 먼저 손볼 알람 */}
        <section className="ar-card" aria-label="먼저 손볼 알람">
          <header className="ar-card-head">
            <h3>먼저 손볼 알람</h3>
            <span className="ar-card-meta" title={`반복된 날 = 같은 설비에서 같은 알람이 하루 ${REPEAT_MIN}번 이상 난 날`}>반복된 날 = 하루 {REPEAT_MIN}번 이상</span>
            <div className="ar-seg is-sm" role="group" aria-label="정렬">
              <button type="button" className={fixSort === 'count' ? 'is-on' : ''} aria-pressed={fixSort === 'count'} onClick={() => setFixSort('count')}>자주 나는</button>
              <button type="button" className={fixSort === 'long' ? 'is-on' : ''} aria-pressed={fixSort === 'long'} onClick={() => setFixSort('long')}>오래 걸린</button>
            </div>
          </header>
          <div className="ar-scroll">
            <table className="ar-table">
              <colgroup><col style={{ width: 46 }} /><col /><col style={{ width: 66 }} /><col style={{ width: 58 }} /><col style={{ width: 52 }} /><col style={{ width: 92 }} /><col style={{ width: 92 }} /></colgroup>
              <thead><tr><th>순위</th><th>메시지</th><th>설비</th><th>발생</th><th title="같은 알람이 하루 2번 이상 난 날 수">반복</th><th>평균 조치</th><th>최장 조치</th></tr></thead>
              <tbody>
                {fixList.map((g, i) => (
                  <tr key={g.key} className="is-link" onClick={() => goHistory({ folderId: g.folderId, msg: g.msg })} title={`마지막 발생 ${hm16(g.last)}${g.open ? ` · 미해제 ${g.open}건` : ''}`}>
                    <td className="is-c is-sub">{i + 1}</td>
                    <td className="ar-fix-msg">{g.msg}{g.open > 0 && <small>미해제 {g.open}</small>}</td>
                    <td className="is-c">{g.folderName}</td>
                    <td className={`is-r${fixSort === 'count' ? ' is-strong' : ''}`}>{g.count}회</td>
                    <td className={`is-r${g.repeatDays ? '' : ' is-sub'}`}>{g.repeatDays ? `${g.repeatDays}일` : '-'}</td>
                    <td className="is-r">{dur(g.avg)}</td>
                    <td className={`is-r${fixSort === 'long' ? ' is-strong' : ''}`}>{dur(g.max)}</td>
                  </tr>
                ))}
                {empty && <tr><td colSpan={7} className="ar-empty">이 기간에 알람이 없습니다.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      {reportOpen && (
        <ReportModal
          rows={rows}
          prows={prows}
          range={r}
          folders={shownFolders}
          scope={folderSel ? (shownFolders[0]?.folderName ?? '') : '전체 설비'}
          byHour={isHourly}
          writer={user?.userName}
          onClose={() => setReportOpen(false)}
        />
      )}
      {loading && <div className="ar-loading" aria-live="polite">불러오는 중…</div>}
      <Toast toast={toast} />
    </div>
  );
}
