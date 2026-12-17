import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  getSpecList, getMeasList, getMeas, createMeas, updateMeasInfo, setValue, completeMeas, reopenMeas,
} from '../../api/quality/hardnessApi';
import { buildDemoHardness } from '../../mocks/lotHistoryMock';
import { getList as getProducts } from '../../api/base/productApi';

/*
 * LOT 이력 팝업 > 경도 검사 — 품질관리 > 경도측정과 같은 DB(규격 → 측정 → 세트 초물 · 중물 · 종물 → 경도1~n).
 * 이 LOT(바코드 하나 · 여러 통)의 측정이 없으면 바로 입력 칸을 열고, 있으면 저장된 값을 보여 준다.
 * [임시저장] — 몇 칸이든 저장(15칸을 꼭 다 채울 필요 없음, 상태 '측정중'). 칸이 다 차면 완료 · 판정까지.
 * 다음에 열면 저장된 값 + [수정] → 고치거나 빈 칸을 더 채우고 다시 [임시저장](완료된 측정은 '다시 측정'으로 연 뒤 저장).
 */

const num = (v) => (v === '' || v == null ? null : Number(v));
const fmt = (v, d = 0) => (v == null ? '-' : Number(v).toFixed(d));
const isOut = (v, lsl, usl) => v != null && ((lsl != null && v < lsl) || (usl != null && v > usl));
const specText = (s) => {
  const lo = s.lsl != null ? Number(s.lsl) : null;
  const hi = s.usl != null ? Number(s.usl) : null;
  if (lo != null && hi != null) return `${lo} ~ ${hi}`;
  return lo != null ? `${lo} 이상` : `${hi} 이하`;
};

/** 세트 × 칸 값 → { [setId]: { [idx]: '값' } } (입력칸용 문자열) */
function gridOf(meas) {
  const g = {};
  (meas?.sets ?? []).forEach((s) => {
    g[s.setId] = {};
    (s.values ?? []).forEach((v) => { g[s.setId][v.idx] = v.value == null ? '' : String(Number(v.value)); });
  });
  return g;
}

