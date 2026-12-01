import {useEffect, type RefObject} from 'react';

/**
 * The hero phone's idle motion: a slow 3D sway plus a tilt toward the mouse (on devices with a mouse), smoothed
 * every animation frame. Nothing moves with reduced motion.
 */
export function usePhoneTilt(tilt: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = tilt.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const hover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    // Mouse position in -1..1 around the window centre, eased toward every frame.
    let mx = 0, my = 0, sx = 0, sy = 0;
    const move = (e: PointerEvent) => { mx = e.clientX / window.innerWidth * 2 - 1; my = e.clientY / window.innerHeight * 2 - 1; };
    const leave = () => { mx = 0; my = 0; };
    if (hover) { window.addEventListener('pointermove', move, {passive: true}); document.addEventListener('pointerleave', leave); }
    let raf = 0;
    const start = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const t = (now - start) / 1000;
      sx += (mx - sx) * 0.07; sy += (my - sy) * 0.07;
      const ry = Math.sin(t * 0.75) * 9 + sx * 18;
      const rx = 4 + Math.sin(t * 0.6) * 3 - sy * 12;
      const rz = Math.sin(t * 0.75) * 0.8;
      const ty = Math.sin(t * 0.9) * -8 - 6;
      el.style.transform = `perspective(1600px) translateY(${ty}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg)`;
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move); document.removeEventListener('pointerleave', leave);
      el.style.transform = '';
    };
  }, [tilt]);
}
