import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../../components/ui/Modal';
import { getEquipFromTag, isCpTag, isFlowTag, isSpTag } from '../../utils/trendScale';
import './TrendSettingModal.css';

/*
 * TREND > 트렌드 설정 — 설비마다 펜(태그 선) 색 · 이름 · 들어갈 Y축, Y축 1~3개의 이름 · 범위, X축 표시를 정한다.
 *  - 색 · 축 설정은 ez_scada.tb_trend_cfg에 설비별 JSON으로 저장(모든 PC · 사용자가 같이 본다)
 *  - 펜 이름은 tb_temp_tag.trend_name을 바로 고친다. 이름 글자(CP · SP · 유량)로 값 보정 · 점선이 정해지므로
 *    그 판별이 바뀌면 저장 전에 한 번 묻는다. 예시 펜(태그 표에 없음)만 JSON의 names에 둔다.
 *
 * cfg JSON 형식(v1):
 *   { v: 1, axisCount: 1~3,
 *     yAxes: [{ title, min, max, tick }] × 3   (min · max · tick이 null이면 자동)
 *     xAxis: { format: 'mdhm' | 'hm' | 'hms', tick: 분(0 = 자동), grid: true|false },
 *     pens: { [colName]: { color, axis: 1~3 } },
 *     names: { [colName]: '이름' } }            (예시 펜 전용)
 */

export const TREND_EQUIPS = ['MBF1', 'MBF2', 'MBF3', 'MBF4', 'MBF5', 'MBF6'];
export const X_FORMATS = { mdhm: '{value:%m/%d %H:%M}', hm: '{value:%H:%M}', hms: '{value:%H:%M:%S}' };
const X_FORMAT_OPTS = [{ k: 'mdhm', label: '월/일 시:분' }, { k: 'hm', label: '시:분' }, { k: 'hms', label: '시:분:초' }];
const X_TICK_OPTS = [{ k: 0, label: '자동' }, { k: 10, label: '10분' }, { k: 30, label: '30분' }, { k: 60, label: '1시간' }, { k: 180, label: '3시간' }];

// 선 색 — 흰 바탕에서 읽히는 차분한 톤. 마우스로 고르고, 없으면 '다른 색'(색 고르기 창)
const PALETTE = [
  '#1d2530', '#4d5966', '#8a939e', '#1f3b63', '#2c6fb7', '#5b8fd1', '#0e7490', '#0f766e',
  '#2f8f5b', '#6a9a3a', '#a16207', '#d4932c', '#c2410c', '#d0342c', '#b4544f', '#be185d',
  '#9d4edd', '#6d28d9', '#7c6f64', '#3f6212',
];

export const DEFAULT_Y = [
  { title: '온도', min: 0, max: 1000, tick: 100 },
  { title: 'CP', min: 0, max: 2, tick: 0.2 },
  { title: 'C3H8', min: 0, max: 10, tick: 1 },
];

/** 이름 글자로 정하던 원래 축 — 1: 온도, 2: CP · 유량, 3: C3H8 유량 */
export function defaultAxisOf(t) {
  const flow = isFlowTag(t);
  if (flow && /c3h8/.test((t.trendName || t.tagName || t.colName || '').toLowerCase())) return 3;
  return flow || isCpTag(t) ? 2 : 1;
}

export function defaultCfg() {
  return { v: 1, axisCount: 3, yAxes: DEFAULT_Y.map((a) => ({ ...a })), xAxis: { format: 'mdhm', tick: 0, grid: false }, pens: {}, names: {} };
}

/** 저장된 JSON 문자열 → 빠진 값은 기본값으로 채운 설정 */
export function parseCfg(json) {
  const base = defaultCfg();
  if (!json) return base;
  try {
    const c = typeof json === 'string' ? JSON.parse(json) : json;
    return {
      ...base,
      ...c,
      axisCount: Math.min(3, Math.max(1, Number(c.axisCount) || base.axisCount)),
      yAxes: [0, 1, 2].map((i) => ({ ...base.yAxes[i], ...(c.yAxes?.[i] ?? {}) })),
      xAxis: { ...base.xAxis, ...(c.xAxis ?? {}) },
      pens: c.pens ?? {},
      names: c.names ?? {},
    };
  } catch (e) {
    return base;
  }
}

