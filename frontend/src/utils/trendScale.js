// TREND 차트 값 보정 / 색상 규칙 — sample_pro main_1/monitor/trend.jsp 이식.
// 원본은 이 로직이 buildKpiCards/buildMainChart/ExcelExportService 3곳에 중복돼 있었는데
// 여기서는 하나로 모았다.
//
// 이중보정 방지: tb_temp_tag.scale이 설정된 태그(예: MBF1 계열 — "+50"/"-100"/"*0.01"/"/2")는
// C# TempMonitorService가 tb_temp_snapshot에 적재하는 시점에 이미 그 보정을 적용해 저장한다
// (schema 주석: "스냅샷 저장 전 원시값에 적용할 보정식"). trend.jsp의 MBF별 하드코딩 보정
// (아래 규칙들)은 scale 컬럼이 없던 시절/없는 태그(MBF6~12 일부)를 위한 별도 경로였고,
// 실제로 MBF1 태그는 이 하드코딩 규칙 어디에도 안 걸린다 — 즉 원래도 "같은 태그에 두 메커니즘이
// 같이 걸리는" 설계가 아니었다. scale이 설정된 태그에 아래 하드코딩 규칙까지 적용하면 이미
// 보정된 값을 또 보정하게 되므로, scale이 있으면 원시값을 그대로 쓰고 하드코딩 규칙은 건너뛴다.

export const EQUT_MAP = {
  MBF1: '2420M001', MBF2: '2420M002', MBF3: '2420M003',
  MBF4: '2420M004', MBF5: '2420M005', MBF6: '2420M011',
  MBF7: '2420M006', MBF8: '2420M007', MBF9: '2420M008',
  MBF10: '2420M009', MBF11: '2420M010', MBF12: '2421M002',
};

// 기본 선 색 — 단정한 색(남색 · 갈색 · 청록 · 올리브 · 자주 · 회청). 사용자는 펜 설정에서 바꿀 수 있다
export const COLORS = [
  '#2f5b9a', '#9a6440', '#2c6b66', '#6b7a3a',
  '#7a5a86', '#5c6b7a', '#4f7cb8', '#bf8f6b',
  '#56806f', '#8b6f94', '#7a8591', '#1f3a5f',
];

/*
 * 종류별 기본 색 — 설비(호기)가 달라도 같은 종류 · 같은 존은 같은 색이라 호기를 바꿔 봐도 눈에 익은 색 그대로.
 *  소입(가열 · 침탄) 존 = 남색 계열(1존 진하게 → 뒤 존 연하게), 소려 존 = 갈색 계열, 유조 = 올리브, CP = 청록,
 *  유량 = RX 올리브 · C3H8 자주 · 그 밖 회청. SP는 같은 존 PV와 같은 색(점선으로 구분).
 */
const KIND = {
  quench: ['#1f3a5f', '#2f5b9a', '#4f7cb8', '#7a9cc9', '#9fb6d6', '#5b6f86'],
  temper: ['#6e4426', '#9a6440', '#bf8f6b', '#d2ae92'],
  oil: '#5b6b3a',
  cool: '#7a8591',
  cp: '#2c6b66',
  rx: '#6b7a3a',
  c3h8: '#7a5a86',
  flow: '#5c6b7a',
};
/** 이 색들은 이미 단정하게 맞춘 값이라 화면에서 다시 흐리게(mute) 바꾸지 않는다 */
export const CALM_COLORS = new Set([...COLORS, ...KIND.quench, ...KIND.temper, KIND.oil, KIND.cool, KIND.cp, KIND.rx, KIND.c3h8, KIND.flow]);
const TYPE_PALETTES = {
  ct_pv: KIND.quench,
  uj_pv: [KIND.oil],
  ct_c3h8: [KIND.c3h8],
  c3h8: [KIND.c3h8],
  cp_pv: [KIND.cp],
};

function nameOf(t) {
  return (t.trendName || t.tagName || t.colName || '').toLowerCase();
}

export function getEquipFromTag(t) {
  if (t.equipId) return t.equipId;
  const name = (t.tagName || '').toUpperCase();
  let m = name.match(/MBF[_-](\d+)/);
  if (!m) m = name.match(/MBF(\d+)/);
  return m ? 'MBF' + m[1] : null;
}

export function isCpTag(t) {
  const name = nameOf(t);
  return name.split(/[_\s]+/).includes('cp') || /cp.*pv|pv.*cp/.test(name);
}

