import { useState } from 'react';
import Modal from '../components/ui/Modal';
import MENU_DATA from '../constants/menuData';
import { sendInquiry } from '../api/authClient';
import '../styles/formSheet.css';

/*
 * 로그인 화면 > 요청 · 문의 팝업 — 다른 화면 팝업과 같은 틀(components/ui/Modal + styles/formSheet.css 표 서식).
 *   [페이지(드롭다운, 기본 기타)] [내용] / [취소 · 보내기]
 * 저장만 한다(base_inquiry). 관리자는 DB 테이블에서 직접 본다.
 * loginId: 로그인 칸에 적혀 있던 아이디(있으면 같이 남긴다)
 */
const MAX = 2000;

export default function InquiryDialog({ loginId, onClose }) {
  const [page, setPage] = useState('기타');
  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!content.trim()) { setError('내용을 입력해주세요.'); return; }
    setError('');
    setSending(true);
    try {
      await sendInquiry({ pageName: page, content: content.trim(), loginId: loginId?.trim() || null });
      setDone(true);
    } catch (err) {
      setError(err.response?.data?.message ?? '보내지 못했습니다. 잠시 뒤 다시 해 주세요.');
    } finally {
      setSending(false);
    }
  };

  if (done) {
    return (
      <Modal
        title="요청 · 문의"
        onClose={onClose}
        footer={<button type="button" className="mes-btn mes-btn-primary" onClick={onClose} autoFocus>확인</button>}
      >
        <p className="iq-done">접수되었습니다.</p>
      </Modal>
    );
  }

  return (
    <Modal title="요청 · 문의" onClose={onClose} className="iq-modal">
      <form onSubmit={submit} className="fs-form">
        <table className="fs-sheet">
          <colgroup><col className="fs-th" /><col /></colgroup>
          <tbody>
            <tr>
              <th><label htmlFor="iq-page">페이지</label></th>
              <td>
                <select id="iq-page" value={page} onChange={(e) => setPage(e.target.value)}>
                  <option value="기타">기타</option>
                  <option value="로그인">로그인</option>
                  {MENU_DATA.map((c) => (
                    <optgroup key={c.category} label={c.category}>
                      {c.menus.map((m) => <option key={m.path} value={`${c.category} > ${m.name}`}>{m.name}</option>)}
                    </optgroup>
                  ))}
                  <option value="모바일">모바일</option>
                </select>
              </td>
            </tr>
            <tr>
              <th><label htmlFor="iq-content">내용<em>*</em></label></th>
              <td>
                <textarea id="iq-content" className="iq-text" rows={8} value={content} maxLength={MAX} onChange={(e) => setContent(e.target.value)} autoFocus />
              </td>
            </tr>
          </tbody>
        </table>
        {error && <div className="mes-error">{error}</div>}
        <div className="mes-modal-footer">
          <span className="fs-foot-note">{content.length} / {MAX}</span>
          <button type="button" className="mes-btn mes-btn-secondary" onClick={onClose}>취소</button>
          <button type="submit" className="mes-btn mes-btn-primary" disabled={sending}>{sending ? '보내는 중...' : '보내기'}</button>
        </div>
      </form>
    </Modal>
  );
}
