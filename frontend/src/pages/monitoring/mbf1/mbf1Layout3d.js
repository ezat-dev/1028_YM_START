import { LAMPS as PANEL_LAMPS, SAMPLE_STATE as PANEL_SAMPLE } from './mbf1Layout';
import { BELT_Y, EQ as EQ3, ZONE_DX, makeChutes, makeEQ, makePits, makeWarp, sx } from '../mbf3/layout3d';
import { makeFlow } from '../mbf3/flow';
import { FURNACE_ZONES } from '../../../constants/furnaceZones';
import { ZONE_SIGNALS } from './zoneSignals';

/*
 * 1 · 2호기 3D 배치 — 그림 틀(설비 자리 · 라인)은 MBF3 3D와 같고, 호기마다 다른 것(존 수 · FAN 수 · 램프 · 온도 채널)만 여기서 정한다.
 * 기준: 모니터링 포인트 목록(261119_YM_모니터링포인트목록_PLC읽기_PLC별.xlsx) 호기별 주제어 · 수집 · 공급기 시트
 *  - 1호기: 소입로 3존 · RC FAN 2 / 소려로 3존 · RC FAN 3 / 출구 냉각 FAN · 슈트 진동기
 *  - 2호기: 소입로 5존 · FAN 1 / 소려로 4존 · FAN 4 (출구 설비 신호 없음)
 *  - 3호기: 소입로 5존 · FAN 2 / 소려로 4존 · FAN 4 (출구 설비 없음)
 *  - 4호기: 1호기와 같은 구성 · 5 · 6호기: 소입 4존 · FAN 2 / 소려 4존 · FAN 4 / 소려 냉각 FAN 2
 *  - 3~6호기는 신호 목록이 없어 1호기와 같은 설비 램프(PLC 주소 미지정)
 * 그림은 1~6호기 모두 1호기 방식(유조는 소입로 출구 아래 — oilUnder)
 * 램프는 현장 패널 배치(mbf1Layout) 자리를 쓰되 엑셀에 MASTER 주소가 있는 것만 그린다.
 * tag = 엑셀 MASTER 주소(PlcApiServer가 읽는 주소), src = 위치(시트 · 원본 주소 · 엑셀 No).
 * 승강기(L01)는 리프트 동작 램프 — 상승 MC 1 → 연초록, 하강 MC 1 → 연빨강, 둘 다 0 → 기본.
 */

/** 리프트 램프 상태 — 상승 MC · 하강 MC 비트로 'up' | 'down' | 'stop' */
export const liftState = (up, down) => (up ? 'up' : down ? 'down' : 'stop');

/* ── 호기별 정의 ── */
const A1 = '1호기 소입로 주제어 (A)';
const F1 = '1호기 공급기 HT-001';
const A2 = '2호기 소입로 주제어';
const F2 = '2호기 공급기 HT-002';
const A3 = '3호기 소입로 주제어';
const F3 = '3호기 공급기 HT-003';
const A4 = '4호기 소입로 주제어 (A)';
const F4 = '4호기 공급기 HT-004';
const D5 = '5호기 대한히팅 알람·온도';
const F5 = '5호기 공급기 HT-005';
const F6 = '6호기 공급기 HT-006';

