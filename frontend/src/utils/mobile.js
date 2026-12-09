/*
 * 모바일(웹) 모니터링 — 폰으로 들어오면 /m 화면으로 보낸다. "PC 화면" 버튼을 누르면 이 창에서는 PC 화면을 유지한다.
 * 모바일 화면 ↔ PC 메뉴 주소 짝(권한도 이 PC 메뉴 기준으로 본다)
 */
// hidden: 아래 탭에는 없고 다른 화면에서 들어가는 화면(알람 랭킹 = 알람 화면의 '랭킹' 링크). 경로가 /m/alarm/... 라 아래 탭은 '알람'이 켜진다.
// 순서: PC 주소 앞부분이 겹치는 것(alarmRank ⊃ alarm)은 긴 쪽을 먼저 — mobilePathFor가 앞에서부터 찾는다
export const MOBILE_TABS = [
  { path: '/m', label: '요약', menu: '/monitoring/prodStatus', desktop: '/monitoring/prodStatus' },
  { path: '/m/equip/check', label: '설비점검표', menu: '/condition/equipCheck', desktop: '/condition/equipCheck', hidden: true },
  { path: '/m/equip', label: '설비', menu: '/monitoring/integrated', desktop: '/monitoring/integrated' },
  { path: '/m/alarm/rank', label: '알람 랭킹', menu: '/monitoring/alarmRank', desktop: '/monitoring/alarmRank', hidden: true },
  { path: '/m/alarm', label: '알람', menu: '/monitoring/alarm', desktop: '/monitoring/alarm' },
  { path: '/m/power', label: '전력량', menu: '/equipment/powerUsage', desktop: '/equipment/powerUsage' },
  { path: '/m/trend', label: 'TREND', menu: '/monitoring/trend', desktop: '/monitoring/trend' },
];

const FORCE_KEY = 'mes.forceDesktop';

/** 폰(또는 좁은 터치 화면)인가 */
export function isMobileDevice() {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPod|Android.+Mobile|Mobile Safari|Windows Phone/i.test(ua)) return true;
  return Boolean(window.matchMedia?.('(pointer: coarse) and (max-width: 820px)').matches);
}

export function wantsDesktop() {
  try { return sessionStorage.getItem(FORCE_KEY) === '1'; } catch { return false; }
}
export function setWantsDesktop(on) {
  try {
    if (on) sessionStorage.setItem(FORCE_KEY, '1');
    else sessionStorage.removeItem(FORCE_KEY);
  } catch { /* 저장 못 해도 이동은 된다 */ }
}

/** PC 주소 → 모바일 주소(모니터링 메뉴와 첫 화면만, 나머지는 null = 그대로 PC 화면) */
export function mobilePathFor(pathname) {
  if (pathname === '/' || pathname === '') return '/m';
  const tab = MOBILE_TABS.find((t) => pathname.startsWith(t.desktop));
  if (tab) return tab.path;
  if (pathname.startsWith('/monitoring')) return '/m';
  return null;
}

/** 모바일 주소 → PC 주소 */
export function desktopPathFor(pathname) {
  const tab = [...MOBILE_TABS].sort((a, b) => b.path.length - a.path.length).find((t) => pathname === t.path || pathname.startsWith(`${t.path}/`));
  return tab?.desktop ?? '/';
}
