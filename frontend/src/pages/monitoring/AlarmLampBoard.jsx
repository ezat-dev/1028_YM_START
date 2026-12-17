import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { getTags } from '../../api/monitoring/alarmApi';

/*
 * 경보모니터링 > LAMP — 사용 중인 알람 태그를 호기별 패널에 창(타일)으로 모두 깐다.
 *   호기마다 흰 패널 하나(회색 화면 위에 간격을 두고), 머리 줄은 호기 이름만
 *   창 바탕색이 상태를 말한다
 *     신호 1 · 미조치 → 빨강 바탕이 천천히 깜빡임, 누르면 조치중(DB tb_alarm_history.user_state='ACT', ack_user · ack_time)
 *     조치중          → 주황 바탕 고정 + 조치자 · 시각
 *     신호 0(해제)    → 흰 바탕(정상) — 조치중이었든 아니든 바로
 * 화면에 세로 · 가로 스크롤이 생기지 않게 판 크기에 맞춰 창 크기를 정하고,
 * 이름은 띄어쓰기에서만 줄을 바꾸도록(실제 글자 폭을 재서) 글씨 크기를 고른다.
 */

// 간격 — 판이 작으면(1366×768 이하) 여백을 줄여 창 자리를 넓힌다
const ROOMY = { PANEL_GAP: 12, PANEL_PAD: 8, HEAD_H: 36, GAP: 5 };
const TIGHT = { PANEL_GAP: 8, PANEL_PAD: 5, HEAD_H: 28, GAP: 3 };
const dimsOf = (w, h) => (w < 1500 || h < 760 ? TIGHT : ROOMY);
const PAD_V = 3;      // 창 위아래 여백
const LH = 1.2;       // 줄 높이
const FS_MIN = 10;    // 이보다 작으면 읽기 어렵다 — 안 들어가는 이름은 끝을 '…'로, 전체는 풍선 도움말로
const FIT_OK = 0.97;  // 이름의 97% 이상이 띄어쓰기 줄바꿈만으로 들어가면 그 글씨 크기로

/** 글자 폭 재기 — 캔버스 measureText, (크기 · 낱말)별로 기억 */
function makeMeasure(family) {
  const ctx = document.createElement('canvas').getContext('2d');
  const cache = new Map();
  return (word, fs) => {
    const k = `${fs}|${word}`;
    let w = cache.get(k);
    if (w == null) {
      ctx.font = `400 ${fs}px ${family}`;
      w = ctx.measureText(word).width;
      cache.set(k, w);
    }
    return w;
  };
}

/** 띄어쓰기에서만 줄을 바꿀 때 몇 줄이 되는지 — 낱말 하나가 칸보다 넓으면 들어가지 않음(99) */
function linesOf(name, fs, maxW, measure) {
  const words = String(name).trim().split(/\s+/);
  const space = measure(' ', fs);
  let lines = 1;
  let cur = 0;
  for (const w of words) {
    const ww = measure(w, fs);
    if (ww > maxW) return 99;
    if (cur === 0) cur = ww;
    else if (cur + space + ww <= maxW) cur += space + ww;
    else { lines += 1; cur = ww; }
  }
  return lines;
}

const padX = (cellW) => (cellW < 96 ? 4 : 7);

/**
 * 판 크기 · 호기별 이름 → 창 크기 · 글씨 크기.
 * 모든 호기가 같은 줄 수(r)를 기준으로 열 수를 정하고 열마다 고르게 나눠 담는다.
 * 줄 수마다 창 크기를 구하고, 그 창에 이름이 띄어쓰기 줄바꿈만으로 들어가는 가장 큰 글씨를 찾는다.
 * 고르는 순서: 이름이 들어가는가 → 글씨가 큰가 → 판을 고르게 쓰는가.
 */
