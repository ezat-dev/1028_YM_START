import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import Modal from '../../components/ui/Modal';
import { SLOT_COUNT, stageOfSlot } from '../../constants/furnaceLayout';
import { buildLotHistory } from '../../mocks/lotHistoryMock';
import { getHistoryRange } from '../../api/monitoring/alarmApi';
import './LotHistoryModal.css';

/*
 * LOT 트래킹 > 최근 배출 LOT 하나의 이력 팝업.
 * 위: 요약 / 온도 추이(투입 ~ 배출 시간대, 소입로 | 소려로 · 유조 · 세정) / LOT 구간 알람(그 시간대 그 설비 알람 이력)
 * 아래: 구간(통과 시점 · 그 칸에 있는 동안 온도) | 열처리 조건 · 경도 검사 · 같은 묶음 LOT
 * 트래킹은 칸이 밀리는 시점만 알 수 있어 구간마다 '통과 시점' 하나만 보여 준다(들어옴 · 나감 신호 없음).
 * 온도 · 조건 · 경도는 목업(mocks/lotHistoryMock.js), 알람은 ez_scada 알람 이력 실데이터.
 */

const pad = (n) => String(n).padStart(2, '0');
const hms = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const hm = (ms) => hms(ms).slice(0, 5);
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const sqlDt = (ms) => `${ymd(ms)} ${hms(ms)}`;
const parseDt = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : null);
function dur(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return `${h}시간 ${m}분`;
  if (m) return `${m}분 ${pad(sec % 60)}초`;
  return `${sec}초`;
}
const num = (v, d = 1) => (v == null ? '-' : Number(v).toFixed(d));

// 선 모양 — 색 대신 진하기 · 점선으로 구분(같은 묶음 안에서 1존이 가장 진함)
const INKS = ['#0d1726', '#34465c', '#5d6f84', '#8796a8', '#aab5c2'];
const DASH = { q: undefined, t: undefined, aux: '4 3' };
const ALARM_WIN_MS = 6 * 3600 * 1000; // 투입 전에 나서 아직 안 풀린 알람도 잡으려고 앞쪽을 넉넉히 조회

/** 같은 묶음 LOT — 같은 호기에서 같은 패턴으로 앞뒤로 이어진 LOT 전부(배출된 것 + 아직 로 안). 목록은 칸 안에서 스크롤 */
function batchOf(lot, lane) {
  if (!lane) return [];
  const all = [
    ...(lane.recentOut ?? []).map((r) => ({ ...r, out: true })),
    ...(lane.trays ?? []).filter((t) => !t.leaving).map((t) => ({ ...t, out: false })),
  ].sort((a, b) => a.enterAt - b.enterAt);
  const i = all.findIndex((x) => x.lotNo === lot.lotNo);
  if (i < 0) return [];
  let a = i;
  let b = i;
  while (a > 0 && all[a - 1].patternCode === lot.patternCode) a -= 1;
  while (b < all.length - 1 && all[b + 1].patternCode === lot.patternCode) b += 1;
  return all.slice(a, b + 1);
}

/** 그 시각에 LOT가 있던 구간 이름 */
function whereAt(lot, t) {
  if (t < lot.enterAt) return '투입 전';
  if (t > lot.outAt) return '배출 후';
  const per = (lot.outAt - lot.enterAt) / SLOT_COUNT;
  return stageOfSlot(Math.min(SLOT_COUNT - 1, Math.floor((t - lot.enterAt) / per))).name;
}

function TrendTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="lhy-tip">
      <div className="lhy-tip-title">{hms(label)}</div>
      {payload.map((p) => (
        <div key={p.dataKey}><span>{p.name}</span><b>{num(p.value)}℃</b></div>
      ))}
    </div>
  );
}

