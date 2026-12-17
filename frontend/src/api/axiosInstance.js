import axios from 'axios';

// VITE_API_BASE_URL이 없으면, 지금 프론트에 접속한 주소(호스트명)를 그대로 백엔드 주소로 쓴다.
// localhost:5051로 열든 192.168.x.x:5051로 열든 백엔드(9090)도 같은 호스트를 보게 되어,
// 다른 PC에서 접속했을 때 "그 PC의 localhost:9090"을 잘못 호출하는 문제를 방지한다.
const defaultBaseUrl = `http://${window.location.hostname}:9090`;

const axiosInstance = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || defaultBaseUrl,
  timeout: 10000,
});

// ── 로그인 토큰(출입증) ──
// 로그인하면 서버가 토큰을 주고, AuthContext가 사용자 정보(mes_user)에 담아 보관한다.
// 모든 API는 이 인스턴스를 쓰므로 여기서 한 번만 붙이면 전 화면에 적용된다 — 새 API 파일도 axiosInstance만 import 해서 쓰면 된다
// (axios를 직접 import 해서 쓰면 이 인터셉터를 건너뛰어 401이 난다).
const USER_KEY = 'mes_user';

export function getAuthToken() {
  try {
    const raw = localStorage.getItem(USER_KEY) || sessionStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw)?.token ?? null) : null;
  } catch {
    return null;
  }
}

/**
 * 이미지 · 첨부파일 · 미리보기(iframe)처럼 브라우저가 직접 불러오는 주소에는 헤더를 못 싣는다.
 * 그런 주소 끝에 ?access_token=토큰 을 붙여 준다(서버는 GET에 한해 받는다).
 */
export function withAuthToken(url) {
  const token = getAuthToken();
  if (!token) return url;
  return `${url}${url.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(token)}`;
}

// 보내기 직전: 토큰을 Authorization 헤더로 붙인다(params · 바디는 그대로 둔다).
axiosInstance.interceptors.request.use((config) => {
  const token = getAuthToken();
  if (token && !config.headers?.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// 받은 직후: 401(출입증 없음 · 만료 · 폐기)이면 저장된 로그인 정보를 지우고 보안 오류 화면(/error/401)으로 보낸다(거기서 로그인 화면으로).
// 로그인 · 로그아웃 요청 자체의 실패는 여기서 다루지 않는다.
let redirectingToLogin = false;
axiosInstance.interceptors.response.use(
  (res) => res,
  (err) => {
    const status = err.response?.status;
    const url = err.config?.url ?? '';
    if (status === 401 && !url.endsWith('/api/base/login') && !url.endsWith('/api/base/logout') && !redirectingToLogin) {
      try {
        localStorage.removeItem(USER_KEY);
        sessionStorage.removeItem(USER_KEY);
      } catch {
        // ignore
      }
      const here = window.location.pathname;
      if (here !== '/login' && !here.startsWith('/error/')) {
        redirectingToLogin = true;
        const errorId = err.response?.data?.data?.errorId; // 서버가 기록한 접수번호
        window.location.replace(`/error/401${errorId ? `?id=${errorId}` : ''}`);
      }
    }
    return Promise.reject(err);
  },
);

export default axiosInstance;
