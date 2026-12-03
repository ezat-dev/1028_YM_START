import { useEffect, useRef } from 'react';
import { IconX } from '@tabler/icons-react';

// 지금 열려 있는 팝업 순서 — Esc는 맨 위(마지막에 연) 팝업 하나만 닫는다(팝업 위 팝업)
const openStack = [];

export default function Modal({ title, onClose, children, footer, large, xl, className }) {
  const sizeClass = xl ? 'mes-modal-xl' : large ? 'mes-modal-lg' : '';
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Esc로 닫기 — ✕ 버튼과 같은 동작. 입력칸 안의 자동완성 · 드롭다운이 Esc를 먼저 쓰면(preventDefault) 닫지 않는다.
  useEffect(() => {
    const id = {};
    openStack.push(id);
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (openStack[openStack.length - 1] !== id) return;
      e.preventDefault();
      onCloseRef.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = openStack.indexOf(id);
      if (i >= 0) openStack.splice(i, 1);
    };
  }, []);

  return (
    // 바깥(어두운 영역)을 눌러도 닫히지 않는다 — 입력하다 실수로 바깥을 눌러 내용이 날아가는 일을 막기 위해.
    // 닫기는 ✕ 버튼 · Esc · 각 화면의 취소/닫기 버튼으로.
    <div className="mes-modal-overlay">
      <div className={`mes-modal ${sizeClass} ${className || ''}`.trim().replace(/\s+/g, ' ')} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="mes-modal-header">
          <h3>{title}</h3>
          <button type="button" className="mes-btn mes-btn-ghost" onClick={onClose} aria-label="닫기 (Esc)" title="닫기 (Esc)">
            <IconX size={18} stroke={1.8} />
          </button>
        </div>
        <div className="mes-modal-body">{children}</div>
        {footer && <div className="mes-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
