import { Component, Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFullscreen } from '../../../utils/fullscreen';
import '../../../styles/fullscreen.css';
import { createPortal } from 'react-dom';
import { Canvas, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Html, OrbitControls } from '@react-three/drei';
import { IconArrowDown, IconArrowUp, IconMaximize, IconMinimize, IconRefresh } from '@tabler/icons-react';
import { ZONES } from './mbf1Layout';
import { STATE_LABEL, iconOf } from '../integrated/lampIcons';
import { PIT, VEST } from '../mbf3/layout3d';
import { ChargeArea, HopperFeeder, Washer, Furnace, SepConveyor, ProductBin, PitFloor } from '../mbf3/equipment';
import { Belt, Box, MAT } from '../mbf3/parts';
import ProductFlow from '../mbf3/flow';
import { ChuteVibrator, ExitCooler, OilTank1 } from './Mbf1Parts3d';
import { Mbf2BackDetails, Mbf2Exit, Mbf2Feed, Mbf2LiftPanel, Mbf2OilLid, Mbf2QuenchBack, Mbf2SepConveyor, Mbf2TemperBack, QuenchFlames } from './Mbf2Parts3d';
import './mbf1.css';
import '../mbf3/mbf3.css';
import { useSceneToolSlot } from '../integrated/compactView';

/*
 * 1 · 2호기 설비 그림 — 풀 3D(three.js). 그림 틀은 MBF3 3D와 같고 호기 구성(존 · FAN 수 · 램프)은 layout(mbf1Layout3d)으로 받는다:
 *  1호기 소입 3존 · FAN 2 / 소려 3존 · FAN 3 / 출구 냉각 FAN · 슈트 진동기, 2호기 소입 5존 · FAN 1 / 소려 4존 · FAN 4
 *  - 마우스 드래그 회전 · 휠 확대(범위 제한), '시점 초기화'로 처음 시점, '전체 보기'로 그림만 화면 가득
 *  - 램프는 설비를 따라 붙은 아이콘 타일, 마우스를 올리면 이름 · 상태 · PLC 주소(엑셀 MASTER 주소) · 엑셀 신호명
 * state: 램프 상태, temps: { quench, temper } 존별 ℃, charge: { phase, weight } 재료 투입 단계
 */

const zoneOf = new Map(ZONES.map((z) => [z.key, z]));
const TIP_W = 230;

// 리프트 램프(L01) 상태 이름 — 상승 MC 1 / 하강 MC 1 / 둘 다 0
const LIFT_LABEL = { up: '리프트 상승', down: '리프트 하강', stop: '리프트 동작 없음' };
// 정보 창 줄 — 이름 칸 · 값 칸만. 원본(엑셀) 주소는 제어반 옆에 작게
const Where = ({ src }) => (src ? <>{src.plc} <small>{src.addr}</small></> : null);
const Addr = ({ tag }) => (tag ? <code>{tag}</code> : <span className="is-none">미지정</span>);

function LiftRows({ state, lift }) {
  return (
    <>
      <dt>상태</dt>
      <dd><em className={`is-${state}`}>{LIFT_LABEL[state] ?? '확인 불가'}</em></dd>
      {[['up', '상승'], ['down', '하강']].map(([k, name]) => (
        <Fragment key={k}>
          <dt>{name} MC</dt>
          <dd><Addr tag={lift[k].tag} /></dd>
        </Fragment>
      ))}
      {lift.up.src && (<><dt>제어반</dt><dd><Where src={lift.up.src} /></dd></>)}
    </>
  );
}

/** 묶음 램프 — 묶인 신호마다 한 줄: 이름 | 상태 · 주소 */
function GroupRows({ lamp, all }) {
  return lamp.group.map((m) => {
    const st = all?.[m.id] ?? 'stop';
    return (
      <Fragment key={m.id}>
        <dt>{m.name}</dt>
        <dd><em className={`is-${st}`}>{STATE_LABEL[st] ?? '확인 불가'}</em> <small><Addr tag={m.tag} /></small></dd>
      </Fragment>
    );
  });
}

