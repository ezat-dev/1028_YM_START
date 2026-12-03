// 설비·상태 공통 색 — 설비관리 화면들(전력량, 설비가동률분석)이 같은 색을 쓰도록 한곳에 둔다.

// 설비 색 — 검정 · 남색 한 가족(2026-12-02, '알록달록하지 않게'). 진하기 3단계 × 실선/점선(EQUIP_DASH)으로 6대를 구분.
// 설비가동률분석과 같은 값. 값 · 이름은 항상 진한 글자로 옆에 같이 쓴다. 설비마다 고정, 순서 고정.
export const EQUIP_COLORS = {
  MBF1: '#0d1726',
  MBF2: '#2c4f80',
  MBF3: '#7891b3',
  MBF4: '#0d1726',
  MBF5: '#2c4f80',
  MBF6: '#7891b3',
};
// 선 모양 — MBF1~3 실선, MBF4~6 점선(Highcharts dashStyle)
export const EQUIP_DASH = {
  MBF1: 'Solid',
  MBF2: 'Solid',
  MBF3: 'Solid',
  MBF4: 'ShortDash',
  MBF5: 'ShortDash',
  MBF6: 'ShortDash',
};

// 설비 상태 색 — 가동/계획정지/고장정지/대기 (항상 글자 라벨과 함께 쓴다)
export const STATE_COLORS = {
  run: '#1f3b63',
  plan: '#6f88aa',
  fail: '#0d131c',
  wait: '#b9c6d6',
};

export const STATE_LABEL = { run: '가동', plan: '계획정지', fail: '고장정지', wait: '대기' };

// 설비가 아닌 보조 선(역률·평균·'지금' 표시 등)
export const LINE_BLUE = '#2c4f80';
