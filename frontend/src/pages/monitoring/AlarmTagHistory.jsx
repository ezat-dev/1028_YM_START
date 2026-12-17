import { useEffect, useState } from 'react';
import Modal from '../../components/ui/Modal';
import { getHistory, getHistoryRange } from '../../api/monitoring/alarmApi';

const LIMIT = 30;

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const ymdhm = (s) => String(s ?? '').replace('T', ' ').slice(0, 16);
const toMs = (s) => (s ? new Date(s).getTime() : NaN);

/** 발생 ~ 해제(발생 중이면 지금까지) 걸린 시간 — 59분 · 2시간 5분 · 3일 4시간 */
function span(from, to) {
  const ms = (Number.isNaN(toMs(to)) ? Date.now() : toMs(to)) - toMs(from);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const m = Math.round(ms / 60000);
  if (m < 1) return '1분 미만';
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간${m % 60 ? ` ${m % 60}분` : ''}`;
  return `${Math.floor(h / 24)}일${h % 24 ? ` ${h % 24}시간` : ''}`;
}

/**
 * LAMP 칸(정상 · 조치중)을 누르면 — 그 알람 하나의 최근 내역 30건.
 * 오른쪽 위에서 날짜를 골라 [조회]하면 그 기간 전부, [최근 30건]으로 되돌린다.
 * 조치한 줄은 조치자 · 시각과 조치 메모를 같이 보여 준다.
 */
export default function AlarmTagHistory({ target, onClose }) {
  const { tag, folderName } = target;
  const [rows, setRows] = useState(null);
  const [fail, setFail] = useState(false);
  // 입력 중인 날짜(from · to)와 실제로 조회한 기간(range — null이면 최근 30건)
  const today = ymd(new Date());
  const [from, setFrom] = useState(() => ymd(new Date(Date.now() - 29 * 864e5)));
  const [to, setTo] = useState(today);
  const [range, setRange] = useState(null);

  useEffect(() => {
    let alive = true;
    setRows(null);
    setFail(false);
    const req = range
      ? getHistoryRange(`${range.from} 00:00:00`, `${range.to} 23:59:59`, tag.tagId)
      : getHistory(LIMIT, tag.tagId);
    req
      .then((res) => { if (alive) setRows(res.data ?? []); })
      .catch(() => { if (alive) setFail(true); });
    return () => { alive = false; };
  }, [tag.tagId, range]);

  const canSearch = from && to && from <= to;
  const search = () => { if (canSearch) setRange({ from, to }); };

  const name = tag.alarmMsg || tag.tagName;

  return (
    <Modal title="최근 내역" onClose={onClose} className="al-th-modal">
      <div className="al-th-top">
        <p className="al-act-what">
          <b>{folderName} · {name}</b>
          <span>
            {tag.address || tag.tagName} · {range ? `${range.from} ~ ${range.to}${rows ? ` · ${rows.length}건` : ''}` : `최근 ${LIMIT}건까지`}
          </span>
        </p>
        <form className="al-th-range" onSubmit={(e) => { e.preventDefault(); search(); }}>
          <input type="date" className="mes-field-inline al-date" value={from} max={to || today} onChange={(e) => setFrom(e.target.value)} aria-label="시작일" />
          <span aria-hidden="true">~</span>
          <input type="date" className="mes-field-inline al-date" value={to} min={from || undefined} max={today} onChange={(e) => setTo(e.target.value)} aria-label="종료일" />
          <button type="submit" className="mes-btn mes-btn-secondary" disabled={!canSearch}>조회</button>
          {range && <button type="button" className="mes-btn mes-btn-ghost" onClick={() => setRange(null)}>최근 {LIMIT}건</button>}
        </form>
      </div>

      {/* 높이는 고정 — 건수가 적어도 많아도 창 크기는 그대로, 넘치면 이 칸 안에서 스크롤 */}
      <div className="al-th-scroll">
        {fail && <p className="al-th-empty">내역을 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.</p>}
        {!fail && rows === null && <p className="al-th-empty">불러오는 중…</p>}
        {!fail && rows?.length === 0 && <p className="al-th-empty">{range ? '이 기간에 발생한 내역이 없습니다.' : '발생한 내역이 없습니다.'}</p>}
        {!fail && rows?.length > 0 && (
          <table className="al-th">
            <thead>
              <tr>
                <th scope="col">발생</th>
                <th scope="col">확인</th>
                <th scope="col">해제</th>
                <th scope="col" className="is-r">걸린 시간</th>
                <th scope="col">조치 메모</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const acted = r.userState === 'ACT' || r.ackTime;
                return (
                  <tr key={r.historyId}>
                    <td className="is-num">{ymdhm(r.occurTime)}</td>
                    <td className="is-num">{acted ? `${r.ackUser || '확인'}${r.ackTime ? ` ${ymdhm(r.ackTime).slice(5)}` : ''}` : <span className="al-th-none">-</span>}</td>
                    <td className="is-num">{r.clearTime ? ymdhm(r.clearTime) : <b>발생 중</b>}</td>
                    <td className="is-num is-r">{span(r.occurTime, r.clearTime)}</td>
                    <td className="al-th-memo">{r.ackMemo || <span className="al-th-none">-</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="mes-modal-footer">
        <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>닫기</button>
      </div>
    </Modal>
  );
}