/** 램프 정보 창 — 이름 / 구간 · 램프 번호 / 상태 · PLC 주소 · 제어반 */
export function LampTip({ lamp, state, rect, lift, all }) {
  const label = STATE_LABEL[state] ?? '확인 불가';
  const flip = rect.right + 12 + TIP_W > window.innerWidth;
  const style = flip ? { left: rect.left - 12, top: rect.top + rect.height / 2, transform: 'translate(-100%, -50%)' } : { left: rect.right + 12, top: rect.top + rect.height / 2 };
  return createPortal(
    <div className="m3-tip is-float" role="tooltip" style={style}>
      <b>{lamp.full}</b>
      <span>{zoneOf.get(lamp.zone)?.name ?? ''} · {lamp.id}</span>
      {lamp.group ? <dl><GroupRows lamp={lamp} all={all} /></dl> : lamp.lift ? <dl><LiftRows state={state} lift={lift} /></dl> : (
      <dl>
        <dt>상태</dt>
        <dd><em className={`is-${state}`}>{label}</em></dd>
        <dt>PLC 주소</dt>
        <dd><Addr tag={lamp.tag} /></dd>
        {lamp.src && (<><dt>제어반</dt><dd><Where src={lamp.src} /></dd></>)}
      </dl>
      )}
    </div>,
    document.fullscreenElement ?? document.body,
  );
}

export function Lamp3({ lamp, state, pos, lift, all }) {
  const Icon = iconOf(lamp);
  const [rect, setRect] = useState(null);
  const members = lamp.group?.map((m) => ({ ...m, st: all?.[m.id] ?? 'stop' }));
  const runN = members?.filter((m) => m.st === 'run').length;
  return (
    <Html position={pos} center zIndexRange={rect ? [200, 190] : [40, 10]}>
      <div
        className={`m3-lamp is-${state} is-${lamp.row}`}
        onMouseEnter={(e) => setRect(e.currentTarget.querySelector('.m3-lamp-tile').getBoundingClientRect())}
        onMouseLeave={() => setRect(null)}
      >
        <span className="m3-lamp-tile">
          {members ? (
            <span className="m3-lamp-dots" aria-hidden="true" style={members.length > 4 ? { gridTemplateColumns: 'repeat(3, 5px)' } : undefined}>
              {members.map((m) => <i key={m.id} className={`is-${m.st}`} />)}
            </span>
          ) : <Icon size={13} stroke={1.8} />}
          {state === 'up' && <IconArrowUp className="m1-lift-arrow" size={10} stroke={2.6} aria-label="상승" />}
          {state === 'down' && <IconArrowDown className="m1-lift-arrow" size={10} stroke={2.6} aria-label="하강" />}
        </span>
        <span className="m3-lamp-label">{lamp.label}{members && <small className="m3-lamp-count">{runN}/{members.length}</small>}</span>
        {rect && <LampTip lamp={lamp} state={state} rect={rect} lift={lift} all={all} />}
      </div>
    </Html>
  );
}

/* 기본 시점 — 라인 전체가 화면에 꼭 맞게(MBF3와 같은 방식) */
const FIT_BOX = new THREE.Box3(new THREE.Vector3(-36.0, -0.4, -1.8), new THREE.Vector3(29.7, 6.5, 3.4));
const FIT_DIR = new THREE.Vector3(0, 0.23, 1).normalize();
const FIT_MARGIN = 0.98;
const WHEEL_STEP = 0.95; // OrbitControls 휠 한 칸(0.95배 거리)
const cornersOf = (box) => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => new THREE.Vector3(
  k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z,
));
export function fitCamera(camera, box, dir = FIT_DIR) {
  const corners = cornersOf(box);
  const target = box.getCenter(new THREE.Vector3());
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const p = new THREE.Vector3();
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  let dist = 60;
  const place = () => camera.position.copy(target).addScaledVector(dir, dist);
  for (let n = 0; n < 10; n += 1) {
    place();
    camera.lookAt(target);
    camera.updateMatrixWorld();
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    corners.forEach((c) => {
      p.copy(c).project(camera);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    });
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    target.addScaledVector(right, ((x0 + x1) / 2) * tanV * camera.aspect * dist);
    target.addScaledVector(up, ((y0 + y1) / 2) * tanV * dist);
    dist *= Math.max((x1 - x0) / 2, (y1 - y0) / 2) / FIT_MARGIN;
  }
  dist *= WHEEL_STEP; // 기본 시점 = 꼭 맞춘 시점에서 마우스 휠 한 칸 확대
  place();
  camera.lookAt(target);
  return target;
}
function CameraFit({ controls }) {
  const { camera, size } = useThree();
  useLayoutEffect(() => {
    camera.aspect = size.width / Math.max(1, size.height);
    camera.updateProjectionMatrix();
    const target = fitCamera(camera, FIT_BOX);
    const c = controls.current;
    if (c) { c.target.copy(target); c.update(); c.saveState(); }
  }, [camera, size.width, size.height, controls]);
  return null;
}

