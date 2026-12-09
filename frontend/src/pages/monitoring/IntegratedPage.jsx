import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FURNACES, STATUS_LABEL } from '../../mocks/furnaceMock';
import { useSidebar } from '../../context/SidebarContext';
import { FURNACE_VIEWS } from './integrated';
import './IntegratedPage.css';
import BigScreenButton from '../../components/BigScreenButton';
import { useMonitorSlot } from '../../context/MonitorSlotContext';

/*
 * 모니터링 > 통합모니터링 — 호기 하나씩 크게: [설비 그림] 위 / [현재 온도 | 최근 3시간 그래프 | 최근 알람] 아래.
 * 그림을 크게 보도록 들어오면 왼쪽 메뉴를 접고, 나갈 때 들어오기 전 상태로 되돌린다.
 * 우측 상단 1~6호기 버튼으로 바꿔 보고, 고른 호기는 주소(?equip=MBF1)에 남아 새로고침해도 그대로다.
 * 호기 화면은 integrated/Mbf1~Mbf6 파일에 하나씩 — 모두 같은 3D 그림, 존 · FAN 수는 엑셀 기준. 램프는 1~3호기만.
 * 1호기 버튼 왼쪽 ON/OFF — 누르면 램프가 전부 켜지고 설비가 움직인다(시연용), 다시 누르면 예시 상태로.
 */
export default function IntegratedPage() {
  const [params, setParams] = useSearchParams();
  // 대형 모니터링에서 돌 때는 그쪽이 정한 호기(바퀴마다 다음 호기 · 1~6호기 차례로)
  const mon = useMonitorSlot();
  const want = mon?.equip && FURNACE_VIEWS[mon.equip] ? mon.equip : params.get('equip');
  const code = FURNACE_VIEWS[want] ? want : FURNACES[0].code;
  const furnace = FURNACES.find((f) => f.code === code);
  const View = FURNACE_VIEWS[code];
  // 처음엔 전체 가동(램프 전부 운전 — 리프트만 투입 단계에 따라 상승 · 하강). 누르면 전체 정지
  const [allOn, setAllOn] = useState(true);

  const { collapsed: sidebarCollapsed, setCollapsed: setSidebarCollapsed } = useSidebar();
  const sidebarBefore = useRef(sidebarCollapsed);
  useEffect(() => {
    const before = sidebarBefore.current;
    setSidebarCollapsed(true);
    return () => setSidebarCollapsed(before);
  }, [setSidebarCollapsed]);

  return (
    <div className="mes-page itg2-page mes-page-fill">
      <div className="itg2-header">
        <h2 className="mes-page-title">통합모니터링</h2>
        <span className="itg2-note" title={code !== 'MBF6' ? `${code} 3D 작화 · 예시 데이터` : `${code} 3D 작화 · 램프 신호 미지정(리프트만 연결) · 예시 데이터`}>예시 데이터</span>

        <button
          type="button"
          className={`itg2-power${allOn ? ' is-on' : ''}`}
          aria-pressed={allOn}
          title={allOn ? '누르면 전체 정지' : '누르면 전체 가동'}
          onClick={() => setAllOn((v) => !v)}
        >
          <span className="itg2-power-label">전체 가동</span>
          <span className="itg2-power-state"><i aria-hidden="true" />{allOn ? 'ON' : 'OFF'}</span>
        </button>

        <div className="itg2-switch" role="tablist" aria-label="호기 선택">
          {FURNACES.map((f) => (
            <button
              key={f.code}
              type="button"
              role="tab"
              className={`itg2-switch-btn${f.code === code ? ' is-active' : ''}`}
              aria-selected={f.code === code}
              title={`${f.name} · ${STATUS_LABEL[f.status] ?? ''}`}
              onClick={() => setParams({ equip: f.code }, { replace: true })}
            >
              {Number(f.code.replace(/\D/g, ''))}호기
            </button>
          ))}
        </div>
        <BigScreenButton page="/monitoring/integrated" plain size={18} />
      </div>

      <View key={code} furnace={furnace} allOn={allOn} />
    </div>
  );
}