export function isFlowTag(t) {
  return /flow|gas|유량|n2|nh3|rx|flw|air|c3h8/.test(nameOf(t));
}

export function isSpTag(t) {
  return nameOf(t).split(/[_\s]+/).includes('sp');
}

/**
 * rawValue: tb_temp_snapshot에 저장된 원시값(서버는 더 이상 어떤 보정도 하지 않는다).
 * t.scale이 설정된 태그는 적재 시점에 이미 보정이 끝난 값이므로 그대로 반환하고,
 * scale이 없는 레거시 태그만 trend.jsp의 MBF별 하드코딩 보정을 적용한다.
 */
export function applyValueCorrection(rawValue, t) {
  if (t && t.scale != null && String(t.scale).trim() !== '') return rawValue;
  let v = rawValue;
  const name = nameOf(t);
  if (isFlowTag(t) && !isNaN(v)) {
    if (v > 30000) return NaN;
    const mbf5 = /[_-]5([_-]|$)/.test(name);
    const mbf7 = /[_-]7([_-]|$)/.test(name);
    const mbf8 = /[_-]8([_-]|$)/.test(name);
    const mbf9 = /[_-]9([_-]|$)/.test(name);
    const mbf10 = /[_-]10([_-]|$)/.test(name);
    const mbf11 = /[_-]11([_-]|$)/.test(name);
    const mbf2 = /[_-]2([_-]|$)/.test(name);
    const mbf6 = /[_-]6([_-]|$)/.test(name);
    const mbf12 = /[_-]12([_-]|$)/.test(name);
    if (/c3h8/.test(name)) {
      v = mbf7 ? v / 200
        : (mbf5 || mbf8 || mbf10 || mbf11) ? v * 0.00125
        : mbf9 ? v * 0.0049
        : mbf12 ? v * 0.1
        : mbf2 ? v * 0.00152
        : mbf6 ? v * 0.01
        : (v / 1000) * 3.1;
    } else {
      v = v >= 1000 ? v / 1000 : v / 100;
    }
  }
  if (!isNaN(v) && /cp.*pv|pv.*cp/.test(name) && /[_-]7([_-]|$)|[_-]9([_-]|$)/.test(name)) v *= 2;
  if (!isNaN(v) && /유조.*pv|pv.*유조|침탄.*pv|pv.*침탄/.test(name) && /[_-]8([_-]|$)/.test(name)) v /= 10;
  if (!isNaN(v) && /유조.*sp|sp.*유조|침탄.*sp|sp.*침탄/.test(name) && /[_-]8([_-]|$)/.test(name)) v /= 10;
  if (!isNaN(v) && /유조.*sp|sp.*유조/.test(name) && /[_-]9([_-]|$)/.test(name)) v += 9;
  if (!isNaN(v) && /cp.*pv|pv.*cp/.test(name) && /[_-]9([_-]|$)/.test(name) && v >= 60) v = 0;
  if (!isNaN(v) && /nh3/.test(name) && /[_-]9([_-]|$)/.test(name)) v /= 100;
  if (!isNaN(v) && /nh3/.test(name) && /[_-]10([_-]|$)/.test(name)) v /= 10;
  if (!isNaN(v) && /유조.*온도|온도.*유조/.test(name) && /[_-]9([_-]|$)/.test(name)) v -= 9;
  if (!isNaN(v) && /유조.*온도|온도.*유조/.test(name) && /[_-]7([_-]|$)/.test(name)) v += 8;
  return v;
}

export function buildTagColorMap(tags) {
  const map = {};
  const counter = {};
  let otherIdx = 0;
  tags.forEach((t) => {
    const equip = getEquipFromTag(t);
    if (equip === 'MBF6' || equip === 'MBF11') return; // 6/11호기는 tagColor()에서 개별 처리
    const name = nameOf(t);
    let group = null;
    if (/침탄.*pv|pv.*침탄/.test(name)) group = 'ct_pv';
    else if (/유조.*pv|pv.*유조/.test(name)) group = 'uj_pv';
    else if (/침탄.*c3h8|c3h8.*침탄/.test(name)) group = 'ct_c3h8';
    else if (/c3h8/.test(name)) group = 'c3h8';
    else if (/cp.*pv|pv.*cp/.test(name)) group = 'cp_pv';
    if (group) {
      const idx = counter[group] || 0;
      map[t.colName] = TYPE_PALETTES[group][idx % TYPE_PALETTES[group].length];
      counter[group] = idx + 1;
    } else {
      map[t.colName] = COLORS[otherIdx % COLORS.length];
      otherIdx += 1;
    }
  });
  return map;
}

