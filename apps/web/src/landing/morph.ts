import {useEffect, type RefObject} from 'react';

/** Where an element sits in the document, from layout alone (transforms do not move it). */
function docBox(el: HTMLElement) {
  let x = 0, y = 0, n: HTMLElement | null = el;
  while (n) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent as HTMLElement | null; }
  return {x, y, w: el.offsetWidth, h: el.offsetHeight};
}
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeInOut = (k: number) => k < .5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;

type Refs = {
  /** Wraps exactly the hero phone; it is moved and scaled onto the tour phone. */
  morph: RefObject<HTMLDivElement | null>;
  /** Inside `morph`: tilts with the mouse and drifts while idle. */
  tilt: RefObject<HTMLDivElement | null>;
  /** Wraps exactly the tour phone: the place the hero phone lands. */
  target: RefObject<HTMLDivElement | null>;
  /** The section the target is in; the morph completes when it reaches the top of the window. */
  section: RefObject<HTMLElement | null>;
};

/**
 * The hero phone's motion, in one animation frame loop:
 * - idle drift (slow 3D sway) and a tilt that follows the mouse, both fading out as the page scrolls;
 * - a scroll-linked morph: between the top of the page and the tour section, the hero phone travels and shrinks
 *   onto the tour phone, which takes over once it has landed.
 * `onDocking(true)` fires once the morph has started, so the hero can show the tour's screen.
 */
export function usePhoneMotion({morph, tilt, target, section}: Refs, onDocking: (docking: boolean) => void) {
  useEffect(() => {
    const m = morph.current, tl = tilt.current, tg = target.current, sec = section.current;
    if (!m || !tl || !tg || !sec) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const hover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    let from = docBox(m), to = docBox(tg), end = Math.max(1, sec.offsetTop);
    const measure = () => { from = docBox(m); to = docBox(tg); end = Math.max(1, sec.offsetTop); };
    const ro = new ResizeObserver(measure);
    [m, tg, sec, document.body].forEach(el => ro.observe(el));
    window.addEventListener('resize', measure);

    // Mouse position in -1..1 around the window centre, smoothed every frame.
    let mx = 0, my = 0, sx = 0, sy = 0;
    const move = (e: PointerEvent) => { mx = e.clientX / window.innerWidth * 2 - 1; my = e.clientY / window.innerHeight * 2 - 1; };
    const leave = () => { mx = 0; my = 0; };
    if (hover) { window.addEventListener('pointermove', move, {passive: true}); document.addEventListener('pointerleave', leave); }

    let raf = 0, docking = false, landed: boolean | null = null;
    const start = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const p = clamp(window.scrollY / end), e = easeInOut(p);
      const isLanded = p >= 0.999;
      if (isLanded !== landed) {
        landed = isLanded;
        m.style.visibility = isLanded ? 'hidden' : '';
        tg.style.visibility = isLanded ? '' : 'hidden';
      }
      const nowDocking = p > 0.02;
      if (nowDocking !== docking) { docking = nowDocking; onDocking(docking); }
      if (isLanded) return;

      // Move centre to centre and scale width to width, in document space (both boxes scroll with the page).
      const k = 1 + (to.w / from.w - 1) * e;
      const dx = (to.x + to.w / 2 - (from.x + from.w / 2)) * e;
      const dy = (to.y + to.h / 2 - (from.y + from.h / 2)) * e;
      m.style.transform = p > 0 ? `translate3d(${dx}px, ${dy}px, 0) scale(${k})` : '';
      m.style.setProperty('--dock', String(e));

      const free = 1 - e; // drift and tilt fade out as the phone docks
      const t = (now - start) / 1000;
      sx += (mx - sx) * 0.07; sy += (my - sy) * 0.07;
      const ry = (Math.sin(t * 0.75) * 9 + sx * 18) * free;
      const rx = (4 + Math.sin(t * 0.6) * 3 - sy * 12) * free;
      const rz = Math.sin(t * 0.75) * 0.8 * free;
      const ty = (Math.sin(t * 0.9) * -8 - 6) * free;
      tl.style.transform = `perspective(1600px) translateY(${ty}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`;
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('pointermove', move); document.removeEventListener('pointerleave', leave);
      m.style.transform = ''; m.style.visibility = ''; tg.style.visibility = '';
    };
  }, [morph, tilt, target, section, onDocking]);
}
