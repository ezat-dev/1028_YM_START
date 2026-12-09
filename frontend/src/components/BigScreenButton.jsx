import { useNavigate } from 'react-router-dom';
import { IconDeviceDesktopAnalytics } from '@tabler/icons-react';
import { useSidebar } from '../context/SidebarContext';
import './BigScreenButton.css';

/**
 * 대형 모니터링 아이콘 단추 — 누르면 브라우저 전체 화면으로 바꾸고 대형 모니터링(/monitor/show)을 이 화면부터 연다.
 * 모양은 놓이는 화면의 옆 단추를 따른다(className). plain이면 테두리 · 바탕 없이 아이콘만.
 * 대형 모니터링 안에 끼워 돌고 있을 때(embedded)는 그리지 않는다.
 */
export default function BigScreenButton({ page, className = 'mes-btn mes-btn-secondary', plain = false, size = 16 }) {
  const navigate = useNavigate();
  const { embedded } = useSidebar();
  if (embedded) return null;

  const open = () => {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
    navigate(`/monitor/show?page=${encodeURIComponent(page)}`);
  };

  return (
    <button
      type="button"
      className={plain ? 'bigscreen-btn is-plain' : `${className} bigscreen-btn`}
      onClick={open}
      aria-label="대형 모니터링"
      title="대형 모니터링 (전체 화면 · 화면 자동 전환)"
    >
      <IconDeviceDesktopAnalytics size={size} stroke={1.7} aria-hidden="true" />
    </button>
  );
}
