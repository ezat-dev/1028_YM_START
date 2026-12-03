import { useMenuPermission } from '../context/PermissionContext';

// 로그인 사용자의 menuPath별 CRUD 권한(소속 권한 그룹 기준).
// 앱 전체가 PermissionContext에서 한 번 불러온 값을 같이 쓴다. 불러오기 전(loading:true)에는
// 전부 false로 두어, 응답이 오기 전 잠깐이라도 편집이 가능해 보이는 순간이 없게 한다.
export function usePermission(menuPath) {
  return useMenuPermission(menuPath);
}
