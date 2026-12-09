import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { IconRefresh, IconDeviceDesktopAnalytics } from '@tabler/icons-react';
import { getCapability } from '../../api/quality/hardnessApi';
import {
  useSpecs, groupByProduct, SpecCombo, SampleNote, XbarRCharts, HistogramChart, RunChart, ChartCard, fmt, fmtSpecRange, TARGET, setTone, subgroupText, verdict,
} from './capability';
import { expectedPpm } from './capabilityInsights';
import SubgroupDetail from './SubgroupDetail';
import CpkDiagnosis from './CpkDiagnosis';
import CapabilityPrint from './CapabilityPrint';
import { useAuth } from '../../context/AuthContext';
import '../../styles/downtime.css';
import '../../styles/hardness.css';

/*
 * 품질관리 > CPK 분석 / PPK 분석 — 같은 화면 틀에 kind만 다르다.
 *  - CPK: 부분군(측정 세트) 안의 흩어짐(R̄/d₂)으로 본 공정의 '실력' — X̄·R 관리도와 부분군 표
 *  - PPK: 전체 값의 흩어짐으로 본 실제 '성적' — 히스토그램(정규분포)과 측정값 추이
 * 경도측정에서 측정을 '완료'하면 그 값이 바로 여기 반영된다. ?specId= 로 들어오면 그 규격을 바로 연다.
 */

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const nextDay = (s) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + 1); return ymd(d); };
const QUICK = [
  { key: '30', label: '30일', days: 29 },
  { key: '90', label: '90일', days: 89 },
  { key: '180', label: '180일', days: 179 },
  { key: 'all', label: '전체', days: null },
];