/** 이름으로 종류를 알아내 종류 색을 돌려준다(모르면 null) */
function kindColor(t) {
  const n = nameOf(t);
  const zm = n.match(/(\d+)\s*(?:존|실|zone)/) || n.match(/(?:zone|room)\s*_?(\d+)/);
  const z = zm ? Math.max(1, Number(zm[1])) - 1 : 0;
  if (isFlowTag(t) || /c3h8/.test(n)) {
    if (/c3h8|프로판/.test(n)) return KIND.c3h8;
    if (/rx/.test(n)) return KIND.rx;
    return KIND.flow;
  }
  if (isCpTag(t)) return KIND.cp;
  if (/소려|temper|템퍼/.test(n)) return KIND.temper[z % KIND.temper.length];
  if (/유조|oil/.test(n)) return KIND.oil;
  if (/냉각|cool/.test(n)) return KIND.cool;
  if (/소입|quench|침탄|가열|room|\d\s*실/.test(n)) return KIND.quench[z % KIND.quench.length];
  return null;
}

export function tagColor(t, tagColorMap, allTags) {
  const kind = t ? kindColor(t) : null;
  if (kind) return kind;
  const equip = getEquipFromTag(t);
  const idxOf = () => {
    const i = allTags.indexOf(t);
    return i >= 0 ? i : 0;
  };
  if (equip === 'MBF11') {
    const n = nameOf(t);
    if (/1실.*온도.*pv|room1.*temp.*pv/.test(n)) return '#FF1744';
    if (/2실.*온도.*pv|room2.*temp.*pv/.test(n)) return '#FF6D00';
    if (/냉각.*pv|cool.*temp.*pv/.test(n)) return '#FFD600';
    if (/1실.*cp.*pv|room1.*cp.*pv/.test(n)) return '#00E5FF';
    if (/2실.*cp.*pv|room2.*cp.*pv/.test(n)) return '#2979FF';
    if (/1실.*온도.*sp|room1.*temp.*sp/.test(n)) return '#FF80AB';
    if (/2실.*온도.*sp|room2.*temp.*sp/.test(n)) return '#FFAB40';
    if (/냉각.*sp|cool.*temp.*sp/.test(n)) return '#FFF176';
    if (/1실.*cp.*sp|room1.*cp.*sp/.test(n)) return '#80D8FF';
    if (/2실.*cp.*sp|room2.*cp.*sp/.test(n)) return '#82B1FF';
    if (/1실.*c3h8|room1.*c3h8/.test(n)) return '#00E676';
    if (/2실.*c3h8|room2.*c3h8/.test(n)) return '#AA00FF';
    return COLORS[idxOf() % COLORS.length];
  }
  if (equip === 'MBF6') {
    const n = nameOf(t);
    if (/침탄2.*pv|pv.*침탄2/.test(n)) return '#00FF7F';
    if (/침탄.*pv|pv.*침탄/.test(n)) return '#FF1744';
    if (/유조.*pv|pv.*유조/.test(n)) return '#4ADE80';
    if (/침탄.*c3h8|c3h8.*침탄/.test(n)) return '#A855F7';
    if (/c3h8/.test(n)) return '#F472B6';
    if (/cp.*pv|pv.*cp/.test(n)) return '#22D3EE';
    return COLORS[idxOf() % COLORS.length];
  }
  if (t && t.colName && tagColorMap[t.colName]) return tagColorMap[t.colName];
  return COLORS[idxOf() % COLORS.length];
}

/** tb_temp_snapshot 행에서 태그 값을 꺼낸다 (colName 우선, tagName 대체). */
export function getSnapshotValue(row, t) {
  if (!row || !t) return NaN;
  const col = t.colName || null;
  const name = t.tagName || null;
  if (col && Object.prototype.hasOwnProperty.call(row, col)) return row[col];
  if (name && Object.prototype.hasOwnProperty.call(row, name)) return row[name];
  if (col && Object.prototype.hasOwnProperty.call(row, col.toLowerCase())) return row[col.toLowerCase()];
  return NaN;
}

export function parseTs(v) {
  if (!v) return null;
  if (typeof v === 'number') return v > 100000000000 ? v : v * 1000;
  const s = typeof v === 'string' ? (v.includes('T') ? v : v.replace(' ', 'T')) : null;
  if (!s) return null;
  const t = Date.parse(s);
  return isNaN(t) ? null : t;
}
