import { useRef, useState } from 'react';
import { uploadAttachments, deleteAttachments, attachUrl } from '../../api/equipment/equipAttachApi';

/*
 * 설비이력관리·수리이력관리 공통 — 날짜 도우미, 등록/수정자 셀, 첨부파일(여러 개) 편집·보기.
 * 첨부는 폼에서 '추가할 파일'과 '지울 기존 파일'만 모아 두었다가, 본문을 저장해 ID가 생긴 뒤 한 번에 반영한다.
 */

export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
export const nextDay = (s) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + 1); return ymd(d); };
// datetime-local 입력값 'YYYY-MM-DDTHH:mm'
export const toLocalInput = (d) => `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const fmtDt = (v) => (v ? String(v).replace('T', ' ').slice(0, 16) : '');
export const inputDt = (v) => (v ? String(v).slice(0, 16) : '');
export const shortDt = (v) => (v ? String(v).replace('T', ' ').slice(5, 16).replace('-', '/') : '');
export const won = (n) => (n == null ? '-' : `${Number(n).toLocaleString('ko-KR')}원`);

export function fmtDur(min) {
  if (min == null) return '-';
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d) return h ? `${d}일 ${h}시간` : `${d}일`;
  if (!h) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

export const QUICK = [
  { key: '7d', label: '7일', from: () => daysAgo(6) },
  { key: '30d', label: '30일', from: () => daysAgo(29) },
  { key: '90d', label: '90일', from: () => daysAgo(89) },
  { key: '1y', label: '1년', from: () => daysAgo(364) },
];

// 등록·수정자 표시 — '홍길동 (hong)'
export const who = (name, id) => (name || id ? `${name || '-'}${id ? ` (${id})` : ''}` : '');

/** 표 셀 — 마지막 변경 한 줄(옅은 글씨). 등록 · 수정 자세한 내용은 마우스를 올리면 */
export function AuditCell({ row }) {
  const reg = who(row.regUserName, row.regUserId) || '-';
  const upd = who(row.updUserName, row.updUserId);
  const last = upd ? { dt: row.updDt, name: row.updUserName || row.updUserId } : { dt: row.regDt, name: row.regUserName || row.regUserId };
  const title = [`등록 ${reg} · ${fmtDt(row.regDt)}`, upd ? `수정 ${upd} · ${fmtDt(row.updDt)}` : ''].filter(Boolean).join('\n');
  return (
    <span className="dtm-audit" title={title} style={{ color: '#7d8793' }}>
      <span>{shortDt(last.dt)} {last.name || '-'}{upd ? ' (수정)' : ''}</span>
    </span>
  );
}

/** 폼 아래 등록 · 수정자 한 줄(formSheet.css의 fs-note) */
export function FormAudit({ editing, user }) {
  const me = who(user?.userName, user?.loginId) || '-';
  if (!editing) return <p className="fs-note">등록자 {me}</p>;
  const parts = [`등록 ${who(editing.regUserName, editing.regUserId) || '-'} ${fmtDt(editing.regDt)}`];
  if (editing.updUserName || editing.updUserId) parts.push(`마지막 수정 ${who(editing.updUserName, editing.updUserId)} ${fmtDt(editing.updDt)}`);
  parts.push(`이번 수정 ${me}`);
  return <p className="fs-note">{parts.join(' · ')}</p>;
}

/* ───────────────────────── 첨부파일 ───────────────────────── */

export const MAX_ATTACH = 20;
const MAX_SIZE = 20 * 1024 * 1024; // 서버 multipart 파일 1개 한도와 같게
const ALLOWED_EXT = [
  'pdf', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp',
  'xls', 'xlsx', 'csv', 'doc', 'docx', 'ppt', 'pptx', 'hwp', 'hwpx', 'txt',
  'dwg', 'dxf', 'zip', '7z', 'mp4', 'mov', 'avi',
];
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'];

const extOf = (name) => (String(name).includes('.') ? String(name).split('.').pop().toLowerCase() : '');

export function fmtSize(bytes) {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

// 이미지가 아닌 파일은 아이콘 대신 확장자 글자(PDF · XLSX …)
function ExtText({ name }) {
  const ext = extOf(name);
  return <span className="eqa-ext">{ext ? ext.toUpperCase() : 'FILE'}</span>;
}

/** 폼 안 첨부 편집 — 드래그&드롭 또는 '파일 선택'으로 여러 개 추가, 기존 파일은 '삭제 표시'(저장할 때 지움).
 *  state: { saved: [], removed: Set<attachId>, pending: File[] } */
export function AttachEditor({ state, setState, onError }) {
  const inputRef = useRef(null);
  const [drag, setDrag] = useState(false);
  const keptCount = state.saved.filter((a) => !state.removed.has(a.attachId)).length;
  const total = keptCount + state.pending.length;

  const add = (fileList) => {
    const files = Array.from(fileList ?? []);
    if (!files.length) return;
    const bad = [];
    const ok = [];
    files.forEach((f) => {
      if (!ALLOWED_EXT.includes(extOf(f.name))) bad.push(`${f.name} (형식)`);
      else if (f.size > MAX_SIZE) bad.push(`${f.name} (20MB 초과)`);
      else if (state.pending.some((p) => p.name === f.name && p.size === f.size)) { /* 같은 파일 두 번 → 무시 */ }
      else ok.push(f);
    });
    const room = MAX_ATTACH - total;
    if (ok.length > room) {
      bad.push(`${ok.length - room}개 (최대 ${MAX_ATTACH}개)`);
      ok.length = Math.max(0, room);
    }
    if (ok.length) setState((s) => ({ ...s, pending: [...s.pending, ...ok] }));
    onError?.(bad.length ? `추가하지 못한 파일: ${bad.join(', ')}` : '');
  };

  const toggleRemove = (id) => setState((s) => {
    const removed = new Set(s.removed);
    if (removed.has(id)) removed.delete(id);
    else removed.add(id);
    return { ...s, removed };
  });
  const dropPending = (idx) => setState((s) => ({ ...s, pending: s.pending.filter((_, i) => i !== idx) }));

  return (
    <div
      className={`eqa${drag ? ' is-drag' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}
    >
      <div className="eqa-bar">
        <button type="button" className="mes-btn mes-btn-secondary eqa-pick" onClick={() => inputRef.current?.click()}>파일 추가</button>
        <span className="eqa-hint">
          {total} / {MAX_ATTACH}개
          {state.pending.length > 0 && ` · 새 파일 ${state.pending.length}`}
          {state.removed.size > 0 && ` · 삭제 예정 ${state.removed.size}`}
          {' · 끌어다 놓아도 됩니다 · 1개 20MB'}
        </span>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept={ALLOWED_EXT.map((e) => `.${e}`).join(',')}
          onChange={(e) => { add(e.target.files); e.target.value = ''; }}
        />
      </div>

      {(state.saved.length > 0 || state.pending.length > 0) && (
        <ul className="eqa-files">
          {state.saved.map((a) => {
            const off = state.removed.has(a.attachId);
            return (
              <li key={`s${a.attachId}`} className={off ? 'is-removed' : ''}>
                <a className="eqa-name" href={attachUrl(a.attachId)} target="_blank" rel="noreferrer" title={a.origName}>{a.origName}</a>
                <span className="eqa-meta">{off ? '저장하면 삭제' : fmtSize(a.fileSize)}</span>
                <button type="button" className="eqa-act" onClick={() => toggleRemove(a.attachId)} aria-label={off ? `${a.origName} 삭제 취소` : `${a.origName} 삭제`}>
                  {off ? '취소' : '삭제'}
                </button>
              </li>
            );
          })}
          {state.pending.map((f, i) => (
            <li key={`p${f.name}${f.size}${i}`}>
              <span className="eqa-name" title={f.name}>{f.name}</span>
              <span className="eqa-meta">새 파일 · {fmtSize(f.size)}</span>
              <button type="button" className="eqa-act" onClick={() => dropPending(i)} aria-label={`${f.name} 빼기`}>빼기</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 본문 저장 뒤 첨부 반영 — 지울 것 먼저, 그다음 업로드 */
export async function applyAttachChanges(refType, refId, state, user) {
  if (state.removed.size) await deleteAttachments([...state.removed]);
  if (state.pending.length) await uploadAttachments(refType, refId, state.pending, user);
}

/** 상세 보기용 첨부 목록 — 이미지는 작은 사진, 나머지는 확장자 글자. 보기 · 다운로드는 글자 링크 */
export function AttachList({ items, emptyText = '첨부파일이 없습니다.', tagOf }) {
  if (!items?.length) return <p className="eqa-empty">{emptyText}</p>;
  return (
    <ul className="eqa-view">
      {items.map((a) => {
        const img = IMAGE_EXT.includes(extOf(a.origName));
        const tag = tagOf?.(a);
        return (
          <li key={a.attachId}>
            <a className="eqa-thumb" href={attachUrl(a.attachId)} target="_blank" rel="noreferrer" aria-label={`${a.origName} 미리보기`}>
              {img ? <img src={attachUrl(a.attachId)} alt="" loading="lazy" /> : <ExtText name={a.origName} />}
            </a>
            <span className="eqa-name" title={a.origName}>{tag && <em>{tag} · </em>}{a.origName}</span>
            <span className="eqa-meta">{fmtSize(a.fileSize)} · {who(a.regUserName, a.regUserId) || '-'} · {shortDt(a.regDt)}</span>
            <span className="eqa-links">
              <a href={attachUrl(a.attachId)} target="_blank" rel="noreferrer">보기</a>
              <a href={attachUrl(a.attachId, true)}>다운로드</a>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** 목록 표의 '첨부파일' 컬럼 — 개수만 글자로, 없으면 '-'. 설비이력 · 수리이력 · SPARE 부품 공통 */
export const ATTACH_COLUMN = {
  key: 'attachCount', title: '첨부파일', width: 80, fixed: true, align: 'center',
  render: (r) => (r.attachCount ? <span className="eqr-num" title={`첨부 ${r.attachCount}개`}>{r.attachCount}개</span> : <span className="eqr-faint">-</span>),
};