/** 온도 추이 한 판 — 투입 ~ 배출 시각, 채널마다 한 줄 */
function TrendPanel({ title, chans, rows, lot }) {
  if (!chans.length) return null;
  const ticks = Array.from({ length: 6 }, (_, i) => lot.enterAt + ((lot.outAt - lot.enterAt) * i) / 5);
  return (
    <div className="lhy-trend">
      <div className="lhy-trend-head">
        <span>{title}</span>
        <span className="lhy-keys">
          {chans.map((c, i) => <span key={c.key}><i className={c.group === 'aux' ? 'is-dash' : ''} style={{ '--c': INKS[i % INKS.length] }} />{c.name}</span>)}
        </span>
      </div>
      <div className="lhy-trend-chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 14, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="#eef0f3" />
            <XAxis dataKey="t" type="number" domain={[lot.enterAt, lot.outAt]} ticks={ticks} tickFormatter={hm} tickLine={false} axisLine={{ stroke: '#c7cdd4' }} tick={{ fontSize: 11, fill: '#7d8793' }} />
            <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#7d8793' }} width={40} domain={['dataMin - 10', 'dataMax + 10']} allowDecimals={false} tickFormatter={(v) => Math.round(v)} />
            <Tooltip content={<TrendTip />} cursor={{ stroke: '#c7cdd4', strokeDasharray: '3 3' }} />
            {chans.map((c, i) => (
              <Line key={c.key} type="linear" dataKey={c.key} name={c.name} stroke={INKS[i % INKS.length]} strokeWidth={1.5} strokeDasharray={DASH[c.group]} dot={false} isAnimationActive={false} activeDot={{ r: 2.5, strokeWidth: 1, stroke: '#fff' }} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default function LotHistoryModal({ lot, lane, pattern, onPick, onClose }) {
  const navigate = useNavigate();
  const h = useMemo(
    () => buildLotHistory({ lot, code: lot.code, pattern, pitchSec: lane?.pitchSec, alarm: lane?.alarm }),
    // 이력은 LOT가 정해지면 바뀌지 않는다 — 조회 때마다 lane이 새로 와도 다시 만들지 않음
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lot.lotNo, lot.code, pattern?.patternCode],
  );
  const batch = batchOf(lot, lane);
  // 같은 묶음 목록 — 연 LOT가 칸 가운데 오게(LOT를 바꿀 때만, 조회 갱신 때는 스크롤을 건드리지 않음)
  const batchRef = useRef(null);
  useEffect(() => {
    const ol = batchRef.current;
    const me = ol?.querySelector('.is-me');
    if (ol && me) ol.scrollTop = me.offsetTop - (ol.clientHeight - me.offsetHeight) / 2;
  }, [lot.lotNo]);
  const total = lot.outAt - lot.enterAt;
  const outStages = h.stages.filter((s) => s.judge === 'out');

  // ── LOT 구간 알람 — 투입 ~ 배출 사이에 켜져 있던 그 설비 알람(ez_scada 이력) ──
  const [alarmRows, setAlarmRows] = useState(null); // null = 조회 중
  const [alarmErr, setAlarmErr] = useState(false);
  useEffect(() => {
    let alive = true;
    setAlarmRows(null);
    setAlarmErr(false);
    getHistoryRange(sqlDt(lot.enterAt - ALARM_WIN_MS), sqlDt(lot.outAt))
      .then((res) => {
        if (!alive) return;
        const list = (res.data ?? [])
          .filter((a) => String(a.folderName ?? '').toUpperCase() === lot.code)
          .map((a) => ({ at: parseDt(a.occurTime), clearedAt: parseDt(a.clearTime), text: a.alarmMsg }))
          .filter((a) => a.at != null && a.at <= lot.outAt && (a.clearedAt == null || a.clearedAt >= lot.enterAt));
        setAlarmRows(list);
      })
      .catch(() => { if (alive) { setAlarmErr(true); setAlarmRows([]); } });
    return () => { alive = false; };
  }, [lot.lotNo, lot.code, lot.enterAt, lot.outAt]);
  const alarms = [...h.alarms, ...(alarmRows ?? [])].sort((a, b) => a.at - b.at);

  // 추이 표 — 시각마다 채널 값
  const trendRows = useMemo(() => h.trend.times.map((t, i) => {
    const row = { t };
    h.trend.chans.forEach((c) => { row[c.key] = c.vals[i]; });
    return row;
  }), [h]);
  const qChans = h.trend.chans.filter((c) => c.group === 'q');
  const otherChans = h.trend.chans.filter((c) => c.group !== 'q');

  return (
    <Modal
      title={`LOT 이력 · ${lot.lotNo}`}
      onClose={onClose}
      className="lhy-modal"
      footer={(
        <>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={() => navigate(`/monitoring/alarm?from=${ymd(lot.enterAt)}&to=${ymd(lot.outAt)}`)}>알람 이력</button>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={() => navigate('/quality/hardness')}>경도 측정</button>
          <button type="button" className="mes-btn mes-btn-primary" onClick={onClose}>닫기</button>
        </>
      )}
    >
      <div className="lhy">
        {/* ── 요약 ── */}
        <dl className="lhy-sum">
          <div><dt>결과</dt><dd className={lot.alarmPass ? 'is-check' : ''}>{lot.alarmPass ? '품질 확인' : '정상'}</dd></div>
          <div><dt>설비</dt><dd>{lot.code}</dd></div>
          <div><dt>고객사</dt><dd>{lot.company ?? '-'}</dd></div>
          <div><dt>품번 · 품명</dt><dd>{lot.partNo}<span>{lot.productName}</span></dd></div>
          <div><dt>열처리 패턴</dt><dd>{lot.patternCode ?? '-'}{pattern?.patternName && <span>{pattern.patternName}</span>}</dd></div>
          <div><dt>투입</dt><dd>{hms(lot.enterAt)}</dd></div>
          <div><dt>배출</dt><dd>{hms(lot.outAt)}</dd></div>
          <div>
            <dt>소요 시간</dt>
            <dd>{dur(total)}{h.stdMs != null && <span>표준 {dur(h.stdMs)}{Math.abs(total - h.stdMs) >= 1000 ? ` · ${total > h.stdMs ? '+' : '−'}${dur(Math.abs(total - h.stdMs))}` : ''}</span>}</dd>
          </div>
        </dl>

        {lot.alarmPass && (
          <p className="lhy-flag">
            <b>품질 확인 사유</b>
            {outStages.length
              ? `${outStages.map((s) => s.name).join(' · ')} 관리 범위를 벗어난 중에 통과했습니다. 경도 측정 후 판정하세요.`
              : '알람이 난 구간을 통과했습니다. 경도 측정 후 판정하세요.'}
          </p>
        )}

        {/* ── 온도 추이: 투입 ~ 배출 시간대 ── */}
        <section className="lhy-sec">
          <h4>온도 추이 <small>{hms(lot.enterAt)} ~ {hms(lot.outAt)} · 투입부터 배출까지</small></h4>
          <div className="lhy-trends">
            <TrendPanel title="소입로" chans={qChans} rows={trendRows} lot={lot} />
            <TrendPanel title="소려로 · 유조 · 세정" chans={otherChans} rows={trendRows} lot={lot} />
          </div>
        </section>

        {/* ── LOT 구간 알람 ── */}
        <section className="lhy-sec">
          <h4>LOT 구간 알람 <small>{alarmRows == null ? '조회 중' : `${alarms.length}건`} · {lot.code} · 투입 ~ 배출 사이에 켜져 있던 알람</small></h4>
          <table className="lhy-table">
            <colgroup><col style={{ width: 92 }} /><col style={{ width: 92 }} /><col style={{ width: 96 }} /><col style={{ width: 150 }} /><col /></colgroup>
            <thead><tr><th>발생</th><th>해제</th><th className="is-r">지속</th><th>LOT 위치</th><th>내용</th></tr></thead>
            <tbody>
              {alarms.map((a, i) => (
                <tr key={`${a.at}-${i}`}>
                  <td>{hms(a.at)}</td>
                  <td>{a.clearedAt ? hms(a.clearedAt) : '해제 안 됨'}</td>
                  <td className="is-r">{a.clearedAt ? dur(a.clearedAt - a.at) : '-'}</td>
                  <td>{whereAt(lot, a.at)}</td>
                  <td className="lhy-alarm-msg">{a.text}{a.mock && <small> 예시</small>}</td>
                </tr>
              ))}
              {alarmRows != null && alarms.length === 0 && (
                <tr><td colSpan={5} className="lhy-none">{alarmErr ? '알람 이력을 불러오지 못했습니다.' : '이 LOT가 지나는 동안 켜진 알람이 없습니다.'}</td></tr>
              )}
              {alarmRows == null && alarms.length === 0 && <tr><td colSpan={5} className="lhy-none">알람 이력을 불러오는 중…</td></tr>}
            </tbody>
          </table>
        </section>

        <div className="lhy-grid">
          {/* ── 구간 ── */}
          <section className="lhy-sec">
            <h4>구간 <small>통과 시점 · 그 칸에 있는 동안 온도</small></h4>
            <table className="lhy-table">
              <colgroup><col style={{ width: '24%' }} /><col /><col /><col /><col style={{ width: '20%' }} /><col style={{ width: 64 }} /></colgroup>
              <thead>
                <tr>
                  <th>구간</th><th>통과 시점</th>
                  <th className="is-r">설정</th><th className="is-r">평균</th><th className="is-r">최저 ~ 최고</th><th className="is-r">판정</th>
                </tr>
              </thead>
              <tbody>
                {h.stages.map((s) => (
                  <tr key={s.key} className={s.none ? 'is-none' : s.judge === 'out' ? 'is-out' : ''}>
                    <td>{s.name}</td>
                    <td>{s.none ? '-' : hms(s.at)}</td>
                    {s.none ? (
                      <td className="is-r" colSpan={4}>해당 존 없음</td>
                    ) : s.sp == null ? (
                      <td className="is-r" colSpan={4}>온도 신호 없음</td>
                    ) : (
                      <>
                        <td className="is-r">{num(s.sp, 0)}<small> ±{s.tol}</small></td>
                        <td className="is-r">{num(s.avg)}</td>
                        <td className="is-r"><span className={s.min < s.sp - s.tol ? 'is-bad' : ''}>{num(s.min)}</span> ~ <span className={s.max > s.sp + s.tol ? 'is-bad' : ''}>{num(s.max)}</span></td>
                        <td className="is-r">{s.judge === 'out' ? <b className="is-bad">이탈</b> : '정상'}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <aside className="lhy-side">
            {/* ── 열처리 조건 ── */}
            <section className="lhy-sec">
              <h4>열처리 조건</h4>
              <table className="lhy-table">
                <thead><tr><th>항목</th><th className="is-r">설정</th><th className="is-r">실적</th></tr></thead>
                <tbody>
                  {h.cond.map((c) => (
                    <tr key={c.key}>
                      <td>{c.name}</td>
                      <td className="is-r">{num(c.sp, c.dec)}<small> {c.unit}</small></td>
                      <td className="is-r">{num(c.act, c.dec)}<small> {c.unit}</small></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            {/* ── 경도 검사 ── */}
            <section className="lhy-sec">
              <h4>경도 검사 <small>규격 {h.hardness.spec.lsl} ~ {h.hardness.spec.usl} {h.hardness.spec.unit}</small></h4>
              {h.hardness.state === 'done' && (
                <div className="lhy-hard">
                  <div className="lhy-hard-top"><span>평균</span><b>{num(h.hardness.avg)}</b><small>{h.hardness.spec.unit}</small><em className={h.hardness.ok ? '' : 'is-bad'}>{h.hardness.ok ? '합격' : '불합격'}</em></div>
                  <div className="lhy-hard-vals">{h.hardness.values.map((v, i) => <span key={i} className={v < h.hardness.spec.lsl || v > h.hardness.spec.usl ? 'is-bad' : ''}>{v}</span>)}</div>
                </div>
              )}
              {h.hardness.state === 'need' && <p className="lhy-empty is-strong">측정 필요 — 알람 구간을 통과한 LOT입니다.</p>}
              {h.hardness.state === 'sample' && <p className="lhy-empty">이 LOT는 측정 대상이 아닙니다. 같은 묶음 대표 LOT 결과를 따릅니다.</p>}
            </section>

            {/* ── 같은 묶음 ── */}
            <section className="lhy-sec">
              <h4>같은 묶음 LOT <small>{batch.length}개 · {lot.patternCode}</small></h4>
              <ol className="lhy-batch" ref={batchRef}>
                {batch.map((b) => {
                  const me = b.lotNo === lot.lotNo;
                  const body = (
                    <>
                      <b>{b.lotNo}</b>
                      <span>{b.out ? `배출 ${hm(b.outAt)}` : `로 안 · ${stageOfSlot(b.slot).name}`}</span>
                      <small>{b.alarmPass ? '품질 확인' : ''}</small>
                    </>
                  );
                  return (
                    <li key={b.lotNo} className={me ? 'is-me' : ''}>
                      {b.out && !me
                        ? <button type="button" onClick={() => onPick({ ...b, code: lot.code })} title="이 LOT 이력 보기">{body}</button>
                        : <div>{body}</div>}
                    </li>
                  );
                })}
              </ol>
            </section>
          </aside>
        </div>
      </div>
    </Modal>
  );
}
