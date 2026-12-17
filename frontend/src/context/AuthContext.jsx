import { createContext, useContext, useState } from 'react';
import axiosInstance, { getAuthToken } from '../api/axiosInstance';

const STORAGE_KEY = 'mes_user';
const AuthContext = createContext(null);

function readStoredUser() {
  // 두 저장소를 모두 보고 토큰이 있는 쪽을 쓴다. 토큰이 없는 옛 로그인 정보(서버가 모든 API에 토큰을 요구하기 전 것)는
  // 쓸 수 없으니 지우고, 없으면 로그인 화면으로 보낸다. (한쪽의 옛 정보가 다른 쪽의 정상 로그인을 가리지 않게)
  for (const store of [localStorage, sessionStorage]) {
    try {
      const raw = store.getItem(STORAGE_KEY);
      if (!raw) continue;
      const u = JSON.parse(raw);
      if (u?.token) return u;
      store.removeItem(STORAGE_KEY);
    } catch {
      // 저장소 접근 불가 · 깨진 값은 건너뜀
    }
  }
  return null;
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser);

  /**
   * @param userData 로그인 API 응답의 사용자 정보
   * @param remember true면 브라우저를 닫아도 유지(localStorage), false면 탭 종료 시 로그아웃(sessionStorage)
   */
  const login = (userData, remember = true) => {
    setUser(userData);
    try {
      const store = remember ? localStorage : sessionStorage;
      store.setItem(STORAGE_KEY, JSON.stringify(userData));
    } catch {
      // localStorage/sessionStorage 사용 불가 환경이어도 로그인 자체는 동작하도록 무시
    }
  };

  const logout = () => {
    // 서버에서도 토큰을 폐기한다(실패해도 로그아웃은 진행). 보관 정보를 지우기 전에 토큰을 직접 실어 보낸다.
    const token = getAuthToken();
    if (token) {
      axiosInstance.post('/api/base/logout', null, { headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    }
    setUser(null);
    try {
      localStorage.removeItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  return (
    <AuthContext.Provider value={{ user, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth는 AuthProvider 내부에서만 사용할 수 있습니다.');
  }
  return ctx;
}
