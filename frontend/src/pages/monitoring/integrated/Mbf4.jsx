import { Mbf3dView } from './Mbf1';

/*
 * 통합모니터링 > MBF4호기 — 1호기와 같은 그림(흰 점토 모형 · 유조/세정기 도장색 · 아래 제품 온도 경로 · 투입 kg)에
 * 4호기 구성(엑셀 기준): 소입로 3존 · RC FAN 2, 소려로 3존 · RC FAN 3, 출구 냉각 FAN · 슈트 진동기. 램프는 1호기와 같은 설비 램프(PLC 주소 미지정, LAYOUT_MBF4).
 */
export default function Mbf4(props) {
  return <Mbf3dView no={4} {...props} />;
}
