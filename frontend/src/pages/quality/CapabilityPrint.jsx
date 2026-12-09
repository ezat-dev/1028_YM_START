import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { XbarChart, RChart, HistogramChart, RunChart, ChartViewContext, fmtSpecRange, subgroupText, verdict, TARGET } from './capability';
import './capabilityPrint.css';

/*
 * CPK · PPK 분석 PDF 출력 — 화면에서 고른 규격 · 기간 그대로 A4 세로 보고서로 인쇄한다(자동 진단은 넣지 않는다).
 * 누르면 body 바로 아래에 보고서를 붙이고(차트가 제 너비로 그려지게 화면 밖에 둔다), 다 그려지면 인쇄 창을 연다.
 * 인쇄 창이 닫히면 onDone으로 보고서를 뗀다.
 */

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const day = (v) => String(v ?? '').slice(0, 10);
const outOf = (v, s) => s && ((s.lsl != null && v < s.lsl) || (s.usl != null && v > s.usl));
// 인쇄본은 그리는 애니메이션 없이 바로, 폭은 A4 칸(186mm ≈ 703px)보다 조금 좁게 고정
const PRINT_VIEW = { scale: 1, dark: false, still: true, width: 680 };

export default function CapabilityPrint({ kind, cap, rows, period, writer, onDone }) {
  const isCpk = kind === 'cpk';
  const name = isCpk ? 'CPK' : 'PPK';
  const spec = cap.spec ?? {};
  const d = spec.decimals ?? 1;
  const value = isCpk ? cap.cpk : cap.ppk;
  const v = verdict(value, kind);
  const n = cap.subgroupSizeMax ?? cap.subgroupSize;
  const groups = cap.subgroups ?? [];
  const equips = [...new Set(groups.map((g) => g.equipCode).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const measRange = groups.length ? `${day(groups[0].measDt)} ~ ${day(groups[groups.length - 1].measDt)}` : '-';
  const product = [spec.partNo, spec.productName].filter(Boolean).join(' ');

  useEffect(() => {
    // 차트가 그려질 시간을 조금 두고 인쇄 — 기본 파일 이름이 보고서 이름이 되게 문서 제목을 잠깐 바꾼다
    const t = setTimeout(() => {
      const old = document.title;
      document.title = `${name}분석_${spec.partNo ?? ''}_${spec.itemName ?? ''}_${period.replace(/\s/g, '')}`;
      window.print();
      document.title = old;
      onDone();
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 지표 표 — 두 칸으로 나눠 한 페이지에 들어가게
  const half = Math.ceil(rows.length / 2);
  const cols = [rows.slice(0, half), rows.slice(half)];

  return createPortal(
    <div className="cpp-root">
      <ChartViewContext.Provider value={PRINT_VIEW}>
        <article className="cpp-doc">
          <header className="cpp-top">
            <div className="cpp-title">
              <h1>공정능력 분석 보고서 ({name})</h1>
              <p>{product}{spec.itemName ? ` · ${spec.itemName}` : ''}</p>
            </div>
            <table className="cpp-sign" aria-label="결재">
              <tbody>
                <tr><th rowSpan={2} className="cpp-sign-side">결<br />재</th><th>담당</th><th>검토</th><th>승인</th></tr>
                <tr><td /><td /><td /></tr>
              </tbody>
            </table>
          </header>

          <table className="cpp-t cpp-info">
            <colgroup><col style={{ width: '14%' }} /><col style={{ width: '36%' }} /><col style={{ width: '14%' }} /><col /></colgroup>
            <tbody>
              <tr><th>품번 · 품명</th><td>{product || '-'}</td><th>검사 항목</th><td>{spec.itemName || '-'}</td></tr>
              <tr>
                <th>규격</th><td>{fmtSpecRange(spec) || '-'}</td>
                <th>목표값</th><td>{spec.target != null ? `${Number(spec.target).toFixed(d)} ${spec.unit ?? ''}` : '-'}</td>
              </tr>
              <tr><th>조회 기간</th><td>{period}</td><th>측정 기간</th><td>{measRange}</td></tr>
              <tr>
                <th>분석 대상</th><td>{isCpk ? `부분군 ${cap.subgroupCount} × ${subgroupText(cap)}` : `${cap.subgroupCount}세트`} · 값 {cap.totalCount}개</td>
                <th>설비</th><td>{equips.length ? equips.join(', ') : '-'}</td>
              </tr>
              <tr><th>작성자</th><td>{writer || '-'}</td><th>작성 일시</th><td>{stamp(new Date())}</td></tr>
              {(cap.subgroupCount < cap.minSubgroups || cap.limitsVary) && (
                <tr>
                  <th>비고</th>
                  <td colSpan={3}>
                    {[
                      cap.subgroupCount < cap.minSubgroups && `부분군 ${cap.subgroupCount}개 — ${cap.minSubgroups}개 미만이라 참고용`,
                      cap.limitsVary && '호기별 규격이 달라 측정이 가장 많은 규격으로 판정',
                    ].filter(Boolean).join(' · ')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <section className="cpp-sec">
            <h2>1. 공정능력 지수</h2>
            <table className="cpp-t cpp-result">
              <colgroup><col style={{ width: '14%' }} /><col style={{ width: '18%' }} /><col style={{ width: '14%' }} /><col style={{ width: '22%' }} /><col style={{ width: '14%' }} /><col /></colgroup>
              <tbody>
                <tr>
                  <th>{name}</th><td>{value == null ? '-' : value.toFixed(2)}</td>
                  <th>판정</th><td>{v.label.replace(/\s*\(.*\)$/, '')}</td>
                  <th>기준</th><td>{name} ≥ {isCpk ? TARGET.cpk : TARGET.ppk}</td>
                </tr>
              </tbody>
            </table>
            <div className="cpp-idx">
              {cols.map((part, ci) => (
                <table key={ci} className="cpp-t">
                  <colgroup><col style={{ width: '27%' }} /><col /><col style={{ width: '37%' }} /></colgroup>
                  <thead><tr><th>명칭</th><th>공식</th><th>결과값</th></tr></thead>
                  <tbody>
                    {part.map((r) => (
                      <tr key={r.name} className={r.main ? 'is-main' : undefined}>
                        <th>{r.name}</th>
                        <td className="cpp-f">{r.formula}</td>
                        <td className="is-r">{r.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ))}
            </div>
          </section>

          <section className="cpp-sec cpp-charts">
            <h2>2. {isCpk ? '관리도' : '분포 · 측정값 추이'}</h2>
            {isCpk ? (
              <>
                <figure className="cpp-chart"><figcaption>X̄ 관리도 — 부분군 평균</figcaption><XbarChart cap={cap} height={165} /></figure>
                <figure className="cpp-chart"><figcaption>R 관리도 — 부분군 범위(최대 − 최소)</figcaption><RChart cap={cap} height={140} /></figure>
              </>
            ) : (
              <>
                <figure className="cpp-chart"><figcaption>분포 — 히스토그램 · 정규분포 곡선(전체 σ)</figcaption><HistogramChart cap={cap} sigma={cap.sigmaOverall} height={165} /></figure>
                <figure className="cpp-chart"><figcaption>측정값 추이 — 측정 순서대로 {cap.totalCount}개</figcaption><RunChart cap={cap} height={140} /></figure>
              </>
            )}
          </section>

          <section className="cpp-sec cpp-break">
            <h2>3. {isCpk ? '부분군' : '측정 세트'} ({groups.length}건 · 오래된 순)</h2>
            <table className="cpp-t cpp-list">
              <thead>
                <tr>
                  <th style={{ width: 26 }}>#</th><th style={{ width: 86 }}>측정일시</th><th>측정번호</th><th style={{ width: 42 }}>설비</th><th style={{ width: 34 }}>구분</th>
                  {Array.from({ length: n }, (_, i) => <th key={i} style={{ width: 40 }}>경도{i + 1}</th>)}
                  <th style={{ width: 48 }}>평균</th><th style={{ width: 36 }}>범위</th><th style={{ width: 52 }}>결과</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g, gi) => {
                  const ngN = g.values.filter((x) => x != null && outOf(x, spec)).length;
                  const outX = isCpk && (g.mean > cap.uclX || g.mean < cap.lclX);
                  const outR = isCpk && g.range > cap.uclR;
                  const res = ngN ? '규격 밖' : outX || outR ? '관리 이탈' : '정상';
                  return (
                    <tr key={`${g.measId}-${g.seq}-${gi}`}>
                      <td>{gi + 1}</td>
                      <td>{String(g.measDt ?? '').replace('T', ' ').slice(2, 16) || '-'}</td>
                      <td>{g.measNo}</td>
                      <td>{g.equipCode || '-'}</td>
                      <td>{g.setType}</td>
                      {Array.from({ length: n }, (_, i) => g.values[i]).map((x, i) => (
                        <td key={i} className={`is-r${x != null && outOf(x, spec) ? ' is-ng' : ''}`}>{x == null ? '-' : x.toFixed(d)}</td>
                      ))}
                      <td className={`is-r${outX ? ' is-ng' : ''}`}>{g.mean.toFixed(d + 1)}</td>
                      <td className={`is-r${outR ? ' is-ng' : ''}`}>{g.range.toFixed(d)}</td>
                      <td className={res === '정상' ? 'is-dim' : 'is-ng'}>{res}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          <section className="cpp-sec cpp-keep">
            <h2>4. 검토 의견</h2>
            <div className="cpp-memo" />
          </section>
        </article>
      </ChartViewContext.Provider>
    </div>,
    document.body,
  );
}
