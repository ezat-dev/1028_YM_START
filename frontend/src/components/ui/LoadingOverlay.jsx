import { useEffect, useState } from 'react';
import './LoadingOverlay.css';

/**
 * 느릴 때만 뜨는 불러오는 중 표시. 바로 끝나는 조회에는 깜빡이지 않도록 delay(ms) 뒤에 나타난다.
 * 기본은 부모(position: relative · 표 카드) 위에 덮고, fixed면 화면 전체를 덮는다(엑셀 만들기처럼 오래 걸리는 일).
 * show: 일하는 중인가 · text: 한 줄 안내 · sub: 보조 안내(걸리는 시간 같은 것)
 */
export default function LoadingOverlay({ show, text = '불러오는 중…', sub, delay = 250, fixed = false }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!show) { setVisible(false); return undefined; }
    const t = setTimeout(() => setVisible(true), delay);
    return () => clearTimeout(t);
  }, [show, delay]);

  if (!show || !visible) return null;
  return (
    <div className={`mes-loading${fixed ? ' is-fixed' : ''}`} role="status" aria-live="polite">
      <div className="mes-loading-box">
        <span className="mes-loading-ring" aria-hidden="true" />
        <span className="mes-loading-text">{text}</span>
        {sub && <span className="mes-loading-sub">{sub}</span>}
      </div>
    </div>
  );
}
