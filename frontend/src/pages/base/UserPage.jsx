import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { useInfiniteScroll } from '../../hooks/useInfiniteScroll';
import { getList, createUser, updateUser, deleteUser } from '../../api/base/userApi';
import { getAuthGroups } from '../../api/base/authApi';
import { getDepts, createDept, updateDept, deleteDept } from '../../api/base/deptApi';
import '../../styles/baseList.css';
import '../../styles/formSheet.css';
import './basePage.css';

const EMPTY_FORM = {
  loginId: '',
  password: '',
  userName: '',
  deptName: '',
  phone: '',
  email: '',
  useYn: 'Y',
  groupId: '', // 권한 그룹 — 빈칸 = 그룹 없음(권한 없음)
};

// 한 줄 행 — 이름 · 아이디 · 연락처 · 이메일을 각각 칸으로(두 줄 칸은 행이 두꺼워 보인다는 의견, 2026-12-01)
const COLUMNS = [
  { key: 'userName', label: '이름', sortable: true },
  { key: 'loginId', label: '아이디', sortable: true },
  { key: 'deptName', label: '부서', sortable: true },
  { key: 'groupName', label: '권한 그룹', sortable: true },
  { key: 'phone', label: '연락처', sortable: true },
  { key: 'email', label: '이메일', sortable: true },
  { key: 'useYn', label: '상태', sortable: true, align: 'center' },
  { key: 'regDt', label: '등록일', sortable: true, align: 'center' },
];

function formatDt(v) {
  return v ? String(v).replace('T', ' ').slice(0, 16) : '';
}

const ALL = '__all__';
const NONE = '__none__'; // 부서 칸이 빈 사용자

