import { Mbf3dView } from './Mbf1';

/*
 * 통합모니터링 > MBF3호기 — 1호기와 같은 그림(흰 점토 모형 · 유조/세정기 도장색 · 아래 제품 온도 경로 · 투입 kg)에
 * 3호기 구성: 소입로 5존 · FAN 2, 소려로 4존 · FAN 4(출구 설비 없음). 램프는 신호 목록이 없어 1호기와 같은 설비 램프(PLC 주소 미지정, LAYOUT_MBF3).
 */
export default function Mbf3(props) {
  return <Mbf3dView no={3} {...props} />;
}
