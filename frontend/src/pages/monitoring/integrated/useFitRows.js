import { useLayoutEffect, useState } from 'react';

/**
 * 목록 칸에 들어가는 줄 수 — 칸 높이 ÷ 한 줄 높이(첫 줄로 잼). 화면 크기가 바뀌면 다시 센다.
 * 넘치는 줄은 그리지 않아 스크롤 막대가 생기지 않는다. max: 최대 줄 수, deps: 줄이 바뀌는 값(첫 줄 높이를 다시 잴 때)
 */
export default function useFitRows(ref, max, deps = []) {
  const [n, setN] = useState(max);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const count = () => {
      const row = el.firstElementChild;
      const h = row?.getBoundingClientRect().height;
      if (!h) return;
      setN(Math.max(1, Math.min(max, Math.floor((el.clientHeight + 0.5) / h))));
    };
    count();
    const ro = new ResizeObserver(count);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, max, ...deps]); // eslint-disable-line react-hooks/exhaustive-deps
  return n;
}
