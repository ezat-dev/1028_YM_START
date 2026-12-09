import { Link, useSearchParams } from 'react-router-dom';
import { FURNACES } from '../../mocks/furnaceMock';
import { FURNACE_VIEWS } from '../monitoring/integrated';
import { CompactView, SceneToolSlot } from '../monitoring/integrated/compactView';
import '../monitoring/IntegratedPage.css';
import './mobileCheck.css';

/*
 * 모바일 > 설비 — 통합모니터링 호기 화면을 폰 세로로(그림 위 · LOT · 온도 · 알람 아래로 한 줄씩).
 * 그림 위 '전체 보기'를 누르면 그림만 화면 가득 + 가로로(안드로이드는 방향 고정, 아이폰은 돌려서) — utils/fullscreen.js
 */
export default function MobileEquip() {
  const [params, setParams] = useSearchParams();
  const code = FURNACE_VIEWS[params.get('equip')] ? params.get('equip') : FURNACES[0].code;
  const furnace = FURNACES.find((f) => f.code === code);
  const View = FURNACE_VIEWS[code];
  // 그림 위 줄 '전체 보기' 바로 왼쪽(전체 보기 중에는 숨김) — [점검표] [호기 선택]
  const picker = (
    <>
      <Link to="/m/equip/check" className="mo-check-link">점검표</Link>
      <select className="mo-select mo-scene-sel" value={code} onChange={(e) => setParams({ equip: e.target.value }, { replace: true })} aria-label="호기">
        {FURNACES.map((f) => <option key={f.code} value={f.code}>{f.code}</option>)}
      </select>
    </>
  );
  return (
    <>
      <CompactView.Provider value>
        <SceneToolSlot.Provider value={picker}>
          <div className="mo-equip-view">
            <View key={code} furnace={furnace} allOn />
          </div>
        </SceneToolSlot.Provider>
      </CompactView.Provider>
    </>
  );
}