/** 부서 관리 — 추가 · 이름 바꾸기 · 삭제(사용자가 있으면 서버가 거절) */
function DeptManager({ depts, onChanged, onRenamed, onClose, showToast }) {
  const [names, setNames] = useState({});
  const [newName, setNewName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const nameOf = (d) => names[d.deptId] ?? d.deptName;
  const dirty = (d) => nameOf(d).trim() !== d.deptName;

  const run = async (fn, okMsg) => {
    setError('');
    setBusy(true);
    try {
      await fn();
      if (okMsg) showToast(okMsg);
      await onChanged();
      return true;
    } catch (e) {
      setError(e.response?.data?.message ?? '처리하지 못했습니다.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e) => {
    e.preventDefault();
    if (!newName.trim()) { setError('추가할 부서 이름을 입력하세요.'); return; }
    if (await run(() => createDept({ deptName: newName.trim() }), '부서를 추가했습니다.')) setNewName('');
  };

  const rename = async (d) => {
    const n = nameOf(d).trim();
    if (!n) { setError('부서 이름을 비울 수 없습니다.'); return; }
    if (d.userCount > 0 && !window.confirm(`'${d.deptName}' → '${n}'\n이 부서 사용자 ${d.userCount}명의 부서도 함께 바뀝니다.`)) return;
    if (await run(async () => { await updateDept(d.deptId, { deptName: n }); onRenamed(d.deptName, n); }, '부서 이름을 바꿨습니다.')) {
      setNames((m) => { const c = { ...m }; delete c[d.deptId]; return c; });
    }
  };

  const remove = async (d) => {
    if (!window.confirm(`'${d.deptName}' 부서를 삭제하시겠습니까?`)) return;
    await run(() => deleteDept(d.deptId), '부서를 삭제했습니다.');
  };

  return (
    <Modal title="부서 관리" onClose={onClose} className="us-dept-modal">
      <table className="us-dept-table">
        <colgroup><col /><col style={{ width: 64 }} /><col style={{ width: 128 }} /></colgroup>
        <thead>
          <tr><th>부서</th><th style={{ textAlign: 'right' }}>사용자</th><th /></tr>
        </thead>
        <tbody>
          {depts.length === 0 && (
            <tr><td colSpan={3} className="us-dept-empty">등록된 부서가 없습니다.</td></tr>
          )}
          {depts.map((d) => (
            <tr key={d.deptId}>
              <td>
                <input
                  value={nameOf(d)}
                  maxLength={50}
                  onChange={(e) => setNames((m) => ({ ...m, [d.deptId]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (dirty(d)) rename(d); } }}
                  aria-label={`${d.deptName} 부서 이름`}
                />
              </td>
              <td className="us-dept-num">{d.userCount ?? 0}명</td>
              <td className="us-dept-act">
                <button type="button" className="mes-btn mes-btn-secondary" disabled={busy || !dirty(d)} onClick={() => rename(d)}>저장</button>
                <button
                  type="button"
                  className="mes-btn mes-btn-secondary"
                  disabled={busy}
                  onClick={() => remove(d)}
                  title={d.userCount > 0 ? '사용자가 있는 부서는 삭제할 수 없습니다' : undefined}
                >삭제</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form className="us-dept-add" onSubmit={add}>
        <input value={newName} maxLength={50} onChange={(e) => setNewName(e.target.value)} placeholder="새 부서 이름" aria-label="새 부서 이름" />
        <button type="submit" className="mes-btn mes-btn-primary" disabled={busy}>추가</button>
      </form>
      {error && <div className="mes-error">{error}</div>}
      <div className="mes-modal-footer">
        <span className="fs-foot-note">사용자가 있는 부서는 다른 부서로 옮긴 뒤 삭제할 수 있습니다.</span>
        <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>닫기</button>
      </div>
    </Modal>
  );
}

export default function UserPage() {
  const [users, setUsers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [depts, setDepts] = useState([]);
  const [deptSel, setDeptSel] = useState(ALL); // 왼쪽 부서 목록에서 고른 부서 — 처음엔 전체 부서
  const [deptMgrOpen, setDeptMgrOpen] = useState(false);
  const [keyword, setKeyword] = useState('');       // 조회에 적용된 검색어
  const [keywordSel, setKeywordSel] = useState(''); // 입력 중인 검색어 — 조회 · Enter로 적용(다른 기준정보 화면과 같게)
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [sortKey, setSortKey] = useState(null);
  const [sortDir, setSortDir] = useState('asc');
  const { toast, showToast } = useToast();
  const { visibleCount, onScroll, reset: resetVisible } = useInfiniteScroll();

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getList({ page: 1, size: 1000 });
      setUsers(res.data?.content ?? []);
    } catch (e) {
      showToast('사용자 목록을 불러오지 못했습니다.', 'error');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchDepts = useCallback(async () => {
    try {
      const res = await getDepts();
      setDepts(res.data ?? []);
    } catch (e) {
      showToast('부서 목록을 불러오지 못했습니다.', 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    fetchUsers();
    fetchDepts();
    getAuthGroups().then((res) => setGroups(res.data ?? [])).catch(() => {});
  }, [fetchUsers, fetchDepts]);

  // 부서 이름을 바꾸거나 지우면 사용자 목록도 다시 — 고른 부서가 사라졌으면 전체로
  const onDeptChanged = useCallback(async () => {
    const [res] = await Promise.all([getDepts(), fetchUsers()]);
    const list = res.data ?? [];
    setDepts(list);
    setDeptSel((cur) => (cur === ALL || cur === NONE || list.some((d) => d.deptName === cur) ? cur : ALL));
  }, [fetchUsers]);

  // 왼쪽 부서 목록 — 인원은 지금 불러온 사용자로 센다
  const deptRows = useMemo(() => {
    const count = new Map();
    users.forEach((u) => {
      const k = u.deptName?.trim() ? u.deptName.trim() : NONE;
      count.set(k, (count.get(k) ?? 0) + 1);
    });
    const rows = depts.map((d) => ({ key: d.deptName, label: d.deptName, n: count.get(d.deptName) ?? 0 }));
    // 부서 목록에 없는 이름을 쓰는 사용자가 있으면 그 이름도 보여준다(예전 자료)
    count.forEach((n, k) => {
      if (k !== NONE && !depts.some((d) => d.deptName === k)) rows.push({ key: k, label: k, n });
    });
    if (count.get(NONE)) rows.push({ key: NONE, label: '부서 없음', n: count.get(NONE), faint: true });
    return rows;
  }, [users, depts]);

  const filteredUsers = useMemo(() => {
    let list = users;
    if (deptSel === NONE) list = list.filter((u) => !u.deptName?.trim());
    else if (deptSel !== ALL) list = list.filter((u) => u.deptName?.trim() === deptSel);
    if (!keyword.trim()) return list;
    const k = keyword.trim().toLowerCase();
    return list.filter(
      (u) => u.loginId?.toLowerCase().includes(k) || u.userName?.toLowerCase().includes(k)
    );
  }, [users, keyword, deptSel]);

  const sortedUsers = useMemo(() => {
    if (!sortKey) return filteredUsers;
    const list = [...filteredUsers];
    list.sort((a, b) => {
      const av = a[sortKey] ?? '';
      const bv = b[sortKey] ?? '';
      const cmp = String(av).localeCompare(String(bv), 'ko');
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [filteredUsers, sortKey, sortDir]);

  useEffect(() => { resetVisible(); }, [keyword, deptSel, resetVisible]);

  const pagedUsers = useMemo(() => sortedUsers.slice(0, visibleCount), [sortedUsers, visibleCount]);

  const toggleSort = (col) => {
    if (!col.sortable) return;
    if (sortKey === col.key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(col.key);
      setSortDir('asc');
    }
  };

  const openCreate = () => {
    setEditingUser(null);
    setForm({ ...EMPTY_FORM, deptName: deptSel === ALL || deptSel === NONE ? '' : deptSel });
    setFormError('');
    setModalOpen(true);
  };

  const openEdit = (user) => {
    setEditingUser(user);
    setForm({
      loginId: user.loginId ?? '',
      password: '',
      userName: user.userName ?? '',
      deptName: user.deptName ?? '',
      phone: user.phone ?? '',
      email: user.email ?? '',
      useYn: user.useYn ?? 'Y',
      groupId: user.groupId != null ? String(user.groupId) : '',
    });
    setFormError('');
    setModalOpen(true);
  };

  // 삭제는 수정 팝업 왼쪽 아래 [삭제]로 — 행마다 버튼을 달지 않는다
  const handleDelete = async (user) => {
    if (!window.confirm(`'${user.userName}(${user.loginId})' 사용자를 삭제하시겠습니까?`)) return;
    try {
      await deleteUser(user.userId);
      showToast('삭제되었습니다.');
      setModalOpen(false);
      fetchUsers();
    } catch (e) {
      showToast(e.response?.data?.message ?? '삭제에 실패했습니다.', 'error');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!editingUser && (!form.loginId.trim() || !form.password.trim())) {
      setFormError('아이디와 비밀번호는 필수입니다.');
      return;
    }
    if (!form.userName.trim()) {
      setFormError('이름은 필수입니다.');
      return;
    }
    setSaving(true);
    try {
      // 권한 그룹: 빈칸이면 0(= 그룹 없음)으로 보낸다 — 서버는 null이면 '그대로 둠'으로 본다
      const body = { ...form, groupId: form.groupId === '' ? 0 : Number(form.groupId) };
      if (editingUser) {
        await updateUser(editingUser.userId, body);
        showToast('수정되었습니다.');
      } else {
        await createUser(body);
        showToast('등록되었습니다.');
      }
      setModalOpen(false);
      fetchUsers();
    } catch (e) {
      setFormError(e.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const stats = useMemo(() => {
    const active = users.filter((u) => u.useYn === 'Y').length;
    return { total: users.length, active, inactive: users.length - active };
  }, [users]);

  const setField = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  // 엑셀 — 지금 조회 · 정렬된 목록 그대로
  const exportExcel = () => {
    const sheet = sortedUsers.map((u, i) => ({
      No: i + 1,
      아이디: u.loginId,
      이름: u.userName,
      부서: u.deptName ?? '',
      '권한 그룹': u.groupName ?? '그룹 없음',
      연락처: u.phone ?? '',
      이메일: u.email ?? '',
      사용: u.useYn === 'Y' ? '사용' : '중지',
      등록일: formatDt(u.regDt),
    }));
    const ws = XLSX.utils.json_to_sheet(sheet);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '사용자');
    XLSX.writeFile(wb, '사용자목록.xlsx');
  };

  return (
    <div className="mes-page bl-page bp-page mes-page-fill">
      <header className="bl-top">
        <h2 className="mes-page-title">사용자관리</h2>
        <div className="bl-count">
          <span><b>{stats.total}</b>명</span>
          <span>사용 <b>{stats.active}</b></span>
          <span>중지 <b>{stats.inactive}</b></span>
        </div>
      </header>

      <div className="bl-bar">
        <input
          className="mes-field-inline bl-search us-search"
          placeholder="아이디 · 이름"
          value={keywordSel}
          onChange={(e) => setKeywordSel(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') setKeyword(keywordSel); }}
          aria-label="아이디 또는 이름 검색"
        />
        <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setKeyword(keywordSel)}>조회</button>
        {(keyword.trim() || deptSel !== ALL) && <span className="bl-text">{filteredUsers.length}명</span>}
        <div className="bl-actions bl-bar-actions">
          <button type="button" className="mes-btn mes-btn-secondary" onClick={exportExcel} disabled={!sortedUsers.length}>엑셀</button>
          <button type="button" className="mes-btn mes-btn-primary" onClick={openCreate}>사용자 등록</button>
        </div>
      </div>

      <div className="us-board">
      <aside className="sl-panel" aria-label="부서">
        <div className="sl-head">
          <h3>부서 <span>{depts.length}개</span></h3>
          <button type="button" className="sl-head-btn" onClick={() => setDeptMgrOpen(true)}>부서 관리</button>
        </div>
        <div className="sl-body">
          <button type="button" className={`sl-row is-all${deptSel === ALL ? ' is-on' : ''}`} onClick={() => setDeptSel(ALL)} aria-pressed={deptSel === ALL}>
            <span className="sl-main"><b>전체 부서</b><em>{users.length}명</em></span>
          </button>
          {deptRows.map((r) => (
            <button
              key={r.key}
              type="button"
              className={`sl-row${deptSel === r.key ? ' is-on' : ''}${r.faint ? ' is-faint' : ''}`}
              onClick={() => setDeptSel(r.key)}
              aria-pressed={deptSel === r.key}
            >
              <span className="sl-main"><b>{r.label}</b><em>{r.n}명</em></span>
            </button>
          ))}
        </div>
      </aside>

      <div className="mes-card mes-card-fill bl-sheet">
        <div className="mes-table-scroll" onScroll={onScroll}>
          <table className="mes-plain-table mes-table-fixed bp-table">
            <colgroup>
              {/* 한 칸이 남는 폭을 독차지하지 않도록 비율로 고르게 나눈다 (합 100%) */}
              {/* 비율로 나눠 넓은 화면에서도 칸이 고르게 넓어진다(이메일만 넓어지지 않게). 1366에서 연락처 · 등록일이 잘리지 않는 비율 */}
              <col style={{ width: '11%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '15.5%' }} />
              <col style={{ width: '20%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '13.5%' }} />
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((col) => (
                  <th
                    key={col.key}
                    className={col.sortable ? 'sortable' : undefined}
                    style={col.align ? { textAlign: col.align } : undefined}
                    onClick={() => toggleSort(col)}
                    aria-sort={sortKey === col.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {col.label}
                    {sortKey === col.key && <span className={`bp-sort is-${sortDir}`} aria-hidden="true" />}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pagedUsers.length === 0 && (
                <tr><td colSpan={COLUMNS.length} className="mes-table-empty">{loading ? '불러오는 중…' : '데이터가 없습니다.'}</td></tr>
              )}
              {pagedUsers.map((u) => (
                <tr key={u.userId} className="bp-row" onDoubleClick={() => openEdit(u)} title="더블클릭하면 수정합니다">
                  <td className="bp-uname" title={u.userName}>{u.userName}</td>
                  <td className="bp-num" title={u.loginId}>{u.loginId}</td>
                  <td>{u.deptName}</td>
                  <td className={u.groupName ? undefined : 'bp-faint'}>{u.groupName ?? '그룹 없음'}</td>
                  <td className="bp-num bp-blank">{u.phone || null}</td>
                  <td className="bp-blank" title={u.email || undefined}>{u.email || null}</td>
                  <td style={{ textAlign: 'center' }}>
                    <span className={`bl-st ${u.useYn === 'Y' ? '' : 'is-faint'}`}>
                      {u.useYn === 'Y' ? '사용' : '중지'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'center' }} title={formatDt(u.regDt)}>{formatDt(u.regDt).slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {visibleCount < sortedUsers.length && (
          <div className="mes-scroll-status">
            {visibleCount} / {sortedUsers.length}명 · 스크롤하면 더 나옵니다
          </div>
        )}
      </div>
      </div>

      {modalOpen && (
        <Modal
          title={editingUser ? `사용자 수정 — ${editingUser.userName} (${editingUser.loginId})` : '사용자 등록'}
          onClose={() => setModalOpen(false)}
          large
          className="bp-modal"
        >
          <form onSubmit={handleSubmit} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="us-id">아이디{!editingUser && <em>*</em>}</label></th>
                  <td>
                    <input id="us-id" value={form.loginId} disabled={!!editingUser} onChange={setField('loginId')} placeholder="로그인에 쓸 아이디" />
                  </td>
                  <th><label htmlFor="us-pw">비밀번호{!editingUser && <em>*</em>}</label></th>
                  <td>
                    <input id="us-pw" type="password" autoComplete="new-password" value={form.password} onChange={setField('password')} placeholder={editingUser ? '바꿀 때만 입력' : ''} />
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="us-name">이름<em>*</em></label></th>
                  <td><input id="us-name" value={form.userName} onChange={setField('userName')} /></td>
                  <th>
                    <span className="us-th-dept">
                      <label htmlFor="us-dept">부서</label>
                      <button type="button" className="us-dept-plus" onClick={() => setDeptMgrOpen(true)} aria-label="부서 추가 · 수정 · 삭제" title="부서 추가 · 수정 · 삭제">+</button>
                    </span>
                  </th>
                  <td>
                    <select id="us-dept" value={form.deptName} onChange={setField('deptName')}>
                      <option value="">부서 없음</option>
                      {depts.map((d) => <option key={d.deptId} value={d.deptName}>{d.deptName}</option>)}
                      {form.deptName && !depts.some((d) => d.deptName === form.deptName) && (
                        <option value={form.deptName}>{form.deptName}</option>
                      )}
                    </select>
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="us-phone">연락처</label></th>
                  <td><input id="us-phone" value={form.phone} onChange={setField('phone')} placeholder="010-0000-0000" /></td>
                  <th><label htmlFor="us-mail">이메일</label></th>
                  <td><input id="us-mail" value={form.email} onChange={setField('email')} placeholder="name@company.com" /></td>
                </tr>
                <tr>
                  <th><label htmlFor="us-use">사용</label></th>
                  <td>
                    <select id="us-use" value={form.useYn} onChange={setField('useYn')}>
                      <option value="Y">사용</option>
                      <option value="N">중지</option>
                    </select>
                  </td>
                  <th><label htmlFor="us-group">권한 그룹</label></th>
                  <td>
                    <select id="us-group" value={form.groupId} onChange={setField('groupId')}>
                      <option value="">그룹 없음 (권한 없음)</option>
                      {groups.map((g) => (
                        <option key={g.groupId} value={g.groupId}>{g.groupName}{g.useYn === 'N' ? ' (사용 안 함)' : ''}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              </tbody>
            </table>
            {formError && <div className="mes-error">{formError}</div>}
            <div className="mes-modal-footer">
              {editingUser
                ? <button type="button" className="mes-btn mes-btn-secondary bp-foot-del" onClick={() => handleDelete(editingUser)}>삭제</button>
                : <span className="fs-foot-note">메뉴 권한은 사용자권한 화면에서 줍니다.</span>}
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setModalOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>
                {saving ? '저장 중...' : editingUser ? '저장' : '등록'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deptMgrOpen && (
        <DeptManager
          depts={depts}
          onChanged={onDeptChanged}
          onRenamed={(from, to) => {
            // 열린 사용자 팝업 · 왼쪽 선택도 새 이름으로
            setForm((f) => (f.deptName === from ? { ...f, deptName: to } : f));
            setDeptSel((cur) => (cur === from ? to : cur));
          }}
          onClose={() => setDeptMgrOpen(false)}
          showToast={showToast}
        />
      )}

      <Toast toast={toast} />
    </div>
  );
}