const isDemoTag = (t) => String(t.tempId ?? '').startsWith('demo-');
const kindText = (t) => [isCpTag(t) && 'CP', isSpTag(t) && 'SP(점선)', isFlowTag(t) && '유량'].filter(Boolean).join(' · ') || '온도';
const numOrNull = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));

/** 색 고르기 — 색 칸을 누르면 아래에 팔레트. '다른 색'은 브라우저 색 고르기 창(마우스로) */
function ColorPick({ value, onChange, label }) {
  const [pos, setPos] = useState(null); // 열려 있으면 화면 좌표 — 표의 스크롤 칸에 잘리지 않게 body에 띄운다
  const boxRef = useRef(null);
  const popRef = useRef(null);
  const open = pos != null;
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!boxRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setPos(null); };
    const shut = () => setPos(null);
    document.addEventListener('mousedown', close);
    window.addEventListener('resize', shut);
    document.addEventListener('scroll', shut, true);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('resize', shut);
      document.removeEventListener('scroll', shut, true);
    };
  }, [open]);
  const toggle = () => {
    if (open) { setPos(null); return; }
    // 화면 크기(zoom) 설정이 걸려 있으면 좌표를 그 배율로 나눠야 제자리에 뜬다
    const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const r = boxRef.current.getBoundingClientRect();
    const vh = window.innerHeight / z;
    const below = vh - r.bottom / z > 200; // 아래 자리가 모자라면 위로
    setPos({ left: r.left / z, ...(below ? { top: r.bottom / z + 4 } : { bottom: vh - r.top / z + 4 }) });
  };
  return (
    <div className="tset-color" ref={boxRef}>
      <button type="button" className="tset-chip" style={{ '--c': value }} onClick={toggle} aria-label={`${label} 색 바꾸기`} aria-expanded={open}>
        <i />
      </button>
      {open && createPortal(
        <div className="tset-pop" ref={popRef} style={pos} role="dialog" aria-label={`${label} 색`}>
          <div className="tset-swatches">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                className={`tset-sw${c.toLowerCase() === String(value).toLowerCase() ? ' is-on' : ''}`}
                style={{ background: c }}
                onClick={() => { onChange(c); setPos(null); }}
                aria-label="이 색으로"
              />
            ))}
          </div>
          <label className="tset-more">
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#4d5966'} onChange={(e) => onChange(e.target.value)} />
            다른 색 고르기
          </label>
        </div>,
        document.body,
      )}
    </div>
  );
}

/** 작은 단추 묶음(하나만 고름) */
function Seg({ value, options, onChange, label }) {
  return (
    <div className="tset-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.k)} type="button" className={value === o.k ? 'is-on' : ''} aria-pressed={value === o.k} onClick={() => onChange(o.k)}>{o.label}</button>
      ))}
    </div>
  );
}

