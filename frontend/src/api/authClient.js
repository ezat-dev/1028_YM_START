import axiosInstance from './axiosInstance';

// 로그인 화면 전용 API (사용자권한 메뉴의 base/auth와는 별개)
export function login(loginId, password) {
  return axiosInstance.post('/api/base/login', { loginId, password }).then((res) => res.data);
}

// 로그인 화면 > 요청 · 문의 — 로그인 전에도 보낼 수 있다(base_inquiry에 저장)
export function sendInquiry({ pageName, content, loginId }) {
  return axiosInstance.post('/api/base/inquiry', { pageName, content, loginId }).then((res) => res.data);
}