// excel: 램프 id → [MASTER 주소, 신호명, 시트, 원본 주소, 엑셀 No]
const SPEC = {
  MBF1: {
    quenchFans: [['L09', 480], ['L10', 600]], // 패널 X(존 수에 맞춰 옮김)
    temperFans: ['L27', 'L28', 'L29'],
    exit: { fans: 1, vib: true }, // 출구 냉각 FAN 1 · 슈트 진동기
    oilUnder: true, // 유조 — 소입로 출구 아래(오른쪽 끝 두 다리 사이부터), 제품은 마지막 존 노상 구멍 → 낙하 통로 → 기름
    lift: {
      up: ['D11400.3', '리프트 상승 MC', F1, 'P00044', 4],
      down: ['D11400.4', '리프트 하강 MC', F1, 'P00045', 5],
    },
    excel: {
      L06: ['D11233.5', '전세정 컨베어 운전', A1, 'P00105', 42],
      L07: ['D11233.6', '전세정 펌프 운전', A1, 'P00106', 43],
      L39: ['D11235.8', '전세정 히터 운전', A1, 'P00128', 33],
      L09: ['D11233.9', '소입로 1번 FAN 운전', A1, 'P00109', 46],
      L10: ['D11233.A', '소입로 2번 FAN 운전', A1, 'P0010A', 47],
      L13: ['D11233.8', '소입로 컨베어 운전', A1, 'P00108', 45],
      L14: ['D11237.7', '유조 교반기 운전', A1, 'P00147', 51],
      L15: ['D11237.4', '유조 커튼 펌프 운전', A1, 'P00144', 48],
      L16: ['D11237.6', '유조 Z 펌프 운전', A1, 'P00146', 50],
      L18: ['D11237.5', '유조 냉각 펌프 운전', A1, 'P00145', 49],
      L40: ['D11241.0', '유조 히터 운전', A1, 'P00180', 37],
      L17: ['D11241.5', '오일 라인 펌프 운전', A1, 'P00185', 62],
      L19: ['D11237.8', '유조 컨베어 운전', A1, 'P00148', 52],
      L24: ['D11237.9', '후세척 컨베어 운전', A1, 'P00149', 53],
      L26: ['D11237.A', '후세척 펌프 운전', A1, 'P0014A', 54],
      L27: ['D11237.D', '소려로 1번 FAN 운전', A1, 'P0014D', 57],
      L28: ['D11237.E', '소려로 2번 FAN 운전', A1, 'P0014E', 58],
      L29: ['D11237.F', '소려로 3번 FAN 운전', A1, 'P0014F', 59],
      L32: ['D11237.C', '소려로 컨베어 운전', A1, 'P0014C', 56],
      L37: ['D11238.0', '출구 냉각 FAN 운전', A1, 'P00150', 60],
      L38: ['D11238.1', '출구 슈트 진동기 운전', A1, 'P00151', 61],
    },
    // 가열로 관리 범위는 현장 게시판 값(1존 730~900 · 2존 830~890 · 3존 870~890)
    quenchRanges: [[730, 900], [830, 890], [870, 890]],
    aux: [['fwash', '전세척', 60], ['oil', '유조', 80], ['mwash', '후세척', 60]],
  },
  MBF2: {
    quenchFans: [['L09', 540]],
    temperFans: ['L27', 'L28', 'L29', 'L30'],
    exit: null, // 출구 설비 신호 없음
    oilUnder: true,
    lift: {
      up: ['D12400.2', '리프트 상승 MC', F2, 'P0004C', 3],
      down: ['D12400.3', '리프트 하강 MC', F2, 'P00041', 4],
    },
    excel: {
      L02: ['D12220.0', '공급기(유압 펌프) 자동 운전', A2, 'P00100', 1],
      L03: ['D12220.F', '공급 진동기 운전', A2, 'P0010F', 14],
      L06: ['D12220.1', '전세척 컨베어 운전', A2, 'P00101', 2],
      L09: ['D12220.A', '소입로 FAN 운전', A2, 'P0010A', 9],
      L13: ['D12220.2', '소입로 메쉬 롤러 운전', A2, 'P00102', 3],
      L14: ['D12220.9', '유조 교반기 운전', A2, 'P00109', 8],
      L19: ['D12220.3', '유조 컨베어 운전', A2, 'P00103', 4],
      L20: ['D12220.4', '유절 컨베어 운전', A2, 'P00104', 5],
      L24: ['D12220.5', '후세척 컨베어 운전', A2, 'P00105', 6],
      L27: ['D12220.B', '소려로 FAN1 운전', A2, 'P0010B', 10],
      L28: ['D12220.C', '소려로 FAN2 운전', A2, 'P0010C', 11],
      L29: ['D12220.D', '소려로 FAN3 운전', A2, 'P0010D', 12],
      L30: ['D12220.E', '소려로 FAN4 운전', A2, 'P0010E', 13],
      L32: ['D12220.6', '소려로 메쉬 롤러 운전', A2, 'P00106', 7],
    },
    // 2호기 가열로 관리 범위는 아직 없어 1호기 게시판 값을 예시로(3존부터는 같은 범위)
    quenchRanges: [[730, 900], [830, 890], [870, 890], [870, 890], [870, 890]],
    aux: [['fwash', '전세척', 60], ['oil', '유조', 80], ['mwash', '중간세척', 60]],
  },
  // 3 · 4 · 5호기 — 최신 엑셀(261119) 운전 신호로 램프 연결(2026-11-24 대조표 확인). 엑셀에 신호가 없는 램프는 그리지 않는다.
  // 리프트 = 공급기 「공급 실린더 상승 중 / 하강 중」(3 · 5 · 6호기) · 「엘리베이터 상승 / 하강 MC」(4호기).
  // 5호기 대한히팅은 컨베이어 운전 = 구동부 정회전. 묶음 램프(groups): 유조 펌프 LPO · 소려 버너 LBN · 냉각 FAN L37
  MBF3: { // 소입 5존 · FAN 2 / 소려 4존 · FAN 4 / 출구 설비 없음 (3호기 소입로 주제어)
    oilUnder: true,
    quenchFans: [['L09', 480], ['L10', 600]],
    temperFans: ['L27', 'L28', 'L29', 'L30'],
    exit: null,
    lift: {
      up: ['D13400.3', '공급 실린더 상승 중', F3, 'P00024', 4],
      down: ['D13400.4', '공급 실린더 하강 중', F3, 'P00023', 5],
    },
    excel: {
      L02: ['D13302.1', '자동 공급기 유압펌프 운전', A3, 'P00021', 1],
      L06: ['D13302.2', '전세정 컨베어 운전', A3, 'P00022', 2],
      L13: ['D13302.3', '소입로 컨베어 운전', A3, 'P00023', 3],
      L19: ['D13302.4', '유조 컨베어 운전', A3, 'P00024', 4],
      L20: ['D13302.5', '유절 컨베어 운전', A3, 'P00025', 5],
      L24: ['D13302.6', '중간 세정기 컨베어 운전', A3, 'P00026', 6],
      L32: ['D13302.7', '소려로 컨베어 운전', A3, 'P00027', 7],
      L14: ['D13302.8', '유조 교반기(아지테이터) 운전', A3, 'P00028', 8],
      L34: ['D13302.9', '방청조 컨베어 운전', A3, 'P00029', 9],
      L09: ['D13302.A', '소입로 FAN1 운전', A3, 'P0002A', 10],
      L10: ['D13302.B', '소입로 FAN2 운전', A3, 'P0002B', 11],
      L27: ['D13302.C', '소려로 FAN1 운전', A3, 'P0002C', 12],
      L28: ['D13302.D', '소려로 FAN2 운전', A3, 'P0002D', 13],
      L29: ['D13302.E', '소려로 FAN3 운전', A3, 'P0002E', 14],
      L30: ['D13302.F', '소려로 FAN4 운전', A3, 'P0002F', 15],
      B3_1: ['D13312.0', '소려로 버너 #1 운전', A3, 'P00160', 43],
      B3_2: ['D13312.1', '소려로 버너 #2 운전', A3, 'P00161', 44],
      B3_3: ['D13312.2', '소려로 버너 #3 운전', A3, 'P00162', 45],
      B3_4: ['D13312.3', '소려로 버너 #4 운전', A3, 'P00163', 46],
      B3_5: ['D13312.4', '소려로 버너 #5 운전', A3, 'P00164', 47],
      B3_6: ['D13312.5', '소려로 버너 #6 운전', A3, 'P00165', 48],
      L18: ['D13312.7', '유조 열교환기 펌프 운전', A3, 'P00167', 49],
    },
    groups: {
      LPO: [['L18', '열교환기 펌프']],
      LBN: [1, 2, 3, 4, 5, 6].map((n) => [`B3_${n}`, `버너 #${n}`]),
    },
    aux: [['fwash', '전세척', 60], ['oil', '유조', 80], ['mwash', '중간세척', 60]],
  },
  MBF4: { // 소입 3존 · RC FAN 2 / 소려 3존 · RC FAN 3 / 출구 냉각 FAN · 슈트 진동기 (4호기 주제어 A)
    oilUnder: true,
    quenchFans: [['L09', 480], ['L10', 600]],
    temperFans: ['L27', 'L28', 'L29'],
    exit: { fans: 1, vib: true },
    lift: {
      up: ['D14400.3', '엘리베이터 상승 MC', F4, 'P00022', 4],
      down: ['D14400.4', '엘리베이터 하강 MC', F4, 'P00023', 5],
    },
    excel: {
      L39: ['D14202.8', '전세정 히터 운전', A4, 'P00128', 1],
      L40: ['D14208.0', '유조 히터 운전', A4, 'P00180', 5],
      L06: ['D14200.5', '전세정 컨베어 운전', A4, 'P00105', 10],
      L07: ['D14200.6', '전세정 펌프 운전', A4, 'P00106', 11],
      L13: ['D14200.8', '소입로 컨베어 운전', A4, 'P00108', 13],
      L09: ['D14200.9', '소입로 1번 FAN 운전', A4, 'P00109', 14],
      L10: ['D14200.A', '소입로 2번 FAN 운전', A4, 'P0010A', 15],
      L15: ['D14204.4', '유조 커튼 펌프 운전', A4, 'P00144', 16],
      L18: ['D14204.5', '유조 냉각 펌프 운전', A4, 'P00145', 17],
      L16: ['D14204.6', '유조 Z 펌프 운전', A4, 'P00146', 18],
      L14: ['D14204.7', '유조 교반기 운전', A4, 'P00147', 19],
      L19: ['D14204.8', '유조 컨베어 운전', A4, 'P00148', 20],
      L24: ['D14204.9', '후세척 컨베어 운전', A4, 'P00149', 21],
      L32: ['D14204.C', '소려로 컨베어 운전', A4, 'P0014C', 24],
      L27: ['D14204.D', '소려로 1번 FAN 운전', A4, 'P0014D', 25],
      L28: ['D14204.E', '소려로 2번 FAN 운전', A4, 'P0014E', 26],
      L29: ['D14204.F', '소려로 3번 FAN 운전', A4, 'P0014F', 27],
      L37: ['D14205.0', '출구 냉각 FAN 운전', A4, 'P00150', 28],
      L38: ['D14205.1', '출구 슈트 진동기 운전', A4, 'P00151', 29],
    },
  },
  MBF5: { // 소입 4존 · R/C FAN 2 / 소려 4존 · R/C FAN 4 / 소려 냉각 FAN 2 (5호기 대한히팅)
    oilUnder: true,
    quenchFans: [['L09', 480], ['L10', 600]],
    temperFans: ['L27', 'L28', 'L29', 'L30'],
    exit: { fans: 2, vib: false },
    lift: {
      up: ['D15400.3', '공급 실린더 상승 중', F5, 'P00024', 4],
      down: ['D15400.4', '공급 실린더 하강 중', F5, 'P00023', 5],
    },
    excel: {
      L07: ['D15271.6', '전세척 분사 펌프 운전', D5, 'P00166', 8],
      L13: ['D15271.8', '소입로 구동부 정회전', D5, 'P00168', 10],
      L09: ['D15271.A', '소입로 #1 R/C FAN 운전', D5, 'P0016A', 12],
      L10: ['D15271.B', '소입로 #2 R/C FAN 운전', D5, 'P0016B', 13],
      L39: ['D15271.C', '전세척 히터 ON', D5, 'P0016C', 14],
      L40: ['D15275.0', '유조 히터 ON', D5, 'P00280', 33],
      L14: ['D15275.6', '유조 교반기 운전', D5, 'P00286', 39],
      L18: ['D15275.9', '유조 열교환기 펌프 운전', D5, 'P00289', 42],
      P5_SPRAY: ['D15275.A', '유조 오일분사 펌프 운전', D5, 'P0028A', 43],
      L32: ['D15276.0', '소려 구동부 정회전', D5, 'P00290', 48],
      L27: ['D15276.2', '소려 #1 R/C FAN 운전', D5, 'P00292', 50],
      L28: ['D15276.3', '소려 #2 R/C FAN 운전', D5, 'P00293', 51],
      L29: ['D15276.4', '소려 #3 R/C FAN 운전', D5, 'P00294', 52],
      L30: ['D15276.5', '소려 #4 R/C FAN 운전', D5, 'P00295', 53],
      L37: ['D15276.6', '소려 #1 냉각 FAN 운전', D5, 'P00296', 54],
      C5_2: ['D15276.7', '소려 #2 냉각 FAN 운전', D5, 'P00297', 55],
      P5_LEVEL: ['D15276.9', '유조 레벨 펌프 운전', D5, 'P00299', 57],
      L15: ['D15276.B', '유조 오일커텐 펌프 운전', D5, 'P0029B', 59],
    },
    groups: {
      LPO: [['L15', '오일커텐 펌프'], ['L18', '열교환기 펌프'], ['P5_SPRAY', '오일분사 펌프'], ['P5_LEVEL', '레벨 펌프']],
      L37: [['L37', '냉각 FAN #1'], ['C5_2', '냉각 FAN #2']],
    },
  },
  MBF6: { // 5호기와 같은 구성 (6호기 주제어 A) — 주제어 MASTER 주소 배정 전이라 램프는 1호기와 같은 설비(미지정), 리프트만 연결
    lamps: 'like1',
    oilUnder: true,
    quenchFans: [['L09', 480], ['L10', 600]],
    temperFans: ['L27', 'L28', 'L29', 'L30'],
    exit: { fans: 2, vib: false },
    lift: {
      up: ['D16400.3', '공급 실린더 상승 중', F6, 'P00024', 4],
      down: ['D16400.4', '공급 실린더 하강 중', F6, 'P00023', 5],
    },
  },
};