export default function LotHardness({ lot, needHint, demo = false }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [specs, setSpecs] = useState(null); // null = 불러오는 중
  const [specId, setSpecId] = useState(null);
  const [meas, setMeas] = useState(null); // 이 LOT · 이 규격의 측정(상세) — 없으면 null
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [grid, setGrid] = useState({}); // 입력 중인 값
  const [draftSets, setDraftSets] = useState([]); // 측정이 아직 없을 때 보여 줄 빈 세트
  const [worker, setWorker] = useState(user?.userName ?? '');
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false); // 입력 칸이 열려 있는지(측정이 없으면 처음부터 열림)
  const firstRef = useRef(null);
  const [product, setProduct] = useState(null); // 제품 기준정보(표면 · 심부 경도 · 침탄깊이 하한 ~ 상한)

  // 제품 기준정보 — 이 품번의 경도 기준(입력할 때 종물 아래에 보여 준다)
  useEffect(() => {
    let alive = true;
    setProduct(null);
    getProducts(null, null, lot.partNo)
      .then((res) => {
        if (!alive) return;
        const list = (res.data ?? res ?? []).filter((p) => p.partNo === lot.partNo);
        setProduct(list.find((p) => p.useYn !== 'N') ?? list[0] ?? null);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [lot.partNo]);

  // 규격 — 이 품번(호기가 정해진 규격이면 이 호기만)
  useEffect(() => {
    let alive = true;
    setSpecs(null);
    // 처음 고를 검사 항목 — 이 LOT 측정 기록이 있는 항목(완료 우선), 없으면 첫 항목
    Promise.all([getSpecList(lot.partNo, 'Y'), getMeasList({ keyword: lot.lotNo }).catch(() => ({ data: [] }))])
      .then(([res, mres]) => {
        if (!alive) return;
        const list = (res.data ?? []).filter((s) => s.partNo === lot.partNo && (!s.equipCode || s.equipCode === lot.code));
        const mine = (mres.data ?? []).filter((m) => m.lotNo === lot.lotNo && list.some((s) => s.specId === m.specId));
        const pick = mine.find((m) => m.status === '완료') ?? mine[0];
        setSpecs(list);
        setSpecId(pick?.specId ?? list[0]?.specId ?? null);
      })
      .catch(() => { if (alive) { setSpecs([]); setErr('경도 규격을 불러오지 못했습니다.'); } });
    return () => { alive = false; };
  }, [lot.partNo, lot.code]);

  const spec = useMemo(() => specs?.find((s) => s.specId === specId) ?? null, [specs, specId]);

  // 측정 — 이 LOT 번호 · 이 규격(가장 최근 것)
  const loadMeas = useCallback(async () => {
    if (!spec) { setLoading(false); return; }
    setLoading(true);
    setErr('');
    try {
      const res = await getMeasList({ keyword: lot.lotNo, specId: spec.specId });
      const hit = (res.data ?? []).find((m) => m.lotNo === lot.lotNo);
      // DB 측정이 없고 목업 LOT가 '이미 측정한 것'이면 예시 측정을 보여 준다(수정해 저장하면 DB에 새로 생긴다)
      const full = hit ? (await getMeas(hit.measId)).data : demo ? buildDemoHardness(lot, spec) : null;
      setMeas(full);
      setEditing(!full);
      setGrid(gridOf(full));
      setDraftSets(full ? [] : ['초물', '중물', '종물'].map((t, i) => ({ setId: `new-${i}`, setType: t })));
      if (full?.workerName) setWorker(full.workerName);
    } catch {
      setErr('측정 기록을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [lot, spec, demo]);

  useEffect(() => { setNote(''); loadMeas(); }, [loadMeas]);

  const done = meas?.status === '완료';
  const n = meas?.sampleSize ?? spec?.sampleSize ?? 5;
  const lsl = num(meas?.lsl ?? spec?.lsl);
  const usl = num(meas?.usl ?? spec?.usl);
  const dec = spec?.decimals ?? 0;
  const unit = meas?.unit ?? spec?.unit ?? '';
  const sets = meas?.sets?.length ? meas.sets : draftSets;

  // 입력 칸이 열리면(측정 없음 · [수정]) 첫 빈 칸에 바로 커서
  useEffect(() => {
    if (!loading && spec && editing) firstRef.current?.focus({ preventScroll: false });
  }, [loading, spec, editing]);

  const all = sets.flatMap((s) => Array.from({ length: n }, (_, i) => num(grid[s.setId]?.[i + 1]))).filter((v) => v != null && !Number.isNaN(v));
  const total = sets.length * n;

  const startEdit = () => { setGrid(gridOf(meas)); setWorker(meas?.workerName || user?.userName || ''); setErr(''); setNote(''); setEditing(true); };
  const cancelEdit = () => { setGrid(gridOf(meas)); setErr(''); setEditing(false); };
  const locked = meas?.checkRowId != null; // CHECK SHEET에서 입력한 측정은 CHECK SHEET에서만 고친다

  const put = (setId, idx, v) => setGrid((g) => ({ ...g, [setId]: { ...(g[setId] ?? {}), [idx]: v } }));

  const save = async () => {
    if (!spec || saving) return;
    const bad = sets.some((s) => Array.from({ length: n }, (_, i) => grid[s.setId]?.[i + 1]).some((v) => v !== '' && v != null && Number.isNaN(Number(v))));
    if (bad) { setErr('숫자만 입력하세요.'); return; }
    if ((!meas || meas.demo) && !all.length) { setErr('측정값을 하나 이상 입력하세요.'); return; }
    setSaving(true);
    setErr('');
    try {
      const shown = sets; // 지금 화면의 세트(새 측정 · 예시 측정이면 임시 번호) — 값은 순서대로 옮긴다
      let m = meas?.demo ? null : meas; // 예시 측정은 DB에 없으니 새로 만든다
      if (m?.status === '완료') m = (await reopenMeas(m.measId)).data; // 완료된 측정 — 다시 열고 고친다
      if (m && worker.trim() !== (m.workerName ?? '')) {
        m = (await updateMeasInfo(m.measId, {
          lotNo: m.lotNo, equipCode: m.equipCode, workerName: worker.trim(), remark: m.remark ?? '',
          updUserId: user?.loginId ?? '', updUserName: user?.userName ?? '',
        })).data;
      }
      if (!m) {
        m = (await createMeas({
          specId: spec.specId, lotNo: lot.lotNo, equipCode: lot.code, workerName: worker.trim(),
          setTypes: shown.map((s) => s.setType), regUserId: user?.loginId ?? '', regUserName: user?.userName ?? '',
        })).data;
      }
      // 화면 세트 순서대로 실제 세트에 값을 넣는다(새로 만든 측정이면 임시 번호 → 실제 세트 번호)
      for (let si = 0; si < m.sets.length; si += 1) {
        const s = m.sets[si];
        const src = grid[shown[si]?.setId] ?? {};
        const had = Object.fromEntries((s.values ?? []).map((v) => [v.idx, Number(v.value)]));
        for (let idx = 1; idx <= n; idx += 1) {
          const v = num(src[idx]);
          if (v == null && had[idx] == null) continue;
          if (v != null && had[idx] === v) continue;
          await setValue(s.setId, idx, v);
        }
      }
      if (all.length === total) await completeMeas(m.measId);
      const keep = all.length === total ? '저장했습니다 · 모든 칸이 차서 판정까지 했습니다' : `임시저장했습니다 · ${total - all.length}칸 비어 있음`;
      await loadMeas();
      setNote(keep);
    } catch (e) {
      setErr(e?.response?.data?.message || '저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  };

  // ── 요약 — 저장된 값으로(완료면 판정, 측정중이면 '측정중') ──
  const vals = meas ? meas.sets.flatMap((s) => s.values.map((v) => Number(v.value))) : [];
  const filled = vals.length;
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  const min = vals.length ? Math.min(...vals) : null;
  const max = vals.length ? Math.max(...vals) : null;
  const measAt = String((done ? meas?.completedDt : meas?.updDt) ?? meas?.measDt ?? '').replace('T', ' ').slice(0, 16);

  let firstSet = false;
  return (
    <section className="lhy-sec">
      <h4>
        경도 검사
        {spec && <small>{spec.itemName} · 규격 {specText(spec)} {unit}{meas && measAt ? ` · ${done ? '측정' : '임시저장'} ${measAt}` : ''}</small>}
        {specs?.length > 1 && (
          <span className="lhy-hd-items" role="group" aria-label="검사 항목">
            {specs.map((s) => (
              <button key={s.specId} type="button" className={s.specId === specId ? 'is-on' : ''} aria-pressed={s.specId === specId} onClick={() => setSpecId(s.specId)}>{s.itemName}</button>
            ))}
          </span>
        )}
      </h4>

      {specs === null || (loading && spec) ? (
        <p className="lhy-empty">불러오는 중…</p>
      ) : !spec ? (
        <p className="lhy-empty">{err || `이 품번(${lot.partNo})의 경도 규격이 없습니다. 기준정보 > 경도관리에서 등록하면 여기서 입력할 수 있습니다.`}</p>
      ) : (
        <div className="lhy-hard">
          {meas && !editing && filled > 0 && (
            <dl className="lhy-hard-sum">
              {/* 측정자 — 위 '판정' 이름 옆에 같은 크기 · 색으로 */}
              <div><dt>판정{meas.workerName ? ` (${meas.workerName})` : ''}</dt><dd className={done && meas.judgement === '불합격' ? 'is-bad' : ''}>{done ? meas.judgement || '-' : '측정중'}</dd></div>
              <div><dt>평균</dt><dd>{fmt(avg, Math.max(dec, 1))}<small> {unit}</small></dd></div>
              <div><dt>최저 ~ 최고</dt><dd><span className={isOut(min, lsl, usl) ? 'is-bad' : ''}>{fmt(min, dec)}</span> ~ <span className={isOut(max, lsl, usl) ? 'is-bad' : ''}>{fmt(max, dec)}</span></dd></div>
              <div><dt>편차(R)</dt><dd>{fmt(max - min, dec)}</dd></div>
            </dl>
          )}
          {!done && editing && needHint && <p className="lhy-hd-need">알람 구간을 통과한 LOT입니다. 측정 후 판정하세요.</p>}

          <table className="lhy-table lhy-hd-grid">
            <colgroup><col style={{ width: 56 }} />{Array.from({ length: n }, (_, i) => <col key={i} />)}<col style={{ width: 64 }} /></colgroup>
            <thead>
              <tr>
                <th>세트</th>
                {Array.from({ length: n }, (_, i) => <th key={i} className="is-r">경도{i + 1}</th>)}
                <th className="is-r">평균</th>
              </tr>
            </thead>
            <tbody>
              {sets.map((s) => {
                const row = Array.from({ length: n }, (_, i) => num(grid[s.setId]?.[i + 1]));
                const ok = row.filter((v) => v != null && !Number.isNaN(v));
                return (
                  <tr key={s.setId}>
                    <td>{s.setType}</td>
                    {row.map((v, i) => {
                      const out = isOut(v, lsl, usl);
                      if (!editing) return <td key={i} className={`is-r${out ? ' is-bad' : ''}${v == null ? ' lhy-hd-blank' : ''}`}>{fmt(v, dec)}</td>;
                      const empty = grid[s.setId]?.[i + 1] == null || grid[s.setId]?.[i + 1] === '';
                      const ref = !firstSet && empty ? ((firstSet = true), firstRef) : undefined;
                      return (
                        <td key={i} className="lhy-hd-cell">
                          <input
                            ref={ref}
                            className={`lhy-hd-in${out ? ' is-bad' : ''}`}
                            inputMode="decimal"
                            placeholder=" "
                            value={grid[s.setId]?.[i + 1] ?? ''}
                            onChange={(e) => put(s.setId, i + 1, e.target.value.replace(/[^0-9.]/g, ''))}
                            onKeyDown={(e) => {
                              if (e.key !== 'Enter') return;
                              e.preventDefault();
                              const ins = [...e.currentTarget.closest('tbody').querySelectorAll('input')];
                              const k = ins.indexOf(e.currentTarget);
                              if (k < ins.length - 1) ins[k + 1].focus(); else save();
                            }}
                            aria-label={`${s.setType} 경도${i + 1}`}
                            disabled={saving}
                          />
                        </td>
                      );
                    })}
                    <td className="is-r">{ok.length ? fmt(ok.reduce((a, b) => a + b, 0) / ok.length, Math.max(dec, 1)) : '-'}</td>
                  </tr>
                );
              })}
            </tbody>
            {editing && (() => {
              // 종물 아래 — 제품 기준정보의 경도 하한 ~ 상한(검사 항목이 심부면 심부, 아니면 표면)
              // 검사 항목 → 제품 기준정보의 어느 기준인지(표면 · 심부 · 침탄깊이)
              const kind = /침탄/.test(spec.itemName ?? '') ? 'case' : /심부/.test(spec.itemName ?? '') ? 'core' : 'surface';
              const kindName = { surface: '표면경도', core: '심부경도', case: '침탄깊이' }[kind];
              const lo = product?.[{ surface: 'surfaceHardMin', core: 'coreHardMin', case: 'caseDepthMin' }[kind]];
              const hi = product?.[{ surface: 'surfaceHardMax', core: 'coreHardMax', case: 'caseDepthMax' }[kind]];
              const u = kind === 'case' ? 'mm' : product?.[kind === 'core' ? 'coreHardUnit' : 'surfaceHardUnit'] || unit;
              const has = lo != null || hi != null;
              return (
                <tfoot>
                  <tr className="lhy-hd-std">
                    <td>기준</td>
                    <td colSpan={n + 1}>
                      {has ? (
                        <>
                          <span>하한 <b>{lo != null ? Number(lo) : '-'}</b></span>
                          <span>상한 <b>{hi != null ? Number(hi) : '-'}</b></span>
                          <span>{u}</span>
                          {/* 누르면 기준정보 > 제품관리에서 이 품번을 찾아 수정 팝업까지 열어 준다 */}
                          <button type="button" className="lhy-hd-stdlink" onClick={() => navigate(`/base/product?focus=${encodeURIComponent(lot.partNo)}&item=${kind}`)} title={`기준정보 > 제품관리에서 ${lot.partNo} 열기`}>제품 기준정보 · {kindName}</button>
                        </>
                      ) : (
                        <button type="button" className="lhy-hd-stdlink" onClick={() => navigate(`/base/product?focus=${encodeURIComponent(lot.partNo)}&item=${kind}`)} title={`기준정보 > 제품관리에서 ${lot.partNo} 열기`}>제품 기준정보에 {kindName} 기준이 없습니다 · 등록하기</button>
                      )}
                    </td>
                  </tr>
                </tfoot>
              );
            })()}
          </table>

          {editing ? (
            <div className="lhy-hd-save">
              <label htmlFor="lhy-hd-worker">측정자</label>
              <input id="lhy-hd-worker" className="lhy-hd-worker" value={worker} maxLength={50} onChange={(e) => setWorker(e.target.value)} disabled={saving} />
              <span className="lhy-hd-msg" role="status">{err ? <b className="is-bad">{err}</b> : `${all.length} / ${total}칸 입력 · 일부만 넣어도 저장됩니다`}</span>
              {meas && <button type="button" className="mes-btn mes-btn-secondary" onClick={cancelEdit} disabled={saving}>취소</button>}
              <button type="button" className="mes-btn mes-btn-primary" onClick={save} disabled={saving || (!meas && !all.length)}>{saving ? '저장 중…' : '임시저장'}</button>
            </div>
          ) : (
            <div className="lhy-hd-save">
              <span className="lhy-hd-msg" role="status">{err ? <b className="is-bad">{err}</b> : note || (done ? `${filled} / ${total}칸 · 측정 완료` : `${filled} / ${total}칸 저장됨 · 측정중`)}</span>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={startEdit} disabled={locked} title={locked ? 'CHECK SHEET에서 입력한 측정입니다. CHECK SHEET에서 고쳐주세요.' : '값을 고치거나 빈 칸을 더 채웁니다'}>수정</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
