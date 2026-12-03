import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';
import { getAuthMenuItems } from '../api/base/authApi';
import MENU_DATA from '../constants/menuData';

/*
 * 로그인 사용자의 메뉴 권한(소속 권한 그룹 기준)을 한 번 불러와 앱 전체가 같이 쓴다.
 *  - 사이드바: 조회 권한이 없는 메뉴는 숨긴다
 *  - 화면 진입: 조회 권한이 없는 메뉴 주소로 들어오면 내용 대신 '권한 없음'
 *  - usePermission(menuPath): 화면 안의 등록 · 수정 · 삭제 버튼
 * 권한을 바꾸면(사용자권한 화면 저장 · 구성원 변경) reload()로 다시 불러온다.
 */
const ALL_DENIED = { canCreate: false, canRead: false, canUpdate: false, canDelete: false };
const MENU_PATHS = MENU_DATA.flatMap((g) => g.menus.map((m) => m.path));
export const isActivePath = (pathname, path) => pathname === path || pathname.startsWith(`${path}/`);

/** 주소에 해당하는 메뉴 경로(가장 길게 맞는 것). 메뉴가 아닌 주소(홈 등)는 null */
export function menuPathOf(pathname) {
  let best = null;
  MENU_PATHS.forEach((p) => {
    if (isActivePath(pathname, p) && (!best || p.length > best.length)) best = p;
  });
  return best;
}

const PermissionContext = createContext({ loading: true, error: false, byPath: new Map(), reload: () => {} });

export function PermissionProvider({ children }) {
  const { user } = useAuth();
  const [state, setState] = useState({ loading: true, error: false, byPath: new Map() });

  const load = useCallback(() => {
    if (!user?.userId) {
      setState({ loading: false, error: false, byPath: new Map() });
      return Promise.resolve();
    }
    return getAuthMenuItems(user.userId)
      .then((res) => {
        const byPath = new Map((res.data ?? []).map((it) => [it.menuPath, {
          canCreate: !!it.canCreate, canRead: !!it.canRead, canUpdate: !!it.canUpdate, canDelete: !!it.canDelete,
        }]));
        setState({ loading: false, error: false, byPath });
      })
      .catch(() => setState({ loading: false, error: true, byPath: new Map() }));
  }, [user?.userId]);

  useEffect(() => {
    setState((s) => ({ ...s, loading: true }));
    load();
  }, [load]);

  const value = useMemo(() => ({ ...state, reload: load }), [state, load]);
  return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
}

export function usePermissions() {
  return useContext(PermissionContext);
}

/** 한 메뉴의 CRUD 권한 — 불러오기 전(loading)에는 전부 false */
export function useMenuPermission(menuPath) {
  const { loading, byPath } = usePermissions();
  const p = byPath.get(menuPath) ?? ALL_DENIED;
  return { ...p, loading };
}