export default function CapabilityPage({ kind }) {
  const isCpk = kind === 'cpk';
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // 대형 모니터링 — 전체 화면(F11과 같은 효과)으로 바꾸고 사이드바 없는 화면으로
  const openMonitor = () => {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
    navigate(`/monitor/${kind}`);
  };
  // 지난 측정도 보려고 미사용 규격까지 — CPK · PPK는 설비(호기)로 나누지 않고 제품(품번 · 검사 항목)으로만 묶는다
  const rawSpecs = useSpecs('');
  const specs = useMemo(() => groupByProduct(rawSpecs), [rawSpecs]);
  // 고른 규격은 주소(?specId=)에 둔다 — 같은 화면에서 링크로 규격만 바뀌어도, 새로고침해도 그대로
  const urlSpecId = searchParams.get('specId') ? Number(searchParams.get('specId')) : null;
  const [specId, setSpecIdState] = useState(urlSpecId);
  useEffect(() => { if (urlSpecId != null) setSpecIdState(urlSpecId); }, [urlSpecId]);
  const setSpecId = (id) => {
    setSpecIdState(id);
    setSearchParams(id ? { specId: String(id) } : {}, { replace: true });
  };
  const [quick, setQuick] = useState('90');
  const [from, setFrom] = useState(daysAgo(89));
  const [to, setTo] = useState(daysAgo(0));
  const [cap, setCap] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [pickG, setPickG] = useState(null); // CPK 부분군 줄을 누르면 요약 팝업
  const [printing, setPrinting] = useState(false); // PDF 출력 — 인쇄용 보고서를 붙였다가 인쇄 창이 닫히면 뗀다
  const { user } = useAuth();
  // 관리도 높이 = 오른쪽 지표 표 높이(카드 머리 · 여백 57px 뺀 값) — 표가 화면에 맞춰 줄면 관리도도 같이
  const [chartH, setChartH] = useState(300);
  const onIdxHeight = useCallback((h) => setChartH(Math.max(170, Math.round(h - 57))), []);

  // 규격을 아직 안 골랐으면 첫 규격으로
  useEffect(() => {
    if (specId == null && specs?.length) {
      const latest = [...specs].sort((a, b) => String(b.lastMeasDt ?? '').localeCompare(String(a.lastMeasDt ?? '')))[0];
      setSpecIdState(latest.specId);
    }
  }, [specs, specId]);

  const load = useCallback(() => {
    if (!specId) return;
    setLoading(true);
    setError('');
    const f = quick === 'all' ? undefined : `${from}T00:00:00`;
    const t = quick === 'all' ? undefined : `${nextDay(to)}T00:00:00`;
    getCapability(specId, f, t, 'product')
      .then((res) => setCap(res.data))
      .catch((err) => { setCap(null); setError(err.response?.data?.message ?? '분석 결과를 불러오지 못했습니다.'); })
      .finally(() => setLoading(false));
  }, [specId, quick, from, to]);

  useEffect(() => { load(); }, [load]);

  const pickQuick = (q) => {
    setQuick(q.key);
    if (q.days != null) { setFrom(daysAgo(q.days)); setTo(daysAgo(0)); }
  };

  const spec = cap?.spec;
  const d = spec?.decimals ?? 1;
  const unit = spec?.unit ?? '';
  const ready = cap && cap.subgroupCount > 0;

  const noteSpec = '기준정보 > 경도관리에서 이 규격에 값을 넣으면 나옵니다.';
  const why = {
    upper: `지금 규격에 상한(USL)이 없어 계산하지 않습니다. ${noteSpec}`,
    lower: `지금 규격에 하한(LSL)이 없어 계산하지 않습니다. ${noteSpec}`,
    both: `하한·상한이 모두 있어야 계산됩니다. 지금 규격은 ${spec?.usl == null ? '상한(USL)' : '하한(LSL)'}이 없습니다. ${noteSpec}`,
  };

  return (
    <div className="mes-page dtm-page hd-page cap-page is-fit">
      <div className="dtm-header-card">
        <div className="dtm-header-top">
          <div className="mes-page-heading">
            {/* 아이콘 · 설명 문장 없이 제목 + 기준값만(2026-12-01) */}
            <h2 className="mes-page-title">{isCpk ? 'CPK 분석' : 'PPK 분석'}</h2>
            <span className="cap-target">기준 {isCpk ? 'CPK' : 'PPK'} ≥ {isCpk ? TARGET.cpk : TARGET.ppk}</span>
            {spec && (
              <span className="hd-spec-chip cap-spec" title={cap?.limitsVary ? (cap.groupSpecs ?? []).map((g) => `${g.equipCode}: ${fmtSpecRange(g)}`).join('\n') : undefined}>
                규격 <b>{fmtSpecRange(spec)}</b>{spec.target != null && <> · 목표 {Number(spec.target).toFixed(d)}</>} · 세트당 {spec.sampleSize}개
                {cap?.groupSpecs?.length > 0 && <> · 호기 {new Set(cap.groupSpecs.map((g) => g.equipCode)).size}개 묶음</>}
                {cap?.limitsVary && <> · 호기별 규격이 달라 측정이 가장 많은 규격으로 판정</>}
              </span>
            )}
          </div>
          <div className="dtm-header-right">
            <Link className="mes-btn mes-btn-secondary" to={`/quality/${isCpk ? 'ppk' : 'cpk'}${specId ? `?specId=${specId}` : ''}`}>
              {isCpk ? 'PPK 분석' : 'CPK 분석'} 보기
            </Link>
            <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setPrinting(true)} disabled={!ready || printing}>PDF 출력</button>
            <button type="button" className="mes-btn mes-btn-primary" onClick={openMonitor} title="전체 화면 · 최근 측정순 자동 전환">
              <IconDeviceDesktopAnalytics size={15} /> 대형 모니터링
            </button>
          </div>
        </div>
        <div className="dtm-header-sep" />
        <div className="dtm-header-controls">
          <SpecCombo specs={specs} value={specId} onChange={setSpecId} />
          <div className="dtm-quick" role="group" aria-label="기간">
            {QUICK.map((q) => <button key={q.key} type="button" className={quick === q.key ? 'is-on' : ''} onClick={() => pickQuick(q)}>{q.label}</button>)}
          </div>
          <div className="dtm-dates">
            <input type="date" className="mes-field-inline" value={from} max={to} disabled={quick === 'all'} onChange={(e) => { setFrom(e.target.value); setQuick('custom'); }} aria-label="시작일" />
            <span aria-hidden="true">~</span>
            <input type="date" className="mes-field-inline" value={to} min={from} disabled={quick === 'all'} onChange={(e) => { setTo(e.target.value); setQuick('custom'); }} aria-label="종료일" />
          </div>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={load} disabled={!specId}><IconRefresh size={15} /> 조회</button>
        </div>
      </div>

      {specs && !specs.length && <div className="mes-card hd-empty">경도 규격이 없습니다. 기준정보 &gt; 경도관리에서 먼저 등록해주세요.</div>}
      {error && <div className="mes-card hd-empty is-error">{error}</div>}
      {loading && !cap && <div className="mes-card hd-empty">분석 중…</div>}

      {cap && (
        <>
          <SampleNote cap={cap} />
          <div className="cap-main">
            {!ready ? <div className="mes-card hd-empty">그래프를 그릴 측정이 없습니다.</div> : isCpk ? (
              <XbarRCharts cap={cap} height={chartH} />
            ) : (
              <div className="hd-xr">
                <ChartCard title="분포" sub="히스토그램 · 정규분포 곡선(전체 σ)" height={chartH} render={(h) => <HistogramChart cap={cap} sigma={cap.sigmaOverall} height={h} />} />
                <ChartCard title="측정값 추이" sub={`측정 순서대로 ${cap.totalCount}개`} height={chartH} render={(h) => <RunChart cap={cap} height={h} />} />
              </div>
            )}
            <div className="cap-side">
              <IdxTable kind={kind} cap={cap} d={d} unit={unit} why={why} onHeight={onIdxHeight} />
              {ready && <CpkDiagnosis cap={cap} kind={kind} />}
            </div>
            {ready && (
              <div className="mes-card hd-card hd-card-fixed cap-sub">
                <h4 className="hd-card-title">
                  {isCpk ? '부분군' : '측정 세트'}
                  <small>{isCpk
                    ? `${cap.subgroupCount}개 · 오래된 순 · 줄을 누르면 측정 · 온도 · 알람 요약`
                    : `제품 전체 ${cap.subgroupCount}세트 · 값 ${cap.totalCount}개 · 오래된 순 · 줄을 누르면 측정 · 온도 · 알람 요약`}</small>
                </h4>
                <div className="hd-table-wrap">
                  <table className="hd-table">
                    <thead>
                      <tr>
                        <th>#</th><th>측정일시</th><th>측정번호</th><th>설비</th><th>구분</th>
                        {Array.from({ length: cap.subgroupSizeMax ?? cap.subgroupSize }, (_, i) => <th key={i} className="is-num">경도{i + 1}</th>)}
                        <th className="is-num">평균</th><th className="is-num">범위</th><th>결과</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cap.subgroups.map((g, gi) => {
                        const ngN = g.values.filter((v) => v != null && outOf(v, spec)).length;
                        const outX = isCpk && (g.mean > cap.uclX || g.mean < cap.lclX);
                        const outR = isCpk && g.range > cap.uclR;
                        const res = ngN ? '규격 밖' : outX || outR ? '관리 이탈' : '정상';
                        return (
                          <tr key={`${g.measId}-${g.seq}-${gi}`} className="hd-row-link" onClick={() => setPickG(g)} title="눌러서 측정 · 온도 · 알람 요약">
                            <td className="is-dim">{gi + 1}</td>
                            <td className="is-dim" title={String(g.measDt ?? '').replace('T', ' ').slice(0, 16)}>{String(g.measDt ?? '').replace('T', ' ').slice(2, 16) || '-'}</td>
                            <td>{g.measNo}</td>
                            <td>{g.equipCode || '-'}</td>
                            <td><span className={`hd-set-tag is-${setTone(g.setType)}`}>{g.setType}</span></td>
                            {Array.from({ length: cap.subgroupSizeMax ?? cap.subgroupSize }, (_, i) => g.values[i]).map((v, i) => (
                              v == null
                                ? <td key={i} className="is-num is-dim">-</td>
                                : <td key={i} className={`is-num${outOf(v, spec) ? ' is-ng' : ''}`}>{v.toFixed(d)}</td>
                            ))}
                            <td className={`is-num is-strong${outX ? ' is-ng' : ''}`}>{g.mean.toFixed(d + 1)}</td>
                            <td className={`is-num${outR ? ' is-ng' : ''}`}>{g.range.toFixed(d)}</td>
                            <td className={`hd-res${res === '정상' ? '' : ' is-bad'}`}>{res}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {pickG && cap && <SubgroupDetail g={pickG} cap={cap} onClose={() => setPickG(null)} />}
      {printing && ready && (
        <CapabilityPrint
          kind={kind}
          cap={cap}
          rows={idxRows(kind, cap, d, unit, why)}
          period={quick === 'all' ? '전체 기간' : `${from} ~ ${to}`}
          writer={user?.userName}
          onDone={() => setPrinting(false)}
        />
      )}
    </div>
  );
}

function outOf(v, s) {
  return s && ((s.lsl != null && v < s.lsl) || (s.usl != null && v > s.usl));
}

/** CPK · PPK 지표 표 — 명칭 · 공식 · 결과값(카드 대신 한 표로). 명칭에 마우스를 올리면 설명 */
function IdxTable({ kind, cap, d, unit, why, onHeight }) {
  const tableRef = useRef(null);
  useEffect(() => {
    const el = tableRef.current;
    if (!el || !onHeight) return undefined;
    const ro = new ResizeObserver(() => onHeight(el.getBoundingClientRect().height / (parseFloat(getComputedStyle(document.documentElement).zoom) || 1)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeight]);
  const isCpk = kind === 'cpk';
  const v = verdict(isCpk ? cap.cpk : cap.ppk, kind);
  const rows = idxRows(kind, cap, d, unit, why);
  return (
    <section className="mes-card cap-idx" aria-label={`${kind.toUpperCase()} 지표`}>
      <table className="cap-idx-table" ref={tableRef}>
        <colgroup><col className="cap-idx-c-name" /><col /><col className="cap-idx-c-val" /></colgroup>
        <thead><tr><th>명칭</th><th>공식</th><th>결과값</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className={r.main ? `is-main is-${v.tone}` : undefined}>
              <th scope="row" title={r.why ? `${r.hint}\n${r.why}` : r.hint}>{r.name}</th>
              <td className="cap-idx-f">{r.formula}</td>
              <td className="cap-idx-v" title={r.why ?? undefined}>
                <b>{r.value}</b>
                {r.note && <small>{r.note}</small>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** CPK · PPK 지표 행 — 명칭 · 공식 · 결과값 · 설명. 화면 표와 PDF 출력이 같이 쓴다 */
function idxRows(kind, cap, d, unit, why) {
  const isCpk = kind === 'cpk';
  const v = verdict(isCpk ? cap.cpk : cap.ppk, kind);
  const u = unit ? ` ${unit}` : '';
  const ppm = expectedPpm(cap.mean, cap.sigmaOverall, cap.spec?.lsl, cap.spec?.usl);
  const ratio = cap.sigmaWithin ? cap.sigmaOverall / cap.sigmaWithin : null;
  const ppkRows = [
    { name: 'PPK', formula: 'min(PPU, PPL)', value: fmt(cap.ppk), note: v.label, main: true,
      hint: '전체 측정값의 흩어짐(LOT · 날짜 차이 포함)으로 본 장기 공정능력입니다. 초기 공정 · 고객 제출용은 보통 1.67 이상을 요구합니다.' },
    { name: 'Pp', formula: '(USL − LSL) ÷ 6σ', value: fmt(cap.pp), why: cap.pp == null ? why.both : null,
      hint: '전체 흩어짐이 규격 폭 안에 몇 배 여유 있게 들어가는지 보는 잠재 능력입니다. 평균 치우침은 보지 않습니다.' },
    { name: 'PPU', formula: '(USL − x̄) ÷ 3σ', value: fmt(cap.ppu), why: cap.ppu == null ? why.upper : null,
      hint: '평균이 상한(USL)에서 얼마나 떨어져 있는지. 작을수록 상한을 넘을 위험이 큽니다.' },
    { name: 'PPL', formula: '(x̄ − LSL) ÷ 3σ', value: fmt(cap.ppl), why: cap.ppl == null ? why.lower : null,
      hint: '평균이 하한(LSL)에서 얼마나 떨어져 있는지. 작을수록 하한 아래로 떨어질 위험이 큽니다.' },
    { name: 'σ (전체)', formula: '√(Σ(x−x̄)² ÷ (n−1))', value: `${fmt(cap.sigmaOverall, d + 2)}${u}`,
      hint: '기간 안의 측정값 전부로 구한 표준편차입니다. LOT · 날짜 사이 차이까지 들어갑니다.' },
    { name: '평균', formula: '모든 측정값의 평균', value: `${fmt(cap.mean, d + 1)}${u}`,
      hint: '기간 안의 측정값 전부를 평균한 값입니다.' },
    { name: '최소 ~ 최대', formula: 'min ~ max', value: cap.min != null ? `${fmt(cap.min, d)} ~ ${fmt(cap.max, d)}${u}` : '-',
      hint: '기간 안에서 가장 낮게, 가장 높게 나온 측정값입니다.' },
    { name: '측정값', formula: '세트 수 · 값 개수', value: `${cap.subgroupCount}세트 · ${cap.totalCount}개`,
      hint: 'PPK 계산에 쓴 값 개수입니다. 많을수록 정확하며, 보통 100개 이상을 씁니다.' },
    { name: 'σ 비율', formula: 'σ전체 ÷ σ세트 내', value: ratio == null ? '-' : `× ${fmt(ratio, 2)}`,
      hint: '1에 가까울수록 LOT · 날짜 사이 차이가 적습니다. 1.2 이상이면 그 차이가 PPK를 깎고 있습니다.' },
    { name: '예상 규격 밖', formula: '정규분포 가정', value: ppm ? `${ppm.total < 0.1 ? '< 0.1' : Math.round(ppm.total).toLocaleString('ko-KR')} ppm` : '-',
      hint: '지금 평균 · 흩어짐이 이어질 때 백만 개당 규격 밖으로 나갈 것으로 보는 개수입니다.' },
    { name: '규격 밖', formula: 'LSL 미만 + USL 초과', value: `${cap.outOfSpec} / ${cap.totalCount}개`,
      hint: '하한보다 낮거나 상한보다 높게 나온 측정값 개수입니다.' },
    { name: 'CPK (참고)', formula: 'min(CPU, CPL)', value: fmt(cap.cpk),
      hint: '세트 안의 σ로 계산한 단기 능력입니다. PPK보다 많이 높으면 LOT · 날짜 사이 차이가 크다는 뜻입니다.' },
  ];
  const cpkRows = [
    { name: 'CPK', formula: 'min(CPU, CPL)', value: fmt(cap.cpk), note: v.label, main: true,
      hint: '평균이 치우친 것까지 반영한 실제 공정능력(단기)입니다. 1.33 이상이면 양호, 1.00 미만이면 불량이 나올 수 있습니다.' },
    { name: 'Cp', formula: '(USL − LSL) ÷ 6σ', value: fmt(cap.cp), why: cap.cp == null ? why.both : null,
      hint: '규격 폭 안에 흩어짐이 몇 배 여유 있게 들어가는지 보는 잠재 능력입니다. CPK보다 많이 크면 평균을 규격 가운데로 옮기면 좋아집니다.' },
    { name: 'CPU', formula: '(USL − X̄̄) ÷ 3σ', value: fmt(cap.cpu), why: cap.cpu == null ? why.upper : null,
      hint: '평균이 상한(USL)에서 얼마나 떨어져 있는지. 작을수록 상한을 넘을 위험이 큽니다.' },
    { name: 'CPL', formula: '(X̄̄ − LSL) ÷ 3σ', value: fmt(cap.cpl), why: cap.cpl == null ? why.lower : null,
      hint: '평균이 하한(LSL)에서 얼마나 떨어져 있는지. 작을수록 하한 아래로 떨어질 위험이 큽니다.' },
    { name: 'σ (부분군 내)', formula: 'R̄ ÷ d₂', value: `${fmt(cap.sigmaWithin, d + 2)}${u}`,
      hint: '한 세트 안의 흩어짐으로 구한 표준편차입니다. CPK · Cp 계산에 쓰입니다.' },
    { name: 'X̄̄ (전체 평균)', formula: '부분군 평균들의 평균', value: `${fmt(cap.mean, d + 1)}${u}`,
      hint: '세트마다 평균을 내고, 그 평균들을 다시 평균한 값 — 공정의 중심입니다.' },
    { name: 'R̄ (평균 범위)', formula: '(최대 − 최소)의 평균', value: `${fmt(cap.rangeBar, d + 1)}${u}`,
      hint: '세트마다 최대 − 최소를 구해 평균한 값입니다.' },
    { name: 'X̄ 관리 한계', formula: 'X̄̄ ± A₂ × R̄', value: cap.lclX != null && cap.uclX != null ? `${fmt(cap.lclX, d + 1)} ~ ${fmt(cap.uclX, d + 1)}${u}` : '-',
      hint: 'X̄ 관리도의 하한(LCL) ~ 상한(UCL). 이 밖의 세트 평균은 공정이 평소와 달랐다는 신호입니다.' },
    { name: 'R 관리 상한', formula: 'D₄ × R̄', value: cap.uclR != null ? `${fmt(cap.uclR, d + 1)}${u}` : '-',
      hint: 'R 관리도의 상한(UCL). 이보다 큰 범위는 세트 안 흩어짐이 평소보다 컸다는 신호입니다.' },
    { name: '부분군', formula: '세트 수 × 세트당 개수', value: `${cap.subgroupCount} × ${subgroupText(cap)}`,
      hint: 'CPK 계산에 쓴 측정 묶음 수입니다. 믿을 만한 판단에는 25개 이상이 필요합니다.' },
    { name: '규격 밖', formula: 'LSL 미만 + USL 초과', value: `${cap.outOfSpec} / ${cap.totalCount}개`,
      hint: '하한보다 낮거나 상한보다 높게 나온 측정값 개수입니다.' },
    { name: 'PPK (참고)', formula: 'min(PPU, PPL)', value: fmt(cap.ppk),
      hint: '전체 측정값의 σ로 계산한 장기 능력입니다. CPK보다 많이 낮으면 LOT · 날짜 사이 차이가 크다는 뜻입니다.' },
  ];
  return isCpk ? cpkRows : ppkRows;
}
