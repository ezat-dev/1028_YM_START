import ExcelJS from 'exceljs';
import { zonesOf } from '../../constants/furnaceZones';

/*
 * 기준정보 > 패턴관리 엑셀 — 거래처 · 제품 · 패턴을 한 파일로 내려받고(양식), 고쳐서 올리면 한 번에 등록 · 수정
 *
 * 시트 순서: [사용 방법] → [① 거래처] → [② 제품] → [③ 공통] · [③ 1호기]…  (패턴은 제품에, 제품은 거래처에 묶이므로 이 순서)
 *  - 모든 자료 시트: 1행 제목 · 2행 안내 · 3행 묶음 머리 · 4행 열 이름 · 5행부터 자료(아래에 빈 줄)
 *  - 1~4행은 시트 보호로 잠금(암호 없음) — 열 이름 · 순서가 깨지지 않게. 자료 칸은 자유롭게 입력 · 줄 추가 · 삭제 · 정렬
 *  - 시트 종류는 4행 열 이름으로 알아냄(시트 이름을 바꿔도 됨). 패턴 시트의 호기는 1행 제목의 (MBF1) · (공통)
 * 올리기: 코드가 있는 줄 = 수정, 비어 있는 줄 = 새로 등록(코드 자동). 바뀐 것이 없으면 건너뜀. 삭제는 하지 않음.
 *  - 한 칸이라도 잘못되면 아무것도 저장하지 않고 "시트 · 셀 · 문제 · 고치는 방법" 목록을 돌려줌
 */

const FONT = '맑은 고딕';
const ZONES = [1, 2, 3, 4, 5];
const SPEED_UNITS = ['Hz', 'mm/min', 'm/h'];
const VENDOR_TYPES = ['매출처', '매입처', '외주처', '겸용'];
const MAX_TEMP = 1500;
const MAX_CP = 3;
const SCALE = { temp: 1, cp: 2, num: 2 }; // DB 소수 자릿수: 온도 DECIMAL(6,1), CP · 속도 · 장입량 소수 2자리
const HEAD_ROW = 4;
const FIRST_ROW = 5;
const BLANK_ROWS = 40;
const SHEET = { guide: '사용 방법', vendor: '① 거래처', product: '② 제품', snap: '_기준' };
const patternSheetName = (eqName) => `③ ${eqName}`;

// 열 — 키 · 이름 · 너비 · 종류(code: 코드 · text: 글자 · num: 숫자 · …)
const VENDOR_COLS = [
  { key: 'vendorCode', name: '거래처코드', width: 12, kind: 'code', help: '비우면 새 거래처(코드 자동: V0001…)' },
  { key: 'vendorName', name: '거래처명 *', width: 24, kind: 'text', max: 100, req: true },
  { key: 'vendorType', name: '구분', width: 10, kind: 'list', list: VENDOR_TYPES },
  { key: 'bizNo', name: '사업자번호', width: 15, kind: 'bizno' },
  { key: 'ceoName', name: '대표자', width: 10, kind: 'text', max: 50 },
  { key: 'tel', name: '대표전화', width: 15, kind: 'text', max: 20 },
  { key: 'managerName', name: '담당자', width: 10, kind: 'text', max: 50 },
  { key: 'managerPhone', name: '담당자 연락처', width: 15, kind: 'text', max: 20 },
  { key: 'address', name: '주소', width: 40, kind: 'text', max: 200 },
  { key: 'remark', name: '비고', width: 30, kind: 'text', max: 300 },
];
const PRODUCT_COLS = [
  { key: 'productCode', name: '제품코드', width: 12, kind: 'code' },
  { key: 'vendorName', name: '거래처 *', width: 22, kind: 'vendor', req: true },
  { key: 'partNo', name: '품번 *', width: 18, kind: 'text', max: 50, req: true },
  { key: 'productName', name: '품명 *', width: 26, kind: 'text', max: 100, req: true },
  { key: 'material', name: '재질', width: 11, kind: 'text', max: 50 },
  { key: 'spec', name: '규격', width: 16, kind: 'text', max: 100 },
  { key: 'chargeWeightKg', name: '장입량 (kg)', width: 11, kind: 'num', max: 100000 },
  // 경도 기준 — 숫자만(단위는 제품관리에 등록된 단위 그대로, 새 제품은 HRC). DB DECIMAL(6,1)
  { key: 'surfaceHardMin', name: '표면경도 하한', width: 12, kind: 'num', max: 9999, scale: 1, hard: true },
  { key: 'surfaceHardMax', name: '표면경도 상한', width: 12, kind: 'num', max: 9999, scale: 1, hard: true },
  { key: 'coreHardMin', name: '심부경도 하한', width: 12, kind: 'num', max: 9999, scale: 1, hard: true },
  { key: 'coreHardMax', name: '심부경도 상한', width: 12, kind: 'num', max: 9999, scale: 1, hard: true },
  // 침탄깊이 — mm 숫자만, 소수 2자리. DB DECIMAL(5,2)
  { key: 'caseDepthMin', name: '침탄깊이 하한 (mm)', width: 13, kind: 'num', max: 99, scale: 2, depth: true },
  { key: 'caseDepthMax', name: '침탄깊이 상한 (mm)', width: 13, kind: 'num', max: 99, scale: 2, depth: true },
  { key: 'remark', name: '비고', width: 30, kind: 'text', max: 300 },
];
// 예전 양식 — 그대로 올려도 읽는다(없는 칸의 값은 손대지 않음). V1: 경도 칸도 없던 양식, V2: 침탄깊이 칸이 없던 양식
const PRODUCT_COLS_V2 = PRODUCT_COLS.filter((c) => !c.depth);
const PRODUCT_COLS_V1 = PRODUCT_COLS.filter((c) => !c.hard && !c.depth);
const HARD_KEYS = ['surfaceHardMin', 'surfaceHardMax', 'coreHardMin', 'coreHardMax'];
const DEPTH_KEYS = ['caseDepthMin', 'caseDepthMax'];
const COLS = [
  { key: 'patternCode', name: '패턴코드', width: 11, kind: 'code' },
  { key: 'patternName', name: '패턴명', width: 20, kind: 'text', max: 100 },
  { key: 'vendorName', name: '거래처 *', width: 18, kind: 'vendor', req: true },
  { key: 'partNo', name: '품번 *', width: 16, kind: 'part', req: true },
  { key: 'productName', name: '품명 (자동)', width: 22, kind: 'ref' },
  { key: 'chargeWeightKg', name: '장입량 (kg)', width: 11, kind: 'num', max: 100000 },
  ...ZONES.map((z) => ({ key: `q${z}Zone`, name: `${z}존 (℃)`, width: 9, kind: 'temp', furnace: 'quench', zone: z })),
  { key: 'quenchSpeed', name: '속도', width: 9, kind: 'num', max: 100000 },
  { key: 'cp', name: 'CP (%)', width: 8, kind: 'cp' },
  ...ZONES.map((z) => ({ key: `t${z}Zone`, name: `${z}존 (℃)`, width: 9, kind: 'temp', furnace: 'temper', zone: z })),
  { key: 'temperSpeed', name: '속도', width: 9, kind: 'num', max: 100000 },
  { key: 'speedUnit', name: '속도 단위', width: 10, kind: 'unit' },
  { key: 'remark', name: '비고', width: 30, kind: 'text', max: 300 },
];
const colLetter = (i) => {
  let n = i + 1;
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
};
const IDX = Object.fromEntries(COLS.map((c, i) => [c.key, i]));
const Q_FIRST = IDX.q1Zone;
const T_FIRST = IDX.t1Zone;
const PIDX = Object.fromEntries(PRODUCT_COLS.map((c, i) => [c.key, i]));

const thin = { style: 'thin', color: { argb: 'FFB8BEC6' } };
const BORDER = { top: thin, bottom: thin, left: thin, right: thin };
const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const C = {
  title: 'FF1F2937', head: 'FFE9EDF2', base: 'FFF3F4F6', q: 'FFDCE7F7', qHead: 'FFC9DAF2', t: 'FFFBEBD7', tHead: 'FFF6DDBC',
  ref: 'FFF7F7F7', off: 'FFD3D7DC', req: 'FFC0392B', guide: 'FF5B6470', ink: 'FF111827',
  vHead: 'FFDDEFE3', pHead: 'FFE8E2F4', step: 'FF2F5D8A', stepBg: 'FFEAF1F8', sample: 'FFFFFBEA', warn: 'FFFDECEA',
};
const err = (title, msg) => ({ showErrorMessage: true, errorStyle: 'stop', errorTitle: title, error: msg });
const SHEET_PROTECT = {
  selectLockedCells: true, selectUnlockedCells: true, formatColumns: true, formatRows: true, formatCells: true,
  insertRows: true, deleteRows: true, sort: true, autoFilter: true,
};

