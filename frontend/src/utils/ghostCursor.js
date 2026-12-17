import './ghostCursor.css';

/*
 * 가짜 커서 연출 — 다른 화면에서 넘어와 "대신 찾아서 열어 주는" 모습을 보여 줄 때 쓴다.
 * 커서가 대상까지 미끄러져 가서 누르는 모양(원이 퍼짐)만 그린다. 실제 동작(팝업 열기 등)은 부르는 쪽이 한다.
 * 움직임 줄이기(prefers-reduced-motion)를 켠 사용자에게는 커서를 띄우지 않는다(모든 함수가 바로 끝남).
 *
 *   const g = createGhostCursor();
 *   await g.clickOn(rowEl, { clicks: 2 });   // 더블클릭 모양
 *   openEdit(row);
 *   await g.clickOn(inputEl);
 *   g.done();
 */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ARROW = '<svg width="22" height="26" viewBox="0 0 22 26" aria-hidden="true"><path d="M2 2 L2 21 L7.2 16.6 L10.6 24 L14 22.5 L10.7 15.3 L17.5 15.3 Z" fill="#1d232b" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';

export function createGhostCursor({ from } = {}) {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduce) return { clickOn: async () => {}, moveTo: async () => {}, done: () => {} };

  const el = document.createElement('div');
  el.className = 'ghost-cursor';
  el.innerHTML = ARROW;
  document.body.appendChild(el);
  let pos = from ?? { x: window.innerWidth * 0.62, y: window.innerHeight * 0.22 };
  el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  requestAnimationFrame(() => el.classList.add('is-on'));

  const pointOf = (target, ax = 0.5) => {
    const r = target.getBoundingClientRect();
    return { x: r.left + Math.min(r.width * ax, r.width - 8), y: r.top + r.height / 2 };
  };

  // 거리에 따라 450~1000ms — 멀면 조금 더 오래
  const moveTo = async (target, ax) => {
    const p = pointOf(target, ax);
    const ms = Math.round(Math.min(1000, Math.max(450, Math.hypot(p.x - pos.x, p.y - pos.y) * 1.1)));
    el.style.transitionDuration = `${ms}ms, 200ms`;
    el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    pos = p;
    await wait(ms + 60);
    return p;
  };

  const press = async (p) => {
    const ring = document.createElement('div');
    ring.className = 'ghost-ring';
    ring.style.left = `${p.x}px`;
    ring.style.top = `${p.y}px`;
    document.body.appendChild(ring);
    el.classList.add('is-press');
    await wait(110);
    el.classList.remove('is-press');
    setTimeout(() => ring.remove(), 520);
  };

  return {
    moveTo,
    async clickOn(target, { clicks = 1, ax } = {}) {
      const p = await moveTo(target, ax);
      for (let i = 0; i < clicks; i += 1) {
        await press(p);
        await wait(clicks > 1 ? 70 : 120);
      }
      await wait(160);
    },
    done() {
      el.classList.remove('is-on');
      setTimeout(() => el.remove(), 260);
    },
  };
}

export { wait };