export class GLBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false }; }

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (this.state.failed) return <div className="m3-fail">이 PC에서는 3D 그림을 표시할 수 없습니다(WebGL 미지원).</div>;
    return this.props.children;
  }
}

/**
 * 소입로 마지막 존 → 유조 낙하 통로 — 노상(1.46)에 뚫린 구멍(어두운 개구부)과 로 바닥에서 유조 기름 면 위까지 내려가는
 * 사각 강판 덕트(위 · 아래 열림, 네 벽). x: 구멍 가운데, bottom: 덕트 아래 끝 높이
 */
const DUCT = { w: 0.9, d: 1.3, t: 0.05, hearth: 1.46 };
function DropDuct({ x, bottom }) {
  const top = DUCT.hearth - 0.04;
  const h = top - bottom;
  const cy = (top + bottom) / 2;
  return (
    <group>
      <Box p={[x, DUCT.hearth + 0.045, 0]} s={[DUCT.w - 0.1, 0.012, DUCT.d - 0.1]} m={MAT.dark} cast={false} />
      {[-1, 1].map((s) => <Box key={`x${s}`} p={[x + (s * DUCT.w) / 2, cy, 0]} s={[DUCT.t, h, DUCT.d]} m={MAT.steelDark} />)}
      {[-1, 1].map((s) => <Box key={`z${s}`} p={[x, cy, (s * DUCT.d) / 2]} s={[DUCT.w, h, DUCT.t]} m={MAT.steelDark} />)}
      <Box p={[x, top - 0.05, 0]} s={[DUCT.w + 0.16, 0.1, DUCT.d + 0.16]} m={MAT.steel} />
    </group>
  );
}