/** 줄 지문 — 칸 값들을 한 줄 글자로(숫자는 소수 4자리, 날짜는 YYYY-MM-DD). 받을 때와 올릴 때 같은 방식 */
const sigVal = (v) => (typeof v === 'number' ? String(Math.round(v * 1e4) / 1e4) : v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').trim());
const rowSig = (vals, cols, extra = '') => `${extra}¦${cols.map((c, i) => (c.kind === 'ref' ? '' : sigVal(vals[i]))).join('¦')}`;
const cellsOf = (row, cols) => cols.map((c, i) => cellVal(row.getCell(i + 1)));

/** 호기 목록 — 공통 + 설비(코드 · 이름) */
const sheetsOf = (equips) => [{ code: '', name: '공통' }, ...equips];

// ───────────────────────── 내려받기 ─────────────────────────

/** 자료 시트 머리(1~4행) — 제목 · 안내 · 묶음 머리 · 열 이름. 1~4행만 잠그고 나머지 칸은 열 단위로 풀어 둠 */
function sheetHead(ws, cols, { title, note, groups, headFill }) {
  ws.columns = cols.map((c) => ({ width: c.width, style: { protection: { locked: false } } }));
  const last = colLetter(cols.length - 1);
  ws.mergeCells(`A1:${last}1`);
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { name: FONT, size: 14, bold: true, color: { argb: C.title } };
  ws.getRow(1).height = 26;
  ws.mergeCells(`A2:${last}2`);
  ws.getCell('A2').value = note;
  ws.getCell('A2').font = { name: FONT, size: 9, color: { argb: C.guide } };
  ws.getCell('A2').alignment = { vertical: 'middle', wrapText: true };
  ws.getRow(2).height = 30;
  groups.forEach(([c1, c2, text, argb]) => {
    if (c2 > c1) ws.mergeCells(3, c1 + 1, 3, c2 + 1);
    const x = ws.getCell(3, c1 + 1);
    x.value = text;
    x.font = { name: FONT, size: 10, bold: true };
    x.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = c1; c <= c2; c += 1) { ws.getCell(3, c + 1).fill = fill(argb); ws.getCell(3, c + 1).border = BORDER; }
  });
  ws.getRow(3).height = 20;
  cols.forEach((c, i) => {
    const x = ws.getCell(HEAD_ROW, i + 1);
    x.value = c.name;
    x.font = { name: FONT, size: 10, bold: true, color: { argb: c.name.includes('*') ? C.req : C.title } };
    x.fill = fill(headFill(c));
    x.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    x.border = BORDER;
  });
  ws.getRow(HEAD_ROW).height = 30;
  // 1~4행 잠금(열 기본은 풀림이라 행 단위로 다시 잠근다)
  for (let r = 1; r <= HEAD_ROW; r += 1) {
    for (let c = 1; c <= cols.length; c += 1) ws.getCell(r, c).protection = { locked: true };
  }
  ws.autoFilter = { from: { row: HEAD_ROW, column: 1 }, to: { row: HEAD_ROW, column: cols.length } };
}

