import { useEffect, useRef, useState } from 'react';
import { getTags } from '../../api/monitoring/alarmApi';
import { getDepts } from '../../api/base/deptApi';
import { useAuth } from '../../context/AuthContext';

/*
 * 모바일 > 알람 > 알람 설정 — 핸드폰 푸시 알림 설정 창(아래에서 올라오는 판).
 * 지금은 구성만: 받는 사람(내 아이디 / 사용자관리 부서) · 받을 시간(오전 · 오후 · 야간 근무, 시간 고침 가능) · 받을 설비 · 등급 · 개별 알람(호기별로 받을 알람만 고름) · 해제 알림은 이 폰에 기억해 두고(localStorage),
 * '이 폰으로 받기'와 '테스트 알림'은 HTTPS 연결 후(서비스 워커 · 웹 푸시 구독) 켠다.
 *
 * 나중에 붙일 것: 받기 켬 → Notification 권한 요청 → 서비스 워커 pushManager.subscribe(VAPID 공개키)
 *   → 구독 정보 + 아래 설정을 서버에 저장 → 서버가 발생 중 알람을 보고 푸시. 아이폰은 홈 화면에 추가한 앱에서만(iOS 16.4 이상).
 */
const PREF_KEY = 'mes.m.alarmPush';
export const PUSH_READY = false; // HTTPS · 푸시 서버 준비되면 true
const LEVELS = [
  { key: 1, label: '경고' },
  { key: 2, label: '주의' },
  { key: 3, label: '위험' },
];
// target: 'me' = 로그인한 아이디로 받음, 'dept' = dept(사용자관리 부서 이름)에 속한 사람 모두가 받음
// tags: { [folderId]: [tagId...] } — 그 호기에서 받을 알람만. 호기 키가 없으면 그 호기 알람 전부
// shifts: 받을 근무 시간 — 기본 오전 · 오후 · 야간 3교대(모두 켬 = 하루 종일). to가 from보다 이르면 다음 날까지
const DEFAULT_SHIFTS = [
  { key: 'am', name: '오전', from: '06:00', to: '14:00', on: true },
  { key: 'pm', name: '오후', from: '14:00', to: '22:00', on: true },
  { key: 'night', name: '야간', from: '22:00', to: '06:00', on: true },
];
// 시간 고르기 — 24시간 · 30분 단위(폰 기본 시간 입력은 오전/오후 표시라 좁은 칸에서 잘린다)
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const DEFAULT_PREF = { target: 'me', dept: '', shifts: DEFAULT_SHIFTS, folders: [], levels: [1, 2, 3], tags: {}, onClear: false };

function loadPref() {
  try {
    const v = JSON.parse(localStorage.getItem(PREF_KEY) ?? 'null');
    return v ? { ...DEFAULT_PREF, ...v } : DEFAULT_PREF;
  } catch {
    return DEFAULT_PREF;
  }
}

