import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconPlus, IconSearch, IconEye, IconDownload, IconFileTypePdf, IconFileTypeDoc, IconFileTypeXls, IconPhoto, IconFile } from '@tabler/icons-react';
import Modal from '../../components/ui/Modal';
import Toast from '../../components/ui/Toast';
import { useToast } from '../../hooks/useToast';
import { usePermission } from '../../hooks/usePermission';
import { getList, createDoc, updateDoc, deleteDoc, previewUrl, downloadUrl } from '../../api/condition/standardApi';
import '../../styles/formSheet.css';
import './StandardPage.css';

const CATEGORY_TABS = [
  { value: '', label: '전체' },
  { value: '관리계획서', label: '관리계획서' },
  { value: '작업표준서', label: '작업표준서' },
];

const EMPTY_FORM = { docTitle: '', docCategory: '작업표준서', equipName: '', revNo: '', effectiveDate: '', remark: '' };

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']);

function getExt(fileName) {
  if (!fileName || !fileName.includes('.')) return '';
  return fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
}

function docIcon(ext) {
  if (ext === 'pdf') return { Icon: IconFileTypePdf, color: '#d9483f' };
  if (ext === 'doc' || ext === 'docx') return { Icon: IconFileTypeDoc, color: '#3d6fd9' };
  if (ext === 'xls' || ext === 'xlsx') return { Icon: IconFileTypeXls, color: '#1f9d63' };
  if (IMAGE_EXTS.has(ext)) return { Icon: IconPhoto, color: '#b7791f' };
  return { Icon: IconFile, color: '#8a93a6' };
}

