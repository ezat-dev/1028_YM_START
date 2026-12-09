import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../context/PermissionContext';
import { IconLogout } from '@tabler/icons-react';
import logo from '../../assets/logo.svg';
import { MOBILE_TABS } from '../../utils/mobile';
import PermissionGate from '../../components/PermissionGate';
import './mobile.css';

/*
 * 모바일(웹) 모니터링 틀 — 사이드바 없이 [위: 제목 · 로그아웃] [가운데: 화면] [아래: 탭 5개].
 * 탭마다 짝인 PC 메뉴(utils/mobile.js MOBILE_TABS)의 조회 권한으로 막는다.
 */
export default function MobileLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { byPath, loading } = usePermissions();
  const tab = [...MOBILE_TABS].sort((a, b) => b.path.length - a.path.length).find((t) => pathname === t.path || pathname.startsWith(`${t.path}/`)) ?? MOBILE_TABS[0];
  const tabs = MOBILE_TABS.filter((t) => !t.hidden && (loading || byPath.get(t.menu)?.canRead));

  const onLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="mo-app">
      <header className="mo-top">
        {/* 왼쪽 위 = 회사 로고(PC 사이드바와 같은 것). 화면 이름은 화면 읽기용으로만 남긴다 */}
        <NavLink to="/m" className="mo-brand" aria-label="YOUNG MOBILITY 요약으로">
          <img className="mo-brand-logo" src={logo} alt="" />
        </NavLink>
        <h1 className="mo-sr">{tab.label}</h1>
        <span className="mo-top-user">{user?.userName ?? user?.name ?? ''}</span>
        <button type="button" className="mo-top-btn mo-top-icon" onClick={onLogout} aria-label="로그아웃" title="로그아웃"><IconLogout size={15} stroke={1.8} aria-hidden="true" /></button>
      </header>
      <main className="mo-main">
        <PermissionGate menuPath={tab.menu}>
          <Outlet />
        </PermissionGate>
      </main>
      <nav className="mo-tabs" aria-label="모니터링 메뉴">
        {tabs.map((t) => (
          <NavLink key={t.path} to={t.path} end={t.path === '/m'} className={({ isActive }) => (isActive ? 'is-on' : undefined)}>
            {t.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
