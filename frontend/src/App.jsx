import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import menuRoutes from './router/routes';
import MainLayout from './layouts/MainLayout';
import LoginPage from './pages/LoginPage';
import RequireAuth from './components/RequireAuth';
import { AuthProvider } from './context/AuthContext';
import { PermissionProvider } from './context/PermissionContext';
import PermissionGate from './components/PermissionGate';
import CapabilityMonitor from './pages/quality/CapabilityMonitor';
import MobileLayout from './pages/mobile/MobileLayout';
import MobileHome from './pages/mobile/MobileHome';
import MobileEquip from './pages/mobile/MobileEquip';
import MobileCheck from './pages/mobile/MobileCheck';
import MobileAlarm from './pages/mobile/MobileAlarm';
import MobileRank from './pages/mobile/MobileRank';
import MobileTrend from './pages/mobile/MobileTrend';
import MobilePower from './pages/mobile/MobilePower';

function renderMenuRoutes(routeList) {
  return routeList.map((route) => {
    const Element = route.element;
    return (
      <Route
        key={route.path ?? 'index'}
        index={route.index}
        path={route.path}
        element={<Element />}
      />
    );
  });
}

// 대형 모니터링 전체 화면 — 사이드바 밖이라 처음 여는 화면의 메뉴 조회 권한으로 막는다
//  /monitor/cpk · /monitor/ppk → 품질 CPK · PPK 메뉴, /monitor/show?page=/monitoring/… → 그 모니터링 메뉴
function MonitorGate() {
  const seg = window.location.pathname.split('/')[2];
  const page = new URLSearchParams(window.location.search).get('page');
  const menuPath = seg === 'cpk' || seg === 'ppk' ? `/quality/${seg}` : (page?.startsWith('/monitoring/') ? page : '/quality/cpk');
  return (
    <PermissionGate menuPath={menuPath}>
      <CapabilityMonitor />
    </PermissionGate>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <PermissionProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          {/* CPK·PPK 대형 모니터링 — 사이드바 없는 전체 화면 */}
          <Route
            path="/monitor/:kind"
            element={
              <RequireAuth>
                <MonitorGate />
              </RequireAuth>
            }
          />
          {/* 모바일(웹) 모니터링 — 사이드바 없는 폰 화면. 폰으로 들어오면 MainLayout이 이리로 보낸다 */}
          <Route
            path="/m"
            element={
              <RequireAuth>
                <MobileLayout />
              </RequireAuth>
            }
          >
            <Route index element={<MobileHome />} />
            <Route path="equip" element={<MobileEquip />} />
            <Route path="equip/check" element={<MobileCheck />} />
            <Route path="alarm" element={<MobileAlarm />} />
            <Route path="alarm/rank" element={<MobileRank />} />
            <Route path="rank" element={<Navigate to="/m/alarm/rank" replace />} />
            <Route path="power" element={<MobilePower />} />
            <Route path="trend" element={<MobileTrend />} />
          </Route>
          <Route
            path="/"
            element={
              <RequireAuth>
                <MainLayout />
              </RequireAuth>
            }
          >
            {renderMenuRoutes(menuRoutes)}
          </Route>
        </Routes>
      </BrowserRouter>
      </PermissionProvider>
    </AuthProvider>
  );
}
