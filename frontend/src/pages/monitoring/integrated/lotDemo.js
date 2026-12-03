import { seededRandom } from '../../../mocks/furnaceMock';

/*
 * LOT 예시 데이터 — 통합모니터링 LOT 칸(LotPanel)과 모바일 요약이 같은 값을 보도록 한곳에서 만든다.
 * 패턴관리의 실제 패턴(제품 · 회사)으로 LOT를 만들고, 오늘 0시부터 평균 5분에 한 LOT씩 배출된 것으로 본다.
 * 실데이터가 생기면 이 파일만 실제 조회로 바꾼다.
 */
export const DONE_SHOW = 8;           // 최근 완료는 8건까지
export const IN_FURNACE = 9;           // 로 안에 있는 LOT 수(예시)
export const LOT_EVERY_MIN = 5;        // 평균 5분에 한 LOT 배출(예시)
export const TICK_MS = 30000;          // 화면에서는 30초마다 하나씩 배출된 것처럼
const pad = (n, l = 2) => String(n).padStart(l, '0');

export function lotNo(no, seq, d = new Date()) {
  return `${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${no}${pad(seq % 1000, 3)}`;
}

const STOP_AT_MIN = 8 * 60 + 30; // 정지 로는 오늘 08:30부터 점검(예시, 그 전이면 0시부터)

/**
 * 오늘 0시부터 지금까지의 LOT — 같은 날이면 새로고침 · 다시 계산해도 같은 순번 · 같은 완료 시각이 나오게
 * 완료 시각은 '0시 + 순번 × 배출 간격 ± 1분'(순번마다 고정)이라 시간이 지나도 밀리지 않는다.
 */
export function initLots(furnace, no, pattern) {
  const now = new Date();
  const day = now.toDateString();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const elapsedMin = (now.getTime() - midnight) / 60000;
  const idle = furnace.status === 'idle';
  const stopStart = idle ? Math.min(STOP_AT_MIN, elapsedMin) : null;
  const runEnd = idle ? stopStart : elapsedMin;
  // 호기마다 배출 간격을 조금씩 다르게(평균 5분의 0.85~1.15배) — 날짜와 무관하게 호기별로 고정
  const every = LOT_EVERY_MIN * (0.85 + 0.3 * seededRandom(`${furnace.code}-rate`)());
  const doneMin = (seq) => Math.min(runEnd, seq * every + (seededRandom(`${day}-${furnace.code}-${seq}`)() - 0.5) * 2);
  const processed = Math.max(0, Math.floor(runEnd / every));
  const base = { company: pattern.company, partNo: pattern.partNo, productName: pattern.productName, patternCode: pattern.patternCode };

  const done = [];
  for (let k = 0; k < Math.min(DONE_SHOW, processed); k += 1) {
    const seq = processed - k;
    done.push({ ...base, seq, lotNo: lotNo(no, seq), doneAt: new Date(midnight + doneMin(seq) * 60000) });
  }
  const inFurnace = idle ? [] : Array.from({ length: IN_FURNACE }, (_, k) => ({ ...base, seq: processed + 1 + k, lotNo: lotNo(no, processed + 1 + k) }));
  // stoppedAt: 정지 로가 멈춘 시각(예시)
  return { processed, done, inFurnace, stoppedAt: idle ? new Date(midnight + stopStart * 60000) : null };
}