function formatFileSize(bytes) {
  if (!bytes) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 미리보기 본문 — 이미지 · PDF는 바로 보이고, 그 밖의 형식은 다운로드 안내 */
function PreviewPane({ doc }) {
  const ext = getExt(doc.origFileName);
  if (IMAGE_EXTS.has(ext)) return <img src={previewUrl(doc.id)} alt={doc.docTitle} className="std-preview-img" />;
  if (ext === 'pdf') return <iframe key={doc.id} title={doc.docTitle} src={previewUrl(doc.id)} className="std-preview-iframe" />;
  return (
    <div className="std-preview-fallback">
      <IconFile size={40} />
      <p>미리보기를 지원하지 않는 형식입니다. 다운로드해서 확인하세요.</p>
    </div>
  );
}

/** 모두 보기 — 왼쪽 문서 목록 · 오른쪽 미리보기. 목록에서 ↑ ↓ 키로 넘겨 본다 */
function AllDocsModal({ onClose, showToast }) {
  const [all, setAll] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('');
  const [kw, setKw] = useState('');
  const [selId, setSelId] = useState(null);
  const listRef = useRef(null);

  useEffect(() => {
    getList(undefined, undefined)
      .then((res) => setAll(res.data ?? []))
      .catch(() => showToast('목록을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => {
    const k = kw.trim().toLowerCase();
    const byKo = (x, y) => String(x || '').localeCompare(String(y || ''), 'ko', { numeric: true });
    return all
      .filter((d) => !tab || d.docCategory === tab)
      .filter((d) => !k || (d.docTitle || '').toLowerCase().includes(k) || (d.equipName || '').toLowerCase().includes(k))
      .slice()
      .sort((a, b) => byKo(a.docCategory, b.docCategory) || byKo(a.equipName, b.equipName) || byKo(a.docTitle, b.docTitle));
  }, [all, tab, kw]);

  // 목록이 바뀌어 고른 문서가 빠지면 첫 문서로
  useEffect(() => {
    if (!shown.length) { if (selId !== null) setSelId(null); return; }
    if (!shown.some((d) => d.id === selId)) setSelId(shown[0].id);
  }, [shown, selId]);

  const selIdx = shown.findIndex((d) => d.id === selId);
  const sel = selIdx >= 0 ? shown[selIdx] : null;

  const move = (step) => {
    const next = shown[Math.min(shown.length - 1, Math.max(0, selIdx + step))];
    if (!next) return;
    setSelId(next.id);
    listRef.current?.querySelector(`[data-id="${next.id}"]`)?.scrollIntoView({ block: 'nearest' });
  };
  const onListKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
  };

  let lastCat = null; // 구분이 바뀌는 곳에 머리 줄

  return (
    <Modal
      title="관리계획서 및 작업표준서 모두 보기"
      onClose={onClose}
      xl
      className="std-all-modal"
      footer={(
        <>
          <span className="std-all-count">{shown.length}건{sel ? ` 중 ${selIdx + 1}번째` : ''}</span>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>닫기</button>
          {sel && <a className="mes-btn mes-btn-primary" href={downloadUrl(sel.id)}>다운로드</a>}
        </>
      )}
    >
      <div className="std-all">
        <aside className="std-all-side">
          <div className="std-all-filter">
            <div className="std-all-tabs" role="group" aria-label="구분">
              {CATEGORY_TABS.map((t) => (
                <button key={t.value} type="button" className={tab === t.value ? 'is-on' : ''} aria-pressed={tab === t.value} onClick={() => setTab(t.value)}>{t.label}</button>
              ))}
            </div>
            <input className="std-all-search" placeholder="문서명 · 설비 검색" value={kw} onChange={(e) => setKw(e.target.value)} aria-label="문서 검색" />
          </div>
          <div className="std-all-list" ref={listRef} role="listbox" tabIndex={0} aria-label="문서 목록" onKeyDown={onListKey}>
            {loading && <div className="std-all-empty">불러오는 중...</div>}
            {!loading && !shown.length && <div className="std-all-empty">문서가 없습니다.</div>}
            {shown.map((d) => {
              const head = !tab && d.docCategory !== lastCat ? d.docCategory : null;
              lastCat = d.docCategory;
              const ext = getExt(d.origFileName);
              return (
                <div key={d.id}>
                  {head && <div className="std-all-group">{head}</div>}
                  <div
                    data-id={d.id}
                    role="option"
                    aria-selected={d.id === selId}
                    className={`std-all-item${d.id === selId ? ' is-on' : ''}`}
                    onClick={() => setSelId(d.id)}
                  >
                    <div className="std-all-item-title" title={d.docTitle}>{d.docTitle}</div>
                    <div className="std-all-item-meta">
                      {d.equipName && <span>{d.equipName}</span>}
                      {d.revNo && <span>Rev.{d.revNo}</span>}
                      {d.effectiveDate && <span>{d.effectiveDate}</span>}
                      <span>{ext ? ext.toUpperCase() : 'FILE'}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>
        <section className="std-all-view">
          {sel ? (
            <>
              <header className="std-all-view-head">
                <strong>{sel.docTitle}</strong>
                <span>{[sel.docCategory, sel.equipName, sel.revNo && `Rev.${sel.revNo}`, sel.effectiveDate, formatFileSize(sel.fileSize)].filter(Boolean).join(' · ')}</span>
              </header>
              <div className="std-all-view-body"><PreviewPane doc={sel} /></div>
            </>
          ) : (
            <div className="std-all-empty">{loading ? '' : '왼쪽에서 문서를 고르세요.'}</div>
          )}
        </section>
      </div>
    </Modal>
  );
}

export default function StandardPage() {
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('');
  const [keyword, setKeyword] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formFile, setFormFile] = useState(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [previewDoc, setPreviewDoc] = useState(null);
  const [allOpen, setAllOpen] = useState(false); // 모두 보기

  const { toast, showToast } = useToast();
  const permission = usePermission('/condition/standard');

  const fetchList = useCallback(() => {
    setLoading(true);
    getList(category || undefined, undefined)
      .then((res) => setDocs(res.data ?? []))
      .catch(() => showToast('목록을 불러오지 못했습니다.', 'error'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  useEffect(() => { fetchList(); }, [fetchList]);

  const filteredDocs = useMemo(() => {
    const k = keyword.trim().toLowerCase();
    if (!k) return docs;
    return docs.filter((d) =>
      (d.docTitle || '').toLowerCase().includes(k) || (d.equipName || '').toLowerCase().includes(k));
  }, [docs, keyword]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, effectiveDate: todayStr() });
    setFormFile(null);
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = (doc) => {
    setEditing(doc);
    setForm({
      docTitle: doc.docTitle ?? '',
      docCategory: doc.docCategory ?? '작업표준서',
      equipName: doc.equipName ?? '',
      revNo: doc.revNo ?? '',
      effectiveDate: doc.effectiveDate ?? '',
      remark: doc.remark ?? '',
    });
    setFormFile(null);
    setFormError('');
    setFormOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.docTitle.trim()) { setFormError('문서명을 입력하세요.'); return; }
    if (!editing && !formFile) { setFormError('첨부할 파일을 선택하세요.'); return; }

    const fd = new FormData();
    fd.append('docTitle', form.docTitle.trim());
    fd.append('docCategory', form.docCategory);
    fd.append('equipName', form.equipName.trim());
    fd.append('revNo', form.revNo.trim());
    fd.append('effectiveDate', form.effectiveDate);
    fd.append('remark', form.remark.trim());
    if (formFile) fd.append('file', formFile);

    setSaving(true);
    try {
      if (editing) {
        await updateDoc(editing.id, fd);
        showToast('수정되었습니다.');
      } else {
        await createDoc(fd);
        showToast('등록되었습니다.');
      }
      setFormOpen(false);
      fetchList();
    } catch (err) {
      setFormError(err.response?.data?.message ?? '저장에 실패했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (doc) => {
    if (!window.confirm(`'${doc.docTitle}' 문서를 삭제하시겠습니까?`)) return;
    try {
      await deleteDoc(doc.id);
      showToast('삭제되었습니다.');
      fetchList();
    } catch (err) {
      showToast('삭제에 실패했습니다.', 'error');
    }
  };

  return (
    <div className="mes-page std-page">
      <div className="std-header-card">
        <div className="std-header-top">
          <div className="mes-page-heading">
            <div>
              <h2 className="mes-page-title">관리계획서 및 작업표준서</h2>
            </div>
          </div>
          <span className="std-header-gap" />
          <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setAllOpen(true)}>모두 보기</button>
          <button
            type="button"
            className="mes-btn mes-btn-primary"
            disabled={!permission.canCreate}
            title={!permission.canCreate ? '등록 권한이 없습니다' : undefined}
            onClick={openCreate}
          >
            <IconPlus size={15} /> 문서 등록
          </button>
        </div>

        <div className="std-header-sep" />

        <div className="std-header-controls">
          <div className="std-tabs">
            {CATEGORY_TABS.map((c) => (
              <button
                key={c.value}
                type="button"
                className={`std-tab${category === c.value ? ' active' : ''}`}
                onClick={() => setCategory(c.value)}
              >
                {c.label}
              </button>
            ))}
          </div>
          <span className="std-doc-count">총 {filteredDocs.length}건</span>
          <div className="mes-search std-header-search">
            <IconSearch size={15} />
            <input placeholder="문서명·설비로 검색" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          </div>
        </div>
      </div>

      <div className="std-grid">
        {loading ? (
          <div className="std-empty">불러오는 중...</div>
        ) : filteredDocs.length === 0 ? (
          <div className="std-empty">등록된 문서가 없습니다.</div>
        ) : (
          filteredDocs.map((doc) => {
            const ext = getExt(doc.origFileName);
            const { Icon } = docIcon(ext);
            return (
              <div key={doc.id} className="std-card">
                <div className="std-card-top">
                  <div className="std-card-icon">
                    <Icon size={20} />
                  </div>
                  <div className="std-card-top-right">
                    <span className={`std-cat-badge${doc.docCategory === '관리계획서' ? ' plan' : ''}`}>
                      {doc.docCategory}
                    </span>
                  </div>
                </div>

                <div className="std-card-title" title={doc.docTitle}>{doc.docTitle}</div>

                <div className="std-card-meta">
                  {doc.equipName && <span>{doc.equipName}</span>}
                  {doc.revNo && <span>Rev.{doc.revNo}</span>}
                  {doc.effectiveDate && <span>{doc.effectiveDate}</span>}
                </div>

                <div className="std-card-file">
                  <span className="std-card-ext">{ext ? ext.toUpperCase() : 'FILE'}</span>
                  <span className="std-card-size">{formatFileSize(doc.fileSize)}</span>
                </div>

                {/* 비고(왼쪽) · 수정 · 삭제(오른쪽) 한 줄 — 수정 · 삭제는 글자 버튼으로 눌리기 쉽게 */}
                {(doc.remark || permission.canUpdate || permission.canDelete) && (
                  <div className="std-card-foot">
                    <div className="std-card-remark" title={doc.remark ?? ''}>{doc.remark}</div>
                    {(permission.canUpdate || permission.canDelete) && (
                      <div className="std-card-manage">
                        {permission.canUpdate && <button type="button" className="std-card-manage-btn" onClick={() => openEdit(doc)}>수정</button>}
                        {permission.canDelete && <button type="button" className="std-card-manage-btn" onClick={() => handleDelete(doc)}>삭제</button>}
                      </div>
                    )}
                  </div>
                )}

                <div className="std-card-actions">
                  <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setPreviewDoc(doc)}>
                    <IconEye size={14} /> 미리보기
                  </button>
                  <a className="mes-btn mes-btn-secondary" href={downloadUrl(doc.id)}>
                    <IconDownload size={14} /> 다운로드
                  </a>
                </div>
              </div>
            );
          })
        )}
      </div>

      {formOpen && (
        <Modal title={editing ? '문서 수정' : '문서 등록'} onClose={() => setFormOpen(false)} large>
          <form onSubmit={handleSubmit} className="fs-form">
            <table className="fs-sheet">
              <colgroup><col className="fs-th" /><col /><col className="fs-th" /><col /></colgroup>
              <tbody>
                <tr>
                  <th><label htmlFor="std-title">문서명<em>*</em></label></th>
                  <td colSpan={3}><input id="std-title" value={form.docTitle} onChange={(e) => setForm({ ...form, docTitle: e.target.value })} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="std-cat">구분</label></th>
                  <td>
                    <select id="std-cat" value={form.docCategory} onChange={(e) => setForm({ ...form, docCategory: e.target.value })}>
                      <option value="관리계획서">관리계획서</option>
                      <option value="작업표준서">작업표준서</option>
                    </select>
                  </td>
                  <th><label htmlFor="std-equip">관련 설비</label></th>
                  <td><input id="std-equip" value={form.equipName} onChange={(e) => setForm({ ...form, equipName: e.target.value })} placeholder="예) MBF1" /></td>
                </tr>
                <tr>
                  <th><label htmlFor="std-rev">개정번호</label></th>
                  <td><input id="std-rev" value={form.revNo} onChange={(e) => setForm({ ...form, revNo: e.target.value })} placeholder="예) 3" /></td>
                  <th><label htmlFor="std-date">적용일자</label></th>
                  <td><input id="std-date" type="date" value={form.effectiveDate} onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })} /></td>
                </tr>
                <tr>
                  <th><label htmlFor="std-remark">비고</label></th>
                  <td colSpan={3}>
                    <textarea id="std-remark" rows={3} value={form.remark} onChange={(e) => setForm({ ...form, remark: e.target.value })} />
                  </td>
                </tr>
                <tr>
                  <th><label htmlFor="std-file">{editing ? '파일 교체' : <>파일<em>*</em></>}</label></th>
                  <td colSpan={3}>
                    <input id="std-file" type="file" className="std-file" onChange={(e) => setFormFile(e.target.files?.[0] ?? null)} />
                    {editing && <span className="fs-hint">고르지 않으면 지금 파일을 그대로 둡니다.</span>}
                  </td>
                </tr>
              </tbody>
            </table>
            {formError && <div className="mes-error" style={{ marginTop: 4 }}>{formError}</div>}
            <div className="mes-modal-footer">
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setFormOpen(false)}>취소</button>
              <button type="submit" className="mes-btn mes-btn-primary" disabled={saving}>{saving ? '저장 중...' : '저장'}</button>
            </div>
          </form>
        </Modal>
      )}

      {previewDoc && (
        <Modal
          title={previewDoc.docTitle}
          onClose={() => setPreviewDoc(null)}
          xl
          className="std-preview-modal"
          footer={(
            <>
              <button type="button" className="mes-btn mes-btn-secondary" onClick={() => setPreviewDoc(null)}>닫기</button>
              <a className="mes-btn mes-btn-primary" href={downloadUrl(previewDoc.id)}>
                <IconDownload size={15} /> 다운로드
              </a>
            </>
          )}
        >
          <div className="std-preview-body">
            <PreviewPane doc={previewDoc} />
          </div>
        </Modal>
      )}

      {allOpen && <AllDocsModal onClose={() => setAllOpen(false)} showToast={showToast} />}

      <Toast toast={toast} />
    </div>
  );
}
