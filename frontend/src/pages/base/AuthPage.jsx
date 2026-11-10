import { useEffect, useMemo, useState, useCallback } from 'react';
import {
  IconDeviceFloppy, IconShieldLock, IconSearch, IconArrowBackUp,
  IconDatabase, IconActivity, IconClipboardList, IconAdjustments, IconCertificate, IconSettings,
} from '@tabler/icons-react';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { getList as getUserList } from '../../api/base/userApi';
import { getAuthMenuItems, saveAuthMenuItems } from '../../api/base/authApi';
import './AuthPage.css';

const PERM_COLUMNS = [
  { field: 'canCreate', label: '등록' },
  { field: 'canRead', label: '조회' },
  { field: 'canUpdate', label: '수정' },
  { field: 'canDelete', label: '삭제' },
];
const PERM_FIELDS = PERM_COLUMNS.map((c) => c.field);

// 사이드바 대분류 아이콘과 동일한 매핑
const CATEGORY_ICONS = {
  '기준정보': IconDatabase,
  '모니터링': IconActivity,
  '생산관리': IconClipboardList,
  '조건관리': IconAdjustments,
  '품질관리': IconCertificate,
  '설비관리': IconSettings,
};
const ALL = '__all';

const categoryOf = (it) => it.category || '기타';
const isChanged = (item, orig) => !orig || PERM_FIELDS.some((f) => !!item[f] !== !!orig[f]);

// 메뉴 여러 개의 한 권한이 전부 켜짐(on) / 일부(mixed) / 전부 꺼짐(off)
function fieldState(list, field) {
  const on = list.filter((it) => it[field]).length;
  if (on === 0) return 'off';
  return on === list.length ? 'on' : 'mixed';
}

const allOn = (list) => list.length > 0 && list.every((it) => PERM_FIELDS.every((f) => it[f]));

// [등록][조회][수정][삭제] | [전체] — 메뉴 한 줄, 분류 제목, "보이는 메뉴 한 번에"에서 같은 모양으로 쓴다.
// 여러 메뉴에 걸친 버튼은 일부만 켜져 있으면 옅은 파랑(mixed)으로 보이고, 누르면 전부 켠다.
function PermChips({ list, onToggle, onToggleAll, label, small }) {
  const full = allOn(list);
  const pressed = (s) => (s === 'on' ? 'true' : s === 'mixed' ? 'mixed' : 'false');
  return (
    <div className={`ap-perms${small ? ' is-small' : ''}`} role="group" aria-label={label}>
      {PERM_COLUMNS.map((c) => {
        const s = fieldState(list, c.field);
        return (
          <button
            key={c.field}
            type="button"
            className={`ap-perm is-${s}`}
            aria-pressed={pressed(s)}
            onClick={() => onToggle(c.field)}
          >
            {c.label}
          </button>
        );
      })}
      <span className="ap-perms-sep" aria-hidden="true" />
      <button
        type="button"
        className={`ap-perm ap-perm-all is-${full ? 'on' : 'off'}`}
        aria-pressed={full}
        title={full ? '4가지 권한 모두 끄기' : '등록·조회·수정·삭제 모두 켜기'}
        onClick={onToggleAll}
      >
        전체
      </button>
    </div>
  );
}