// 가열로 관리 범위 — 호기 자료가 없으면 1호기 게시판 값을 예시로(3존부터 같은 범위)
const defaultRanges = (n) => [[730, 900], [830, 890]].concat(Array.from({ length: Math.max(0, n - 2) }, () => [870, 890])).slice(0, n);
const DEFAULT_AUX = [['fwash', '전세척', 60], ['oil', '유조', 80], ['mwash', '후세척', 60]];

/* ── 램프 자리 — MBF3(layout3d)와 같은 규칙: 위 줄은 설비 위, 아래 줄은 설비 앞 바닥, 이웃과 간격을 벌림 ── */
const TOP_Y = { skip: 5.5, feeder: 4.5, fwash: 3.7, quench: 5.9, oil: 4.4, sep: 4.6, mwash: 3.7, temper: 5.9, rust: 3.7 };
function basePos(l, warp, zoneDx = ZONE_DX) {
  // x3(그린 설비 자리로 정한 램프 — FAN · 출구 설비)는 이미 그 자리라 구간 이동(zoneDx)을 더하지 않는다
  const x = l.x3 ?? warp(sx(l.x)) + (zoneDx[l.zone] ?? 0);
  // dy: 아래 줄 램프만 바닥보다 조금 내려 놓을 때(출구 슈트 진동기)
  return l.row === 'top' ? [x, TOP_Y[l.zone] ?? 4.5, -0.2] : [x, 0.05 + (l.dy ?? 0), 2.7];
}
const LAMP_GAP = 2.4;
const LAMP_SHIFT = 1.3;
const LAMP_DY = 1.4;
function spreadLamps(lamps, warp, zoneDx) {
  const out = new Map();
  ['top', 'bottom'].forEach((row) => {
    const items = lamps.filter((l) => l.row === row)
        .map((l) => { const p = basePos(l, warp, zoneDx); return { id: l.id, p, x0: p[0], x: p[0] }; })
      .sort((a, b) => a.x0 - b.x0);
    for (let it = 0; it < 80; it += 1) {
      let moved = false;
      for (let i = 0; i < items.length; i += 1) {
        for (let j = i + 1; j < items.length; j += 1) {
          const a = items[i];
          const b = items[j];
          const d = b.x - a.x;
          if (Math.abs(a.p[1] - b.p[1]) < LAMP_DY && d < LAMP_GAP - 1e-6) {
            const push = (LAMP_GAP - d) / 2;
            a.x -= push;
            b.x += push;
            moved = true;
          }
        }
      }
      items.forEach((q) => { q.x = Math.min(q.x0 + LAMP_SHIFT, Math.max(q.x0 - LAMP_SHIFT, q.x)); });
      if (!moved) break;
    }
    items.forEach((q) => out.set(q.id, [q.x, q.p[1], q.p[2]]));
  });
  return out;
}

