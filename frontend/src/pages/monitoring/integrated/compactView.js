import { createContext, useContext } from 'react';

/*
 * 간단 보기 — 모바일 설비 화면(pages/mobile/MobileEquip)이 켠다. PC 통합모니터링은 꺼진 그대로(기본 false).
 *  - LOT 칸: LOT 번호는 '-' 뒤 자리만
 *  - 온도 칸: 가열로 · 소려로 · 유조 · 세정을 탭 없이 한 번에, 범위 막대 · 그래프 없이 값만
 */
export const CompactView = createContext(false);
export const useCompactView = () => useContext(CompactView);

/* 그림 위 줄 '전체 보기' 왼쪽에 끼울 것(모바일 설비 화면의 호기 선택). PC는 없음(null) */
export const SceneToolSlot = createContext(null);
export const useSceneToolSlot = () => useContext(SceneToolSlot);
