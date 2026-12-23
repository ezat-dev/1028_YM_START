import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs';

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

/*
 * 개발 서버 접근 기록 · 차단 (개발 서버 전용 — 빌드 결과에는 들어가지 않는다)
 *   - 개발 서버는 host: true 라서 같은 네트워크의 폰 · 다른 PC에서도 열린다. 그런데 공유기 포트포워딩 등으로
 *     인터넷(공인 IP)에서도 들어오는 것이 확인되어(2026-12-23, 같은 공격 요청이 27분 간격으로 반복),
 *     "누가 보냈는지"를 남기고 사내망 밖 접속은 막는다.
 *   - 허용: 이 PC(127.x, ::1)와 사내망(10.x, 172.16~31.x, 192.168.x, 링크로컬). 그 밖의 주소는 403 + 기록.
 *   - 사내망 안에서 온 요청이라도 명령 실행 · 경로 탈출 같은 수상한 주소(URL)는 403 + 기록.
 *   - 기록 파일: D:\ER_LOG\vite_access_YYYYMMDD.log  (시각 · 접속자 IP · 요청 · 처리)
 */
const ACCESS_LOG_DIR = 'D:/ER_LOG';
const SUSPICIOUS_RE = /child_process|execSync|getBuiltinModule|import\.meta\.glob|__vite-browser-external|\.credentials|\/etc\/passwd|\.\.[\\/]/i;

function normalizeIp(addr) {
  return String(addr || '').replace(/^::ffff:/i, '');
}
function isPrivateIp(ip) {
  if (!ip) return false;
  if (ip === '::1') return true;
  if (/^(fe80|fc|fd)/i.test(ip)) return true;              // IPv6 링크로컬 · 사설
  const m = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;                                    // 해석 못 하면 외부로 본다
  const a = Number(m[1]), b = Number(m[2]);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}
function writeAccessLog(line) {
  const now = new Date();
  const day = now.toLocaleDateString('sv-SE').replaceAll('-', '');
  const stamp = now.toLocaleString('sv-SE');                // 2026-12-23 14:41:21 (PC 로컬 시각)
  try {
    mkdirSync(ACCESS_LOG_DIR, { recursive: true });
    appendFileSync(`${ACCESS_LOG_DIR}/vite_access_${day}.log`, `${stamp} ${line}\n`, 'utf8');
  } catch { /* 기록 실패가 개발 서버를 막으면 안 된다 */ }
  console.warn(`[접근기록] ${stamp} ${line.slice(0, 300)}`);
}
function accessGuard() {
  return {
    name: 'access-guard',
    apply: 'serve',
    configureServer(server) {
      // 일반 요청 — Vite 자체 미들웨어보다 먼저 검사한다
      server.middlewares.use((req, res, next) => {
        const ip = normalizeIp(req.socket.remoteAddress);
        let url = req.url || '';
        try { url = decodeURIComponent(url); } catch { /* 깨진 인코딩은 원문 그대로 검사 */ }
        const outside = !isPrivateIp(ip);
        const suspicious = SUSPICIOUS_RE.test(url);
        if (!outside && !suspicious) return next();
        const why = outside ? '사내망 밖 접속' : '수상한 요청';
        writeAccessLog(`[차단:${why}] ip=${ip} ${req.method} ${url.slice(0, 400)} | host=${req.headers.host || '-'} | ua=${String(req.headers['user-agent'] || '-').slice(0, 120)}`);
        res.statusCode = 403;
        res.end('Forbidden');
      });
      // HMR 웹소켓 — 사내망 밖이면 연결을 끊는다
      server.httpServer?.prependListener('upgrade', (req, socket) => {
        const ip = normalizeIp(req.socket.remoteAddress);
        if (isPrivateIp(ip)) return;
        writeAccessLog(`[차단:사내망 밖 접속] ip=${ip} WS-UPGRADE ${String(req.url || '').slice(0, 200)}`);
        socket.destroy();
      });
    },
  };
}

export default defineConfig({
  plugins: [accessGuard(), react()],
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
