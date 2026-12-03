// 연속열처리로 트래킹 슬롯 구성 — 벨트 위 트레이 자리(슬롯)를 장입부터 배출까지 순서대로 나눈 것.
// 현재: 구간(존)마다 제품 1개 → 14칸(전세척 · 장입 · 소입 5존 · 유조 · 유절 · 중간세척 · 소려 4존 · 방청 · 배출).
// 엑셀 기준 소려 5존인 호기는 없음, 소입 5존은 2 · 3호기. 전세척 칸은 통합모니터링 구간과 맞추려 넣었다 — PLC 트래킹 테이블이 전세척부터 세는지 현장 확인 필요
// 구간 묶음 이름(소입로 · 소려로 머리줄)은 화면이 이 목록에서 계산한다(STAGE_GROUPS)
// 구간 이름은 통합모니터링 설비 그림 아래 구간 이름과 같게(소입로 · 유조 · 유절 · 중간세척 · 소려로 · 방청 · 배출) — 화면마다 이름이 달라 헷갈리지 않게
// PLC 트래킹 테이블(시프트 레지스터)의 칸 수·구간 경계와 1:1로 맞춰야 한다. 현장 확인 후 slots 값만 고치면
// 화면의 구간 너비, 트레이 크기, 위치 계산이 모두 따라간다.

export const STAGES = [
  { key: 'fwash', kind: 'fwash', name: '전세척', slots: 1 },
  { key: 'load', kind: 'load', name: '장입', slots: 1 },
  ...[1, 2, 3, 4, 5].map((z) => ({ key: `q${z}`, kind: 'q', zone: z, name: `소입로 ${z}존`, slots: 1 })),
  { key: 'oil', kind: 'oil', name: '유조 · 유절', slots: 1 },
  { key: 'wash', kind: 'wash', name: '중간세척', slots: 1 },
  ...[1, 2, 3, 4].map((z) => ({ key: `t${z}`, kind: 't', zone: z, name: `소려로 ${z}존`, slots: 1 })),
  { key: 'out', kind: 'out', name: '방청 · 배출', slots: 1 },
];

export const SLOT_COUNT = STAGES.reduce((a, s) => a + s.slots, 0);

// 구간 묶음 — 이어진 같은 종류 칸을 한 묶음으로. from · to = 그리드 열 번호(1부터, to는 끝 다음)
const GROUP_NAME = { fwash: '전세척', load: '장입', q: '소입로', oil: '유조 · 유절', wash: '중간세척', t: '소려로', out: '방청 · 배출' };
export const STAGE_GROUPS = STAGES.reduce((acc, s, i) => {
  const last = acc[acc.length - 1];
  if (last && last.kind === s.kind) last.to = i + 2;
  else acc.push({ kind: s.kind, label: GROUP_NAME[s.kind] ?? s.name, from: i + 1, to: i + 2 });
  return acc;
}, []);

// 구간별 첫 슬롯·마지막 슬롯 번호(0부터)
let slotAcc = 0;
STAGES.forEach((s) => {
  s.firstSlot = slotAcc;
  slotAcc += s.slots;
  s.lastSlot = slotAcc - 1;
});

/** 슬롯 번호 → 구간 */
export function stageOfSlot(slot) {
  return STAGES.find((s) => slot <= s.lastSlot) ?? STAGES[STAGES.length - 1];
}

/** 슬롯 가운데의 가로 위치(레인 너비 대비 0~1). 배출 다음 칸(SLOT_COUNT)은 레인 밖 = 빠져나가는 중 */
export function slotCenter(slot) {
  return (slot + 0.5) / SLOT_COUNT;
}
