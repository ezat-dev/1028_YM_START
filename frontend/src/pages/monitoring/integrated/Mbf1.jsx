import { Suspense, lazy } from 'react';
import FurnaceFrame from './FurnaceFrame';
import Mbf1TempTrend from '../mbf1/Mbf1TempTrend';
import { LAYOUT_MBF1, LAYOUT_MBF2, LAYOUT_MBF3, LAYOUT_MBF4, LAYOUT_MBF5, LAYOUT_MBF6, liftState } from '../mbf1/mbf1Layout3d';
import { tempAt, useMbf1Data } from '../mbf1/mbf1Data';
import { useChargeDemo } from './charge';

// 3D 그림(three.js)은 무거워서 화면을 열 때만 불러온다 — 1~6호기 모두 같은 단정한 점토 모형(TIDY):
// 유조 · 세정기 도장색 없음, 로 안 열 빛 옅게, 램프 먹색 · 회색(알람만 빨강), 아래는 공정 구간 띠(구간마다 지금 값)
const Mbf1HeatScene = lazy(() => import('../mbf1/Mbf1HeatScene').then((m) => ({
  default: function TidyHeatScene(p) { return <m.default look={m.TIDY} {...p} />; },
})));

// 이 PC에만 두는 그림 확장(*.local.jsx — 저장소에 올리지 않음). 있으면 그림 칸을 감싸고, 없으면 그대로
const LocalWrap = Object.values(import.meta.glob('./*.local.jsx', { eager: true }))[0]?.default ?? null;

const LAYOUTS = { 1: LAYOUT_MBF1, 2: LAYOUT_MBF2, 3: LAYOUT_MBF3, 4: LAYOUT_MBF4, 5: LAYOUT_MBF5, 6: LAYOUT_MBF6 };

/**
 * 1~6호기 공통 화면 — 단정한 점토 모형 그림(Mbf1HeatScene TIDY)에 호기 구성(엑셀 기준 존 · FAN 수 · 램프)을 넣는다.
 * 램프 상태 · 온도는 PLC 연결 전까지 예시. 램프 툴팁의 PLC 주소는 엑셀 MASTER 주소.
 * Scene: 그림 컴포넌트(기본 Mbf1HeatScene)
 * allOn: 화면 위 전체 가동 버튼 — ON(기본) = 램프 전부 운전, OFF = 전부 정지(팬 멈춤 · 로 안 회색). 재료 투입은 예시 순서기(useChargeDemo)가 단계를 넘긴다.
 */
export function Mbf3dView({ no, furnace, allOn, Scene = Mbf1HeatScene }) {
  const layout = LAYOUTS[no];
  const data = useMbf1Data(no, layout.TEMP_CFG);
  const base = allOn ? layout.ALL_RUN : layout.ALL_STOP;
  // 재료 투입 구역은 공급기가 돌 때 움직이고(예시 = 패널 L01 운전), 리프트 램프(L01)는 상승/하강 MC로 — 예시는 투입 단계에서 뽑는다
  const feedOn = base.L01 === 'run';
  const charge = useChargeDemo(feedOn);
  // 리프트 램프만 투입 단계에 따라 저절로 — 올라갈 때 상승, 내려올 때 하강, 그 밖엔 꺼짐(모든 호기)
  const state = { ...base, L01: feedOn ? liftState(charge.phase === 'lift', charge.phase === 'down') : 'stop' };
  // 묶음 램프(유조 펌프 등) — 묶인 신호 중 알람이 있으면 알람, 하나라도 운전이면 운전, 모두 꺼지면 정지
  layout.LAMPS.forEach((l) => {
    if (!l.group) return;
    const st = l.group.map((m) => state[m.id] ?? 'stop');
    state[l.id] = st.includes('alarm') ? 'alarm' : st.includes('run') ? 'run' : 'stop';
  });
  // 로 앞면 존별 온도 표시 — 아래 온도 칸과 같은 값
  // sp: 존별 설정값 — 로 앞면 온도판은 기본 검정, 설정값을 넘으면 빨강
  const zoneTemps = (g) => g?.channels.map((c) => tempAt(c.target, c.seed, data.now));
  const zoneSps = (g) => g?.channels.map((c) => c.sp ?? c.target);
  const temps = {
    quench: zoneTemps(data.groups?.quench), temper: zoneTemps(data.groups?.temper),
    quenchSp: zoneSps(data.groups?.quench), temperSp: zoneSps(data.groups?.temper),
  };
  const drawing = (
    <Suspense fallback={<div className="itg3-loading">3D 그림 불러오는 중…</div>}>
      <Scene
        layout={layout}
        state={state}
        feedOn={feedOn}
        temps={temps}
        charge={charge}
        data={data}
        title={furnace.code}
        counts={false}
      />
    </Suspense>
  );
  return (
    <FurnaceFrame
      furnace={furnace}
      drawing={LocalWrap ? <LocalWrap no={no} state={state} temps={temps} charge={charge} title={furnace.code}>{drawing}</LocalWrap> : drawing}
      temps={<Mbf1TempTrend data={data} />}
    />
  );
}

/* 통합모니터링 > MBF1호기 — 소입로 3존 · RC FAN 2, 소려로 3존 · RC FAN 3, 출구 냉각 FAN · 슈트 진동기 */
export default function Mbf1(props) {
  return <Mbf3dView no={1} {...props} />;
}
