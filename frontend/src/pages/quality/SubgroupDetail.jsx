import { useEffect, useState } from 'react';
import Modal from '../../components/ui/Modal';
import { getMeas } from '../../api/quality/hardnessApi';
import { getHistoryRange } from '../../api/monitoring/alarmApi';
import { getTags, getSnapshotRange } from '../../api/monitoring/trendApi';
import { getEquipFromTag, isSpTag, applyValueCorrection, getSnapshotValue, parseTs } from '../../utils/trendScale';
import '../../styles/formSheet.css';

/*
 * CPK 부분군 한 줄 요약 팝업 — 측정 정보 · 경도값 판정 + 그 설비의 측정 전 몇 시간 온도 · 알람.
 * 열처리 시각은 측정 기록에 따로 없어서, 측정 시각 기준 앞쪽 WINDOW_H시간을 '해당 시간'으로 본다.
 */
const WINDOW_H = 3;
const pad = (n) => String(n).padStart(2, '0');
const sqlDt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const hm16 = (s) => String(s ?? '').replace('T', ' ').slice(0, 16);
function dur(ms) {
  if (!Number.isFinite(ms)) return '-';
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}시간 ${m % 60}분` : `${m}분`;
}

export default function SubgroupDetail({ g, cap, onClose }) {
  const spec = cap.spec ?? {};
  const d = spec.decimals ?? 1;
  const unit = spec.unit ?? '';
  const [meas, setMeas] = useState(null);
  const [temps, setTemps] = useState(null); // null = 불러오는 중
  const [alarms, setAlarms] = useState(null);

  const at = g.measDt ? new Date(String(g.measDt).replace(' ', 'T')) : null;
  const from = at ? new Date(at.getTime() - WINDOW_H * 3600000) : null;

  useEffect(() => {
    let alive = true;
    getMeas(g.measId).then((res) => { if (alive) setMeas(res.data ?? res); }).catch(() => { if (alive) setMeas(false); });
    if (!at) { setTemps([]); setAlarms([]); return () => { alive = false; }; }
    getHistoryRange(sqlDt(from), sqlDt(at))
      .then((res) => { if (alive) setAlarms((res.data ?? []).filter((a) => a.folderName === g.equipCode)); })
      .catch(() => { if (alive) setAlarms(false); });
    Promise.all([getTags(), getSnapshotRange(sqlDt(from), sqlDt(at))])
      .then(([tagRes, snapRes]) => {
        if (!alive) return;
        const tags = (tagRes.data ?? []).filter((t) => t.enabled !== 0 && getEquipFromTag(t) === g.equipCode && !isSpTag(t));
        const rows = Array.isArray(snapRes.data) ? snapRes.data : [];
        const list = tags.map((t) => {
          const vals = rows.map((r) => Number(applyValueCorrection(Number(getSnapshotValue(r, t)), t))).filter((v) => Number.isFinite(v));
          const last = [...rows].reverse().find((r) => Number.isFinite(Number(getSnapshotValue(r, t))));
          return {
            key: t.colName || t.tagName,
            name: t.trendName || t.tagName || t.colName,
            n: vals.length,
            avg: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : NaN,
            min: vals.length ? Math.min(...vals) : NaN,
            max: vals.length ? Math.max(...vals) : NaN,
            lastAt: last ? parseTs(last.record_time || last.recordTime) : null,
          };
        });
        setTemps(list);
      })
      .catch(() => { if (alive) setTemps(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g.measId, g.seq]);

  const out = (v) => (spec.lsl != null && v < spec.lsl) || (spec.usl != null && v > spec.usl);
  const outX = cap.uclX != null && (g.mean > cap.uclX || g.mean < cap.lclX);
  const outR = cap.uclR != null && g.range > cap.uclR;
  const ngVals = g.values.filter((v) => v != null && out(v)).length;
  const result = ngVals ? `규격 밖 ${ngVals}개` : outX || outR ? `관리 한계 밖(${[outX && 'X̄', outR && 'R'].filter(Boolean).join(' · ')})` : '정상';
  const fmtV = (v, k = d) => (Number.isFinite(v) ? Number(v).toFixed(k) : '-');
  const windowText = at ? `${hm16(sqlDt(from))} ~ ${hm16(sqlDt(at)).slice(11)} (측정 전 ${WINDOW_H}시간)` : '측정 시각 없음';

  return (
    <Modal title={`부분군 — ${g.measNo} · ${g.setType}`} onClose={onClose} large className="sgd-modal">
      <div className="fs-form sgd">
        <p className="fs-section">측정</p>
        <table className="fs-sheet">
          <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
          <tbody>
            <tr><th>측정번호</th><td>{g.measNo}</td><th>측정일시</th><td>{hm16(g.measDt) || '-'}</td></tr>
            <tr><th>LOT</th><td>{g.lotNo || '-'}</td><th>설비</th><td>{g.equipCode || '-'}</td></tr>
            <tr>
              <th>품번 · 품명</th><td>{meas ? `${meas.partNo ?? ''}${meas.productName ? ` · ${meas.productName}` : ''}` : meas === false ? '-' : '…'}</td>
              <th>검사 항목</th><td>{meas?.itemName ?? spec.itemName ?? '-'}</td>
            </tr>
            <tr>
              <th>작업자</th><td>{meas?.workerName || meas?.regUserName || '-'}</td>
              <th>측정 판정</th><td>{meas?.judgement || (meas ? meas.status : '…')}</td>
            </tr>
            {meas?.remark && <tr><th>비고</th><td colSpan={3}>{meas.remark}</td></tr>}
          </tbody>
        </table>

        <p className="fs-section">경도값 <small>{g.setType} · 규격 {spec.lsl != null && spec.usl != null ? `${spec.lsl} ~ ${spec.usl}` : spec.lsl != null ? `${spec.lsl} 이상` : spec.usl != null ? `${spec.usl} 이하` : '-'} {unit}</small></p>
        <table className="fs-sheet sgd-vals">
          <thead>
            <tr>
              {g.values.map((_, i) => <th key={i}>경도{i + 1}</th>)}
              <th>평균</th><th>범위</th><th>결과</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              {g.values.map((v, i) => <td key={i} className={v != null && out(v) ? 'is-ng' : undefined}>{v == null ? '-' : fmtV(v)}</td>)}
              <td className={outX ? 'is-ng' : undefined}>{fmtV(g.mean, d + 1)}</td>
              <td className={outR ? 'is-ng' : undefined}>{fmtV(g.range)}</td>
              <td className={result === '정상' ? undefined : 'is-ng'}>{result}</td>
            </tr>
          </tbody>
        </table>
        <p className="sgd-note">X̄ 관리 한계 {fmtV(cap.lclX, d + 1)} ~ {fmtV(cap.uclX, d + 1)} · R 관리 상한 {fmtV(cap.uclR, d + 1)}</p>

        <p className="fs-section">{g.equipCode} 온도 <small>{windowText}</small></p>
        {temps === null ? <p className="sgd-empty">불러오는 중…</p>
          : temps === false ? <p className="sgd-empty">온도 기록을 불러오지 못했습니다.</p>
            : !temps.length ? <p className="sgd-empty">이 설비에 등록된 온도 태그가 없습니다.</p>
              : (
                <table className="fs-sheet sgd-list">
                  <thead><tr><th>태그</th><th>평균</th><th>최저</th><th>최고</th><th>기록 수</th></tr></thead>
                  <tbody>
                    {temps.map((t) => (
                      <tr key={t.key}>
                        <td className="is-l">{t.name}</td>
                        <td>{fmtV(t.avg, 1)}</td><td>{fmtV(t.min, 1)}</td><td>{fmtV(t.max, 1)}</td>
                        <td className="is-dim">{t.n ? `${t.n}건` : '기록 없음'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

        <p className="fs-section">{g.equipCode} 알람 <small>{windowText}</small></p>
        {alarms === null ? <p className="sgd-empty">불러오는 중…</p>
          : alarms === false ? <p className="sgd-empty">알람 이력을 불러오지 못했습니다.</p>
            : !alarms.length ? <p className="sgd-empty">이 시간에 난 알람이 없습니다.</p>
              : (
                <table className="fs-sheet sgd-list">
                  <thead><tr><th>발생</th><th>메시지</th><th>해제</th><th>걸린 시간</th></tr></thead>
                  <tbody>
                    {alarms.map((a) => (
                      <tr key={a.historyId}>
                        <td>{hm16(a.occurTime).slice(5)}</td>
                        <td className="is-l">{a.alarmMsg}</td>
                        <td>{a.clearTime ? hm16(a.clearTime).slice(5) : '발생 중'}</td>
                        <td>{a.clearTime ? dur(new Date(String(a.clearTime).replace(' ', 'T')) - new Date(String(a.occurTime).replace(' ', 'T'))) : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

        <div className="mes-modal-footer">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>닫기</button>
        </div>
      </div>
    </Modal>
  );
}
