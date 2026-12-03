import { useCallback, useEffect, useState } from 'react';

/*
 * 설비 그림 '전체 보기' — 그림 칸만 화면 가득.
 *  - 안드로이드 크롬 · PC: 브라우저 전체 화면(requestFullscreen) + 폰이면 가로 방향 고정(screen.orientation.lock)
 *  - 아이폰 사파리: 웹에서 전체 화면 · 방향 고정이 막혀 있어, 칸을 화면에 고정(is-pseudo-full)하고
 *    세로로 들고 있으면 90° 돌려 가로처럼 꽉 채운다(CSS: styles/fullscreen.css)
 * 쓰는 곳: 통합모니터링 설비 그림 틀(sceneStyle · Mbf1Scene · Mbf3Scene)
 */
const isPhone = () => /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent) || window.matchMedia?.('(pointer: coarse) and (max-width: 900px)').matches;

export function useFullscreen(ref) {
  const [full, setFull] = useState(false);
  const [pseudo, setPseudo] = useState(false);

  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, [ref]);

  // 흉내 전체 화면 중에는 뒤 화면이 스크롤되지 않게, Esc로도 닫히게
  useEffect(() => {
    if (!pseudo) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => { if (e.key === 'Escape') setPseudo(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [pseudo]);

  const toggle = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    if (pseudo) { setPseudo(false); return; }
    if (document.fullscreenElement) {
      try { window.screen?.orientation?.unlock?.(); } catch { /* 고정이 없던 경우 */ }
      document.exitFullscreen?.();
      return;
    }
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!req) { setPseudo(true); return; } // 아이폰 — 화면 고정 + 세로면 돌려서
    let settled = false;
    // 폰인데 가로 고정을 못 하면(지원 안 함 · 거부) 세로 그대로 전체 화면이 되므로 → 전체 화면을 풀고 돌려서 보여 준다
    const lockOrRotate = () => {
      if (!isPhone()) return;
      const toRotated = () => {
        if (window.matchMedia?.('(orientation: portrait)').matches) {
          if (document.fullscreenElement) document.exitFullscreen?.();
          setPseudo(true);
        }
      };
      const o = window.screen?.orientation;
      if (o?.lock) o.lock('landscape').catch(toRotated);
      else toRotated();
    };
    Promise.resolve(req.call(el))
      .then(() => { settled = true; lockOrRotate(); })
      .catch(() => { settled = true; setPseudo(true); });
    // 요청에 답이 없거나(앱 속 브라우저 등) 받고도 전체 화면이 안 된 경우 — 잠시 뒤 확인해서 흉내 전체 화면으로
    setTimeout(() => {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) setPseudo(true);
      else if (!settled) lockOrRotate();
    }, 600);
  }, [ref, pseudo]);

  return { full: full || pseudo, pseudo, toggle };
}