export default function AuthPage() {
  const [users, setUsers] = useState([]);
  const [userKeyword, setUserKeyword] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [items, setItems] = useState([]);
  // 서버에서 마지막으로 불러온(=저장된) 상태 — 저장 안 한 변경을 세고, 되돌리기에 쓴다.
  const [original, setOriginal] = useState([]);
  const [activeCat, setActiveCat] = useState(ALL);
  const [menuKeyword, setMenuKeyword] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const { toast, showToast } = useToast();

  useEffect(() => {
    getUserList({ page: 1, size: 1000 }).then((res) => {
      const list = res.data?.content ?? [];
      setUsers(list);
      if (list.length > 0) setSelectedUserId(String(list[0].userId));
    });
  }, []);

  const loadAuth = useCallback(async (userId) => {
    if (!userId) return;
    setLoading(true);
    try {
      const res = await getAuthMenuItems(userId);
      const data = res.data ?? [];
      setItems(data);
      setOriginal(data);
    } catch (e) {
      showToast('권한 정보를 불러오지 못했습니다.', 'error');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedUserId) loadAuth(selectedUserId);
  }, [selectedUserId, loadAuth]);

  const filteredUsers = useMemo(() => {
    if (!userKeyword.trim()) return users;
    const k = userKeyword.trim().toLowerCase();
    return users.filter((u) => u.loginId?.toLowerCase().includes(k) || u.userName?.toLowerCase().includes(k));
  }, [users, userKeyword]);

  const selectedUser = useMemo(
    () => users.find((u) => String(u.userId) === String(selectedUserId)),
    [users, selectedUserId]
  );

  // 분류 탭 목록(메뉴 순서대로)과 분류별 메뉴 수
  const categories = useMemo(() => {
    const map = new Map();
    items.forEach((it) => map.set(categoryOf(it), (map.get(categoryOf(it)) ?? 0) + 1));
    return Array.from(map.entries());
  }, [items]);

  // 지금 탭·검색어로 보이는 메뉴
  const visibleItems = useMemo(() => {
    const k = menuKeyword.trim().toLowerCase();
    return items.filter((it) =>
      (activeCat === ALL || categoryOf(it) === activeCat) &&
      (!k || it.menuName?.toLowerCase().includes(k))
    );
  }, [items, activeCat, menuKeyword]);

  const visibleGroups = useMemo(() => {
    const map = new Map();
    visibleItems.forEach((it) => {
      const cat = categoryOf(it);
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(it);
    });
    return Array.from(map.entries());
  }, [visibleItems]);

  // 저장 안 한 변경이 있는 메뉴(menuPath)
  const changedPaths = useMemo(() => {
    const origMap = new Map(original.map((o) => [o.menuPath, o]));
    return new Set(items.filter((it) => isChanged(it, origMap.get(it.menuPath))).map((it) => it.menuPath));
  }, [items, original]);
  const dirtyCount = changedPaths.size;

  // 저장하지 않고 창을 닫거나 새로고침하면 브라우저가 한 번 묻는다
  useEffect(() => {
    if (dirtyCount === 0) return undefined;
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirtyCount]);

  // targets(메뉴 목록)의 fields 권한을 한꺼번에 — 이미 전부 켜져 있으면 끄고, 아니면 전부 켠다
  const toggleFields = (targets, fields) => {
    const paths = new Set(targets.map((it) => it.menuPath));
    const turnOn = !targets.every((it) => fields.every((f) => it[f]));
    const patch = Object.fromEntries(fields.map((f) => [f, turnOn]));
    setItems((prev) => prev.map((it) => (paths.has(it.menuPath) ? { ...it, ...patch } : it)));
  };

  const selectUser = (userId) => {
    if (userId === selectedUserId) return;
    if (dirtyCount > 0 && !window.confirm(
      `${selectedUser?.userName ?? '현재 사용자'}님의 권한에 저장하지 않은 변경 ${dirtyCount}건이 있습니다.\n저장하지 않고 다른 사용자로 넘어갈까요?`
    )) return;
    setSelectedUserId(userId);
  };

  const handleSave = async () => {
    if (!selectedUserId) return;
    setSaving(true);
    try {
      await saveAuthMenuItems(selectedUserId, items);
      setOriginal(items);
      showToast('권한이 저장되었습니다.');
    } catch (e) {
      showToast(e.response?.data?.message ?? '저장에 실패했습니다.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mes-page mes-page-fill">
      <div className="mes-page-header">
        <div className="mes-page-heading">
          <div className="mes-page-icon">
            <IconShieldLock size={20} />
          </div>
          <div>
            <h2 className="mes-page-title">사용자권한</h2>
            <p className="mes-page-desc">사용자를 고르고 메뉴마다 등록·조회·수정·삭제 권한을 켜고 끈 뒤 저장합니다.</p>
          </div>
        </div>
        <div className="mes-row-actions" style={{ alignItems: 'center', gap: 8 }}>
          {dirtyCount > 0 && (
            <>
              <span className="mes-badge mes-badge-warning" role="status">저장 안 한 변경 {dirtyCount}건</span>
              <button className="mes-btn mes-btn-secondary" onClick={() => setItems(original)} disabled={saving}>
                <IconArrowBackUp size={16} /> 되돌리기
              </button>
            </>
          )}
          <button
            className="mes-btn mes-btn-primary"
            onClick={handleSave}
            disabled={saving || !selectedUserId || dirtyCount === 0}
            title={dirtyCount === 0 ? '바뀐 권한이 없습니다' : undefined}
          >
            <IconDeviceFloppy size={16} /> {saving ? '저장 중...' : '권한 저장'}
          </button>
        </div>
      </div>

      <div className="mes-auth-layout">
        <div className="mes-user-panel">
          <div className="mes-user-panel-title">
            <span>사용자</span>
            <span className="mes-user-panel-count">{filteredUsers.length}명</span>
          </div>
          <div className="mes-search" style={{ maxWidth: 'none', flex: '0 0 auto' }}>
            <IconSearch size={15} />
            <input
              placeholder="아이디 또는 이름 검색"
              aria-label="사용자 검색"
              value={userKeyword}
              onChange={(e) => setUserKeyword(e.target.value)}
            />
          </div>
          <div className="mes-user-list">
            {filteredUsers.length === 0 && <div className="mes-user-list-empty">사용자가 없습니다.</div>}
            {filteredUsers.map((u) => {
              const active = String(u.userId) === String(selectedUserId);
              return (
                <button
                  key={u.userId}
                  className={`mes-user-list-item${active ? ' active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => selectUser(String(u.userId))}
                >
                  <div className="mes-avatar">{u.userName?.slice(0, 1)}</div>
                  <div style={{ overflow: 'hidden' }}>
                    <div className="mes-user-name">{u.userName}</div>
                    <div className="mes-user-id">{u.loginId}{u.deptName ? ` · ${u.deptName}` : ''}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mes-card mes-card-fill ap-main">
          {!selectedUser ? (
            <div className="ap-empty">왼쪽에서 사용자를 선택해주세요.</div>
          ) : (
            <>
              {/* 누구의 권한인지 + 권한별로 메뉴 몇 개에 켜져 있는지 */}
              <div className="ap-userbar">
                <div className="ap-who">
                  <div className="mes-avatar">{selectedUser.userName?.slice(0, 1)}</div>
                  <div style={{ minWidth: 0 }}>
                    <div className="ap-who-name">{selectedUser.userName}</div>
                    <div className="ap-who-sub">
                      {selectedUser.loginId}{selectedUser.deptName ? ` · ${selectedUser.deptName}` : ''} · 메뉴 {items.length}개
                    </div>
                  </div>
                </div>
                {items.length > 0 && (
                  <div className="ap-stats">
                    {PERM_COLUMNS.map((c) => {
                      const n = items.filter((it) => it[c.field]).length;
                      return (
                        <div key={c.field} className="ap-stat">
                          <div className="ap-stat-head">
                            <span>{c.label}</span>
                            <b>{n}<span>/{items.length}</span></b>
                          </div>
                          <div className="ap-stat-bar" aria-hidden="true">
                            <span style={{ width: `${(n / items.length) * 100}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="ap-tabs" role="tablist" aria-label="메뉴 분류">
                <button type="button" role="tab" className="ap-tab" aria-selected={activeCat === ALL} onClick={() => setActiveCat(ALL)}>
                  전체 <span className="ap-tab-count">{items.length}</span>
                </button>
                {categories.map(([cat, count]) => (
                  <button key={cat} type="button" role="tab" className="ap-tab" aria-selected={activeCat === cat} onClick={() => setActiveCat(cat)}>
                    {cat} <span className="ap-tab-count">{count}</span>
                  </button>
                ))}
              </div>

              <div className="ap-bulkbar">
                <span className="ap-bulkbar-label">
                  <span>보이는 메뉴 <strong>{visibleItems.length}개</strong>에 한 번에</span>
                  {visibleItems.length > 0 && (
                    <PermChips
                      small
                      list={visibleItems}
                      label="보이는 메뉴 전체 권한"
                      onToggle={(f) => toggleFields(visibleItems, [f])}
                      onToggleAll={() => toggleFields(visibleItems, PERM_FIELDS)}
                    />
                  )}
                </span>
                <div className="mes-search">
                  <IconSearch size={15} />
                  <input
                    placeholder="메뉴 이름 검색"
                    aria-label="메뉴 검색"
                    value={menuKeyword}
                    onChange={(e) => setMenuKeyword(e.target.value)}
                  />
                </div>
              </div>

              <div className="ap-list">
                {loading && <div className="ap-empty">불러오는 중...</div>}
                {!loading && items.length === 0 && <div className="ap-empty">표시할 메뉴가 없습니다.</div>}
                {!loading && items.length > 0 && visibleItems.length === 0 && (
                  <div className="ap-empty">‘{menuKeyword}’에 맞는 메뉴가 없습니다.</div>
                )}
                {!loading && visibleGroups.map(([cat, rows]) => {
                  const CategoryIcon = CATEGORY_ICONS[cat] ?? IconDatabase;
                  return (
                    <section key={cat} className="ap-section" aria-label={cat}>
                      <div className="ap-section-head">
                        <span className="ap-section-title">
                          <CategoryIcon size={16} />
                          {cat}
                          <span className="ap-section-count">{rows.length}</span>
                        </span>
                        <PermChips
                          small
                          list={rows}
                          label={`${cat} 메뉴 전체 권한`}
                          onToggle={(f) => toggleFields(rows, [f])}
                          onToggleAll={() => toggleFields(rows, PERM_FIELDS)}
                        />
                      </div>
                      <div className="ap-rows">
                        {rows.map((it) => (
                          <div key={it.menuPath} className="ap-row">
                            <div className="ap-row-name">
                              <span>{it.menuName}</span>
                              {changedPaths.has(it.menuPath) && <span className="ap-chip-changed">변경됨</span>}
                            </div>
                            <PermChips
                              list={[it]}
                              label={`${it.menuName} 권한`}
                              onToggle={(f) => toggleFields([it], [f])}
                              onToggleAll={() => toggleFields([it], PERM_FIELDS)}
                            />
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      <Toast toast={toast} />
    </div>
  );
}