/** 사용 방법 시트 — 작업자가 처음 봐도 따라 할 수 있게(순서 · 예시 · 칸 설명 · 오류 해결) */
function buildGuide(wb, { firstEquip }) {
  const ws = wb.addWorksheet(SHEET.guide, { views: [{ showGridLines: false }] });
  // B~I 8칸을 씀(표는 칸을 나눠 쓰고, 글은 B~I를 합쳐 씀)
  const W = [2, 16, 16, 14, 14, 14, 14, 14, 30];
  ws.columns = W.map((w) => ({ width: w }));
  const SPAN = W.slice(1).reduce((n, w) => n + w, 0);
  let row = 2;
  const lines = (text, width) => {
    let n = 0;
    String(text).split('\n').forEach((ln) => {
      const w = [...ln].reduce((s, ch) => s + (ch.charCodeAt(0) > 255 ? 1.9 : 1.05), 0);
      n += Math.max(1, Math.ceil(w / (width * 0.98)));
    });
    return n;
  };
  const para = (text, { size = 10, bold = false, color = C.guide, bg = null, indent = 0 } = {}) => {
    ws.mergeCells(row, 2, row, 9);
    const x = ws.getCell(row, 2);
    x.value = text;
    x.font = { name: FONT, size, bold, color: { argb: color } };
    x.alignment = { wrapText: true, vertical: 'middle', indent };
    if (bg) x.fill = fill(bg);
    ws.getRow(row).height = Math.max(size + 9, lines(text, SPAN - indent * 2) * (size + 5) + 4);
    row += 1;
  };
  const gap = (h = 8) => { ws.getRow(row).height = h; row += 1; };
  const section = (no, text) => {
    gap(10);
    ws.mergeCells(row, 2, row, 9);
    const x = ws.getCell(row, 2);
    x.value = `${no}  ${text}`;
    x.font = { name: FONT, size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
    x.fill = fill(C.step);
    x.alignment = { vertical: 'middle', indent: 1 };
    ws.getRow(row).height = 24;
    row += 1;
    gap(4);
  };
  // 표 — spans: 각 칸이 몇 열을 차지하는지(합 8)
  const table = (spans, head, body, { headBg = C.head, bodyBg = null, firstBold = false } = {}) => {
    const put = (vals, isHead) => {
      let col = 2;
      let maxLines = 1;
      vals.forEach((v, i) => {
        const span = spans[i];
        if (span > 1) ws.mergeCells(row, col, row, col + span - 1);
        const x = ws.getCell(row, col);
        x.value = v;
        x.font = { name: FONT, size: 10, bold: isHead || (firstBold && i === 0), color: { argb: isHead ? C.title : C.ink } };
        x.alignment = { wrapText: true, vertical: 'middle', horizontal: isHead ? 'center' : 'left' };
        const bg = isHead ? headBg : bodyBg;
        for (let c = col; c < col + span; c += 1) {
          ws.getCell(row, c).border = BORDER;
          if (bg) ws.getCell(row, c).fill = fill(bg);
        }
        const w = W.slice(col - 1, col - 1 + span).reduce((n, k) => n + k, 0);
        maxLines = Math.max(maxLines, lines(v ?? '', w - 1));
        col += span;
      });
      ws.getRow(row).height = Math.max(20, maxLines * 15 + 5);
      row += 1;
    };
    if (head) put(head, true);
    body.forEach((b) => put(b, false));
  };

  // 제목
  ws.mergeCells(row, 2, row, 9);
  ws.getCell(row, 2).value = '패턴 엑셀 사용 방법';
  ws.getCell(row, 2).font = { name: FONT, size: 18, bold: true, color: { argb: C.title } };
  ws.getRow(row).height = 32;
  row += 1;
  para('이 파일 하나로 거래처 · 제품 · 열처리 패턴을 한 번에 등록하고 고칠 수 있습니다. 다 적은 뒤 [패턴관리] 화면의 [엑셀 업로드]로 올리면 됩니다.', { size: 10, color: C.ink });

  section('1.', '한눈에 보기 — 시트는 왼쪽부터 순서대로');
  table([2, 2, 2, 2], null, [[
    `① 거래처\n고객사(회사) 목록`,
    `② 제품\n거래처별 품번 · 품명`,
    `③ 패턴 (공통 · 호기별)\n품번별 온도 · 속도 · CP`,
    `[엑셀 업로드]\n화면에서 올리면 저장`,
  ]], { bodyBg: C.stepBg, firstBold: false });
  para('패턴은 "제품"에, 제품은 "거래처"에 묶여 있습니다. 그래서 거래처 → 제품 → 패턴 순서로 적어야 합니다.', { color: C.ink });
  para('이미 등록된 거래처 · 제품이면 ① · ② 시트는 손대지 말고 ③ 패턴 시트만 적으면 됩니다.', { color: C.ink });

  section('2.', '작업 순서');
  table([1, 7], ['순서', '할 일'], [
    ['1', '[패턴관리] 화면에서 [엑셀 다운로드]를 눌러 최신 파일을 받습니다. (예전에 받은 파일은 다른 사람이 고친 내용이 빠져 있을 수 있으니 매번 새로 받으세요)'],
    ['2', '새 거래처라면 [① 거래처] 시트 아래쪽 빈 줄에 거래처명을 적습니다. 거래처코드 칸은 비워 두세요(자동으로 붙음).'],
    ['3', '새 품번이라면 [② 제품] 시트 빈 줄에 거래처(목록에서 고르기) · 품번 · 품명을 적습니다. 제품코드 칸은 비워 두세요.'],
    ['4', `패턴은 그 패턴을 쓰는 호기 시트(예: [${patternSheetName(firstEquip)}])의 빈 줄에 적습니다. 모든 호기에서 같이 쓰면 [${patternSheetName('공통')}] 시트에 적습니다.`],
    ['5', '패턴 시트에서 거래처 → 품번을 목록에서 고르면 "품명 (자동)" 칸에 품명이 나옵니다. "없는 품번"이 나오면 거래처나 품번이 잘못된 것입니다.'],
    ['6', '저장(Ctrl + S)한 뒤 화면에서 [엑셀 업로드] → 파일 선택. 검사 결과에 "새로 · 수정" 건수가 나오면 확인하고 [저장]을 누릅니다.'],
    ['7', '오류가 나오면 표에 적힌 시트 · 칸(예: ③ 1호기 · G12)으로 가서 "고치는 방법"대로 고친 뒤 다시 올립니다. 오류가 하나라도 있으면 아무것도 저장되지 않으니 안심하고 다시 올리면 됩니다.'],
  ], { firstBold: true });

  section('3.', '예시 — 새 고객사의 새 제품에 패턴 등록하기');
  para('예: "(주)한빛정밀"이라는 새 거래처의 "HB-2207 기어 샤프트"를 1호기에서 처리하는 패턴을 등록할 때', { color: C.ink, bold: true });
  para('[① 거래처] 시트 — 빈 줄에 한 줄 추가 (거래처코드는 비움)', { color: C.step, bold: true });
  table([1, 2, 1, 1, 1, 1, 1], ['거래처코드', '거래처명 *', '구분', '사업자번호', '대표자', '대표전화', '담당자'],
    [['(비움)', '(주)한빛정밀', '매출처', '123-45-67890', '김대표', '055-123-4567', '이담당']], { bodyBg: C.sample, headBg: C.vHead });
  gap(6);
  para('[② 제품] 시트 — 빈 줄에 한 줄 추가 (거래처는 목록에서 고르기)', { color: C.step, bold: true });
  table([1, 2, 1, 2, 1, 1], ['제품코드', '거래처 *', '품번 *', '품명 *', '재질', '장입량 (kg)'],
    [['(비움)', '(주)한빛정밀', 'HB-2207', '기어 샤프트', 'SCM420', '450']], { bodyBg: C.sample, headBg: C.pHead });
  gap(6);
  para(`[${patternSheetName(firstEquip)}] 시트 — 빈 줄에 한 줄 추가 (품명은 자동으로 나옴)`, { color: C.step, bold: true });
  table([1, 2, 1, 1, 1, 1, 1], ['패턴코드', '패턴명', '거래처 *', '품번 *', '품명 (자동)', '1존 (℃)', 'CP (%)'],
    [['(비움)', '침탄 860 표준', '(주)한빛정밀', 'HB-2207', '기어 샤프트', '860', '0.85']], { bodyBg: C.sample, headBg: C.qHead });
  para('→ 올리면 거래처 V00xx, 제품 P00xx, 패턴 PT00xx 코드가 자동으로 붙어 한 번에 등록됩니다. 다음에 받은 엑셀에는 코드가 채워져 있습니다.', { color: C.ink });
  para('※ 이미 있는 거래처 · 제품의 패턴만 추가할 때는 ③ 패턴 시트에 한 줄만 적으면 됩니다.', { color: C.ink });

  section('4.', '새로 등록 · 고치기 · 지우기');
  table([2, 6], ['하고 싶은 일', '방법'], [
    ['새로 등록', '코드 칸(거래처코드 · 제품코드 · 패턴코드)을 비워 두고 빈 줄에 적습니다. 코드는 저장할 때 자동으로 붙습니다.'],
    ['고치기', '코드가 있는 줄에서 값만 고칩니다. 바뀐 줄만 저장되고, 그대로인 줄은 건너뜁니다.'],
    ['패턴을 다른 호기로 옮기기', '그 줄을 잘라내서(Ctrl + X) 옮길 호기 시트의 빈 줄에 붙여넣습니다(Ctrl + V).'],
    ['비슷한 패턴 복사해서 새로 만들기', '줄을 복사해 빈 줄에 붙여넣고, 붙여넣은 줄의 패턴코드를 지운 뒤 값을 고칩니다. (코드를 안 지우면 "같은 패턴코드가 두 줄" 오류가 납니다)'],
    ['지우기 · 사용 안 함', '엑셀에서 줄을 지워도 시스템에서는 지워지지 않습니다. 삭제는 각 화면(거래처관리 · 제품관리 · 패턴관리)에서 하세요.'],
    ['엑셀에 없는 정보', '거래처의 팩스 · 상세주소 · 이메일, 제품의 경도 단위 · 단가 · 사진은 화면에서만 관리합니다. 엑셀을 올려도 그대로 유지됩니다.'],
    ['여러 사람이 같이 고칠 때', '엑셀을 받은 뒤 다른 사람이 화면에서 고친 줄은, 엑셀에서 손대지 않았으면 건너뛰고(화면 값 유지) 엑셀에서도 고쳤으면 막습니다. 막히면 새로 받아서 그 줄만 다시 고치세요.'],
    ['올린 뒤 또 고칠 때', '한 번 올린 파일을 또 고쳐서 올리기보다, [엑셀 다운로드]로 새로 받아서 고치는 것이 안전합니다.'],
  ], { firstBold: true });

  section('5.', '칸 설명 (* 는 꼭 적어야 하는 칸)');
  table([1, 2, 5], ['시트', '칸', '설명 · 예시'], [
    ['① 거래처', '거래처코드', '비우면 새 거래처. 있는 코드는 고치지 마세요(다른 거래처를 덮어쓸 수 있음).'],
    ['', '거래처명 *', '회사 이름. 이미 있는 이름과 같으면 등록되지 않습니다. 예: (주)한빛정밀'],
    ['', '구분', '매출처 · 매입처 · 외주처 · 겸용 중 고르기. 비우면 매출처.'],
    ['', '사업자번호', '숫자 10자리. 하이픈(-)은 있어도 없어도 됩니다. 예: 1234567890 → 123-45-67890'],
    ['', '대표자 · 전화 · 담당자 · 주소 · 비고', '자유롭게 적습니다(비워도 됨).'],
    ['② 제품', '제품코드', '비우면 새 제품. 있는 코드는 고치지 마세요.'],
    ['', '거래처 *', '[① 거래처] 시트에 있는 거래처를 목록에서 고릅니다. 같은 파일에서 새로 적은 거래처도 목록에 나옵니다.'],
    ['', '품번 * · 품명 *', '한 거래처 안에서 같은 품번은 한 번만. 예: HB-2207 / 기어 샤프트'],
    ['', '재질 · 규격 · 장입량', '예: SCM420 / Ø32×180 / 450 (장입량은 kg, 숫자만)'],
    ['', '표면 · 심부경도 하한 · 상한', '숫자만. 예: 55 / 60 (단위는 [제품관리]에 등록된 단위, 새 제품은 HRC). 하한이 상한보다 크면 올릴 때 막습니다. 모르면 비워 두세요'],
    ['', '침탄깊이 하한 · 상한 (mm)', '숫자만, mm 단위. 예: 0.5 / 0.8 (소수 둘째 자리까지). 하한이 상한보다 크면 올릴 때 막습니다. 모르면 비워 두세요'],
    ['③ 패턴', '패턴코드', '비우면 새 패턴(PT0001…). 있는 코드는 고치지 마세요.'],
    ['', '패턴명', '알아보기 쉬운 이름. 예: 침탄 860 표준'],
    ['', '거래처 * · 품번 *', '목록에서 고르기. 품번은 [② 제품] 시트에 있는 품번만 됩니다.'],
    ['', '품명 (자동)', '품번을 넣으면 자동으로 나옵니다. 적지 않아도 되고, 올릴 때 쓰지 않습니다.'],
    ['', '장입량 (kg)', '숫자만. 예: 450'],
    ['', '소입로 · 소려로 존 (℃)', `0 ~ ${MAX_TEMP.toLocaleString()} 숫자만(℃ 빼고). 회색 칸은 그 호기에 없는 존이라 비워 둡니다.`],
    ['', '속도 · 속도 단위', '속도는 숫자만. 단위는 Hz · mm/min · m/h 중 고르기(비우면 Hz).'],
    ['', 'CP (%)', `0 ~ ${MAX_CP} 숫자. 예: 0.85`],
  ], { firstBold: true });

  section('6.', '자주 나오는 오류와 해결');
  table([3, 5], ['이런 오류가 나오면', '이렇게 고치세요'], [
    ['거래처 "○○"가 없습니다', '[① 거래처] 시트에 그 거래처를 먼저 적거나, 목록에서 정확한 이름을 고르세요(띄어쓰기 · (주) 확인).'],
    ['품번 "○○"이(가) 거래처 "○○"에 없습니다', '[② 제품] 시트에 그 거래처로 품번을 추가하거나, 패턴 줄의 거래처를 맞게 고르세요.'],
    ['이미 등록된 거래처입니다 (코드 V0003)', '새 줄을 지우고, 코드가 있는 기존 줄을 그대로 쓰세요. 이름을 고치려면 기존 줄에서 고치세요.'],
    ['같은 거래처에 같은 품번이 있습니다', '같은 제품을 두 번 적었습니다. 한 줄만 남기세요.'],
    ['○호기에는 ○존이 없는데 값이 있습니다', '회색 칸의 값을 지우세요. 다른 호기 패턴이면 그 호기 시트로 옮기세요.'],
    ['"860℃"는 숫자가 아닙니다', '단위나 글자를 빼고 숫자만 적으세요. 예: 860'],
    ['패턴코드 PT0012이(가) 두 줄에 있습니다', '복사해서 만든 줄이면 그 줄의 패턴코드를 지우세요(새 패턴이 됨).'],
    ['열 이름이 다릅니다 · 어느 호기인지 알 수 없습니다', '열을 지우거나 옮기면 생깁니다. [엑셀 다운로드]로 새 양식을 받아 값만 옮겨 적으세요.'],
    ['엑셀에서 "입력할 수 없는 칸" 경고창', '회색 칸이거나 범위를 벗어난 값입니다. [취소]를 누르고 비우거나 맞는 값을 적으세요.'],
    ['엑셀을 받은 뒤에 누군가 화면에서 이 패턴을 고쳤습니다', '그사이 다른 사람이 고친 줄입니다. [엑셀 다운로드]로 새로 받아, 그 줄에서 고치려던 내용만 다시 적어 올리세요.'],
    ['권한이 없습니다', '거래처 · 제품을 새로 등록하거나 고칠 권한이 없는 계정입니다. 관리자에게 권한을 요청하세요.'],
  ], { firstBold: true });

  section('7.', '꼭 지켜 주세요');
  para('• 각 시트의 1~4행(제목 · 안내 · 열 이름)은 잠겨 있습니다. 열을 끼워 넣거나 지우거나 순서를 바꾸지 마세요.', { color: C.ink });
  para('• 패턴 시트 1행 제목의 (MBF1) · (공통) 같은 호기 표시는 지우지 마세요. 시트 이름은 바꿔도 됩니다.', { color: C.ink });
  para('• 줄 추가 · 삭제 · 정렬 · 필터는 자유롭게 해도 됩니다. 빈 줄이 모자라면 아래에 이어서 적으면 됩니다.', { color: C.ink });
  para('• 꼭 .xlsx 형식으로 저장하세요(.xls · .csv 는 올릴 수 없음).', { color: C.ink });
  para('• 잠금을 풀어야 할 때: [검토] → [시트 보호 해제] (암호 없음). 다 쓰면 다시 보호하지 않아도 올리는 데는 문제없습니다.', { color: C.guide });
  gap(10);
  ws.protect('', { selectLockedCells: true, selectUnlockedCells: true });
}

/** 엑셀 만들기(내려받지 않고 통째로) — 시험 · 내려받기 같이 씀 */
export function buildPatternWorkbook({ rows, equips, products, vendors }) {
  const wb = new ExcelJS.Workbook();
  const SIG = new Map(); // `${종류}|${코드}` → 받을 때 줄 지문
  wb.creator = 'MES';
  const sheets = sheetsOf(equips);
  buildGuide(wb, { firstEquip: equips[0]?.name ?? '1호기' });

  // ── ① 거래처 ──
  const sortedVendors = [...vendors].sort((a, b) => (a.vendorName || '').localeCompare(b.vendorName || '', 'ko'));
  const vWs = wb.addWorksheet(SHEET.vendor, { views: [{ state: 'frozen', xSplit: 2, ySplit: HEAD_ROW, showGridLines: false }] });
  sheetHead(vWs, VENDOR_COLS, {
    title: '① 거래처 — 제품 · 패턴에 쓸 고객사',
    note: '* 는 필수 · 거래처코드를 비우면 새 거래처(코드 자동) · 이미 있는 거래처는 코드가 있는 줄에서 고치세요 · 팩스 · 상세주소 등 나머지는 [거래처관리] 화면에서',
    groups: [[0, VENDOR_COLS.length - 1, '거래처 정보', C.vHead]],
    headFill: () => C.vHead,
  });
  const vTotal = sortedVendors.length + BLANK_ROWS;
  const vLast = FIRST_ROW + vTotal - 1;
  for (let n = 0; n < vTotal; n += 1) {
    const rn = FIRST_ROW + n;
    const v = sortedVendors[n];
    const row = vWs.getRow(rn);
    row.height = 19;
    VENDOR_COLS.forEach((c, i) => {
      const x = row.getCell(i + 1);
      if (v) x.value = v[c.key] === null || v[c.key] === undefined || v[c.key] === '' ? null : String(v[c.key]);
      x.font = { name: FONT, size: 10, color: { argb: C.ink } };
      x.border = BORDER;
      x.protection = { locked: false };
      x.alignment = { vertical: 'middle', horizontal: c.kind === 'code' || c.kind === 'list' ? 'center' : 'left' };
      if (c.kind !== 'list') x.numFmt = '@';
      if (c.kind === 'list') x.dataValidation = { type: 'list', formulae: [`"${c.list.join(',')}"`], allowBlank: true, ...err('구분', `${c.list.join(' · ')} 중에서 고르세요.`) };
      else if (c.kind === 'text') x.dataValidation = { type: 'textLength', operator: 'lessThanOrEqual', formulae: [c.max], allowBlank: true, ...err('글자 수', `${c.max}자 이하로 입력하세요.`) };
    });
    if (v) SIG.set(`vendor|${String(v.vendorCode).toUpperCase()}`, rowSig(cellsOf(row, VENDOR_COLS), VENDOR_COLS));
  }

  // ── ② 제품 ──
  const vendorNameById = new Map(vendors.map((v) => [v.vendorId, v.vendorName]));
  const sortedProducts = [...products].sort((a, b) => (a.vendorName || '').localeCompare(b.vendorName || '', 'ko') || (a.partNo || '').localeCompare(b.partNo || '', 'ko'));
  const pWs = wb.addWorksheet(SHEET.product, { views: [{ state: 'frozen', xSplit: 3, ySplit: HEAD_ROW, showGridLines: false }] });
  sheetHead(pWs, PRODUCT_COLS, {
    title: '② 제품 — 거래처별 품번 · 품명 · 검사 기준(경도 · 침탄깊이)',
    note: '* 는 필수 · 거래처는 [① 거래처] 시트의 목록에서 고르기 · 제품코드를 비우면 새 제품(코드 자동) · 경도 · 침탄깊이는 숫자만(경도 단위는 [제품관리]에 등록된 단위, 새 제품은 HRC · 침탄깊이는 mm) · 단가 · 사진은 [제품관리] 화면에서',
    groups: [[0, PRODUCT_COLS.length - 1, '제품 정보', C.pHead]],
    headFill: () => C.pHead,
  });
  const pTotal = sortedProducts.length + BLANK_ROWS;
  const pLast = FIRST_ROW + pTotal - 1;
  const vendRange = `'${SHEET.vendor}'!$B$${FIRST_ROW}:$B$${vLast}`;
  for (let n = 0; n < pTotal; n += 1) {
    const rn = FIRST_ROW + n;
    const p = sortedProducts[n];
    const row = pWs.getRow(rn);
    row.height = 19;
    PRODUCT_COLS.forEach((c, i) => {
      const x = row.getCell(i + 1);
      if (p) {
        const v = c.key === 'vendorName' ? (vendorNameById.get(p.vendorId) ?? p.vendorName) : p[c.key];
        x.value = v === null || v === undefined || v === '' ? null : c.kind === 'num' ? Number(v) : String(v);
      }
      x.font = { name: FONT, size: 10, color: { argb: C.ink } };
      x.border = BORDER;
      x.protection = { locked: false };
      x.alignment = { vertical: 'middle', horizontal: c.kind === 'num' ? 'right' : c.kind === 'code' ? 'center' : 'left' };
      if (c.kind !== 'num') x.numFmt = '@';
      if (c.kind === 'num') { x.numFmt = '#,##0.##'; x.dataValidation = { type: 'decimal', operator: 'between', formulae: [0, c.max], allowBlank: true, ...err('숫자', '0 이상의 숫자를 입력하세요.') }; }
      else if (c.kind === 'vendor') x.dataValidation = { type: 'list', formulae: [vendRange], allowBlank: true, ...err('거래처', '[① 거래처] 시트에 있는 거래처를 고르세요. 새 거래처면 [① 거래처] 시트에 먼저 적으세요.') };
      else if (c.kind === 'text') x.dataValidation = { type: 'textLength', operator: 'lessThanOrEqual', formulae: [c.max], allowBlank: true, ...err('글자 수', `${c.max}자 이하로 입력하세요.`) };
    });
    if (p) SIG.set(`product|${String(p.productCode).toUpperCase()}`, rowSig(cellsOf(row, PRODUCT_COLS), PRODUCT_COLS));
  }

  // ── ③ 패턴(공통 · 호기별) ──
  const P = (col) => `'${SHEET.product}'!$${col}$${FIRST_ROW}:$${col}$${pLast}`;
  sheets.forEach((eq) => {
    const zc = eq.code ? zonesOf(eq.code) : { quench: 5, temper: 5 };
    const ws = wb.addWorksheet(patternSheetName(eq.name), {
      views: [{ state: 'frozen', xSplit: 2, ySplit: HEAD_ROW, showGridLines: false }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `3:${HEAD_ROW}` },

    });
    sheetHead(ws, COLS, {
      title: `③ ${eq.name} (${eq.code || '공통'}) 패턴  —  소입로 ${zc.quench}존 · 소려로 ${zc.temper}존`,
      note: '* 는 필수 · 거래처 → 품번을 목록에서 고르면 품명이 자동으로 나옴 · 패턴코드를 비우면 새 패턴 · 회색 칸은 이 호기에 없는 존(비워 두세요)',
      groups: [[0, IDX.chargeWeightKg, '기본 정보', C.head], [Q_FIRST, IDX.cp, '소입로', C.qHead], [T_FIRST, IDX.temperSpeed, '소려로', C.tHead], [IDX.speedUnit, IDX.remark, '기타', C.head]],
      headFill: (c) => {
        const off = c.kind === 'temp' && c.zone > zc[c.furnace];
        if (off) return C.off;
        if (c.furnace === 'quench' || c.key === 'quenchSpeed' || c.key === 'cp') return C.qHead;
        if (c.furnace === 'temper' || c.key === 'temperSpeed') return C.tHead;
        return C.head;
      },
    });
    COLS.forEach((c, i) => { if (c.kind === 'temp' && c.zone > zc[c.furnace]) ws.getCell(HEAD_ROW, i + 1).font = { name: FONT, size: 10, bold: true, color: { argb: 'FF9AA1AB' } }; });

    const mine = rows.filter((r) => (r.equipCode || '') === eq.code);
    const total = mine.length + BLANK_ROWS;
    for (let n = 0; n < total; n += 1) {
      const rn = FIRST_ROW + n;
      const r = mine[n];
      const row = ws.getRow(rn);
      row.height = 19;
      COLS.forEach((c, i) => {
        const x = row.getCell(i + 1);
        const off = c.kind === 'temp' && c.zone > zc[c.furnace];
        if (c.kind === 'ref') {
          // 거래처 + 품번이 둘 다 맞는 제품의 품명(같은 품번이 다른 거래처에 있어도 정확히)
          x.value = {
            formula: `IF(D${rn}="","",IFERROR(LOOKUP(2,1/((${P('B')}=C${rn})*(${P('C')}=D${rn})),${P('D')}),"없는 품번"))`,
            result: r ? (r.productName ?? '') : '',
          };
        } else if (r && !off) {
          const v = r[c.key];
          x.value = v === null || v === undefined || v === '' ? null : (c.kind === 'temp' || c.kind === 'num' || c.kind === 'cp') ? Number(v) : String(v);
        }
        x.font = { name: FONT, size: 10, color: { argb: c.kind === 'ref' ? 'FF6B7280' : C.ink } };
        x.border = BORDER;
        x.protection = { locked: false };
        x.alignment = { vertical: 'middle', horizontal: ['temp', 'num', 'cp'].includes(c.kind) ? 'right' : c.kind === 'code' || c.kind === 'unit' ? 'center' : 'left' };
        if (off) x.fill = fill(C.off);
        else if (c.kind === 'ref') x.fill = fill(C.ref);
        else if (c.furnace === 'quench' || c.key === 'quenchSpeed' || c.key === 'cp') x.fill = fill('FFF4F8FD');
        else if (c.furnace === 'temper' || c.key === 'temperSpeed') x.fill = fill('FFFDF8F1');
        if (['code', 'text', 'vendor', 'part'].includes(c.kind)) x.numFmt = '@';
        if (c.kind === 'temp') x.numFmt = '0.0';
        if (c.kind === 'cp') x.numFmt = '0.00';
        if (c.kind === 'num') x.numFmt = '#,##0.##';
        // 입력 검사(엑셀이 직접 막아 줌)
        if (off) x.dataValidation = { type: 'textLength', operator: 'equal', formulae: [0], ...err('입력할 수 없는 칸', `${eq.name}에는 ${c.furnace === 'quench' ? '소입로' : '소려로'} ${c.zone}존이 없습니다. 비워 두세요.`) };
        else if (c.kind === 'temp') x.dataValidation = { type: 'decimal', operator: 'between', formulae: [0, MAX_TEMP], allowBlank: true, ...err('온도 범위', `0~${MAX_TEMP} 사이 숫자를 입력하세요.`) };
        else if (c.kind === 'cp') x.dataValidation = { type: 'decimal', operator: 'between', formulae: [0, MAX_CP], allowBlank: true, ...err('CP 범위', `0~${MAX_CP} 사이 숫자를 입력하세요.`) };
        else if (c.kind === 'num') x.dataValidation = { type: 'decimal', operator: 'between', formulae: [0, c.max], allowBlank: true, ...err('숫자', '0 이상의 숫자를 입력하세요.') };
        else if (c.kind === 'unit') x.dataValidation = { type: 'list', formulae: [`"${SPEED_UNITS.join(',')}"`], allowBlank: true, ...err('속도 단위', 'Hz, mm/min, m/h 중에서 고르세요.') };
        else if (c.kind === 'vendor') x.dataValidation = { type: 'list', formulae: [vendRange], allowBlank: true, ...err('거래처', '[① 거래처] 시트에 있는 거래처를 고르세요. 새 거래처면 [① 거래처] 시트에 먼저 적으세요.') };
        else if (c.kind === 'part') x.dataValidation = { type: 'list', formulae: [P('C')], allowBlank: true, ...err('품번', '[② 제품] 시트에 있는 품번을 고르세요. 새 품번이면 [② 제품] 시트에 먼저 적으세요.') };
        else if (c.kind === 'text') x.dataValidation = { type: 'textLength', operator: 'lessThanOrEqual', formulae: [c.max], allowBlank: true, ...err('글자 수', `${c.max}자 이하로 입력하세요.`) };
      });
      if (r && !r.speedUnit) row.getCell(IDX.speedUnit + 1).value = 'Hz';
      if (r) SIG.set(`pattern|${String(r.patternCode).toUpperCase()}`, rowSig(cellsOf(row, COLS), COLS, eq.code));
    }
  });

  // 내려받을 때의 최종 수정 시각(숨김 시트) — 올릴 때 그사이 다른 사람이 화면에서 고친 줄을 덮어쓰지 않게
  const snap = wb.addWorksheet(SHEET.snap, { state: 'veryHidden' });
  snap.addRow(['kind', 'code', 'updDt', 'sig']);
  const sigOf = (k, code) => SIG.get(`${k}|${String(code).toUpperCase()}`) ?? '';
  vendors.forEach((v) => snap.addRow(['vendor', String(v.vendorCode), String(v.updDt ?? ''), sigOf('vendor', v.vendorCode)]));
  products.forEach((p) => snap.addRow(['product', String(p.productCode), String(p.updDt ?? ''), sigOf('product', p.productCode)]));
  rows.forEach((r) => snap.addRow(['pattern', String(r.patternCode), String(r.updDt ?? ''), sigOf('pattern', r.patternCode)]));

  // 1~4행 보호(암호 없음) — 줄 추가 · 삭제 · 정렬 · 필터 · 서식은 허용
  [vWs, pWs, ...wb.worksheets.filter((w) => w.name.startsWith('③'))].forEach((w) => w.protect('', SHEET_PROTECT));
  return wb;
}

export async function downloadPatternExcel({ rows, equips, products, vendors, todayStr }) {
  const wb = buildPatternWorkbook({ rows, equips, products, vendors });
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `패턴_거래처_제품_${todayStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ───────────────────────── 올리기 ─────────────────────────

/** 셀 값 — 숫자 · 글자 · 수식 결과 · 서식 글자 모두 평평하게 */
function cellVal(cell) {
  let v = cell?.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v instanceof Date) return v;
    if ('result' in v) v = v.result;
    else if (Array.isArray(v.richText)) v = v.richText.map((t) => t.text).join('');
    else if ('text' in v) v = v.text;
    else if ('error' in v) return '';
  }
  return typeof v === 'string' ? v.trim() : v;
}

const NUM_RE = /^-?\d+(\.\d+)?$/;
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, '');
const ymd = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
const str = (v) => (v instanceof Date ? ymd(v) : String(v ?? '').trim());
const roundTo = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
const sameNum = (a, b) => (a === null || a === undefined || a === '' ? null : Number(a)) === (b === null || b === undefined || b === '' ? null : Number(b));
const headMatches = (ws, cols) => cols.every((c, i) => norm(cellVal(ws.getCell(HEAD_ROW, i + 1))) === norm(c.name));

/**
 * 엑셀을 읽어 검사 — { errors: [{ sheet, cell, row, field, problem, fix }], changes: [{ kind, type, payload, label }], unchanged, sheets }
 *  kind: vendor | product | pattern,  type: create | update
 * ctx: { patterns, products, vendors, equips, perm: { vendor: {canCreate, canUpdate}, product: {...} } }
 */
export async function parsePatternExcel(file, ctx) {
  const errors = [];
  const addErr = (cols) => (sheet, row, colIdx, problem, fix) => {
    const has = colIdx !== null && colIdx !== undefined;
    errors.push({ sheet, cell: has ? `${colLetter(colIdx)}${row}` : `${row}행`, row, field: has ? cols[colIdx].name.replace(' *', '').replace(' (자동)', '') : '', problem, fix });
  };
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(await file.arrayBuffer());
  } catch {
    return { errors: [{ sheet: '-', cell: '-', row: 0, field: '파일', problem: '엑셀 파일(.xlsx)을 읽을 수 없습니다.', fix: '[엑셀 다운로드]로 받은 .xlsx 파일을 그대로 쓰세요. 다른 형식(.xls, .csv)은 엑셀에서 "다른 이름으로 저장 → Excel 통합 문서(.xlsx)"로 바꾸세요.' }], changes: [], unchanged: 0, sheets: [] };
  }
  const perm = ctx.perm ?? {};
  // 내려받을 때의 최종 수정 시각 — 없으면(예전 양식) 검사하지 않음
  const SNAP = new Map(); // `${종류}|${코드}` → { upd, sig }
  const snapWs = wb.getWorksheet(SHEET.snap);
  if (snapWs) snapWs.eachRow((row, rn) => { if (rn > 1) SNAP.set(`${cellVal(row.getCell(1))}|${String(cellVal(row.getCell(2))).toUpperCase()}`, { upd: String(cellVal(row.getCell(3)) ?? ''), sig: String(row.getCell(4).value ?? '') }); });
  // 그사이 화면에서 고쳐졌으면 — 엑셀에서 손대지 않은 줄은 'stale'(건너뜀, 화면 쪽 값 유지), 손댄 줄은 'conflict'(막음)
  let stale = 0;
  const conflictOf = (kind, code, updDt, sig) => {
    const sn = SNAP.get(`${kind}|${String(code).toUpperCase()}`);
    if (!sn || sn.upd === String(updDt ?? '')) return null;
    return sn.sig && sn.sig === sig ? 'stale' : 'conflict';
  };
  const CONFLICT_FIX = '[엑셀 다운로드]로 최신 파일을 다시 받아, 이 줄에서 고치려던 내용만 다시 적어 올리세요. (다른 사람이 고친 내용을 덮어쓰지 않도록 막았습니다)';
  const changes = { vendor: [], product: [], pattern: [] };
  let unchanged = 0;
  const sheetsRead = [];

  // 시트 나누기 — 4행 열 이름으로 종류를 알아냄(예전 양식의 [제품목록] · 안내 시트는 건너뜀)
  const groups = { vendor: [], product: [], pattern: [] };
  const skipped = [];
  // 열 이름이 깨진 시트도 어떤 시트였는지 알아보게 — 그 시트에만 있는 열 이름이 2개 이상 보이면
  const MARK = { pattern: ['패턴코드', '패턴명', '품명 (자동)', 'CP (%)', '속도 단위'], product: ['제품코드', '품명 *', '재질', '규격'], vendor: ['거래처코드', '거래처명 *', '사업자번호', '담당자 연락처'] };
  const looksLike = (ws, kind) => {
    const head = new Set();
    for (let r = 1; r <= 6; r += 1) ws.getRow(r).eachCell((c) => head.add(norm(cellVal(c))));
    return MARK[kind].filter((n) => head.has(norm(n))).length >= 2;
  };
  wb.eachSheet((ws) => {
    if (ws.name === SHEET.guide || ws.name === SHEET.snap || ws.name === '사용 방법' || ws.name === '제품목록') return;
    if (headMatches(ws, VENDOR_COLS)) groups.vendor.push(ws);
    else if (headMatches(ws, PRODUCT_COLS)) groups.product.push({ ws, cols: PRODUCT_COLS });
    else if (headMatches(ws, PRODUCT_COLS_V2)) groups.product.push({ ws, cols: PRODUCT_COLS_V2 }); // 예전 양식(침탄깊이 칸 없음)
    else if (headMatches(ws, PRODUCT_COLS_V1)) groups.product.push({ ws, cols: PRODUCT_COLS_V1 }); // 예전 양식(경도 칸 없음)
    else if (headMatches(ws, COLS) || /\(([A-Za-z0-9]+|공통)\)/.test(String(cellVal(ws.getCell('A1')) ?? '')) || looksLike(ws, 'pattern')) groups.pattern.push(ws);
    else if (looksLike(ws, 'vendor')) addErr(VENDOR_COLS)(ws.name, HEAD_ROW, null, '거래처 시트의 열 이름(4행)이 양식과 다릅니다.', '열을 끼워 넣거나 지우거나 순서를 바꾸지 마세요. [엑셀 다운로드]로 새 양식을 받아 값만 옮겨 적으세요.');
    else if (looksLike(ws, 'product')) addErr(PRODUCT_COLS)(ws.name, HEAD_ROW, null, '제품 시트의 열 이름(4행)이 양식과 다릅니다.', '열을 끼워 넣거나 지우거나 순서를 바꾸지 마세요. [엑셀 다운로드]로 새 양식을 받아 값만 옮겨 적으세요.');
    else skipped.push(ws.name); // 메모 등 직접 만든 시트 — 읽지 않음
  });
  const NUM_KINDS = ['num', 'temp', 'cp'];
  // 글자 칸이 엑셀에서 날짜로 바뀐 경우(품번 3-12 → 3월 12일 등) — 그대로 두면 엉뚱한 값이 저장됨. 줄마다 맨 먼저 검사
  const dateCheck = (add, sheet, rn, cols, vals) => vals.forEach((v, i) => {
    if (v instanceof Date && !NUM_KINDS.includes(cols[i].kind) && cols[i].kind !== 'ref') {
      add(sheet, rn, i, `엑셀이 이 칸의 값을 날짜(${ymd(v)})로 바꿔 버렸습니다.`, '칸을 고른 뒤 [셀 서식 → 텍스트]로 바꾸고 원래 값을 다시 적으세요(또는 맨 앞에 \' 를 붙여 \'3-12 처럼).');
    }
  });
  const rowsOf = (ws, cols) => {
    const out = [];
    for (let rn = FIRST_ROW; rn <= ws.rowCount; rn += 1) {
      const vals = cols.map((c, i) => cellVal(ws.getCell(rn, i + 1)));
      if (vals.every((v, i) => cols[i].kind === 'ref' || v === '' || v === null)) continue;
      out.push({ rn, vals });
    }
    return out;
  };
  const textCheck = (add, sheet, rn, i, c, s) => {
    if (c.req && !s) { add(sheet, rn, i, `${c.name.replace(' *', '')}이(가) 비어 있습니다.`, '꼭 적어야 하는 칸입니다.'); return false; }
    if (c.max && s.length > c.max) { add(sheet, rn, i, `${s.length}자입니다(최대 ${c.max}자).`, `${c.max}자 이내로 줄이세요.`); return false; }
    return true;
  };
  // raw: 셀 값(숫자면 그대로, 글자면 쉼표 빼고 숫자인지 확인) · scale: 소수 자릿수(DB와 같게 반올림)
  const numCheck = (add, sheet, rn, i, raw, max, example, scale = 2) => {
    const s = str(raw);
    if (s === '') return { ok: true, v: null };
    let n;
    if (typeof raw === 'number') n = raw;
    else {
      const txt = s.replace(/,/g, '');
      if (raw instanceof Date || !NUM_RE.test(txt)) { add(sheet, rn, i, `"${s}"는 숫자가 아닙니다.`, `숫자만 적으세요(단위 · 글자 빼고). 예: ${example}`); return { ok: false }; }
      n = Number(txt);
    }
    if (!Number.isFinite(n) || n < 0 || n > max) { add(sheet, rn, i, `${s}은(는) 범위를 벗어났습니다.`, `0 ~ ${max.toLocaleString()} 사이로 고치세요.`); return { ok: false }; }
    return { ok: true, v: roundTo(n, scale) };
  };

  // ════════ ① 거래처 ════════
  const vendorById = new Map(ctx.vendors.map((v) => [v.vendorId, v]));
  const vendorByCode = new Map(ctx.vendors.map((v) => [String(v.vendorCode).toUpperCase(), v]));
  const vRows = []; // { sheet, rn, cur, out }
  groups.vendor.forEach((ws) => {
    const add = addErr(VENDOR_COLS);
    sheetsRead.push(ws.name);
    const seen = new Map();
    rowsOf(ws, VENDOR_COLS).forEach(({ rn, vals }) => {
      const before = errors.length;
      dateCheck(add, ws.name, rn, VENDOR_COLS, vals);
      const out = {};
      let cur = null;
      let codeBad = false;
      VENDOR_COLS.forEach((c, i) => {
        const s = str(vals[i]);
        if (c.kind === 'code') {
          if (!s) return;
          const up = s.toUpperCase();
          cur = vendorByCode.get(up);
          if (!cur) { codeBad = true; add(ws.name, rn, i, `거래처코드 "${s}"인 거래처가 없습니다.`, '새 거래처면 코드 칸을 비우세요. 기존 거래처면 코드를 원래대로 되돌리세요.'); return; }
          if (seen.has(up)) { codeBad = true; add(ws.name, rn, i, `거래처코드 ${up}이(가) ${seen.get(up)}에도 있습니다.`, '같은 거래처는 한 줄에만 적으세요.'); return; }
          seen.set(up, `${rn}행`);
          return;
        }
        if (c.kind === 'list') {
          if (!s) { out[c.key] = ''; return; }
          const hit = c.list.find((x) => norm(x) === norm(s));
          if (!hit) { add(ws.name, rn, i, `구분 "${s}"는 쓸 수 없습니다.`, `${c.list.join(' · ')} 중에서 고르세요(비우면 매출처).`); return; }
          out[c.key] = hit;
          return;
        }
        if (c.kind === 'bizno') {
          if (!s) { out.bizNo = ''; return; }
          const d = s.replace(/\D/g, '');
          if (d.length !== 10) { add(ws.name, rn, i, `사업자번호 "${s}"가 숫자 10자리가 아닙니다.`, '숫자 10자리로 적으세요. 예: 123-45-67890 (모르면 비워 두세요)'); return; }
          out.bizNo = `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
          return;
        }
        if (textCheck(add, ws.name, rn, i, c, s)) out[c.key] = s;
      });
      // 다른 칸에 오류가 있어도 이름은 등록해 둔다 — 이름 겹침도 같이 알려 주고, 제품 · 패턴 시트에 "거래처 없음"이 줄줄이 나지 않게
      if (codeBad || (errors.length > before && !out.vendorName)) return;
      if (!out.vendorType) out.vendorType = cur?.vendorType || '매출처';
      vRows.push({ sheet: ws.name, rn, cur, out, sig: rowSig(vals, VENDOR_COLS) });
    });
  });
  // 이름 · 사업자번호 겹침 — 엑셀에 없는 거래처는 지금 이름 그대로 남는다고 보고 검사
  const vAdd = (sheet, rn, key, problem, fix) => addErr(VENDOR_COLS)(sheet, rn, VENDOR_COLS.findIndex((c) => c.key === key), problem, fix);
  const touchedVendor = new Set(vRows.filter((r) => r.cur).map((r) => r.cur.vendorId));
  const finalNames = new Map(); // norm(이름) → { where, vendor }
  ctx.vendors.filter((v) => !touchedVendor.has(v.vendorId)).forEach((v) => finalNames.set(norm(v.vendorName), { where: null, vendor: v }));
  const finalBiz = new Map();
  ctx.vendors.filter((v) => !touchedVendor.has(v.vendorId) && v.bizNo).forEach((v) => finalBiz.set(v.bizNo, { where: null, vendor: v }));
  vRows.forEach((r) => {
    const k = norm(r.out.vendorName);
    const hit = finalNames.get(k);
    if (hit) {
      if (hit.where) vAdd(r.sheet, r.rn, 'vendorName', `거래처명 "${r.out.vendorName}"이(가) ${hit.where}에도 있습니다.`, '같은 거래처는 한 줄에만 적으세요.');
      else vAdd(r.sheet, r.rn, 'vendorName', `이미 등록된 거래처입니다 (코드 ${hit.vendor.vendorCode}).`, r.cur ? '다른 거래처와 같은 이름으로는 바꿀 수 없습니다.' : '새 줄을 지우고, 코드가 있는 기존 줄을 쓰세요.');
    } else finalNames.set(k, { where: `[${r.sheet}] ${r.rn}행`, vendor: r.cur });
    if (r.out.bizNo) {
      const b = finalBiz.get(r.out.bizNo);
      if (b) vAdd(r.sheet, r.rn, 'bizNo', `사업자번호 ${r.out.bizNo}이(가) ${b.where ?? `거래처 ${b.vendor.vendorCode} ${b.vendor.vendorName}`}에도 있습니다.`, '사업자번호를 확인하세요(모르면 비워 두세요).');
      else finalBiz.set(r.out.bizNo, { where: `[${r.sheet}] ${r.rn}행`, vendor: r.cur });
    }
  });
  // 거래처 이름 → 키(기존: id:번호, 새로: new:이름) — 제품 · 패턴에서 씀. 이름을 바꾼 거래처는 옛 이름으로도 찾아짐
  const vendorKeyByName = new Map();
  const vendorFinalName = new Map();
  ctx.vendors.forEach((v) => { vendorKeyByName.set(norm(v.vendorName), `id:${v.vendorId}`); vendorFinalName.set(`id:${v.vendorId}`, v.vendorName); });
  vRows.forEach((r) => {
    const key = r.cur ? `id:${r.cur.vendorId}` : `new:${norm(r.out.vendorName)}`;
    vendorKeyByName.set(norm(r.out.vendorName), key);
    vendorFinalName.set(key, r.out.vendorName);
  });
  if (errors.length === 0) {
    vRows.forEach((r) => {
      const payload = { ...r.out, rowRef: `[${r.sheet}] ${r.rn}행` };
      VENDOR_COLS.forEach((c) => { if (c.kind !== 'code' && payload[c.key] === undefined) payload[c.key] = ''; });
      const label = `[${r.sheet}] ${r.rn}행 · ${r.out.vendorName}`;
      if (r.cur) {
        const same = VENDOR_COLS.every((c) => c.kind === 'code' || String(payload[c.key] ?? '') === String(r.cur[c.key] ?? ''));
        if (same) { unchanged += 1; return; }
        const cf = conflictOf('vendor', r.cur.vendorCode, r.cur.updDt, r.sig);
        if (cf === 'stale') { stale += 1; return; }
        if (cf) { vAdd(r.sheet, r.rn, 'vendorName', `엑셀을 받은 뒤에 누군가 화면에서 이 거래처(${r.cur.vendorCode})를 고쳤습니다.`, CONFLICT_FIX); return; }
        if (!perm.vendor?.canUpdate) { vAdd(r.sheet, r.rn, 'vendorName', '거래처를 고칠 권한이 없습니다.', '이 줄을 원래대로 되돌리거나, 관리자에게 [거래처관리] 수정 권한을 요청하세요.'); return; }
        changes.vendor.push({ kind: 'vendor', type: 'update', payload: { ...payload, vendorId: r.cur.vendorId, vendorCode: r.cur.vendorCode }, label: `${label} (${r.cur.vendorCode})` });
      } else {
        if (!perm.vendor?.canCreate) { vAdd(r.sheet, r.rn, 'vendorName', '거래처를 새로 등록할 권한이 없습니다.', '이 줄을 지우거나, 관리자에게 [거래처관리] 등록 권한을 요청하세요.'); return; }
        changes.vendor.push({ kind: 'vendor', type: 'create', payload: { ...payload, vendorCode: '', useYn: 'Y' }, label });
      }
    });
  }

  // ════════ ② 제품 ════════
  const productByCode = new Map(ctx.products.map((p) => [String(p.productCode).toUpperCase(), p]));
  const pRows = [];
  const vendorMissing = (sheet, add, rn, i, name, inPatternSheet) => add(sheet, rn, i, `거래처 "${name}"가 없습니다.`,
    `${inPatternSheet ? '목록에서 거래처를 고르거나, ' : ''}[① 거래처] 시트에 먼저 적으세요. 띄어쓰기 · (주) 표기도 같아야 합니다.`);
  groups.product.forEach(({ ws, cols }) => {
    const add = addErr(cols);
    sheetsRead.push(ws.name);
    const seen = new Map();
    const hasHard = cols.some((c) => c.hard);
    const hasDepth = cols.some((c) => c.depth);
    rowsOf(ws, cols).forEach(({ rn, vals }) => {
      const before = errors.length;
      dateCheck(add, ws.name, rn, cols, vals);
      const out = {};
      let cur = null;
      let codeBad = false;
      cols.forEach((c, i) => {
        const s = str(vals[i]);
        if (c.kind === 'code') {
          if (!s) return;
          const up = s.toUpperCase();
          cur = productByCode.get(up);
          if (!cur) { codeBad = true; add(ws.name, rn, i, `제품코드 "${s}"인 제품이 없습니다.`, '새 제품이면 코드 칸을 비우세요. 기존 제품이면 코드를 원래대로 되돌리세요.'); return; }
          if (seen.has(up)) { codeBad = true; add(ws.name, rn, i, `제품코드 ${up}이(가) ${seen.get(up)}에도 있습니다.`, '같은 제품은 한 줄에만 적으세요.'); return; }
          seen.set(up, `${rn}행`);
          return;
        }
        if (c.kind === 'vendor') {
          if (!s) { add(ws.name, rn, i, '거래처가 비어 있습니다.', '목록에서 거래처를 고르세요.'); return; }
          // 받을 때 그대로인 거래처 칸이면 지금 거래처 그대로(같은 파일에서 거래처 이름을 바꾸거나 맞바꿔도 제품이 딴 거래처로 옮겨 가지 않게)
          if (cur && norm(s) === norm(vendorById.get(cur.vendorId)?.vendorName ?? cur.vendorName)) { out.vendorKey = `id:${cur.vendorId}`; return; }
          const key = vendorKeyByName.get(norm(s));
          if (!key) { vendorMissing(ws.name, add, rn, i, s, false); return; }
          out.vendorKey = key;
          return;
        }
        if (c.kind === 'num') { const r = numCheck(add, ws.name, rn, i, vals[i], c.max, c.depth ? '0.8' : c.hard ? '55' : '450', c.scale ?? SCALE.num); if (r.ok) out[c.key] = r.v; return; }
        if (textCheck(add, ws.name, rn, i, c, s)) out[c.key] = s;
      });
      // 경도 · 침탄깊이 하한 ≤ 상한
      if (hasHard || hasDepth) {
        [['surfaceHardMin', 'surfaceHardMax', '표면경도'], ['coreHardMin', 'coreHardMax', '심부경도'], ['caseDepthMin', 'caseDepthMax', '침탄깊이']].forEach(([lo, hi, label]) => {
          if (out[lo] != null && out[hi] != null && out[lo] > out[hi]) {
            add(ws.name, rn, cols.findIndex((c) => c.key === lo), `${label} 하한(${out[lo]})이 상한(${out[hi]})보다 큽니다.`, '하한과 상한을 맞게 적으세요.');
          }
        });
      }
      if (codeBad || (errors.length > before && !(out.vendorKey && out.partNo))) return;
      out.material = (out.material ?? '').toUpperCase(); // 서버도 재질은 대문자로 저장
      // 예전 양식(경도 · 침탄깊이 칸 없음) — 지금 값을 그대로 둔다
      if (!hasHard) HARD_KEYS.forEach((k) => { out[k] = cur?.[k] ?? null; });
      if (!hasDepth) DEPTH_KEYS.forEach((k) => { out[k] = cur?.[k] ?? null; });
      pRows.push({ sheet: ws.name, rn, cur, out, sig: rowSig(vals, cols) });
    });
  });
  // 같은 거래처 + 품번 겹침
  const touchedProduct = new Set(pRows.filter((r) => r.cur).map((r) => r.cur.productId));
  const productByKey = new Map(); // `${vendorKey}|${norm(품번)}` → { productId|null, productName, where }
  ctx.products.filter((p) => !touchedProduct.has(p.productId)).forEach((p) => productByKey.set(`id:${p.vendorId}|${norm(p.partNo)}`, { productId: p.productId, productName: p.productName, where: null, code: p.productCode }));
  const pAdd = addErr(PRODUCT_COLS);
  pRows.forEach((r) => {
    const k = `${r.out.vendorKey}|${norm(r.out.partNo)}`;
    const hit = productByKey.get(k);
    if (hit) {
      if (hit.where) pAdd(r.sheet, r.rn, PIDX.partNo, `같은 거래처에 같은 품번 "${r.out.partNo}"이(가) ${hit.where}에도 있습니다.`, '같은 제품은 한 줄에만 적으세요.');
      else pAdd(r.sheet, r.rn, PIDX.partNo, `이 거래처에 품번 "${r.out.partNo}"이(가) 이미 등록되어 있습니다 (제품코드 ${hit.code}).`,
        r.cur ? '다른 제품과 같은 품번으로는 바꿀 수 없습니다.' : '새 줄을 지우고, 제품코드가 있는 기존 줄을 쓰세요.');
    } else productByKey.set(k, { productId: r.cur?.productId ?? null, productName: r.out.productName, where: `[${r.sheet}] ${r.rn}행`, code: r.cur?.productCode });
  });
  if (errors.length === 0) {
    pRows.forEach((r) => {
      const vk = r.out.vendorKey;
      const payload = {
        vendorId: vk.startsWith('id:') ? Number(vk.slice(3)) : null, vendorName: vendorFinalName.get(vk),
        partNo: r.out.partNo, productName: r.out.productName, material: r.out.material ?? '', spec: r.out.spec ?? '',
        chargeWeightKg: r.out.chargeWeightKg ?? null, remark: r.out.remark ?? '', rowRef: `[${r.sheet}] ${r.rn}행`,
        ...Object.fromEntries([...HARD_KEYS, ...DEPTH_KEYS].map((k) => [k, r.out[k] ?? null])),
      };
      const label = `[${r.sheet}] ${r.rn}행 · ${payload.vendorName} · ${payload.partNo} ${payload.productName}`;
      if (r.cur) {
        const same = payload.vendorId === r.cur.vendorId && ['partNo', 'productName', 'material', 'spec', 'remark'].every((k) => String(payload[k] ?? '') === String(r.cur[k] ?? ''))
          && sameNum(payload.chargeWeightKg, r.cur.chargeWeightKg) && [...HARD_KEYS, ...DEPTH_KEYS].every((k) => sameNum(payload[k], r.cur[k]));
        if (same) { unchanged += 1; return; }
        const cf = conflictOf('product', r.cur.productCode, r.cur.updDt, r.sig);
        if (cf === 'stale') { stale += 1; return; }
        if (cf) { pAdd(r.sheet, r.rn, PIDX.partNo, `엑셀을 받은 뒤에 누군가 화면에서 이 제품(${r.cur.productCode})을 고쳤습니다.`, CONFLICT_FIX); return; }
        if (!perm.product?.canUpdate) { pAdd(r.sheet, r.rn, PIDX.partNo, '제품을 고칠 권한이 없습니다.', '이 줄을 원래대로 되돌리거나, 관리자에게 [제품관리] 수정 권한을 요청하세요.'); return; }
        changes.product.push({ kind: 'product', type: 'update', payload: { ...payload, productId: r.cur.productId, productCode: r.cur.productCode }, label: `${label} (${r.cur.productCode})` });
      } else {
        if (!perm.product?.canCreate) { pAdd(r.sheet, r.rn, PIDX.partNo, '제품을 새로 등록할 권한이 없습니다.', '이 줄을 지우거나, 관리자에게 [제품관리] 등록 권한을 요청하세요.'); return; }
        changes.product.push({ kind: 'product', type: 'create', payload: { ...payload, productCode: '', useYn: 'Y' }, label });
      }
    });
  }
  const vendorsOfPart = new Map(); // norm(품번) → 거래처 이름들(안내용)
  productByKey.forEach((_, k) => {
    const [vk, part] = [k.slice(0, k.lastIndexOf('|')), k.slice(k.lastIndexOf('|') + 1)];
    vendorsOfPart.set(part, [...(vendorsOfPart.get(part) ?? []), vendorFinalName.get(vk)]);
  });

  // ════════ ③ 패턴 ════════
  const equipByCode = new Map(ctx.equips.map((e) => [e.code, e]));
  const equipByName = new Map(ctx.equips.map((e) => [norm(e.name), e.code]));
  const byCode = new Map(ctx.patterns.map((p) => [String(p.patternCode).toUpperCase(), p]));
  const seenCodes = new Map();
  const add = addErr(COLS);
  groups.pattern.forEach((ws) => {
    const name = ws.name;
    // 호기 — 1행 제목의 (MBF1) / (공통), 없으면 시트 이름
    const title = String(cellVal(ws.getCell('A1')) ?? '');
    const m = title.match(/\(([A-Za-z0-9]+|공통)\)/);
    const bare = norm(name).replace(/^③/, '');
    let code = null;
    if (m) code = m[1] === '공통' ? '' : m[1].toUpperCase();
    else if (bare === '공통') code = '';
    else if (equipByName.has(bare)) code = equipByName.get(bare);
    if (code === null || (code && !equipByCode.has(code))) {
      add(name, 1, null, `이 시트가 어느 호기 패턴인지 알 수 없습니다(1행 제목: "${title || '비어 있음'}").`, '1행 제목의 "(MBF1)"처럼 호기 표시를 되살리거나, 시트 이름을 "1호기" · "공통"처럼 바꾸세요. 쓰지 않는 시트면 지우세요.');
      return;
    }
    const bad = COLS.findIndex((c, i) => norm(cellVal(ws.getCell(HEAD_ROW, i + 1))) !== norm(c.name));
    if (bad >= 0) {
      add(name, HEAD_ROW, bad, `열 이름이 "${cellVal(ws.getCell(HEAD_ROW, bad + 1)) || '비어 있음'}"입니다(원래 "${COLS[bad].name}").`, '열을 끼워 넣거나 지우거나 순서를 바꾸지 마세요. [엑셀 다운로드]로 새 양식을 받아 값만 옮겨 적으세요.');
      return;
    }
    sheetsRead.push(name);
    const zc = code ? zonesOf(code) : { quench: 5, temper: 5 };
    const eqLabel = code ? (equipByCode.get(code)?.name ?? code) : '공통';
    rowsOf(ws, COLS).forEach(({ rn, vals }) => {
      const before = errors.length;
      dateCheck(add, name, rn, COLS, vals);
      const out = { equipCode: code, rowRef: `[${name}] ${rn}행` };
      COLS.forEach((c, i) => {
        const s = str(vals[i]);
        if (c.kind === 'ref') return;
        if (c.kind === 'code') {
          if (!s) return;
          const up = s.toUpperCase();
          if (!/^[A-Z0-9_-]{1,20}$/.test(up)) { add(name, rn, i, `패턴코드 "${s}"에 쓸 수 없는 글자가 있습니다.`, '영문 · 숫자 · - · _ 만 20자 이내로 쓰거나, 새 패턴이면 비워 두세요.'); return; }
          if (!byCode.has(up)) { add(name, rn, i, `패턴코드 "${s}"인 패턴이 없습니다.`, '새 패턴이면 패턴코드 칸을 비우세요(코드 자동). 기존 패턴이면 코드를 원래대로 되돌리세요.'); return; }
          if (seenCodes.has(up)) { add(name, rn, i, `패턴코드 ${up}이(가) ${seenCodes.get(up)}에도 있습니다.`, '같은 패턴은 한 줄에만 적으세요. 복사해서 만든 줄이면 그 줄의 패턴코드를 지우세요(새 패턴이 됨).'); return; }
          seenCodes.set(up, `[${name}] ${rn}행`);
          out.patternCode = up;
          return;
        }
        if (c.kind === 'text') { if (textCheck(add, name, rn, i, c, s)) out[c.key] = s; return; }
        if (c.kind === 'vendor') { out.vendorName = s; return; }
        if (c.kind === 'part') { out.partNo = s; return; }
        if (c.kind === 'unit') {
          if (!s) { out.speedUnit = 'Hz'; return; }
          const u = SPEED_UNITS.find((x) => norm(x) === norm(s));
          if (!u) { add(name, rn, i, `속도 단위 "${s}"는 쓸 수 없습니다.`, 'Hz · mm/min · m/h 중 하나를 목록에서 고르세요(비우면 Hz).'); return; }
          out.speedUnit = u;
          return;
        }
        // 숫자 칸
        const off = c.kind === 'temp' && c.zone > zc[c.furnace];
        if (s === '') { out[c.key] = null; return; }
        if (off) { add(name, rn, i, `${eqLabel}에는 ${c.furnace === 'quench' ? '소입로' : '소려로'} ${c.zone}존이 없는데 값(${s})이 있습니다.`, '이 칸(회색)은 비워 두세요. 다른 호기 패턴이면 그 호기 시트로 옮기세요.'); return; }
        const max = c.kind === 'temp' ? MAX_TEMP : c.kind === 'cp' ? MAX_CP : c.max;
        const r = numCheck(add, name, rn, i, vals[i], max, c.kind === 'cp' ? '0.85' : c.kind === 'temp' ? '860' : '12.5', SCALE[c.kind]);
        if (r.ok) out[c.key] = r.v;
      });
      // 거래처 · 품번 → 제품(엑셀에서 새로 적은 거래처 · 제품 포함)
      const vi = IDX.vendorName;
      const pi = IDX.partNo;
      const cur = out.patternCode ? byCode.get(out.patternCode) : null;
      // 받을 때 그대로인 거래처 · 품번 칸이면 지금 제품 그대로(같은 파일에서 거래처 이름 · 품번을 고쳐도 패턴이 따라감)
      const keep = cur && out.vendorName && out.partNo && norm(out.vendorName) === norm(cur.vendorName) && norm(out.partNo) === norm(cur.partNo);
      let vk = keep ? `id:${cur.vendorId}` : null;
      if (keep) { /* 아래에서 cur 제품 그대로 */ } else if (!out.vendorName) add(name, rn, vi, '거래처가 비어 있습니다.', '목록에서 거래처를 고르세요.');
      else {
        vk = vendorKeyByName.get(norm(out.vendorName));
        if (!vk) vendorMissing(name, add, rn, vi, out.vendorName, true);
      }
      let prod = keep ? { productId: cur.productId, productName: cur.productName } : null;
      if (keep) { /* 그대로 */ } else if (!out.partNo) add(name, rn, pi, '품번이 비어 있습니다.', '목록에서 품번을 고르세요.');
      else if (vk && !(vals[pi] instanceof Date)) { // 날짜로 바뀐 품번은 위에서 이미 알림
        prod = productByKey.get(`${vk}|${norm(out.partNo)}`);
        if (!prod) {
          const other = (vendorsOfPart.get(norm(out.partNo)) ?? []).filter(Boolean);
          add(name, rn, pi, `품번 "${out.partNo}"이(가) 거래처 "${out.vendorName}"에 없습니다.`,
            other.length ? `이 품번은 "${other.join(', ')}" 거래처 제품입니다. 거래처를 맞추거나, [② 제품] 시트에 이 거래처로 품번을 추가하세요.` : '[② 제품] 시트에 이 거래처로 품번을 먼저 적으세요.');
        }
      }
      if (errors.length > before) return;
      // 등록 / 수정 / 그대로
      const payload = {
        patternCode: out.patternCode ?? '', patternName: out.patternName ?? '', productId: prod.productId, equipCode: code,
        vendorName: vendorFinalName.get(vk), partNo: out.partNo,
        chargeWeightKg: out.chargeWeightKg ?? null,
        q1Zone: out.q1Zone ?? null, q2Zone: out.q2Zone ?? null, q3Zone: out.q3Zone ?? null, q4Zone: out.q4Zone ?? null, q5Zone: out.q5Zone ?? null,
        quenchSpeed: out.quenchSpeed ?? null, cp: out.cp ?? null,
        t1Zone: out.t1Zone ?? null, t2Zone: out.t2Zone ?? null, t3Zone: out.t3Zone ?? null, t4Zone: out.t4Zone ?? null, t5Zone: out.t5Zone ?? null,
        temperSpeed: out.temperSpeed ?? null, speedUnit: out.speedUnit ?? 'Hz', remark: out.remark ?? '', rowRef: out.rowRef,
      };
      const label = `[${name}] ${rn}행 · ${out.partNo} ${prod.productName ?? ''}${payload.patternName ? ` · ${payload.patternName}` : ''}`;
      const CMP = ['patternName', 'productId', 'equipCode', 'chargeWeightKg', 'q1Zone', 'q2Zone', 'q3Zone', 'q4Zone', 'q5Zone', 'quenchSpeed', 'cp', 't1Zone', 't2Zone', 't3Zone', 't4Zone', 't5Zone', 'temperSpeed', 'speedUnit', 'remark'];
      if (cur) {
        payload.patternId = cur.patternId;
        payload.useYn = cur.useYn ?? 'Y';
        const same = CMP.every((k) => {
          const a = payload[k]; const b = cur[k];
          if (typeof a === 'number' || (a === null && typeof b === 'number')) return sameNum(a, b);
          return String(a ?? '') === String(b ?? '');
        });
        if (same) unchanged += 1;
        else if (conflictOf('pattern', cur.patternCode, cur.updDt, rowSig(vals, COLS, code)) === 'stale') stale += 1;
        else if (conflictOf('pattern', cur.patternCode, cur.updDt, rowSig(vals, COLS, code))) add(name, rn, IDX.patternCode, `엑셀을 받은 뒤에 누군가 화면에서 이 패턴(${cur.patternCode})을 고쳤습니다.`, CONFLICT_FIX);
        else if (perm.pattern && !perm.pattern.canUpdate) add(name, rn, IDX.patternCode, '패턴을 고칠 권한이 없습니다.', '이 줄을 원래대로 되돌리거나, 관리자에게 [패턴관리] 수정 권한을 요청하세요.');
        else changes.pattern.push({ kind: 'pattern', type: 'update', payload, label: `${label} (${cur.patternCode})` });
      } else if (perm.pattern && !perm.pattern.canCreate) {
        add(name, rn, IDX.patternCode, '패턴을 새로 등록할 권한이 없습니다.', '이 줄을 지우거나, 관리자에게 [패턴관리] 등록 권한을 요청하세요.');
      } else {
        payload.useYn = 'Y';
        changes.pattern.push({ kind: 'pattern', type: 'create', payload, label: `${label}${out.patternCode ? ` (새 코드 ${out.patternCode})` : ''}` });
      }
    });
  });
  if (!sheetsRead.length && !errors.length) errors.push({ sheet: '-', cell: '-', row: 0, field: '시트', problem: '거래처 · 제품 · 패턴 시트를 하나도 찾지 못했습니다.', fix: '[엑셀 다운로드]로 받은 양식에 값을 적어 올리세요.' });
  const all = errors.length ? [] : [...changes.vendor, ...changes.product, ...changes.pattern];
  return { errors, changes: all, unchanged, stale, sheets: sheetsRead, skipped };
}

export { COLS, VENDOR_COLS, PRODUCT_COLS, SHEET, colLetter, FIRST_ROW, HEAD_ROW };