function fitBoard(W, H, groups, measure) {
  const { PANEL_GAP, PANEL_PAD, HEAD_H, GAP } = dimsOf(W, H);
  const n = groups.map((g) => g.length).filter((c) => c > 0);
  if (!n.length || W <= 0 || H <= 0) return null;
  const all = groups.flat();
  const P = n.length;
  const innerH = H - PANEL_PAD * 2 - HEAD_H - 2;
  let best = null;
  for (let r = 1; r <= Math.max(...n); r += 1) {
    const cols = n.map((c) => Math.ceil(c / r));
    const C = cols.reduce((a, b) => a + b, 0);
    const used = Math.max(...n.map((c, i) => Math.ceil(c / cols[i]))); // 열마다 고르게 나눈 뒤 실제 줄 수
    const cellW = (W - PANEL_GAP * (P - 1) - P * (PANEL_PAD * 2 + 2) - GAP * (C - P)) / C;
    const cellH = (innerH - GAP * (used - 1)) / used; // 높이 상한 없이 판을 끝까지 쓴다
    if (cellW < 40 || cellH < 18) continue;
    // 창 크기에 맞는 글씨 상한(1920×1080에서 11px 정도)
    const fsCap = Math.max(FS_MIN, Math.min(14, Math.round(Math.min(cellH * 0.235, cellW / 9.3))));
    const textW = cellW - padX(cellW) * 2 - 2;
    let pick = null;
    for (let fs = fsCap; fs >= FS_MIN; fs -= 1) {
      const lines = Math.min(3, Math.floor((cellH - PAD_V * 2 - 2) / (fs * LH)));
      if (lines < 1) continue;
      const fit = all.filter((name) => linesOf(name, fs, textW, measure) <= lines).length / all.length;
      if (!pick || fit > pick.fit) pick = { fs, lines, fit };
      if (fit >= FIT_OK) { pick = { fs, lines, fit }; break; }
    }
    if (!pick) continue;
    // 공간 쓰임 — 창이 한쪽으로만 길쭉하지 않을수록(가로 : 세로 약 2.4 : 1) 판을 고르게 쓴다
    const use = Math.min(cellW / 2.4, cellH);
    const cand = { r, cellW, cellH, use, ...pick, ok: pick.fit >= FIT_OK };
    const better = !best
      || (cand.ok && !best.ok)
      || (cand.ok === best.ok && (cand.ok
        ? (cand.fs > best.fs || (cand.fs === best.fs && cand.use > best.use))
        : cand.fit > best.fit + 0.02 || (Math.abs(cand.fit - best.fit) <= 0.02 && cand.lines * cand.fs > best.lines * best.fs)));
    if (better) best = cand;
  }
  return best;
}

