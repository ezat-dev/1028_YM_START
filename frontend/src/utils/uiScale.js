/*
 * 화면 크기별 글씨 · 화면 배율 — 큰 모니터에서는 크게, 작은 모니터에서는 지금 크기 그대로.
 *
 *  - 자동: 브라우저 창 폭(CSS px)을 보고 배율을 정한다. 화면은 1366 ~ 1920 폭 기준으로 다듬어 두었고,
 *          QHD(2560) · 4K 같은 큰 모니터에서는 글씨 · 칸이 작아 보여서 그만큼 키운다.
 *  - 사용자 설정: 사이드바 아래 '화면 크기'에서 작게 · 보통 · 크게 · 아주 크게를 고르면 자동 배율에 곱한다(이 PC에만 저장).
 *
 * html에 CSS zoom을 걸고, 같은 값을 --app-zoom 변수로 둔다. zoom을 걸면 vh · vw도 함께 커져서
 * 화면 높이를 넘치므로, CSS의 vh · vw는 빌드 때 vite.config.js의 vhZoom 플러그인이 'calc(… / var(--app-zoom))'로 바꾼다.
 * JSX 인라인 스타일에서 vh를 쓸 때는 vh(100) 처럼 아래 헬퍼를 쓴다.
 */
const KEY = 'mes_ui_scale';

export const SCALE_CHOICES = [
  { key: 'small', label: '작게', factor: 0.9 },
  { key: 'normal', label: '보통', factor: 1 },
  { key: 'large', label: '크게', factor: 1.12 },
  { key: 'xlarge', label: '아주 크게', factor: 1.25 },
];

/**
 * 창 폭에 따른 자동 배율 — 1366 ~ 2099는 1(이 폭에 맞춰 다듬음), 그 위로 조금씩만 키운다.
 * 큰 모니터는 보통 화면에서 더 멀리 앉고 정보를 더 많이 보려고 쓰므로, 폭만큼 키우지 않고 '조금 크게' 정도로만.
 * (2026-12-01 125%는 너무 크다는 의견으로 낮춤)
 */
export function autoZoom(width = window.innerWidth) {
  if (width >= 3200) return 1.3;   // 4K(배율 100%)
  if (width >= 2500) return 1.1;   // QHD 2560 · 4K(배율 150%)
  if (width >= 2100) return 1.05;  // 2240 등 넓은 모니터
  return 1;                        // 1366 ~ 2099
}

export function getScaleChoice() {
  try {
    const v = localStorage.getItem(KEY);
    return SCALE_CHOICES.some((c) => c.key === v) ? v : 'normal';
  } catch {
    return 'normal';
  }
}

export function setScaleChoice(key) {
  try { localStorage.setItem(KEY, key); } catch { /* 저장 못 해도 지금 화면에는 적용 */ }
  applyZoom();
}

export function currentZoom() {
  const f = SCALE_CHOICES.find((c) => c.key === getScaleChoice())?.factor ?? 1;
  return Math.round(autoZoom() * f * 100) / 100;
}

export function applyZoom() {
  const z = currentZoom();
  const el = document.documentElement;
  el.style.zoom = z === 1 ? '' : String(z);
  el.style.setProperty('--app-zoom', String(z));
  window.dispatchEvent(new CustomEvent('mes-zoom', { detail: z }));
  return z;
}

/** 창 크기가 바뀌면(모니터 이동 · 창 크기 조절) 다시 계산 */
export function initUiScale() {
  applyZoom();
  let t;
  window.addEventListener('resize', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      const z = currentZoom();
      if (String(z) !== document.documentElement.style.getPropertyValue('--app-zoom')) applyZoom();
    }, 150);
  });
}

/** JSX 인라인 스타일용 — vh(100) → 'calc(100vh / var(--app-zoom, 1))' */
export const vh = (n) => `calc(${n}vh / var(--app-zoom, 1))`;
