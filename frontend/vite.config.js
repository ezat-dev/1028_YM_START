import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

// 로그인 화면 아래 '개발 버전' — package.json version + 빌드(개발 서버는 시작) 날짜
const APP_VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
// 빌드 번호 — 빌드(개발 서버는 시작) 날짜를 yyMMdd로: 2026-12-03 → 261203
const BUILD_DATE = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(2).replaceAll('-', '');

/*
 * 화면 배율(src/utils/uiScale.js)은 html에 CSS zoom을 건다. zoom을 걸면 vh · vw도 같이 커져
 * 화면 높이 · 폭을 넘치므로, 모든 CSS의 vh · vw를 '배율로 나눈 값'으로 바꿔 둔다.
 *   height: 100vh  →  height: calc(100vh / var(--app-zoom, 1))
 * 배율이 1이면 결과가 같아서 작은 모니터에서는 아무것도 달라지지 않는다.
 */
const VH_RE = /(-?\d*\.?\d+)(d?v[hw])\b/g;
function vhZoom() {
  return {
    postcssPlugin: 'vh-zoom',
    Declaration(decl) {
      if (decl.value.includes('--app-zoom') || !/\d(?:d?v[hw])\b/.test(decl.value)) return;
      decl.value = decl.value.replace(VH_RE, 'calc($1$2 / var(--app-zoom, 1))');
    },
  };
}
vhZoom.postcss = true;

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_DATE__: JSON.stringify(BUILD_DATE),
  },
  css: {
    postcss: { plugins: [vhZoom()] },
  },
  server: {
    port: 5051,
    // localhost/::1 뿐 아니라 같은 네트워크의 다른 기기에서도 접속 가능하게 모든 인터페이스에 바인딩
    host: true,
    // 5051이 이미 사용 중이면 다른 포트로 조용히 넘어가지 않고 바로 에러를 낸다
    // (포트 충돌을 못 알아채고 엉뚱한 포트에 뜨는 걸 방지)
    strictPort: true,
  },
});