/** 라인 설비 한 벌(바닥 · 투입 · 세척기 · 로 · 유조 · 출구 · 제품 흐름) — 조명 · 램프는 그리는 쪽에서. 2호기 도면 스타일(Mbf2Scene)도 같이 쓴다 */
export function LineEquipment({ layout, state, feedOn, temps, charge }) {
  const { EQ, CHUTES, PITS, FLOW, midShift, blowerX, QUENCH, TEMPER, QUENCH_FANS, TEMPER_FANS, EXIT, OIL_UNDER } = layout;
  const V2 = layout.SHAPE === 'mbf2'; // 2호기 현장 모양(투입부 · 세척기 · 유절 컨베이어 · 로 겉모양) — Mbf2Parts3d, 1~6호기 모두
  const X2 = V2 && !!layout.DROP; // ㄱ자 출구(덮개 · 원통 → 꺾인 벨트 → 상자) — 1~6호기 모두
  const on = (id) => state[id] === 'run';
  const line = on('L13');
  // 굴뚝 연기 — 로가 운전 중이고 존 온도가 들어올 때(어느 존이든 100℃ 넘음). 소입은 입구 굴뚝, 소려는 앞쪽(입구) 굴뚝만
  const heated = (list) => (list ?? []).some((t) => t != null && t >= 100);
  const qSmoke = (on('L13') || on('L12')) && heated(temps?.quench);
  const tSmoke = (on('L32') || on('L31')) && heated(temps?.temper);
  return (
    <group>
      <PitFloor pits={PITS} />

      {/* ── 재료 투입 · 진동 피더 ── */}
      {V2 ? (
        <>
          <ChargeArea on={feedOn} phase={charge?.phase} weight={charge?.weight} hoist={EQ.hoist} chute={CHUTES.hoist} hopTop={EQ.hopper.top} mast lIn={EQ.hoist.lIn} cabinet />
          <Mbf2Feed eq={EQ} chute={EQ.fwash.path ? null : CHUTES.feeder} on={on('L03')} />
          {/* 승강기 앞 왼쪽 기둥에 붙은 조작 판넬(현장) */}
          <Mbf2LiftPanel X={EQ.hoist.x} />
        </>
      ) : (
        <>
          <ChargeArea on={feedOn} phase={charge?.phase} weight={charge?.weight} />
          <HopperFeeder on={on('L03')} />
        </>
      )}

      {/* ── 전세척 ── */}
      {/* 세정기 · 유조는 색 구역 accent(그림 스타일에 따라 다른 색 — 1호기: 5호기 도장색) */}
      <group userData={{ tint: 'accent' }}>
        <Washer x0={EQ.fwash.x0} x1={EQ.fwash.x1} outX={EQ.fwash.outX} outY={EQ.fwash.outY} sink={EQ.fwash.sink ?? PIT} pumpPipe={!V2} liquid={V2 ? MAT.degrease : undefined} level={V2 ? 0.07 : undefined} path={EQ.fwash.path} cleats={V2} spray={!V2} curtain={V2} sideH={V2 ? 0.24 : undefined} lidHole={EQ.fwash.lidHole} inletX={CHUTES.feeder[1][0]}
          on={{ spray: on('L07'), pump: on('L07'), conv: on('L06'), skim: on('L05') }} />
      </group>

      {/* ── 소입로(존 · FAN 수는 layout) ── */}
      <Furnace kind="quench" charge={EQ.fwash.charge ?? QUENCH.charge} x0={QUENCH.x0} x1={QUENCH.x1} zones={QUENCH.zones}
        hot={on('L13') || on('L12')} burnerOn={on('L12')} beltOn={line} temps={temps?.quench} sps={temps?.quenchSp}
        fans={QUENCH_FANS.map((f) => ({ x: f.x, on: on(f.id), home: V2 }))} stacks={V2 ? [] : [{ x: QUENCH.x0 - VEST / 2, h: 1.7, base: 2.95, smoke: qSmoke }]}
        blowerX={blowerX.quench} entryGap={V2 ? 0.42 : 0} roofRail={!V2} hoodMotor={V2} exitClosed={V2} frontGrille={!V2} />
      {/* 2호기 — 소입로 입구 화염막 · 끝쪽 지붕 기둥 불(토치) */}
      {V2 && <QuenchFlames x0={QUENCH.x0} x1={QUENCH.x1} on={qSmoke} oilPipe />}

      {/* ── 유조 · 유절 컨베이어 ── */}
      {/* 유조 · 유절은 3호기 자리 기준 부품이라 이 호기 자리로 통째로 옮긴다(midShift) */}
      <group position={[midShift, 0, 0]}>
        {!OIL_UNDER && (
          <group userData={{ tint: 'accent' }}>
            <OilTank1 on={{ agit: on('L14'), conv: on('L19'), hx: on('L18'), flow: line }} dropsAt={FLOW.oilDrops} shark={layout.code === 'MBF3'} />
          </group>
        )}
        {!V2 && <SepConveyor on={{ conv: on('L20'), blower: on('L21') }} y={EQ.sep.y} chute={CHUTES.sep.map(([cx, cy]) => [cx - midShift, cy])} />}
      </group>
      {/* 2호기 — 유조 속에서 가파르게 올라가는 상자형 유절 컨베이어(머리에서 바로 중간세척) */}
      {V2 && <Mbf2SepConveyor a={EQ.oil.conv} b={EQ.oil.top} headX={EQ.sep.x1} speed={EQ.oil.v ?? 1} chute={EQ.sep.noChute ? null : CHUTES.sep} on={on('L20')} />}
      {/* 로 아래 유조(1호기) — 소입로 출구 아래. 구덩이 위에 걸친 로 다리는 강철 보로 받친다 */}
      {OIL_UNDER && (
        <>
          <group userData={{ tint: 'accent' }}>
            <OilTank1 on={{ agit: on('L14'), conv: on('L19'), hx: on('L18'), flow: line }} dropsAt={FLOW.oilDrops} at={OIL_UNDER} />
          </group>
          <Box p={[OIL_UNDER.legX, -0.12, 0]} s={[0.3, 0.24, (PITS.find((p) => p.key === 'oil') ?? PITS[1]).hz * 2 + 0.4]} m={MAT.steelDark} />
          <DropDuct x={OIL_UNDER.dropX} bottom={OIL_UNDER.oilY + 0.1} />
          {/* 2호기 — 유조 윗면 로 쪽 일부만 덮은 철판(현장 사진) · 앞 테두리 · 그 위 작은 망 덮개 */}
          {V2 && (
            <Mbf2OilLid x={QUENCH.x1} />
          )}
        </>
      )}

      {/* ── 후세척(중간세정기) ── */}
      <group userData={{ tint: 'accent' }}>
        <Washer x0={EQ.mwash.x0} x1={EQ.mwash.x1} outX={EQ.mwash.outX} outY={EQ.mwash.outY} sink={EQ.mwash.sink ?? PIT} pumpPipe={!V2} liquid={V2 ? MAT.degrease : undefined} level={V2 ? 0.07 : undefined} path={EQ.mwash.path} cleats={V2} spray={!V2} curtain={V2} h={EQ.mwash.h} lidHole={EQ.mwash.lidHole} inletX={CHUTES.sep[1][0]}
          on={{ spray: on('L26'), pump: on('L26'), conv: on('L24'), skim: on('L23') }} />
      </group>

      {/* 2호기 — 소입로 뒤 아래쪽 노란 문짝 줄(YM · 망 환기구 · 손잡이, 안에 밸브) */}
      {V2 && <Mbf2QuenchBack x0={QUENCH.x0} x1={QUENCH.x1} />}
      {/* 2호기 — 설비 뒤쪽 디테일(전선 받침 · 계기 상자 · 체인 구동부 · 노란 철망 · 계단) — 정면에서는 가려짐 */}
      {V2 && <Mbf2BackDetails quench={QUENCH} temper={TEMPER} fwash={EQ.fwash} mwash={EQ.mwash} />}
      {/* 2호기 — 소려로 뒤 벽 점검창 · 뒤 바닥에 줄지어 놓인 빈 제품 상자(현장 사진) */}
      {V2 && <Mbf2TemperBack x0={TEMPER.x0} x1={TEMPER.x1} />}
      {/* ── 소려로(존 · FAN 수는 layout) ── */}
      <Furnace kind="temper" charge={EQ.mwash.charge ?? TEMPER.charge} x0={TEMPER.x0} x1={TEMPER.x1} zones={TEMPER.zones}
        hot={on('L32') || on('L31')} burnerOn={on('L31')} beltOn={line} temps={temps?.temper} sps={temps?.temperSp} exitVestibule
        fans={TEMPER_FANS.map((f) => ({ x: f.x, on: on(f.id), home: V2 }))}
        stacks={V2 ? [] : [{ x: TEMPER.x0 - VEST / 2, h: 1.4, base: 2.95, smoke: tSmoke }, { x: TEMPER.x1 + VEST / 2, h: 1.4, base: 2.95 }]}
        blowerX={blowerX.temper} entryGap={V2 ? 0.34 : 0} roofRail={!V2} hoodMotor={V2} frontGrille={!V2} />

      {/* ── 출구: 냉각 FAN · 방청조 · 슈트 진동기 · 제품 상자 ── */}
      {!X2 && <Belt a={[TEMPER.x1 + VEST, 1.6, 0]} b={[EQ.rust.x0 + 0.3, 1.6]} w={1.4} on={line} />}
      {/* 출구 냉각 FAN — 방청조 출구에서만 그림(ㄱ자 출구는 덮개 원통 자리에 램프만) */}
      {!X2 && EXIT?.fans.map((fx) => <ExitCooler key={fx} x={fx} w={EXIT.fanW} on={on('L37')} />)}
      {X2 ? (
        // 2호기 — 덮개 밑 출구 벨트 → 머리 호퍼 → ㄱ자 롤러 컨베이어(상자)
        <Mbf2Exit drop={layout.DROP} on={line} />
      ) : (
        <>
          <group userData={{ tint: 'accent' }}>
            <Washer x0={EQ.rust.x0} x1={EQ.rust.x1} outX={EQ.rust.outX} outY={EQ.rust.outY} convY={EQ.rust.convY} liquid={MAT.rust} h={EQ.rust.h}
              on={{ spray: on('L35'), pump: on('L35'), conv: on('L34') }} />
          </group>
          {EXIT?.vibX != null && <ChuteVibrator x={EXIT.vibX} y={EQ.rust.outY - 0.45} on={on('L38')} />}
          <ProductBin x={EQ.bin.x} />
        </>
      )}

      <ProductFlow running={line} flow={FLOW} />
    </group>
  );
}