const srcOf = ([tag, sig, plc, addr, no]) => ({ tag, sig, src: { plc, addr, no } });

// 화면에 그리지 않는 램프 — 스프레이 펌프(L26 후세척 · L35 방청조). 전세정 펌프(L07)는 '펌프 운전'으로 그린다.
// 유조 펌프 4개(L15 커튼 · L18 냉각 · L16 Z · L17 라인)는 따로 그리지 않고 묶음 램프(OIL_PUMPS) 하나로
const NO_LAMP = new Set(['L26', 'L35', 'L15', 'L16', 'L17', 'L18']);
// 유조 — 히터 운전(L40) · 펌프 묶음(LPO: 펌프 4개, 하나라도 운전이면 운전 · 타일 안 작은 네모 4개가 펌프별 상태)
const OIL_HEATER = { id: 'L40', zone: 'oil', row: 'bottom', x: 800, label: '히터\n운전', full: '유조 히터 운전' };
const OIL_PUMPS = {
  id: 'LPO', zone: 'oil', row: 'bottom', x: 724, label: '유조\n펌프', full: '유조 펌프', groupName: '유조 펌프',
  group: [['L15', '커튼 펌프'], ['L18', '냉각 펌프'], ['L16', 'Z 펌프'], ['L17', '오일 라인 펌프']],
};
// 소려 버너 묶음(LBN) — 그 호기 groups.LBN 이 있을 때만(3호기 버너 #1~6)
const BURNERS = { id: 'LBN', zone: 'temper', row: 'bottom', x: 1360, label: '소려\n버너', full: '소려 버너', groupName: '소려 버너', burner: 't', group: [] };
// 전세척 — 펌프 운전(L07, 패널의 스프레이 펌프 자리) · 히터 운전(L39, 패널에 없던 램프 — 펌프 옆 아래 줄)
const FWASH_PUMP = { label: '펌프\n운전', full: '전세정 펌프 운전' };
const FWASH_HEATER = { id: 'L39', zone: 'fwash', row: 'bottom', x: 318, label: '히터\n운전', full: '전세정 히터 운전' };

