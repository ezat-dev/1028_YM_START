import { useEffect, useState } from 'react';
import { fetchMockPatterns } from '../../../mocks/furnaceMock';
import { QUENCH_ZONES } from './mbf1Layout';

/*
 * MBF1호기 온도 예시 데이터 — 온도 칸과 3시간 그래프가 같은 값을 보도록 한곳에서 만든다.
 * 같은 시각이면 항상 같은 값(시각으로 계산)이라 그래프의 마지막 점과 온도 칸이 어긋나지 않는다.
 * PLC 연결 후에는 tempAt 대신 실제 현재값 · 이력 조회로 바꾸면 된다.
 */

// 그래프 색 — 고정 순서. 그룹이 바뀌어도 '몇 번째 채널'에 같은 색
// 온도 선 — 먹색 · 남색 · 회색 계열(밝기 차이로 구분: 진한 것부터)
export const SERIES_COLORS = ['#1f2830', '#2f5b9a', '#7a8591', '#8eaad3', '#b9c0c8'];

const AUX = [
  { key: 'fwash', name: '전세정기', target: 60 },
  { key: 'oil', name: '유조', target: 80 },
  { key: 'mwash', name: '중간세정기', target: 60 },
  { key: 'rust', name: '방청조', target: 40 },
];

const frac = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };

/** 시각 t(ms)의 예시 온도 — 목표값 근처를 천천히 오르내리고 3초마다 조금 흔들린다 */
export function tempAt(target, seed, t) {
  const m = t / 60000;
  const slow = Math.sin(m / 14 + seed) * 2.4 + Math.sin(m / 37 + seed * 1.7) * 1.6;
  const noise = (frac(Math.floor(t / 3000) + seed * 1000) - 0.5) * 0.25;
  return Math.round((target + slow + noise) * 10) / 10;
}

// 관리 범위 안쪽의 예시 목표 — 패턴 값이 경계에서 5℃ 이상 안쪽이면 그 값, 아니면 범위 가운데
const inRange = (sp, r) => (sp != null && sp >= r.min + 5 && sp <= r.max - 5 ? sp : Math.round((r.min + r.max) / 2));

/**
 * 온도 채널 묶음 — quench(가열로 존별) · aux(유조·세정) · temper(소려로 존별).
 * cfg(호기별, 없으면 지금까지와 같음): quenchZones — 가열로 존 묶음(관리 범위), temperCount — 소려로 존 수, aux — 유조·세정 채널
 */
export function buildGroups(pattern, cfg = {}) {
  const q = pattern?.q ?? [];
  const t = pattern?.t ?? [];
  const quenchZones = cfg.quenchZones ?? QUENCH_ZONES;
  return {
    quench: {
      key: 'quench',
      name: '가열로',
      zoneGroups: quenchZones,
      channels: quenchZones.flatMap((g) => g.zones.map((z) => ({ key: `q${z}`, name: `${z}존`, target: inRange(q[z - 1], g), range: g, seed: z }))),
    },
    aux: {
      key: 'aux',
      name: '유조 · 세정',
      channels: (cfg.aux ?? AUX).map((a, i) => ({ ...a, sp: a.target, seed: 20 + i })),
    },
    temper: {
      key: 'temper',
      name: '소려로',
      channels: t.slice(0, cfg.temperCount ?? t.length).map((sp, i) => ({ key: `t${i + 1}`, name: `${i + 1}존`, target: sp, sp, seed: 10 + i })),
    },
  };
}

/** 패턴(설정값) + 지금 시각(3초마다). no: 호기 번호 — 종합생산현황과 같게 n호기는 패턴 목록의 (n-1)번째. cfg: buildGroups 참고 */
export function useMbf1Data(no = 1, cfg = undefined) {
  const [pattern, setPattern] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let alive = true;
    fetchMockPatterns().then((list) => { if (alive) setPattern(list[(no - 1) % list.length]); });
    const timer = setInterval(() => setNow(Date.now()), 3000);
    return () => { alive = false; clearInterval(timer); };
  }, [no]);
  return { pattern, groups: pattern ? buildGroups(pattern, cfg) : null, now };
}
