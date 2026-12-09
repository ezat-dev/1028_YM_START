import { useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { isMobileDevice, mobilePathFor, wantsDesktop } from '../utils/mobile';
import { IconMenu2 } from '@tabler/icons-react';
import logo from '../assets/logo.svg';
import Sidebar from '../components/Sidebar';
import PermissionGate from '../components/PermissionGate';
import { vh } from '../utils/uiScale';
import { SidebarProvider, useSidebar } from '../context/SidebarContext';

export default function MainLayout() {
  // 폰으로 들어오면 모니터링 · 첫 화면은 모바일 화면(/m)으로 — 'PC 화면'을 누른 창은 그대로 둔다
  const { pathname, search } = useLocation();
  const mobileTo = isMobileDevice() && !wantsDesktop() ? mobilePathFor(pathname) : null;
  if (mobileTo) {
    const equip = new URLSearchParams(search).get('equip');
    return <Navigate to={equip && mobileTo === '/m/equip' ? `${mobileTo}?equip=${equip}` : mobileTo} replace />;
  }
  return (
    <SidebarProvider>
      <LayoutShell />
    </SidebarProvider>
  );
}

// useSidebar()는 Provider 안쪽에서만 쓸 수 있어 레이아웃 본문을 따로 뺐다
function LayoutShell() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { hidden } = useSidebar(); // 전체화면 모드 — 사이드바·모바일 헤더를 그리지 않음

  return (
    <>
      <div style={{ display: 'flex', height: vh(100), overflow: 'hidden', background: '#f5f6f8' }}>
        {!hidden && <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />}

        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {!hidden && <div className="mes-mobile-header">
            <button
              className="mes-mobile-header-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="메뉴 열기"
            >
              <IconMenu2 size={20} />
            </button>
            <img className="mes-mobile-header-logo" src={logo} alt="YOUNG MOBILITY" />
          </div>}

          <div style={{ flex: 1, overflow: 'auto', background: '#f5f6f8' }}>
            <PermissionGate>
              <Outlet />
            </PermissionGate>
          </div>
        </div>

      <style>{`
        .mes-mobile-header {
          display: none;
        }
        @media (max-width: 768px) {
          .mes-mobile-header {
            display: flex;
            align-items: center;
            gap: 12px;
            height: 52px;
            flex-shrink: 0;
            padding: 0 14px;
            background: #fff;
            border-bottom: 1px solid var(--sb-border);
            color: var(--mes-text);
          }
          .mes-mobile-header-btn {
            border: none;
            background: transparent;
            color: var(--mes-text-sub);
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 4px;
            cursor: pointer;
          }
          .mes-mobile-header-logo {
            display: block;
            height: 26px;
            width: auto;
          }
        }
      `}</style>
      </div>
    </>
  );
}