/** 존별 신호 표(zoneSignals.js) → 화면용 — 알람 칸마다 신호 여럿(하나라도 이상이면 이상), 로 전체 알람(furnace)은 따로 */
function zoneSigOf(code) {
  const z = ZONE_SIGNALS[code];
  if (!z) return null;
  const sig = (row) => ({ sid: `${code}:${row[0] ?? `${row[2]}:${row[3]}`}`, ...srcOf(row) });
  const chip = (prefix) => ([short, list]) => ({ id: `${prefix}_${short}`, short, signals: list.map(sig) });
  const zonesOf = (k) => (z[k] ?? []).map((zz, i) => ({ temp: srcOf(zz.temp), alarms: zz.alarms.map(chip(`${code}${k[0]}${i + 1}`)) }));
  return {
    quench: zonesOf('quench'),
    temper: zonesOf('temper'),
    furnace: { quench: (z.furnace?.quench ?? []).map(chip(`${code}qF`)), temper: (z.furnace?.temper ?? []).map(chip(`${code}tF`)) },
  };
}

/** 호기 코드(MBF1~MBF6) → 3D 배치 한 벌 */
function makeLayout(code) {
  const s = SPEC[code];
  const zc = FURNACE_ZONES[code];
  // 존 수에 맞춘 설비 자리 — 존 폭이 소입 · 소려로에서 같다. 사이 설비(유조 · 유절 · 중간세정기)는 3호기 자리에서 midShift만큼 옮겨 그린다
  const EQ0 = makeEQ(zc.quench, zc.temper);
  const warp = makeWarp(EQ0);
  const QUENCH = EQ0.quench;
  // 유조를 로 출구 아래로(oilUnder) — 시작 = 소입로 오른쪽 끝 다리와 그 앞 다리의 가운데(다리 자리는 Furnace와 같은 식).
  // 3호기 유조처럼 윗부분만 바닥 위로(윗면 0.45 — 로 아래 프레임 0.7보다 낮게), 아래는 바닥에 가려 안 보인다.
  // 제품은 마지막 존 노상 구멍(dropX)에서 낙하 통로를 지나 곧장 기름으로. 유절 컨베이어로 올라가는 끝(top)은 그대로
  const OIL_UNDER = s.oilUnder ? (() => {
    const L = QUENCH.x1 - QUENCH.x0;
    const step = (L - 0.4) / Math.round(L / 2.2);
    const x0 = QUENCH.x1 - 0.2 - step / 2;
    const x1 = x0 + 5.2; // 탱크 길이 5.2m(세정기 4.4m보다 조금 길게, 시작 자리는 그대로) — 유조 컨베이어는 탱크 안에서 올라가 유절 컨베이어(top)로 이어진다
    const sink = 1.3; // 묻힌 깊이 — 탱크 높이 1.75 중 0.45만 바닥 위(로 바닥과 탱크 사이에 낙하 통로가 보이게)
    const dropX = QUENCH.x1 - 0.55; // 마지막 존 노상 구멍 · 낙하 통로 자리
    return {
      x0, x1, sink, dropX,
      // 유조 컨베이어 — 탱크 끝에서 3.3 안쪽 기름 속(기름 면 0.55 아래)에서 시작 → 테두리를 넘어 탱크 끝 1.6m 뒤 유절 컨베이어 시작(top)으로.
      // 유절 컨베이어부터 뒤 설비(중간세정기 · 소려로 · 방청조 · 제품 상자)는 길이 그대로 통째로 왼쪽으로(after) — 빈 바닥만 줄어든다
      // 유절 컨베이어 높이는 로 메시 벨트와 같은 1.6(낮게)
      conv: [x1 - 3.3, 1.1 - sink], top: [x1 + 1.6, BELT_Y],
      after: x1 + 1.6 - EQ0.oil.top[0],
      ripple: false, // 기름에 빠질 때 물결 · 튀는 방울 없음(교반 잔물결만)
      chute: null, // 바깥 슈트 없음(로 안 구멍 → 낙하 통로)
      oilY: 1.65 - sink, // 기름 면 높이(탱크 기름 높이 1.65)
      legX: QUENCH.x1 - 0.2, // 구덩이 위에 걸치는 오른쪽 끝 다리(받침 보를 놓는다)
      dx: (x0 + x1 - EQ0.oil.x0 - EQ0.oil.x1) / 2, // 유조 램프도 탱크 가운데가 옮겨진 만큼
    };
  })() : null;
  const d = OIL_UNDER?.after ?? 0; // 유절 컨베이어부터 뒤 설비를 옮기는 거리(음수 = 왼쪽)
  const EQ = OIL_UNDER ? {
    ...EQ0,
    oil: { ...EQ0.oil, x0: OIL_UNDER.x0, x1: OIL_UNDER.x1, conv: OIL_UNDER.conv, top: OIL_UNDER.top },
    sep: { ...EQ0.sep, x0: EQ0.sep.x0 + d, x1: EQ0.sep.x1 + d, y: OIL_UNDER.top[1] },
    mwash: { ...EQ0.mwash, x0: EQ0.mwash.x0 + d, x1: EQ0.mwash.x1 + d, outX: EQ0.mwash.outX + d },
    temper: { ...EQ0.temper, charge: EQ0.temper.charge + d, x0: EQ0.temper.x0 + d, x1: EQ0.temper.x1 + d },
    rust: { ...EQ0.rust, x0: EQ0.rust.x0 + d, x1: EQ0.rust.x1 + d, outX: EQ0.rust.outX + d },
    bin: { ...EQ0.bin, x: EQ0.bin.x + d },
  } : EQ0;
  const CHUTES = OIL_UNDER
    ? { ...makeChutes(EQ), quench: [[QUENCH.x1 - 0.1, BELT_Y + 0.05], [OIL_UNDER.dropX, -0.25]] }
    : makeChutes(EQ);
  const zoneDx = OIL_UNDER
    ? { ...ZONE_DX, oil: (ZONE_DX.oil ?? 0) + OIL_UNDER.dx, ...Object.fromEntries(['sep', 'mwash', 'temper', 'rust'].map((z) => [z, (ZONE_DX[z] ?? 0) + d])) }
    : ZONE_DX;
  const TEMPER = EQ.temper;
  const tZoneW = (TEMPER.x1 - TEMPER.x0) / TEMPER.zones;
  // 소려로 FAN — 존이 FAN 수와 같으면 존 가운데마다, 아니면 로 길이를 고르게 나눠
  const tFanW = (TEMPER.x1 - TEMPER.x0) / s.temperFans.length;
  const QUENCH_FANS = s.quenchFans.map(([id, x]) => ({ id, x: warp(sx(x)) }));
  const TEMPER_FANS = s.temperFans.map((id, i) => ({ id, x: TEMPER.x0 + (s.temperFans.length === TEMPER.zones ? tZoneW : tFanW) * (i + 0.5) }));
  // 출구 — 소려로 출구 전실(0.6) 뒤 벨트 위 냉각 FAN(2대면 좁게 나란히), 방청조 배출 끝 슈트 진동기
  const nf = s.exit?.fans ?? 0;
  const fanW = nf > 1 ? 0.55 : 0.9;
  const EXIT = s.exit ? {
    fans: Array.from({ length: nf }, (_, i) => TEMPER.x1 + 0.6 + fanW / 2 + i * (fanW + 0.05)),
    fanW,
    vibX: s.exit.vib ? EQ.rust.outX - 0.9 : null, // 배출 끝에서 왼쪽으로 조금(슈트 그림과 겹치지 않게)
  } : null;
  const LIFT = s.lift ? { up: srcOf(s.lift.up), down: srcOf(s.lift.down) } : null;

  // 패널 램프 자리 — FAN 램프는 그린 FAN 위로 옮김
  const fanX = Object.fromEntries([...QUENCH_FANS, ...TEMPER_FANS].map((f) => [f.id, f.x]));
  const allLamps = [
    ...PANEL_LAMPS
      .map((l) => (fanX[l.id] != null ? { ...l, x3: fanX[l.id] } : l))
      .map((l) => (l.id === 'L01' ? { ...l, label: '리프트\n동작', full: '승강기 리프트 동작', lift: true } : l))
      .map((l) => (l.id === 'L07' ? { ...l, ...FWASH_PUMP } : l)),
    FWASH_HEATER,
    OIL_HEATER,
    OIL_PUMPS,
    BURNERS,
    ...(EXIT ? [
      { id: 'L37', zone: 'rust', row: 'top', x3: EXIT.fans[0], label: '출구\n냉각 FAN', full: '출구 냉각 FAN', fan: 'x1' },
      { id: 'L38', zone: 'rust', row: 'bottom', x3: EXIT.vibX ?? EQ.rust.outX, dy: -0.5, label: '슈트\n진동기', full: '출구 슈트 진동기' },
    ] : []),
  ];
  // 화면에 그리는 램프 — 엑셀에 MASTER 주소가 있는 것만(리프트는 상승 MC 기준)
  // lamps: false = 램프 없음, 'like1' = 신호 목록이 아직 없어 1호기와 같은 설비 램프(+ 그 호기에 그린 FAN · 출구 설비)를
  // PLC 주소 없이(툴팁 '미지정') — 4 · 5호기. 리프트 MC 신호도 없어 승강기는 일반 램프로(공급기 운전 = 운전)
  const drawn = new Set([...QUENCH_FANS, ...TEMPER_FANS].map((f) => f.id).concat(EXIT ? ['L37', ...(EXIT.vibX != null ? ['L38'] : [])] : []));
  // 묶음 램프 — 그 호기에 신호가 있는 것만 묶는다(like1 = 1호기 신호 목록 기준, 주소는 미지정)
  // 호기별 묶음(groups) — 그 호기 신호로 묶음 구성을 바꾼다(없으면 기본 묶음). 냉각 FAN(L37)처럼 원래 한 칸인 램프도 묶음으로
  const withGroups = (l) => (s.groups?.[l.id]
    ? { ...l, group: s.groups[l.id], groupName: l.groupName ?? l.full, label: l.id === 'L37' ? '냉각\nFAN' : l.label }
    : l);
  const groupOf = (l, table, withSrc) => {
    const members = l.group.filter(([id]) => table[id]).map(([id, name]) => ({ id, name, ...(withSrc ? srcOf(table[id]) : {}) }));
    return members.length ? { ...l, group: members, full: `${l.groupName ?? l.full} (${members.length})` } : null;
  };
  const LAMPS0 = s.lamps === false ? [] : s.lamps === 'like1'
    ? allLamps
      .map((l) => (l.group ? groupOf(l, SPEC.MBF1.excel, false) : l))
      .filter((l) => l && (l.lift || l.group || SPEC.MBF1.excel[l.id] || drawn.has(l.id)))
      // 리프트 신호가 있으면(6호기) 그 신호로, 없으면 일반 램프(승강기)로
      .map((l) => (l.lift ? (LIFT ? { ...l, ...LIFT.up } : { ...l, lift: false, label: '승강기', full: '재료공급 승강기' }) : l))
    : allLamps
      .map(withGroups)
      .map((l) => (l.group ? groupOf(l, s.excel, true) : l))
      .filter((l) => l && (l.lift || l.group || s.excel[l.id]))
      .map((l) => (l.lift ? { ...l, ...LIFT.up } : l.group ? l : { ...l, ...srcOf(s.excel[l.id]) }));
  // 스프레이 펌프(전세정 · 후세척 · 방청조) 램프는 그리지 않는다 — 분사 그림은 설비 운전 상태대로 그대로 움직인다
  const LAMPS = LAMPS0.filter((l) => !NO_LAMP.has(l.id));
  const pos = spreadLamps(LAMPS, warp, zoneDx);
  // 상태값 목록 — 그린 설비(램프 전체) + 묶음에 든 신호(예: 버너 #1~6)
  const stateIds = [...allLamps.map((l) => l.id), ...LAMPS.flatMap((l) => l.group?.map((m) => m.id) ?? [])];

  return {
    code,
    EQ,
    CHUTES,
    // 로 아래 유조 구덩이는 묻힌 깊이만큼(+0.1)
    PITS: makePits(EQ).map((p, i) => (OIL_UNDER && i === 1 ? { ...p, depth: OIL_UNDER.sink + 0.1 } : p)),
    FLOW: makeFlow(EQ, CHUTES, OIL_UNDER ? { dropX: OIL_UNDER.dropX, dropHole: { x: OIL_UNDER.dropX, y: OIL_UNDER.oilY + 0.05 } } : {}),
    OIL_UNDER,
    // 존별 신호(온도 태그 · SCR · 온도 이상) — 로 앞면 존 온도판 · 아래 띠에. 신호마다 상태 키 sid(state[sid] === 'alarm' 이면 켜짐)
    ZONE_SIG: zoneSigOf(code),
    midShift: EQ.shift - EQ3.shift + d, // 3호기 자리 기준 부품(유절 컨베이어)을 옮기는 거리
    blowerX: { quench: warp(sx(470)), temper: warp(sx(1300)) + d },
    QUENCH,
    TEMPER,
    QUENCH_FANS,
    TEMPER_FANS,
    EXIT,
    LIFT,
    LAMPS,
    lampPos: (l) => pos.get(l.id) ?? basePos(l, warp, zoneDx),
    // 예시 상태 — 패널 사진 기준. 램프를 뺀 설비도 그림은 움직이도록 상태값은 전체 목록으로(PLC 연결 후엔 신호 없는 설비 = 정지)
    SAMPLE_STATE: Object.fromEntries(stateIds.map((id) => [id, PANEL_SAMPLE[id] ?? 'run'])),
    ALL_RUN: Object.fromEntries(stateIds.map((id) => [id, 'run'])),
    ALL_STOP: Object.fromEntries(stateIds.map((id) => [id, 'stop'])),
    TEMP_CFG: {
      quenchZones: (s.quenchRanges ?? defaultRanges(zc.quench)).map(([min, max], i) => ({ name: `${i + 1}존`, zones: [i + 1], min, max })),
      temperCount: zc.temper,
      aux: (s.aux ?? DEFAULT_AUX).map(([key, name, target]) => ({ key, name, target })),
    },
  };
}

export const LAYOUT_MBF1 = makeLayout('MBF1');
export const LAYOUT_MBF2 = makeLayout('MBF2');
export const LAYOUT_MBF3 = makeLayout('MBF3');
export const LAYOUT_MBF4 = makeLayout('MBF4');
export const LAYOUT_MBF5 = makeLayout('MBF5');
export const LAYOUT_MBF6 = makeLayout('MBF6');
