import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getSheets, getBoard, setResult, fillDay, photoUrl } from '../../api/condition/equipCheckApi';
import { useAuth } from '../../context/AuthContext';
import { usePermission } from '../../hooks/usePermission';
import {
  DOW, legendOf, cyclesOf, ymOf, daysIn, weeksOf, indexResults, fmtHm, isNumMark, NUM_OK, cleanNum, isOutOfRange, rangeText,
} from '../condition/equipCheckShared';
import './mobileCheck.css';

/*
 * 모바일 > 설비 > 설비점검표 — 작업자가 폰으로 '오늘' 점검을 바로 입력하는 화면.
 * PC 설비점검표(조건관리 > 설비점검표)와 같은 점검표 · 기록을 쓴다. 달 전체(1~31일) 표는 PC에서 보고,
 * 여기서는 오늘(빠뜨린 날을 위해 최근 7일까지)만 항목마다 큰 단추로 결과(양호 · 수리필요 …)를 누른다. 기호 도형은 단추에 넣지 않는다.
 * 아래 고정 단추 = 빈 항목을 한 번에 '양호'로.
 */
const MENU = '/condition/equipCheck';
const BACK_DAYS = 6; // 오늘 포함 7일
const LAST_KEY = 'mes.m.checkSheet';

const errMsg = (err) => err?.response?.data?.message ?? '저장하지 못했습니다. 잠시 후 다시 누르세요.';
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export default function MobileCheck() {
  const { user } = useAuth();
  const permission = usePermission(MENU);
  const [params, setParams] = useSearchParams();
  const [sheets, setSheets] = useState(null);
  const [board, setBoard] = useState(null);
  const [loadErr, setLoadErr] = useState(false);
  const [back, setBack] = useState(0); // 오늘에서 며칠 전
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [photo, setPhoto] = useState(null);
  const [numOpen, setNumOpen] = useState(null); // 수치 입력을 연 항목 id

  const who = useMemo(() => ({ userId: user?.loginId ?? '', userName: user?.userName ?? '' }), [user]);
  const date = useMemo(() => { const d = startOfDay(new Date()); d.setDate(d.getDate() - back); return d; }, [back]);
  const ym = ymOf(date);
  const day = date.getDate();

  // ── 점검표 목록 — 고른 점검표는 주소(?sheet=)와 이 폰에 기억 ──
  useEffect(() => {
    getSheets('Y')
      .then((res) => setSheets((res.data ?? []).filter((s) => s.useYn === 'Y')))
      .catch(() => { setSheets([]); setLoadErr(true); });
  }, []);
  const sheetId = useMemo(() => {
    if (!sheets?.length) return null;
    const want = Number(params.get('sheet')) || (() => { try { return Number(localStorage.getItem(LAST_KEY)); } catch { return 0; } })();
    return sheets.some((s) => s.sheetId === want) ? want : sheets[0].sheetId;
  }, [sheets, params]);
  const pickSheet = (id) => {
    try { localStorage.setItem(LAST_KEY, String(id)); } catch { /* 기억 못 해도 된다 */ }
    setParams((p) => { const n = new URLSearchParams(p); n.set('sheet', String(id)); return n; }, { replace: true });
    setNumOpen(null);
  };

  const load = useCallback(() => {
    if (!sheetId) return;
    setLoadErr(false);
    getBoard(sheetId, ym)
      .then((res) => setBoard(res.data))
      .catch(() => setLoadErr(true));
  }, [sheetId, ym]);
  useEffect(() => { setBoard(null); load(); }, [load]);

  // 알림 글은 잠깐 보였다가 사라진다
  useEffect(() => {
    if (!msg) return undefined;
    const id = setTimeout(() => setMsg(''), 2600);
    return () => clearTimeout(id);
  }, [msg]);

  const sheet = board?.sheet;
  const legend = legendOf(sheet);
  const cycles = cyclesOf(sheet);
  const good = legend[0];
  const items = (board?.items ?? []).filter((i) => i.useYn === 'Y');
  const resIdx = useMemo(() => indexResults(board?.results), [board?.results]);
  const locked = !!board?.locked;
  const canWrite = permission.canUpdate && !locked;
  const done = items.filter((it) => resIdx.get(`${it.itemId}-${day}`)).length;
  const empty = items.length - done;
  const week = weeksOf(ym).find((w) => day >= w.from && day <= w.to);

  // 주간 · 월간 항목 — 이번 주/달에 이미 기록했으면 알려 준다
  const periodHint = (it) => {
    if (it.cycle === cycles[0]?.code) return null;
    const range = it.cycle === 'M' ? { from: 1, to: daysIn(ym) } : it.cycle === 'W' ? week : null;
    if (!range) return null;
    const hit = (board?.results ?? [])
      .filter((r) => r.itemId === it.itemId && r.day >= range.from && r.day <= range.to && r.day !== day)
      .sort((a, b) => b.day - a.day)[0];
    return hit ? `${it.cycle === 'M' ? '이번 달' : '이번 주'} ${Number(ym.slice(5))}/${hit.day} ${hit.mark} 기록함` : null;
  };

  const applyResult = (itemId, r) => {
    setBoard((b) => {
      const rest = b.results.filter((x) => !(x.itemId === itemId && x.day === day));
      return { ...b, results: r ? [...rest, r] : rest };
    });
  };

  const mark = async (it, m) => {
    if (!canWrite) return;
    const prev = resIdx.get(`${it.itemId}-${day}`)?.mark ?? '';
    const next = prev === m ? '' : m; // 같은 단추를 다시 누르면 지운다
    // 먼저 화면에 반영하고, 실패하면 되돌린다(현장 통신이 느려도 바로 눌린 것처럼)
    applyResult(it.itemId, next ? { itemId: it.itemId, day, mark: next, userName: who.userName, checkedDt: null } : null);
    try {
      const res = await setResult(it.itemId, { ym, day, mark: next, ...who });
      applyResult(it.itemId, res.data ?? null);
    } catch (err) {
      applyResult(it.itemId, prev ? resIdx.get(`${it.itemId}-${day}`) : null);
      setMsg(errMsg(err));
    }
  };

  const fillAll = async () => {
    if (!canWrite || !empty) return;
    if (!window.confirm(`빈 항목 ${empty}개를 모두 '${good?.label}'(으)로 기록할까요?`)) return;
    setBusy(true);
    try {
      const res = await fillDay(sheetId, { ym, day, mark: good?.mark, ...who });
      setBoard(res.data);
      setMsg(`${empty}개를 ${good?.label}(으)로 기록했습니다.`);
    } catch (err) {
      setMsg(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const curSheet = sheets?.find((s) => s.sheetId === sheetId);
  const dow = date.getDay();

  return (
    <div className="mck">
      {/* ── 점검표 · 날짜 ── */}
      <section className="mo-card mck-head">
        <div className="mck-head-row">
          <Link to="/m/equip" className="mck-back">설비</Link>
          {sheets?.length > 0 && (
            <select className="mo-select mck-sheet" value={sheetId ?? ''} onChange={(e) => pickSheet(Number(e.target.value))} aria-label="점검표">
              {sheets.map((s) => <option key={s.sheetId} value={s.sheetId}>{s.equipName}{s.modelNo ? ` · ${s.modelNo}` : ''}</option>)}
            </select>
          )}
        </div>
        <div className="mck-date">
          <button type="button" onClick={() => { setBack((b) => Math.min(BACK_DAYS, b + 1)); setNumOpen(null); }} disabled={back >= BACK_DAYS} aria-label="전날">‹</button>
          <div>
            <b>{date.getMonth() + 1}월 {day}일 <span>({DOW[dow]})</span></b>
            <small>{back === 0 ? '오늘' : back === 1 ? '어제' : `${back}일 전`}</small>
          </div>
          <button type="button" onClick={() => { setBack((b) => Math.max(0, b - 1)); setNumOpen(null); }} disabled={back <= 0} aria-label="다음날">›</button>
        </div>
        {board && (
          <div className="mck-progress" aria-label={`${items.length}개 중 ${done}개 기록`}>
            <span><i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></span>
            <small><b>{done}</b> / {items.length} 기록</small>
          </div>
        )}
      </section>

      {locked && <p className="mck-note">이 달은 결재가 끝나 기록을 고칠 수 없습니다.</p>}
      {!locked && board && !permission.canUpdate && <p className="mck-note">보기 권한만 있어 기록할 수 없습니다.</p>}
      {sheets && !sheets.length && !loadErr && <p className="mck-empty">등록된 점검표가 없습니다. PC의 조건관리 › 설비점검표에서 만드세요.</p>}
      {loadErr && <p className="mck-empty">점검표를 불러오지 못했습니다. <button type="button" onClick={load}>다시 불러오기</button></p>}
      {sheetId && !board && !loadErr && <p className="mck-empty">불러오는 중…</p>}
      {board && !items.length && <p className="mck-empty">점검 항목이 없습니다.</p>}

      {/* ── 항목 ── */}
      {board && items.length > 0 && (
        <ol className="mck-list" aria-label={`${curSheet?.equipName ?? ''} 점검 항목`}>
          {items.map((it, idx) => {
            const r = resIdx.get(`${it.itemId}-${day}`);
            const cyc = cycles.find((c) => c.code === it.cycle);
            const hint = periodHint(it);
            const range = rangeText(it);
            const isNum = isNumMark(r?.mark);
            return (
              <li key={it.itemId} className={`mo-card mck-item${r ? ' is-done' : ''}`}>
                <div className="mck-item-top">
                  <span className="mck-no">{idx + 1}</span>
                  <div className="mck-item-text">
                    {it.location && <span className="mck-loc">{it.location}</span>}
                    <b>{it.itemName}<span>({cyc?.label ?? it.cycle}{range ? ` · 범위 ${range}` : ''})</span></b>
                    {r && <span className="mck-meta">{r.userName || '기록됨'}{r.checkedDt ? ` ${fmtHm(r.checkedDt)}` : ''}</span>}
                    {hint && <span className="mck-hint">{hint}</span>}
                  </div>
                  {it.photoName && (
                    <button type="button" className="mck-thumb" onClick={() => setPhoto(it)} aria-label={`${it.itemName} 사진 보기`}>
                      <img src={photoUrl(it)} alt="" loading="lazy" />
                    </button>
                  )}
                </div>
                <div className="mck-btns" role="group" aria-label={`${it.itemName} 결과`} style={{ '--n': legend.length + 1 }}>
                  {legend.map((l, i) => (
                    <button
                      key={l.mark}
                      type="button"
                      className={`${i === 0 ? 'is-good' : 'is-issue'}${r?.mark === l.mark ? ' is-on' : ''}`}
                      aria-pressed={r?.mark === l.mark}
                      disabled={!canWrite}
                      onClick={() => mark(it, l.mark)}
                    >
                      {l.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`is-num${isNum ? ' is-on' : ''}${isNum && isOutOfRange(it, r.mark) ? ' is-out' : ''}`}
                    aria-expanded={numOpen === it.itemId}
                    disabled={!canWrite && !isNum}
                    onClick={() => setNumOpen((v) => (v === it.itemId ? null : it.itemId))}
                  >
                    {isNum ? <b>{r.mark}</b> : '수치'}
                  </button>
                </div>
                {numOpen === it.itemId && canWrite && (
                  <NumRow item={it} current={isNum ? r.mark : ''} onSave={(v) => { mark(it, v); setNumOpen(null); }} />
                )}
              </li>
            );
          })}
        </ol>
      )}

      {/* ── 아래 고정: 빈 항목 모두 양호 ── */}
      {board && items.length > 0 && canWrite && (
        <div className="mck-bar">
          <button type="button" className="mck-fill" disabled={busy || empty === 0} onClick={fillAll}>
            {empty === 0 ? '모든 항목을 기록했습니다' : `빈 항목 ${empty}개 모두 ${good?.label}`}
          </button>
        </div>
      )}

      {msg && <div className="mck-toast" role="status">{msg}</div>}

      {photo && (
        <div className="mck-photo" role="dialog" aria-label={`${photo.itemName} 사진`} onClick={() => setPhoto(null)}>
          <img src={photoUrl(photo)} alt={photo.itemName} />
          <span>{photo.location ? `${photo.location} · ` : ''}{photo.itemName}</span>
          <button type="button" onClick={() => setPhoto(null)}>닫기</button>
        </div>
      )}
    </div>
  );
}

/** 수치 입력 줄 — 숫자 3자리까지(소수점 가능), 범위가 있으면 벗어날 때 알려 준다 */
function NumRow({ item, current, onSave }) {
  const [text, setText] = useState(current ? String(current) : '');
  const ok = NUM_OK.test(text);
  const out = ok && isOutOfRange(item, text);
  const range = rangeText(item);
  return (
    <form className={`mck-num${out ? ' is-out' : ''}`} onSubmit={(e) => { e.preventDefault(); if (ok) onSave(String(Number(text))); }}>
      <input
        value={text}
        inputMode="decimal"
        maxLength={4}
        placeholder="숫자"
        autoFocus
        onChange={(e) => setText(cleanNum(e.target.value))}
        aria-label="수치 입력(숫자 3자리까지)"
      />
      <span>{out ? `범위 ${range} 밖` : range ? `범위 ${range}` : '숫자 3자리까지'}</span>
      <button type="submit" disabled={!ok}>저장</button>
    </form>
  );
}
