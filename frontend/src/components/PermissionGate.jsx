import { useLocation, Link } from 'react-router-dom';
import { usePermissions, menuPathOf } from '../context/PermissionContext';
import MENU_DATA from '../constants/menuData';

const MENU_NAME = new Map(MENU_DATA.flatMap((g) => g.menus.map((m) => [m.path, m.name])));

/**
 * 화면 진입 막기 — 조회 권한이 없는 메뉴 주소로 들어오면(주소를 직접 쳐도) 내용 대신 안내만 보여 준다.
 * menuPath를 주면 그 메뉴 기준(사이드바 밖 전체 화면용), 안 주면 지금 주소로 메뉴를 찾는다.
 */
export default function PermissionGate({ children, menuPath }) {
  const { pathname } = useLocation();
  const { loading, error, byPath } = usePermissions();
  const path = menuPath ?? menuPathOf(pathname);

  if (!path) return children; // 홈 등 메뉴가 아닌 화면
  if (loading) return null;   // 권한을 받기 전에는 아무것도 그리지 않는다(잠깐 보였다 사라지는 일 없게)
  if (byPath.get(path)?.canRead) return children;

  return (
    <div className="mes-page perm-denied" role="alert">
      <h2>{MENU_NAME.get(path) ?? '이 메뉴'}</h2>
      <p>{error ? '권한 정보를 불러오지 못했습니다. 새로고침해 보세요.' : '이 메뉴를 볼 권한이 없습니다.'}</p>
      <p className="perm-denied-sub">권한은 기준정보 &gt; 사용자권한에서 소속 그룹에 줍니다. 필요하면 관리자에게 요청하세요.</p>
      <Link to="/">처음 화면으로</Link>
      <style>{`
        .perm-denied { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 48px 40px; }
        .perm-denied h2 { margin: 0 0 6px; font-size: 18px; font-weight: 700; color: #1d2733; }
        .perm-denied p { margin: 0; font-size: 14px; color: #1d2733; }
        .perm-denied .perm-denied-sub { font-size: 13px; color: #7d8793; }
        .perm-denied a { margin-top: 12px; font-size: 13px; color: #4d5966; text-decoration: underline; text-underline-offset: 3px; }
      `}</style>
    </div>
  );
}