function Scene({ layout, state, feedOn, temps, charge }) {
  const { LIFT, LAMPS, lampPos } = layout;
  return (
    <group>
      <color attach="background" args={['#f3f5f8']} />
      <hemisphereLight args={['#ffffff', '#aeb6c0', 0.75]} />
      <ambientLight intensity={0.2} />
      <directionalLight
        position={[-14, 26, 18]}
        intensity={1.35}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-40}
        shadow-camera-right={36}
        shadow-camera-top={16}
        shadow-camera-bottom={-16}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[20, 10, -12]} intensity={0.35} />
      <LineEquipment layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} />
      {LAMPS.map((l) => <Lamp3 key={l.id} lamp={l} state={state[l.id] ?? 'stop'} pos={lampPos(l)} lift={LIFT} />)}
    </group>
  );
}

export default function Mbf1Scene({ layout, state, feedOn, title, note, temps, charge }) {
  const controls = useRef();
  const wrap = useRef();
  // 전체 보기 — 그림 칸만 화면 가득. 폰은 가로로 고정, 아이폰은 화면 고정 + 세로면 돌려서(utils/fullscreen)
  const { full, pseudo, toggle: toggleFull } = useFullscreen(wrap);
  const slot = useSceneToolSlot();
  const counts = useMemo(() => {
    const c = { run: 0, stop: 0, alarm: 0 };
    // 리프트 상승 · 하강은 '운전'으로 센다
    layout.LAMPS.forEach((l) => { const s = state[l.id] ?? 'stop'; c[s === 'up' || s === 'down' ? 'run' : s] += 1; });
    return c;
  }, [layout, state]);
  const line = state.L13 === 'run';
  return (
    <div className={`mb-wrap m3-wrap${full ? ' is-full' : ''}${pseudo ? ' is-pseudo-full' : ''}`} ref={wrap}>
      <div className="mb-legend m3-legend">
        {title && <b className="mb-legend-title">{title}</b>}
        {layout.LAMPS.length > 0 && (
          <>
            <span className="m3-legend-item is-run"><i />운전 <b>{counts.run}</b></span>
            <span className="m3-legend-item is-stop"><i />정지 <b>{counts.stop}</b></span>
            <span className="m3-legend-item is-alarm"><i />알람 <b>{counts.alarm}</b></span>
          </>
        )}
        <span className={`mb-legend-flow${line ? ' is-on' : ''}`}>{line ? '라인 이송 중' : '라인 이송 정지'}</span>
        <span className="m3-hint">드래그 회전 · 휠 확대</span>
        <button type="button" className="m3-reset" onClick={() => controls.current?.reset()} title="처음 시점으로">
          <IconRefresh size={13} />시점 초기화
        </button>
        {!full && slot}
        <button type="button" className="m3-reset" onClick={toggleFull} title={full ? '원래 크기로 (Esc)' : '그림을 화면 가득'}>
          {full ? <IconMinimize size={13} /> : <IconMaximize size={13} />}{full ? '전체 보기 종료' : '전체 보기'}
        </button>
        {note && <span className="mb-legend-note">{note}</span>}
      </div>
      <div className="m3-canvas">
        <GLBoundary>
          <Canvas resize={{ offsetSize: true }} shadows dpr={[1, 1.75]} camera={{ position: [0, 10, 42], fov: 34, near: 0.5, far: 400 }} gl={{ antialias: true }}>
            <Scene layout={layout} state={state} feedOn={feedOn} temps={temps} charge={charge} />
            <OrbitControls ref={controls} makeDefault target={[0, 2.1, 0.6]} enableDamping dampingFactor={0.08}
              minDistance={8} maxDistance={260} minPolarAngle={0.25} maxPolarAngle={1.5} enablePan screenSpacePanning />
            <CameraFit controls={controls} />
          </Canvas>
        </GLBoundary>
      </div>
    </div>
  );
}
