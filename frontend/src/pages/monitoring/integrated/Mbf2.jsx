import { Mbf3dView } from './Mbf1';

/*
 * 통합모니터링 > MBF2호기 — 1호기와 같은 그림(흰 점토 모형 · 유조/세정기 도장색 · 아래 제품 온도 경로 · 투입 kg)에
 * 2호기 구성(엑셀 신호 기준): 소입로 5존 · FAN 1, 소려로 4존 · FAN 4. 램프는 엑셀 MASTER 주소가 있는 것만(mbf1Layout3d LAYOUT_MBF2).
 */
export default function Mbf2(props) {
  return <Mbf3dView no={2} {...props} />;
}