const hm = (s) => {
  if (!s) return '';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export default function AlarmLampBoard({ folders, active, pending, onAct, onHistory }) {
  const boxRef = useRef(null);
  const measureRef = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tagsBy, setTagsBy] = useState({}); // folderId → 사용 중 태그
  const [loadFail, setLoadFail] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);

  // 태그 — 판을 열 때 호기마다 한 번
  const folderKey = folders.map((f) => f.folderId).join(',');
  useEffect(() => {
    let alive = true;
    Promise.all(folders.map((f) => getTags(f.folderId).then((res) => [f.folderId, (res.data ?? []).filter((t) => t.enabled === 1)])))
      .then((pairs) => { if (alive) { setTagsBy(Object.fromEntries(pairs)); setLoadFail(false); } })
      .catch(() => { if (alive) setLoadFail(true); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderKey]);

  // 웹 글꼴이 다 내려온 뒤 다시 잰다(대체 글꼴 폭으로 잰 줄바꿈이 남지 않게)
  useEffect(() => {
    let alive = true;
    (document.fonts?.ready ?? Promise.resolve()).then(() => { if (alive) { measureRef.current = null; setFontsReady(true); } });
    return () => { alive = false; };
  }, []);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setSize((s) => (Math.abs(s.w - width) < 1 && Math.abs(s.h - height) < 1 ? s : { w: width, h: height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 태그별 발생 중 알람(같은 태그가 여러 줄이면 가장 최근)
  const byTag = useMemo(() => {
    const m = new Map();
    active.forEach((a) => {
      const cur = m.get(a.tagId);
      if (!cur || String(a.occurTime) > String(cur.occurTime)) m.set(a.tagId, a);
    });
    return m;
  }, [active]);

  const sections = useMemo(() => folders
    .map((f) => ({ ...f, tags: tagsBy[f.folderId] ?? [] }))
    .filter((f) => f.tags.length), [folders, tagsBy]);

  const fit = useMemo(() => {
    if (!sections.length || !boxRef.current) return null;
    if (!measureRef.current) measureRef.current = makeMeasure(getComputedStyle(boxRef.current).fontFamily);
    return fitBoard(size.w, size.h, sections.map((s) => s.tags.map((t) => t.alarmMsg || t.tagName)), measureRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections, size.w, size.h, fontsReady]);

  const { PANEL_GAP, PANEL_PAD, HEAD_H, GAP } = dimsOf(size.w, size.h);
  const R = fit?.r ?? 1;
  const cellH = fit ? Math.floor(fit.cellH) : 40;
  const fs = fit?.fs ?? 11;
  const lines = fit?.lines ?? 2;
  const px = fit ? padX(fit.cellW) : 7;
  const whoLine = cellH - PAD_V * 2 - 2 >= fs * LH * 2; // 조치중 — 이름 한 줄 + 조치자 줄이 들어갈 높이인지(아니면 풍선 도움말로)

  const stateOf = (a) => {
    if (!a) return 'ok';
    return a.userState === 'ACT' || pending.has(a.historyId) ? 'act' : 'on';
  };

  return (
    <div
      className="al-lamp"
      ref={boxRef}
      style={{ '--lp-fs': `${fs}px`, '--lp-lines': lines, '--lp-px': `${px}px`, '--lp-pv': `${PAD_V}px`, '--lp-lh': LH, '--lp-gap': `${GAP}px`, '--lp-pgap': `${PANEL_GAP}px`, '--lp-ppad': `${PANEL_PAD}px`, '--lp-head': `${HEAD_H}px` }}
    >
      {loadFail && <div className="al-empty">알람 태그를 불러오지 못했습니다. 잠시 뒤 LAMP를 다시 눌러 주세요.</div>}
      {!loadFail && !sections.length && <div className="al-empty">알람 태그를 불러오는 중…</div>}
      {sections.map((s) => {
        const cols = Math.ceil(s.tags.length / R);
        const rows = Math.ceil(s.tags.length / cols); // 열마다 고르게
        // 줄은 패널 높이를 1fr로 나눠 끝까지 채운다(줄이 적은 호기는 창이 조금 높아진다)
        return (
          <section key={s.folderId} className="al-lamp-panel" style={{ flexGrow: cols, flexBasis: 0 }} aria-label={`${s.folderName} 알람 램프`}>
            <header className="al-lamp-head"><h3>{s.folderName}</h3></header>
            <div className="al-lamp-grid" style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {s.tags.map((t) => {
                const a = byTag.get(t.tagId);
                const st = stateOf(a);
                const pd = a ? pending.get(a.historyId) : null;
                const who = a?.ackUser || pd?.ackUser || '';
                const when = hm(a?.ackTime || pd?.ackTime);
                const name = t.alarmMsg || t.tagName;
                const tip = [
                  `${s.folderName} · ${name}`,
                  t.address ?? '',
                  a ? `발생 ${String(a.occurTime).replace('T', ' ').slice(0, 16)}` : '',
                  st === 'act' ? `확인 완료${who ? ` · ${who}` : ''}${when ? ` ${when}` : ''}` : '',
                  st === 'act' && (a?.ackMemo || pd?.ackMemo) ? `메모 ${a?.ackMemo || pd?.ackMemo}` : '',
                  st === 'on' ? '누르면 확인(메모)' : '누르면 최근 내역',
                ].filter(Boolean).join('\n');
                const body = (
                  <>
                    <span className="al-lp-name">{name}</span>
                    {/* 조치중 — 주황 바탕이 상태를 말하므로 아래 줄은 조치자 · 시각만 */}
                    {st === 'act' && whoLine && <small>{who || '확인 완료'}{when ? ` ${when}` : ''}</small>}
                  </>
                );
                return st === 'on' ? (
                  <button key={t.tagId} type="button" className="al-lp is-on" title={tip} onClick={() => onAct(a)} aria-label={`${name} 발생 중 — 누르면 확인`}>
                    {body}
                  </button>
                ) : (
                  // 정상 · 조치중 — 누르면 이 알람의 최근 내역(조치 메모 같이)
                  <button
                    key={t.tagId}
                    type="button"
                    className={`al-lp is-quiet${st === 'act' ? ' is-act' : ''}`}
                    title={tip}
                    onClick={() => onHistory?.({ tag: t, folderName: s.folderName })}
                    aria-label={`${name} ${st === 'act' ? '조치중' : '정상'} — 누르면 최근 내역`}
                  >
                    {body}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
