import { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { usePermissions } from '../../context/PermissionContext';
import { getList as getUserList } from '../../api/base/userApi';
import {
  getAuthGroups, updateAuthGroup, deleteAuthGroup,
  getAuthGroupMenus, saveAuthGroupMenus, assignAuthGroupMembers, removeAuthGroupMember,
} from '../../api/base/authApi';
import { createDept } from '../../api/base/deptApi';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './AuthPage.css';

/*
 * 기준정보 > 사용자권한 — 그룹 비교표.
 *   세로 = 메뉴(분류별 묶음), 가로 = 권한 그룹. 칸마다 권한 단계 하나: 없음 · 조회 · 입력 · 전체.
 *   분류 줄에서 고르면 그 분류의 메뉴 전부에 한 번에. 그룹 이름을 누르면 이름 · 구성원을 고친다.
 * 사용자 권한 = 소속 그룹의 권한(사용자는 한 그룹에만). 저장은 바뀐 그룹만 서버에 보낸다.
 * 체크박스 대신 글자 칸, 색 없는 글씨(먹색 · 회색)와 굵기로만 단계를 구분한다.
 */
const LEVELS = [
  { key: 'none', label: '없음', flags: [false, false, false, false], help: '메뉴가 보이지 않습니다' },
  { key: 'read', label: '조회', flags: [false, true, false, false], help: '보기만 합니다' },
  { key: 'write', label: '입력', flags: [true, true, true, false], help: '등록 · 수정까지(삭제 제외)' },
  { key: 'all', label: '전체', flags: [true, true, true, true], help: '삭제까지 모두' },
];
const FIELDS = ['canCreate', 'canRead', 'canUpdate', 'canDelete'];
const flagText = (it) => ['등록', '조회', '수정', '삭제'].filter((_, i) => it?.[FIELDS[i]]).join(' · ') || '없음';

/** 메뉴 한 칸의 단계 — 4단계에 없는 조합이면 'custom'(직접 지정) */
function levelOf(it) {
  if (!it) return 'none';
  const f = FIELDS.map((k) => !!it[k]);
  return LEVELS.find((l) => l.flags.every((v, i) => v === f[i]))?.key ?? 'custom';
}
const withLevel = (it, key) => {
  const lv = LEVELS.find((l) => l.key === key);
  return lv ? { ...it, ...Object.fromEntries(FIELDS.map((k, i) => [k, lv.flags[i]])) } : it;
};

export default function AuthPage() {
  const [groups, setGroups] = useState([]);
  const [users, setUsers] = useState([]);
  const [perm, setPerm] = useState({});   // groupId → 메뉴 권한 목록(편집 중)
  const [orig, setOrig] = useState({});   // groupId → 서버 값
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [panel, setPanel] = useState(null); // { group } | { create: true }
  const { toast, showToast } = useToast();
  const me = usePermission('/base/auth');
  const canEdit = me.canUpdate || me.canCreate;
  const { reload: reloadMyPermissions } = usePermissions();

  const loadUsers = useCallback(() => getUserList({ page: 1, size: 1000 })
    .then((res) => setUsers(res.data?.content ?? []))
    .catch(() => showToast('사용자를 불러오지 못했습니다.', 'error')),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const gs = (await getAuthGroups()).data ?? [];
      const menus = await Promise.all(gs.map((g) => getAuthGroupMenus(g.groupId).then((r) => r.data ?? [])));
      const next = Object.fromEntries(gs.map((g, i) => [g.groupId, menus[i]]));
      setGroups(gs);
      setPerm(next);
      setOrig(next);
    } catch {
      showToast('권한 정보를 불러오지 못했습니다.', 'error');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { loadAll(); loadUsers(); }, [loadAll, loadUsers]);

  // 메뉴 목록(분류 순서 유지) — 첫 그룹의 목록 기준(서버가 모든 그룹에 같은 메뉴 트리를 준다)
  const menus = useMemo(() => (groups.length ? perm[groups[0].groupId] ?? [] : []), [groups, perm]);
  const cats = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    const m = new Map();
    menus.forEach((it) => {
      if (k && !it.menuName?.toLowerCase().includes(k) && !it.category?.toLowerCase().includes(k)) return;
      const c = it.category || '기타';
      if (!m.has(c)) m.set(c, []);
      m.get(c).push(it.menuPath);
    });
    return [...m.entries()];
  }, [menus, keyword]);
  const nameOf = useMemo(() => new Map(menus.map((it) => [it.menuPath, it.menuName])), [menus]);

  const itemOf = (gid, path) => perm[gid]?.find((it) => it.menuPath === path);
  const origOf = (gid, path) => orig[gid]?.find((it) => it.menuPath === path);
  const changed = (gid, path) => flagText(itemOf(gid, path)) !== flagText(origOf(gid, path));

  const dirtyGroups = groups.filter((g) => (perm[g.groupId] ?? []).some((it) => flagText(it) !== flagText(origOf(g.groupId, it.menuPath))));
  const dirtyCells = groups.reduce((n, g) => n + (perm[g.groupId] ?? []).filter((it) => flagText(it) !== flagText(origOf(g.groupId, it.menuPath))).length, 0);

  useEffect(() => {
    if (!dirtyCells) return undefined;
    const h = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirtyCells]);

  const setLevel = (gid, paths, key) => {
    const set = new Set(paths);
    setPerm((p) => ({ ...p, [gid]: (p[gid] ?? []).map((it) => (set.has(it.menuPath) ? withLevel(it, key) : it)) }));
  };

  /** 분류 줄의 단계 — 메뉴가 모두 같으면 그 단계, 다르면 'mixed' */
  const catLevel = (gid, paths) => {
    const ls = [...new Set(paths.map((p) => levelOf(itemOf(gid, p))))];
    return ls.length === 1 ? ls[0] : 'mixed';
  };

  const save = async () => {
    setSaving(true);
    try {
      for (const g of dirtyGroups) {
        // eslint-disable-next-line no-await-in-loop
        await saveAuthGroupMenus(g.groupId, perm[g.groupId]);
      }
      setOrig(perm);
      reloadMyPermissions();
      showToast(`권한을 저장했습니다. (${dirtyGroups.map((g) => g.groupName).join(', ')})`);
    } catch (e) {
      showToast(e.response?.data?.message ?? '저장에 실패했습니다.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const memberCount = (gid) => users.filter((u) => u.groupId === gid).length;
  const noGroup = users.filter((u) => u.groupId == null);

  const openPanel = (g) => setPanel(g ? { group: g } : { create: true });

  // 그룹을 만들거나 지우면 표의 열이 바뀌므로 다시 불러온다(저장 안 한 변경이 있으면 묻는다)
  const onGroupChanged = async (msg, { reloadMenus } = {}) => {
    if (msg) showToast(msg);
    if (reloadMenus && (!dirtyCells || window.confirm('그룹이 바뀌어 표를 다시 불러옵니다. 저장하지 않은 권한 변경은 사라집니다. 계속할까요?'))) {
      await loadAll();
    } else {
      const gs = (await getAuthGroups()).data ?? [];
      setGroups((cur) => cur.map((c) => gs.find((x) => x.groupId === c.groupId) ?? c));
    }
    await loadUsers();
    reloadMyPermissions();
  };

  return (
    <div className="mes-page mes-page-fill bl-page au-page">
      <header className="bl-top">
        <h2 className="mes-page-title">사용자권한</h2>
        <div className="bl-count">
          <span><b>{groups.length}</b>그룹</span>
          <span><b>{users.length}</b>명</span>
          {noGroup.length > 0 && (
            <span title={noGroup.map((u) => `${u.userName}(${u.loginId})`).join(', ')}>그룹 없음 <b>{noGroup.length}</b></span>
          )}
        </div>
      </header>

      <div className="bl-bar">
        <input className="mes-field-inline bl-search" placeholder="메뉴 · 분류 찾기" value={keyword} onChange={(e) => setKeyword(e.target.value)} aria-label="메뉴 찾기" />
        <span className="au-legend">
          {LEVELS.map((l) => <span key={l.key} className={`au-lv-text is-${l.key}`} title={l.help}>{l.label}</span>)}
          <em>없음 = 메뉴 안 보임 · 조회 = 보기만 · 입력 = 등록·수정 · 전체 = 삭제까지</em>
        </span>
        <div className="bl-actions bl-bar-actions">
          {dirtyCells > 0 && <span className="au-dirty" role="status">바뀐 칸 {dirtyCells}개</span>}
          {dirtyCells > 0 && <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setPerm(orig)} disabled={saving}>되돌리기</button>}
          {canEdit && <button type="button" className="mes-btn mes-btn-secondary" onClick={() => openPanel(null)}>부서 추가</button>}
          {canEdit && (
            <button type="button" className={`mes-btn ${dirtyCells ? 'mes-btn-primary' : 'mes-btn-secondary au-quiet'}`} onClick={save} disabled={saving || !dirtyCells}>
              {saving ? '저장 중…' : '권한 저장'}
            </button>
          )}
        </div>
      </div>

      <div className="au-sheet">
        {loading ? <div className="au-empty">불러오는 중…</div> : (
          <table className="au-table">
            <colgroup>
              <col className="au-col-menu" />
              {groups.map((g) => <col key={g.groupId} className="au-col-group" />)}
              <col />
            </colgroup>
            <thead>
              <tr>
                <th className="au-th-menu">메뉴</th>
                {groups.map((g) => (
                  <th key={g.groupId} className="au-th-group">
                    <button type="button" className="au-gbtn" onClick={() => openPanel(g)} title={`${g.groupName} — 이름 · 설명 · 구성원 고치기`}>
                      <b>{g.groupName}</b>
                      <span>{memberCount(g.groupId)}명{g.useYn === 'N' ? ' · 사용 안 함' : ''}</span>
                    </button>
                  </th>
                ))}
                <th aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {cats.length === 0 && (
                <tr><td colSpan={groups.length + 2} className="au-empty">‘{keyword}’에 맞는 메뉴가 없습니다.</td></tr>
              )}
              {cats.map(([cat, paths]) => (
                <CatRows
                  key={cat}
                  cat={cat}
                  paths={paths}
                  groups={groups}
                  nameOf={nameOf}
                  itemOf={itemOf}
                  catLevel={catLevel}
                  changed={changed}
                  setLevel={setLevel}
                  disabled={!canEdit}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      {panel && (
        <GroupPanel
          group={panel.group}
          users={users}
          canEdit={canEdit}
          canDelete={me.canDelete}
          onClose={() => setPanel(null)}
          onChanged={onGroupChanged}
        />
      )}
      <Toast toast={toast} />
    </div>
  );
}

/** 분류 한 묶음 — 분류 줄(한 번에 고르기) + 메뉴 줄들 */
function CatRows({ cat, paths, groups, nameOf, itemOf, catLevel, changed, setLevel, disabled }) {
  return (
    <>
      <tr className="au-cat">
        <th scope="rowgroup">{cat}<em>{paths.length}</em></th>
        {groups.map((g) => (
          <td key={g.groupId}>
            <LevelSelect value={catLevel(g.groupId, paths)} onChange={(k) => setLevel(g.groupId, paths, k)} disabled={disabled} label={`${g.groupName} ${cat} 전체`} />
          </td>
        ))}
        <td />
      </tr>
      {paths.map((p) => (
        <tr key={p} className="au-menu">
          <th scope="row">{nameOf.get(p)}</th>
          {groups.map((g) => {
            const it = itemOf(g.groupId, p);
            return (
              <td key={g.groupId} className={changed(g.groupId, p) ? 'is-changed' : undefined}>
                <LevelSelect value={levelOf(it)} onChange={(k) => setLevel(g.groupId, [p], k)} disabled={disabled} label={`${g.groupName} ${nameOf.get(p)}`} custom={flagText(it)} />
              </td>
            );
          })}
          <td />
        </tr>
      ))}
    </>
  );
}

/** 단계 고르기 — 평소엔 글씨처럼, 마우스를 올리거나 누르면 드롭다운 */
function LevelSelect({ value, onChange, disabled, label, custom }) {
  return (
    <select
      className={`au-lv is-${value}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={`${label} 권한`}
      title={value === 'custom' ? `직접 지정: ${custom}` : value === 'mixed' ? '메뉴마다 다릅니다 — 고르면 이 분류 전체에 적용' : undefined}
    >
      {value === 'mixed' && <option value="mixed" disabled>메뉴마다 다름</option>}
      {value === 'custom' && <option value="custom" disabled>직접 지정</option>}
      {LEVELS.map((l) => <option key={l.key} value={l.key}>{l.label}</option>)}
    </select>
  );
}

/** 그룹 고치기 · 만들기 팝업 — 이름 · 설명 · 사용 + 구성원 */
function GroupPanel({ group, users, canEdit, canDelete, onClose, onChanged }) {
  const isNew = !group;
  const [f, setF] = useState(() => ({ groupName: group?.groupName ?? '', description: group?.description ?? '', useYn: group?.useYn ?? 'Y' }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [addId, setAddId] = useState('');
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const members = group ? users.filter((u) => u.groupId === group.groupId) : [];
  const candidates = group ? users.filter((u) => u.groupId !== group.groupId) : [];

  const saveInfo = async (e) => {
    e.preventDefault();
    if (!f.groupName.trim()) { setError(isNew ? '부서 이름을 입력하세요.' : '그룹 이름을 입력하세요.'); return; }
    setSaving(true);
    setError('');
    try {
      if (isNew) {
        // 부서 추가 = 사용자관리 부서 목록에도 추가 — 서버가 같은 이름의 권한 그룹을 함께 만든다
        const name = f.groupName.trim();
        await createDept({ deptName: name });
        const made = (await getAuthGroups()).data?.find((g) => g.groupName === name);
        if (made && (f.description.trim() || f.useYn !== 'Y')) {
          await updateAuthGroup(made.groupId, { ...f, groupName: name, description: f.description.trim() || made.description });
        }
        await onChanged(`'${name}' 부서를 추가했습니다. 표에서 메뉴 권한을 고르세요.`, { reloadMenus: true });
      } else {
        await updateAuthGroup(group.groupId, f);
        await onChanged('그룹 정보를 저장했습니다.');
      }
      onClose();
    } catch (err) {
      setError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const add = async () => {
    const u = users.find((x) => String(x.userId) === addId);
    if (!u) return;
    if (u.groupId != null && !window.confirm(`${u.userName}님은 지금 '${u.groupName}' 그룹입니다. '${group.groupName}'(으)로 옮길까요?`)) return;
    try {
      await assignAuthGroupMembers(group.groupId, [u.userId]);
      setAddId('');
      await onChanged(`${u.userName}님을 '${group.groupName}'에 넣었습니다.`);
    } catch (err) {
      setError(err.response?.data?.message ?? '추가에 실패했습니다.');
    }
  };

  const remove = async (u) => {
    if (!window.confirm(`${u.userName}님을 '${group.groupName}'에서 뺄까요? 그룹이 없으면 메뉴 권한이 모두 없어집니다.`)) return;
    try {
      await removeAuthGroupMember(group.groupId, u.userId);
      await onChanged(`${u.userName}님을 그룹에서 뺐습니다.`);
    } catch (err) {
      setError(err.response?.data?.message ?? '처리에 실패했습니다.');
    }
  };

  const del = async () => {
    if (!window.confirm(`'${group.groupName}' 그룹을 삭제할까요?${members.length ? `\n구성원 ${members.length}명은 '그룹 없음'이 되어 메뉴 권한이 모두 없어집니다.` : ''}`)) return;
    try {
      await deleteAuthGroup(group.groupId);
      await onChanged('그룹을 삭제했습니다.', { reloadMenus: true });
      onClose();
    } catch (err) {
      setError(err.response?.data?.message ?? '삭제에 실패했습니다.');
    }
  };

  return (
    <Modal title={isNew ? '부서 추가' : `권한 그룹 — ${group.groupName}`} onClose={onClose} className="au-modal">
      <form onSubmit={saveInfo} className="fs-form">
        <table className="fs-sheet">
          <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
          <tbody>
            <tr>
              <th><label htmlFor="ag-name">{isNew ? '부서 이름' : '그룹 이름'}<em>*</em></label></th>
              <td><input id="ag-name" value={f.groupName} maxLength={50} onChange={set('groupName')} placeholder="예) 생산팀" disabled={!canEdit} autoFocus={isNew} /></td>
              <th><label htmlFor="ag-use">사용</label></th>
              <td>
                <select id="ag-use" value={f.useYn} onChange={set('useYn')} disabled={!canEdit}>
                  <option value="Y">사용</option>
                  <option value="N">사용 안 함 (권한 없음)</option>
                </select>
              </td>
            </tr>
            <tr>
              <th><label htmlFor="ag-desc">설명</label></th>
              <td colSpan={3}><input id="ag-desc" value={f.description} maxLength={200} onChange={set('description')} placeholder="예) 작업지시 · 생산실적 입력" disabled={!canEdit} /></td>
            </tr>
          </tbody>
        </table>

        {!isNew && (
          <>
            <div className="fs-section">
              <span>구성원 {members.length}명</span>
              {canEdit && (
                <span className="au-add">
                  <select value={addId} onChange={(e) => setAddId(e.target.value)} aria-label="넣을 사용자">
                    <option value="">넣을 사용자 선택</option>
                    {candidates.map((u) => (
                      <option key={u.userId} value={u.userId}>{u.userName} ({u.loginId}) — {u.groupName ? `지금 ${u.groupName}` : '그룹 없음'}</option>
                    ))}
                  </select>
                  <button type="button" className="mes-btn mes-btn-secondary" onClick={add} disabled={!addId}>넣기</button>
                </span>
              )}
            </div>
            <table className="au-members">
              <tbody>
                {members.length === 0 && <tr><td className="au-empty-row">구성원이 없습니다.</td></tr>}
                {members.map((u) => (
                  <tr key={u.userId}>
                    <td className="au-m-name">{u.userName}</td>
                    <td>{u.loginId}</td>
                    <td>{u.deptName || ''}</td>
                    <td className={u.useYn === 'Y' ? '' : 'au-faint'}>{u.useYn === 'Y' ? '사용' : '중지'}</td>
                    <td className="au-m-act">{canEdit && <button type="button" className="au-link" onClick={() => remove(u)}>빼기</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {error && <div className="mes-error">{error}</div>}
        <div className="mes-modal-footer">
          {!isNew && canDelete && <button type="button" className="mes-btn mes-btn-secondary au-del" onClick={del}>그룹 삭제</button>}
          <span className="fs-foot-note">{isNew ? '사용자관리 부서 목록에도 함께 추가됩니다.' : '메뉴 권한은 표에서 고칩니다.'}</span>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>닫기</button>
          {canEdit && <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중…' : isNew ? '추가' : '저장'}</button>}
        </div>
      </form>
    </Modal>
  );
}
