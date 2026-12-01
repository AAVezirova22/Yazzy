import {useEffect, useId, useRef, useState, type RefObject} from 'react';

/**
 * A BMW 5 Series (G30) saloon in profile, drawn by hand: long bonnet, set-back cabin, short boot and the
 * kink at the rear side window. No badges or logos. Facing right.
 */
export function G30({wheelRefs}: {wheelRefs?: RefObject<(SVGGElement | null)[]>}) {
  // Several cars can be on the page at once (some hidden); each needs its own gradient ids.
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const wheel = (cx: number, i: number) => <g transform={`translate(${cx} 106)`}>
    <circle r="34" fill="#141518"/>
    <circle r="31" fill="none" stroke="#26282c" strokeWidth="2"/>
    <g ref={el => { if (wheelRefs?.current) wheelRefs.current[i] = el; }}>
      <circle r="22" fill={`url(#${id}-rim)`}/>
      {[0, 72, 144, 216, 288].map(a => <g key={a} transform={`rotate(${a})`}>
        <path d="M-2.4 -6 L-3.6 -21 L-0.6 -21 Z M2.4 -6 L3.6 -21 L0.6 -21 Z" fill="#5d6168"/>
      </g>)}
      <circle r="5.5" fill="#3a3d42"/>
      <circle r="2" fill="#9aa0a8"/>
    </g>
  </g>;
  return <svg className="g30" viewBox="0 0 500 150" role="img" aria-label="BMW 5 Series G30">
    <defs>
      <linearGradient id={`${id}-paint`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#5b6b82"/>
        <stop offset="0.45" stopColor="#34404f"/>
        <stop offset="1" stopColor="#1c232d"/>
      </linearGradient>
      <linearGradient id={`${id}-glass`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#273140"/>
        <stop offset="1" stopColor="#0d1117"/>
      </linearGradient>
      <radialGradient id={`${id}-rim`} cx="0.4" cy="0.35" r="0.8">
        <stop offset="0" stopColor="#e3e6ea"/>
        <stop offset="1" stopColor="#8d939b"/>
      </radialGradient>
    </defs>
    <ellipse cx="252" cy="141" rx="236" ry="6" fill="rgba(0,0,0,.28)"/>
    <path fill={`url(#${id}-paint)`} d="M16 112 L13 86 Q13 71 27 67 L106 60 Q138 41 184 35 L262 33 Q302 36 338 63 L440 73 Q480 79 490 92 L494 108 Q494 117 486 118 L446 118 A40 40 0 0 0 366 118 L145 118 A40 40 0 0 0 65 118 L24 118 Q16 118 16 112 Z"/>
    <path fill={`url(#${id}-glass)`} d="M118 60 Q146 44 186 40 L224 39 L224 62 Z"/>
    <path fill={`url(#${id}-glass)`} d="M231 39 L262 39 Q292 42 320 64 L231 63 Z"/>
    <path d="M118 60 Q124 56 128 61" fill="none" stroke="rgba(255,255,255,.25)" strokeWidth="1"/>
    <path d="M28 82 Q240 78 476 88" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="1.2"/>
    <path d="M60 100 Q250 102 450 102" fill="none" stroke="rgba(0,0,0,.25)" strokeWidth="1"/>
    <path d="M226 64 L228 112" stroke="rgba(0,0,0,.35)" strokeWidth="1"/>
    <path d="M330 66 L334 112" stroke="rgba(0,0,0,.25)" strokeWidth="1"/>
    <rect x="250" y="70" width="14" height="2.4" rx="1.2" fill="rgba(255,255,255,.35)"/>
    <rect x="350" y="72" width="14" height="2.4" rx="1.2" fill="rgba(255,255,255,.35)"/>
    <path d="M470 82 L489 88 L489 93 L466 89 Z" fill="#dfe8f5"/>
    <path d="M14 72 L42 69 L41 76 L14 79 Z" fill="#b3202a"/>
    {wheel(105, 0)}
    {wheel(406, 1)}
  </svg>;
}

const LOOP = 26; // seconds
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;

/** Target speed over the 26 s drive: pull away, cruise, motorway, hard stop for traffic, idle. */
function speedAt(t: number) {
  const s = t % LOOP;
  if (s < 6) return lerp(0, 68, ease(s / 6));
  if (s < 12) return 68 + Math.sin(s * 1.7) * 1.6;
  if (s < 16) return lerp(68, 112, ease((s - 12) / 4));
  if (s < 19) return 112 + Math.sin(s * 2.3) * 1.2;
  if (s < 21) return lerp(112, 38, (s - 19) / 2);
  if (s < 24) return lerp(38, 0, ease((s - 21) / 3));
  return 0;
}
const GEARS = [0, 14, 27, 41, 57, 75, 96, 125, 999];

export type Drive = {speed: number; rpm: number; gear: string; coolant: number; load: number; fuel: number | null; km: number; seconds: number; event: boolean};

/** A simulated drive for the Drive screen; `speedRef` feeds the scene's 60 fps wheels and road. */
export function useDrive(active: boolean) {
  const speedRef = useRef(0);
  const [drive, setDrive] = useState<Drive>({speed: 0, rpm: 750, gear: 'P', coolant: 64, load: 18, fuel: null, km: 3.2, seconds: 412, event: false});
  useEffect(() => {
    if (!active) return;
    let t = 0, km = 3.2, seconds = 412, coolant = 64, last = performance.now();
    const id = window.setInterval(() => {
      const now = performance.now(), dt = Math.min(.3, (now - last) / 1000); last = now;
      const before = speedAt(t); t += dt; const speed = Math.max(0, speedAt(t));
      const dv = (speed - before) / dt;
      speedRef.current = speed;
      km += speed / 3600 * dt; seconds += dt; coolant = Math.min(90, coolant + dt * .9);
      const g = GEARS.findIndex((lim, i) => speed >= lim && speed < GEARS[i + 1]);
      const span = GEARS[g + 1] - GEARS[g];
      const rpm = speed < 1 ? 750 + Math.sin(t * 9) * 12 : 1150 + ((speed - GEARS[g]) / Math.min(span, 40)) * 1050 + (dv > 1 ? 380 : dv < -3 ? -250 : 0);
      const braking = dv < -12;
      setDrive({
        speed, rpm: Math.round(Math.min(rpm, 3600)), gear: speed < 1 ? 'D' : String(g + 1), coolant,
        load: Math.round(braking ? 0 : dv > 1 ? 58 + dv * 1.4 : speed < 1 ? 17 : 24 + Math.sin(t) * 3),
        fuel: speed < 3 ? null : braking ? 0 : dv > 1 ? 11.5 + dv * .3 : 5.4 + Math.sin(t * .7) * .5,
        km, seconds, event: (t % LOOP) > 19.2 && (t % LOOP) < 22.5,
      });
    }, 100);
    return () => { window.clearInterval(id); };
  }, [active]);
  return {drive, speedRef};
}

/** The road scene: the car with spinning wheels over moving lane marks, driven by `speedRef`. */
export function DriveScene({speedRef, active}: {speedRef: RefObject<number>; active: boolean}) {
  const wheels = useRef<(SVGGElement | null)[]>([]);
  const road = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, angle = 0, offset = 0, last = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(.05, (now - last) / 1000); last = now;
      const v = speedRef.current || 0;
      if (!reduce) {
        angle = (angle + v * 9 * dt) % 360; offset = (offset + v * 7 * dt) % 120;
        wheels.current.forEach(w => w?.setAttribute('transform', `rotate(${angle})`));
        road.current?.style.setProperty('--road', `${-offset}px`);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [active, speedRef]);
  return <div className="ap-scene">
    <div className="ap-road" ref={road}><i/></div>
    <G30 wheelRefs={wheels}/>
  </div>;
}
