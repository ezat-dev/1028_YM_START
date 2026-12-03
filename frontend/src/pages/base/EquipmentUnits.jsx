import { useState } from 'react';
import Modal from '../../components/ui/Modal';
import { createUnit, updateUnit, deleteUnit, seedUnits } from '../../api/base/equipmentApi';
import { zonesOf } from '../../constants/furnaceZones';

/*
 * 기준정보 > 설비관리 — 호기 아래 하위 설비(전세척 · 소입로 n존 · 유조 · 유절 · 중간세척 · 소려로 n존 · 방청).
 * 설비 표에서 호기 행을 펼치면 바로 아래에 이 표가 나온다. 더블클릭으로 수정.
 */

export const UNIT_TYPES = ['전세척', '소입로', '유조', '유절', '중간세척', '소려로', '방청', '기타'];
const ZONED = new Set(['소입로', '소려로']);
const STATUSES = ['가동', '정지', '고장', '점검', '유지보수'];

const EMPTY_UNIT = {
  unitName: '', unitType: '기타', zoneNo: '', sortOrder: '', unitStatus: '가동', useYn: 'Y',
  maker: '', modelName: '', installDate: '', remark: '',
};

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 펼친 호기 아래 하위 설비 표 */
export function UnitPanel({ equip, units, permission, onAdd, onEdit, onSeed, showHead = true }) {
  if (units == null) return <div className="equ-panel"><div className="equ-empty">불러오는 중…</div></div>;
  return (
    <div className="equ-panel">
      {showHead && (
      <div className="equ-head">
        <span className="equ-title">{equip.equipCode} 하위 설비 <em>{units.length}개</em></span>
        <span className="equ-actions">
          {units.length === 0 && permission.canCreate && (
            <button type="button" className="mes-btn mes-btn-secondary" onClick={onSeed}>기본 구성 넣기</button>
          )}
          {permission.canCreate && <button type="button" className="mes-btn mes-btn-secondary" onClick={onAdd}>하위 설비 추가</button>}
        </span>
      </div>
      )}
      {units.length === 0 ? (
        <div className="equ-empty">등록된 하위 설비가 없습니다.</div>
      ) : (
        <table className="equ-table">
          <colgroup>
            <col style={{ width: 52 }} />
            <col style={{ width: '18%' }} />
            <col style={{ width: '11%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: '20%' }} />
            <col style={{ width: '11%' }} />
            <col style={{ width: '8%' }} />
            <col />
          </colgroup>
          <thead>
            <tr>
              <th style={{ textAlign: 'center' }}>순서</th>
              <th>하위 설비</th>
              <th>구분</th>
              <th style={{ textAlign: 'center' }}>상태</th>
              <th>제조사 / 모델</th>
              <th style={{ textAlign: 'center' }}>설치일</th>
              <th style={{ textAlign: 'center' }}>사용</th>
              <th>비고</th>
            </tr>
          </thead>
          <tbody>
            {units.map((u) => (
              <tr
                key={u.unitId}
                className={u.useYn === 'N' ? 'is-off' : undefined}
                onDoubleClick={() => permission.canUpdate && onEdit(u)}
              >
                <td className="equ-num" style={{ textAlign: 'center' }}>{u.sortOrder}</td>
                <td className="equ-name">{u.unitName}</td>
                <td>{u.unitType || '-'}</td>
                <td style={{ textAlign: 'center' }}>
                  <span className={`bl-st ${u.unitStatus === '고장' ? 'is-red' : u.unitStatus === '정지' ? 'is-faint' : u.unitStatus === '가동' ? 'is-green' : 'is-amber'}`}>{u.unitStatus}</span>
                </td>
                <td className="equ-ellipsis" title={[u.maker, u.modelName].filter(Boolean).join(' / ')}>
                  {[u.maker, u.modelName].filter(Boolean).join(' / ') || '-'}
                </td>
                <td className="equ-num" style={{ textAlign: 'center' }}>{u.installDate || '-'}</td>
                <td style={{ textAlign: 'center' }}>{u.useYn === 'Y' ? '사용' : <span className="bl-st is-faint">미사용</span>}</td>
                <td className="equ-ellipsis" title={u.remark || undefined}>{u.remark || '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** 하위 설비 추가 · 수정 팝업 */
export function UnitForm({ equip, unit, units, permission, user, onClose, onSaved }) {
  const editing = Boolean(unit);
  const [f, setF] = useState(() => (unit ? {
    ...EMPTY_UNIT, ...unit,
    zoneNo: unit.zoneNo ?? '', sortOrder: unit.sortOrder ?? '', installDate: unit.installDate ?? '',
    maker: unit.maker ?? '', modelName: unit.modelName ?? '', remark: unit.remark ?? '',
  } : { ...EMPTY_UNIT, sortOrder: (units ?? []).reduce((m, u) => Math.max(m, u.sortOrder ?? 0), 0) + 1 }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const zoned = ZONED.has(f.unitType);

  // 구분 · 존을 고르면 이름이 비어 있거나 자동 이름일 때 '소입로 2존'처럼 채운다
  const autoName = (type, zone) => (ZONED.has(type) && zone ? `${type} ${zone}존` : type && type !== '기타' ? type : '');
  const pickType = (e) => {
    const type = e.target.value;
    setF((s) => {
      const wasAuto = !s.unitName || s.unitName === autoName(s.unitType, s.zoneNo);
      const zoneNo = ZONED.has(type) ? s.zoneNo : '';
      return { ...s, unitType: type, zoneNo, unitName: wasAuto ? autoName(type, zoneNo) : s.unitName };
    });
  };
  const pickZone = (e) => {
    const zoneNo = e.target.value;
    setF((s) => {
      const wasAuto = !s.unitName || s.unitName === autoName(s.unitType, s.zoneNo);
      return { ...s, zoneNo, unitName: wasAuto ? autoName(s.unitType, zoneNo) : s.unitName };
    });
  };

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!f.unitName.trim()) { setError('하위 설비명을 입력하세요.'); return; }
    const body = {
      ...f,
      unitName: f.unitName.trim(),
      zoneNo: zoned && f.zoneNo !== '' ? Number(f.zoneNo) : null,
      sortOrder: f.sortOrder === '' ? null : Number(f.sortOrder),
      installDate: f.installDate || null,
    };
    setSaving(true);
    try {
      if (editing) await updateUnit(unit.unitId, { ...body, updUserName: user?.userName ?? '' });
      else await createUnit(equip.equipId, { ...body, regUserName: user?.userName ?? '' });
      onSaved(editing ? '수정되었습니다.' : '추가되었습니다.');
    } catch (err) {
      setError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`'${unit.unitName}' 하위 설비를 삭제하시겠습니까?`)) return;
    try {
      await deleteUnit(unit.unitId);
      onSaved('삭제되었습니다.');
    } catch (err) {
      setError(err.response?.data?.message ?? '삭제에 실패했습니다.');
    }
  };

  return (
    <Modal title={editing ? `하위 설비 수정 — ${equip.equipCode} · ${unit.unitName}` : `하위 설비 추가 — ${equip.equipCode}`} onClose={onClose} large className="eqp-modal">
      <form onSubmit={submit} className="fs-form">
        <datalist id="equ-types">{UNIT_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
        <table className="fs-sheet">
          <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
          <tbody>
            <tr>
              <th><label htmlFor="eu-type">구분</label></th>
              <td>
                <select id="eu-type" value={UNIT_TYPES.includes(f.unitType) ? f.unitType : '기타'} onChange={pickType}>
                  {UNIT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </td>
              <th><label htmlFor="eu-zone">존 번호</label></th>
              <td>
                <input id="eu-zone" type="number" min="1" max="20" value={zoned ? f.zoneNo : ''} onChange={pickZone} disabled={!zoned} />
              </td>
            </tr>
            <tr>
              <th><label htmlFor="eu-name">하위 설비명<em>*</em></label></th>
              <td><input id="eu-name" value={f.unitName} maxLength={50} onChange={set('unitName')} autoFocus={!editing} /></td>
              <th><label htmlFor="eu-sort">순서</label></th>
              <td><input id="eu-sort" type="number" min="0" value={f.sortOrder} onChange={set('sortOrder')} /></td>
            </tr>
            <tr>
              <th><label htmlFor="eu-status">상태</label></th>
              <td>
                <select id="eu-status" value={f.unitStatus} onChange={set('unitStatus')}>
                  {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </td>
              <th><label htmlFor="eu-use">사용</label></th>
              <td>
                <select id="eu-use" value={f.useYn} onChange={set('useYn')}>
                  <option value="Y">사용</option>
                  <option value="N">미사용</option>
                </select>
              </td>
            </tr>
            <tr>
              <th><label htmlFor="eu-maker">제조사</label></th>
              <td><input id="eu-maker" value={f.maker} maxLength={100} onChange={set('maker')} /></td>
              <th><label htmlFor="eu-model">모델명</label></th>
              <td><input id="eu-model" value={f.modelName} maxLength={100} onChange={set('modelName')} /></td>
            </tr>
            <tr>
              <th><label htmlFor="eu-install">설치일</label></th>
              <td><input id="eu-install" type="date" value={f.installDate} max={todayStr()} onChange={set('installDate')} /></td>
              <th><label htmlFor="eu-remark">비고</label></th>
              <td><input id="eu-remark" value={f.remark} maxLength={300} onChange={set('remark')} /></td>
            </tr>
          </tbody>
        </table>
        {error && <div className="mes-error">{error}</div>}
        <div className="mes-modal-footer">
          {editing && permission.canDelete && <button type="button" className="mes-btn mes-btn-secondary eqp-foot-del" onClick={remove}>삭제</button>}
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>취소</button>
          <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중…' : editing ? '저장' : '추가'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** 기본 구성 넣기 — 존 수만 고르면 공정 순서대로 한 번에 만든다 */
export function SeedForm({ equip, user, onClose, onSaved }) {
  const z = zonesOf(equip.equipCode);
  const [q, setQ] = useState(String(z.quench));
  const [t, setT] = useState(String(z.temper));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const qn = Math.max(0, Math.min(10, Number(q) || 0));
  const tn = Math.max(0, Math.min(10, Number(t) || 0));
  const names = [
    '전세척', ...Array.from({ length: qn }, (_, i) => `소입로 ${i + 1}존`), '유조', '유절', '중간세척',
    ...Array.from({ length: tn }, (_, i) => `소려로 ${i + 1}존`), '방청',
  ];

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await seedUnits(equip.equipId, qn, tn, user?.userName ?? '');
      onSaved(`하위 설비 ${names.length}개를 넣었습니다.`);
    } catch (err) {
      setError(err.response?.data?.message ?? '넣지 못했습니다.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`기본 구성 넣기 — ${equip.equipCode}`} onClose={onClose} className="eqp-modal">
      <form onSubmit={submit} className="fs-form">
        <table className="fs-sheet">
          <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
          <tbody>
            <tr>
              <th><label htmlFor="es-q">소입로 존 수</label></th>
              <td><input id="es-q" type="number" min="0" max="10" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></td>
              <th><label htmlFor="es-t">소려로 존 수</label></th>
              <td><input id="es-t" type="number" min="0" max="10" value={t} onChange={(e) => setT(e.target.value)} /></td>
            </tr>
            <tr>
              <th>구성 ({names.length}개)</th>
              <td colSpan={3} className="eqs-list">{names.join(' · ')}</td>
            </tr>
          </tbody>
        </table>
        {error && <div className="mes-error">{error}</div>}
        <div className="mes-modal-footer">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>취소</button>
          <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '넣는 중…' : '넣기'}</button>
        </div>
      </form>
    </Modal>
  );
}
