// 호기별 소입로 · 소려로 존 수 — 모니터링 포인트 목록(261119_YM_모니터링포인트목록_PLC읽기_PLC별.xlsx)의
// 온도조절계(PV) 개수 기준. SCR · 히터 · 계기 통신 감시 신호와 대조해 맞췄다(3호기는 SCR 신호가 소입 4 · 소려 3뿐이라 도면 확인 필요).
// quench: 소입로(가열로) 존 수, temper: 소려로 존 수
export const FURNACE_ZONES = {
  MBF1: { quench: 3, temper: 3 },
  MBF2: { quench: 5, temper: 4 },
  MBF3: { quench: 5, temper: 4 },
  MBF4: { quench: 3, temper: 3 },
  MBF5: { quench: 4, temper: 4 },
  MBF6: { quench: 4, temper: 4 },
};

// 목록에 없는 호기는 패턴 관리 칸 수(5존)로
export const zonesOf = (code) => FURNACE_ZONES[code] ?? { quench: 5, temper: 5 };
