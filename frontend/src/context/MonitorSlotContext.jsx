import { createContext, useContext } from 'react';

/**
 * 대형 모니터링에 끼워 넣은 화면에 넘기는 값 — 없으면(일반 메뉴 화면) null.
 *  equip: 이번 장에 보여 줄 호기(MBF1~MBF6, 'ALL' = 전체 호기 한 장, 없으면 화면 기본)
 *  cfg: 화면별 상세 설정(대형 모니터링 설정 창 → 화면 옆 톱니바퀴)
 */
export const MonitorSlotContext = createContext(null);

export const useMonitorSlot = () => useContext(MonitorSlotContext);