const toggleIn = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** folders: 알람 폴더(설비) 목록 [{ folderId, folderName }] */
export default function MobileAlarmSettings({ folders, onClose }) {
  const { user } = useAuth();
  const [pref, setPref] = useState(() => {
    const p = loadPref();
    return p.dept ? p : { ...p, dept: user?.deptName ?? '' }; // 부서 기본 = 내 부서
  });
  // 사용자관리 부서 목록
  const [depts, setDepts] = useState(null); // null = 불러오는 중, 'fail'
  useEffect(() => {
    getDepts()
      .then((res) => setDepts((res?.data ?? res ?? []).filter((d) => d.useYn !== 'N')))
      .catch(() => setDepts('fail'));
  }, []);
  const setShift = (key, patch) => setPref((p) => ({ ...p, shifts: p.shifts.map((x) => (x.key === key ? { ...x, ...patch } : x)) }));
  const shiftsOn = pref.shifts.filter((x) => x.on).length;
  const deptRow = Array.isArray(depts) ? depts.find((d) => d.deptName === pref.dept) : null;
  const sheetRef = useRef(null);
  const tagSecRef = useRef(null);
  const allFolders = pref.folders.length === 0; // 비어 있으면 전체
  // 개별 알람 — 고른 호기의 알람 목록(호기마다 한 번만 불러 둔다)
  const [tagFolder, setTagFolder] = useState(() => String(folders[0]?.folderId ?? ''));
  const [tagCache, setTagCache] = useState({}); // folderId → 알람 목록 | 'fail'
  useEffect(() => {
    if (!tagFolder && folders[0]) setTagFolder(String(folders[0].folderId));
  }, [folders, tagFolder]);
  useEffect(() => {
    if (!tagFolder || tagCache[tagFolder]) return;
    getTags(tagFolder)
      .then((res) => {
        const list = (res?.data ?? res ?? []).filter((t) => t.enabled === 1);
        setTagCache((c) => ({ ...c, [tagFolder]: list }));
      })
      .catch(() => setTagCache((c) => ({ ...c, [tagFolder]: 'fail' })));
  }, [tagFolder, tagCache]);
  const tagList = Array.isArray(tagCache[tagFolder]) ? tagCache[tagFolder] : [];
  const picked = pref.tags[tagFolder]; // undefined = 전부
  const isPicked = (id) => !picked || picked.includes(id);
  const pickTag = (id) => setPref((p) => {
    const cur = p.tags[tagFolder] ?? tagList.map((t) => t.tagId);
    const next = toggleIn(cur, id);
    const tags = { ...p.tags };
    if (next.length === tagList.length) delete tags[tagFolder]; else tags[tagFolder] = next;
    return { ...p, tags };
  });
  const pickAll = (on) => setPref((p) => {
    const tags = { ...p.tags };
    if (on) delete tags[tagFolder]; else tags[tagFolder] = [];
    return { ...p, tags };
  });
  const countOf = (fid) => (pref.tags[fid] ? `${pref.tags[fid].length}개` : '전부');
  // 받을 설비 끝 '개별 알람 설정' — 아래 개별 알람 칸으로 내려간다(고른 설비가 있으면 그 호기부터)
  const goTags = () => {
    if (!allFolders) setTagFolder(pref.folders[0]);
    tagSecRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    sheetRef.current?.focus();
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prevOverflow; };
  }, [onClose]);

  const save = () => {
    if (pref.target === 'dept' && !pref.dept) return; // 부서를 고르지 않으면 저장하지 않음
    try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch { /* 기억 못 해도 된다 */ }
    onClose();
  };

  return (
    <div className="mo-als-back" onClick={onClose}>
      <div
        className="mo-als"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mo-als-title"
        tabIndex={-1}
        ref={sheetRef}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="mo-als-head">
          <h2 id="mo-als-title">알람 설정</h2>
          <button type="button" className="mo-als-x" onClick={onClose}>닫기</button>
        </header>

        <div className="mo-als-body">
          {/* 받기 — HTTPS 연결 전에는 켤 수 없음 */}
          <section className="mo-als-sec">
            <div className="mo-als-row">
              <div>
                <b>이 폰으로 푸시 알림 받기</b>
                <small>{PUSH_READY ? '알람이 나면 잠금 화면에 알림' : '준비 중 · HTTPS 연결 후 사용'}</small>
              </div>
              <div className="mo-seg mo-als-onoff" role="group" aria-label="푸시 알림 받기">
                <button type="button" className="is-on" aria-pressed="true" disabled={!PUSH_READY}>끔</button>
                <button type="button" aria-pressed="false" disabled={!PUSH_READY}>켬</button>
              </div>
            </div>
            <dl className="mo-als-env">
              <div><dt>안드로이드</dt><dd>Chrome · 삼성 인터넷</dd></div>
              <div><dt>아이폰</dt><dd>홈 화면에 추가한 앱 · iOS 16.4 이상</dd></div>
            </dl>
          </section>

          {/* 받는 사람 — 내 아이디로만, 또는 사용자관리 부서 전체 */}
          <section className="mo-als-sec">
            <h3>받는 사람</h3>
            <div className="mo-seg mo-als-who" role="group" aria-label="받는 사람">
              <button type="button" className={pref.target === 'me' ? 'is-on' : undefined} aria-pressed={pref.target === 'me'} onClick={() => setPref((p) => ({ ...p, target: 'me' }))}>내 아이디</button>
              <button type="button" className={pref.target === 'dept' ? 'is-on' : undefined} aria-pressed={pref.target === 'dept'} onClick={() => setPref((p) => ({ ...p, target: 'dept' }))}>부서</button>
            </div>
            {pref.target === 'me' ? (
              <p className="mo-als-who-val">{user?.userName ?? '-'}<small>{user?.loginId ?? ''}{user?.deptName ? ` · ${user.deptName}` : ''}</small></p>
            ) : (
              <div className="mo-als-dept">
                {depts === 'fail' && <p className="mo-als-none">부서 목록을 불러오지 못했습니다.</p>}
                {depts === null && <p className="mo-als-none">불러오는 중…</p>}
                {Array.isArray(depts) && (
                  <>
                    <select className="mo-select" value={pref.dept} onChange={(e) => setPref((p) => ({ ...p, dept: e.target.value }))} aria-label="부서">
                      {!deptRow && <option value="">부서 선택</option>}
                      {depts.map((d) => <option key={d.deptId} value={d.deptName}>{d.deptName}</option>)}
                    </select>
                    <small>{deptRow ? `${deptRow.userCount ?? 0}명이 받음` : ''}</small>
                  </>
                )}
              </div>
            )}
          </section>

          {/* 받을 시간 — 근무조별로 켜고 시간을 고친다 */}
          <section className="mo-als-sec">
            <h3>받을 시간<small>{shiftsOn === pref.shifts.length ? '하루 종일' : `${shiftsOn}개 근무`}</small></h3>
            <ul className="mo-als-shifts">
              {pref.shifts.map((x) => (
                <li key={x.key} className={x.on ? undefined : 'is-off'}>
                  <label className="mo-als-shift-on">
                    <input
                      type="checkbox"
                      checked={x.on}
                      disabled={x.on && shiftsOn === 1}
                      onChange={() => setShift(x.key, { on: !x.on })}
                    />
                    <span>{x.name}</span>
                  </label>
                  <select className="mo-als-time" value={x.from} disabled={!x.on} onChange={(e) => setShift(x.key, { from: e.target.value })} aria-label={`${x.name} 시작`}>
                    {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <span className="mo-als-tilde">~</span>
                  <select className="mo-als-time" value={x.to} disabled={!x.on} onChange={(e) => setShift(x.key, { to: e.target.value })} aria-label={`${x.name} 끝`}>
                    {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <small>{x.to <= x.from ? '다음 날' : ''}</small>
                </li>
              ))}
            </ul>
          </section>

          <section className="mo-als-sec">
            <h3>받을 설비</h3>
            <div className="mo-als-grid">
              <label className="mo-als-check">
                <input type="checkbox" checked={allFolders} onChange={() => setPref((p) => ({ ...p, folders: [] }))} />
                <span>전체</span>
              </label>
              {folders.map((f) => (
                <label key={f.folderId} className="mo-als-check">
                  <input
                    type="checkbox"
                    checked={!allFolders && pref.folders.includes(String(f.folderId))}
                    onChange={() => setPref((p) => ({ ...p, folders: toggleIn(p.folders, String(f.folderId)) }))}
                  />
                  <span>{f.folderName}</span>
                </label>
              ))}
              <button type="button" className="mo-als-go" onClick={goTags}>개별 알람 설정</button>
            </div>
          </section>

          <section className="mo-als-sec">
            <h3>받을 등급</h3>
            <div className="mo-als-grid">
              {LEVELS.map((l) => (
                <label key={l.key} className="mo-als-check">
                  <input
                    type="checkbox"
                    checked={pref.levels.includes(l.key)}
                    disabled={pref.levels.length === 1 && pref.levels.includes(l.key)}
                    onChange={() => setPref((p) => ({ ...p, levels: toggleIn(p.levels, l.key).sort() }))}
                  />
                  <span>{l.label}</span>
                </label>
              ))}
            </div>
          </section>

          {/* 개별 알람 — 1~6호기를 골라 받을 알람만 지정(기본 = 그 호기 알람 전부) */}
          <section className="mo-als-sec" ref={tagSecRef}>
            <h3>개별 알람</h3>
            <div className="mo-als-eq" role="group" aria-label="호기">
              {folders.map((f) => (
                <button
                  key={f.folderId}
                  type="button"
                  className={tagFolder === String(f.folderId) ? 'is-on' : undefined}
                  aria-pressed={tagFolder === String(f.folderId)}
                  onClick={() => setTagFolder(String(f.folderId))}
                >
                  {f.folderName}<small>{countOf(String(f.folderId))}</small>
                </button>
              ))}
            </div>
            {tagCache[tagFolder] === 'fail' && <p className="mo-als-none">알람 목록을 불러오지 못했습니다.</p>}
            {tagFolder && !tagCache[tagFolder] && <p className="mo-als-none">불러오는 중…</p>}
            {tagList.length > 0 && (
              <>
                <label className="mo-als-tag is-all">
                  <input type="checkbox" checked={!picked} onChange={(e) => pickAll(e.target.checked)} />
                  <span>모든 알람</span>
                  <small>{picked ? `${picked.length} / ${tagList.length}` : tagList.length}</small>
                </label>
                <ul className="mo-als-tags">
                  {tagList.map((t) => (
                    <li key={t.tagId}>
                      <label className="mo-als-tag">
                        <input type="checkbox" checked={isPicked(t.tagId)} onChange={() => pickTag(t.tagId)} />
                        <span>{t.alarmMsg || t.tagName}</span>
                        <small>{LEVELS.find((l) => l.key === (t.level >= 3 ? 3 : t.level === 2 ? 2 : 1))?.label}</small>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {Array.isArray(tagCache[tagFolder]) && tagList.length === 0 && <p className="mo-als-none">등록된 알람이 없습니다.</p>}
          </section>

          <section className="mo-als-sec">
            <div className="mo-als-row">
              <div><b>해제될 때도 알림</b></div>
              <div className="mo-seg mo-als-onoff" role="group" aria-label="해제 알림">
                <button type="button" className={!pref.onClear ? 'is-on' : undefined} aria-pressed={!pref.onClear} onClick={() => setPref((p) => ({ ...p, onClear: false }))}>끔</button>
                <button type="button" className={pref.onClear ? 'is-on' : undefined} aria-pressed={pref.onClear} onClick={() => setPref((p) => ({ ...p, onClear: true }))}>켬</button>
              </div>
            </div>
          </section>
        </div>

        <footer className="mo-als-foot">
          <button type="button" className="mo-als-test" disabled={!PUSH_READY}>테스트 알림</button>
          <button type="button" className="mo-als-save" onClick={save} disabled={pref.target === 'dept' && !pref.dept}>저장</button>
        </footer>
      </div>
    </div>
  );
}