export default function TrendSettingModal({ tags, cfgMap, initialEquip, colorOf, saving, onSave, onClose }) {
  const [equip, setEquip] = useState(TREND_EQUIPS.includes(initialEquip) ? initialEquip : 'MBF1');
  // 설비별 고친 설정 · 이름(저장 전) — 설비를 바꿔 가며 고치고 한 번에 저장
  const [drafts, setDrafts] = useState({});
  const [nameDrafts, setNameDrafts] = useState({});

  const cfg = drafts[equip] ?? cfgMap[equip] ?? defaultCfg();
  const pens = useMemo(() => tags.filter((t) => getEquipFromTag(t) === equip), [tags, equip]);
  const savedName = (t) => (isDemoTag(t) ? (cfgMap[equip]?.names?.[t.colName] ?? t.trendName) : t.trendName) || t.tagName || t.colName;
  const nameOf = (t) => nameDrafts[t.colName] ?? savedName(t);
  const colorOfPen = (t) => cfg.pens[t.colName]?.color ?? colorOf(t);
  const axisOfPen = (t) => Math.min(cfg.axisCount, cfg.pens[t.colName]?.axis ?? defaultAxisOf(t));

  const patch = (fn) => setDrafts((prev) => ({ ...prev, [equip]: fn(prev[equip] ?? cfgMap[equip] ?? defaultCfg()) }));
  const setPen = (t, p) => patch((c) => ({ ...c, pens: { ...c.pens, [t.colName]: { color: colorOfPen(t), axis: axisOfPen(t), ...c.pens[t.colName], ...p } } }));
  const setY = (i, p) => patch((c) => ({ ...c, yAxes: c.yAxes.map((a, j) => (j === i ? { ...a, ...p } : a)) }));
  const setX = (p) => patch((c) => ({ ...c, xAxis: { ...c.xAxis, ...p } }));
  const reset = () => {
    setDrafts((prev) => ({ ...prev, [equip]: { ...defaultCfg(), names: cfgMap[equip]?.names ?? {} } }));
  };

  const dirtyEquips = TREND_EQUIPS.filter((e) => drafts[e] || tags.some((t) => getEquipFromTag(t) === e && nameDrafts[t.colName] !== undefined));

  const submit = () => {
    // 이름이 바뀐 펜 — 빈 이름은 원래 이름으로 둔다
    const renamed = tags
      .filter((t) => nameDrafts[t.colName] !== undefined)
      .map((t) => ({ tag: t, name: nameDrafts[t.colName].trim(), old: savedName(t) }))
      .filter((r) => r.name && r.name !== r.old);
    const realRenamed = renamed.filter((r) => !isDemoTag(r.tag));
    // 이름 글자로 정해지는 보정 · 점선 · 축이 바뀌면 한 번 확인
    const changed = realRenamed.filter((r) => kindText(r.tag) !== kindText({ ...r.tag, trendName: r.name }));
    if (changed.length && !window.confirm(
      `이름이 바뀌면 값 보정 · 점선 표시가 달라지는 펜이 있습니다.\n${changed.map((r) => `${r.old}(${kindText(r.tag)}) → ${r.name}(${kindText({ ...r.tag, trendName: r.name })})`).join('\n')}\n\n그래도 저장할까요?`,
    )) return;

    const out = {};
    dirtyEquips.forEach((e) => {
      const c = drafts[e] ?? cfgMap[e] ?? defaultCfg();
      const demoNames = { ...(c.names ?? {}) };
      renamed.filter((r) => isDemoTag(r.tag) && getEquipFromTag(r.tag) === e).forEach((r) => { demoNames[r.tag.colName] = r.name; });
      out[e] = {
        ...c,
        names: demoNames,
        // 숫자 칸은 비우면 자동(null)
        yAxes: c.yAxes.map((a) => ({ title: String(a.title ?? '').trim(), min: numOrNull(a.min), max: numOrNull(a.max), tick: numOrNull(a.tick) })),
      };
    });
    onSave({ cfgs: out, renamed: realRenamed });
  };

  const axisOpts = [1, 2, 3].slice(0, cfg.axisCount).map((n) => ({ k: n, label: `Y${n}` }));

  return (
    <Modal
      title="트렌드 설정"
      onClose={onClose}
      xl
      className="tset-modal"
      footer={(
        <>
          <button type="button" className="mes-btn mes-btn-secondary tset-reset" onClick={reset}>{equip} 기본값으로</button>
          <span className="tset-foot-gap" />
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>취소</button>
          <button type="button" className="mes-btn mes-btn-primary" onClick={submit} disabled={saving || !dirtyEquips.length}>{saving ? '저장 중…' : '저장'}</button>
        </>
      )}
    >
      <div className="tset">
        <nav className="tset-equips" aria-label="설비">
          {TREND_EQUIPS.map((e) => {
            const n = tags.filter((t) => getEquipFromTag(t) === e).length;
            return (
              <button key={e} type="button" className={`tset-equip${e === equip ? ' is-on' : ''}`} onClick={() => setEquip(e)} aria-current={e === equip ? 'true' : undefined}>
                <span>{e}</span>
                <small>{dirtyEquips.includes(e) ? '변경' : `펜 ${n}`}</small>
              </button>
            );
          })}
        </nav>

        <div className="tset-main">
          <section className="tset-sec tset-pens">
            <h4>펜 <small>{pens.length}개</small></h4>
            <div className="tset-table-wrap">
              <table className="tset-table">
                <colgroup><col style={{ width: 56 }} /><col /><col style={{ width: 190 }} /><col style={{ width: 160 }} /><col style={{ width: 96 }} /></colgroup>
                <thead><tr><th>색</th><th>이름</th><th>태그</th><th>Y축</th><th>구분</th></tr></thead>
                <tbody>
                  {pens.length === 0 && <tr><td colSpan={5} className="tset-empty">이 설비에 등록된 태그가 없습니다.</td></tr>}
                  {pens.map((t) => (
                    <tr key={t.colName}>
                      <td><ColorPick value={colorOfPen(t)} label={nameOf(t)} onChange={(c) => setPen(t, { color: c })} /></td>
                      <td>
                        <input
                          className="tset-input"
                          value={nameOf(t)}
                          maxLength={100}
                          onChange={(e) => setNameDrafts((prev) => ({ ...prev, [t.colName]: e.target.value }))}
                          aria-label={`${t.colName} 이름`}
                        />
                      </td>
                      <td className="tset-sub" title={t.colName}>{t.colName}</td>
                      <td><Seg value={axisOfPen(t)} options={axisOpts} label={`${nameOf(t)} Y축`} onChange={(n) => setPen(t, { axis: n })} /></td>
                      <td className="tset-sub">{kindText({ ...t, trendName: isDemoTag(t) ? t.trendName : nameOf(t) })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="tset-sec tset-axes">
            <div className="tset-sec-head">
              <h4>Y축</h4>
              <Seg value={cfg.axisCount} options={[1, 2, 3].map((n) => ({ k: n, label: `${n}개` }))} label="Y축 개수" onChange={(n) => patch((c) => ({ ...c, axisCount: n }))} />
            </div>
            <table className="tset-table tset-ytable">
              <colgroup><col style={{ width: 56 }} /><col style={{ width: 74 }} /><col /><col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 110 }} /><col style={{ width: 76 }} /></colgroup>
              <thead><tr><th>축</th><th>위치</th><th>이름</th><th>최소</th><th>최대</th><th>눈금 간격</th><th>펜</th></tr></thead>
              <tbody>
                {cfg.yAxes.slice(0, cfg.axisCount).map((a, i) => (
                  <tr key={i}>
                    <td className="tset-c">Y{i + 1}</td>
                    <td className="tset-sub">{i === 0 ? '왼쪽' : '오른쪽'}</td>
                    <td><input className="tset-input" value={a.title ?? ''} maxLength={20} onChange={(e) => setY(i, { title: e.target.value })} aria-label={`Y${i + 1} 이름`} /></td>
                    <td><input className="tset-input is-num" type="number" value={a.min ?? ''} placeholder="자동" onChange={(e) => setY(i, { min: e.target.value })} aria-label={`Y${i + 1} 최소`} /></td>
                    <td><input className="tset-input is-num" type="number" value={a.max ?? ''} placeholder="자동" onChange={(e) => setY(i, { max: e.target.value })} aria-label={`Y${i + 1} 최대`} /></td>
                    <td><input className="tset-input is-num" type="number" min="0" value={a.tick ?? ''} placeholder="자동" onChange={(e) => setY(i, { tick: e.target.value })} aria-label={`Y${i + 1} 눈금 간격`} /></td>
                    <td className="tset-c">{pens.filter((t) => axisOfPen(t) === i + 1).length}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="tset-sec-head tset-x-head"><h4>X축</h4></div>
            <div className="tset-xrow">
              <span className="tset-xlabel">시간 표시</span>
              <Seg value={cfg.xAxis.format} options={X_FORMAT_OPTS} label="X축 시간 표시" onChange={(k) => setX({ format: k })} />
              <span className="tset-xlabel">눈금 간격</span>
              <Seg value={cfg.xAxis.tick} options={X_TICK_OPTS} label="X축 눈금 간격" onChange={(k) => setX({ tick: k })} />
              <span className="tset-xlabel">세로 격자선</span>
              <Seg value={cfg.xAxis.grid} options={[{ k: false, label: '숨김' }, { k: true, label: '표시' }]} label="세로 격자선" onChange={(k) => setX({ grid: k })} />
            </div>
          </section>
        </div>
      </div>
    </Modal>
  );
}
