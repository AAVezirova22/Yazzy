import {useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type RefObject} from 'react';
import {Activity, Check, ChevronDown, CircleCheck, FlaskConical, Fuel, Route, X} from 'lucide-react';
import {copy, initialLang, saveLang, type Key, type Lang} from './landing/i18n';
import {AppScreen, TABS, type Tab} from './landing/screens';
import Finder from './landing/Finder';
import {usePhoneMotion} from './landing/morph';
import './landing/landing.css';

type Props = {
  config?: {demoEnabled:boolean; passwordRequired:boolean; oidcEnabled:boolean};
  busy:boolean; error:string;
  signIn:(email:string,password:string)=>Promise<void>;
  openFleet:(password:string)=>Promise<void>;
};

const SECTIONS: {id: string; label: Key}[] = [{id: 'top', label: 'secTop'}, {id: 'tour', label: 'secTour'}, {id: 'finder', label: 'secFinder'}];
const HERO_ORDER: Tab[] = ['home', 'drive', 'trips', 'health'];
const HERO_STEP_MS = 3400;

/** An iPhone frame; the app inside is laid out at 390 × 844 and scaled by `scale`. */
function Phone({scale, children, className = ''}: {scale: number; children: ReactNode; className?: string}) {
  return <div className={'iphone ' + className} style={{'--s': scale} as CSSProperties}>
    <span className="iphone-btn action"/><span className="iphone-btn up"/><span className="iphone-btn down"/><span className="iphone-btn power"/>
    <div className="iphone-screen">{children}<span className="iphone-glare"/></div>
  </div>;
}

/** Phone scale for the window: `narrow` on phones, else `wide`. With `reserve` (px of other content in the same
 * screenful), wide screens shrink it so the whole phone fits under that content. */
function usePhoneScale(wide: number, narrow: number, reserve = 0) {
  const pick = () => {
    if (window.innerWidth < 720) return narrow;
    return reserve ? Math.max(0.42, Math.min(wide, (window.innerHeight - reserve) / 866)) : wide;
  };
  const [scale, setScale] = useState(pick);
  useEffect(() => { const on = () => setScale(pick()); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  return scale;
}

/** The hero phone: big, floating in 3D, following the mouse and stepping through the app's screens. Once the page
 * scrolls it shows the tour's screen, since it is about to land on the tour's phone (see usePhoneMotion). */
function HeroPhone({t, docking, tourTab, morph, tilt}: {t: (k: Key) => string; docking: boolean; tourTab: Tab; morph: RefObject<HTMLDivElement | null>; tilt: RefObject<HTMLDivElement | null>}) {
  // As large as fits: the wordmark and header take about 330 px above it, and the whole phone stays on the first screen.
  const scale = usePhoneScale(0.92, 0.72, 330);
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (docking) return;
    const id = window.setInterval(() => { if (!document.hidden) setStep(s => s + 1); }, HERO_STEP_MS);
    return () => window.clearInterval(id);
  }, [docking]);
  const target = docking ? tourTab : HERO_ORDER[step % HERO_ORDER.length];
  // The screen shown and the one it replaced, so each change slides in like a push in the app.
  const [view, setView] = useState<{cur: Tab; prev: Tab | null; n: number}>({cur: target, prev: null, n: 0});
  useEffect(() => { setView(v => v.cur === target ? v : {cur: target, prev: v.cur, n: v.n + 1}); }, [target]);
  return <div className="hero-stage" aria-hidden="true">
    <div className="hero-morph" ref={morph}>
      <div className="hero-tilt" ref={tilt}>
        <div className="hero-float">
          <Phone scale={scale} className="hero-phone">
            {view.prev && <div key={'out' + view.n} className="hero-screen out"><AppScreen t={t} tab={view.prev} live={false}/></div>}
            <div key={'in' + view.n} className={'hero-screen in' + (view.n === 0 ? ' first' : '')}><AppScreen t={t} tab={view.cur}/></div>
          </Phone>
          <div className="hero-chip c1"><CircleCheck size={16}/>{t('appAllClear')}</div>
          <div className="hero-chip c2"><Route size={16}/>7.87 km · 16 min</div>
          <div className="hero-chip c3"><Fuel size={16}/>5.8 L/100</div>
        </div>
      </div>
      <div className="hero-shadow"/>
    </div>
  </div>;
}

function LangSwitch({lang, setLang, label}: {lang: Lang; setLang: (l: Lang) => void; label: string}) {
  return <div className="lp-lang" role="radiogroup" aria-label={label}>
    {(['bg', 'en'] as Lang[]).map(l => <button key={l} type="button" role="radio" aria-checked={lang === l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)} lang={l}>{l.toUpperCase()}</button>)}
  </div>;
}

function DotNav({t, active}: {t: (k: Key) => string; active: string}) {
  return <nav className="lp-dots" aria-label={t('sections')}>
    {SECTIONS.map((s, i) => <span key={s.id} className="lp-dot-wrap">
      {i > 0 && <i className="lp-dot-line" aria-hidden="true"/>}
      <a href={'#' + s.id} className={'lp-dot' + (active === s.id ? ' on' : '')} aria-current={active === s.id ? 'true' : undefined}
        onClick={e => { e.preventDefault(); document.getElementById(s.id)?.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'}); }}>
        <span className="lp-dot-label">{t(s.label)}</span>
      </a>
    </span>)}
  </nav>;
}

function Tour({t, tab, setTab, slot, section}: {t: (k: Key) => string; tab: Tab; setTab: (tab: Tab) => void; slot: RefObject<HTMLDivElement | null>; section: RefObject<HTMLElement | null>}) {
  // The fixed header (88), the tab blocks (74 + 18 gap) and a bottom margin (32) share the screen with the phone.
  const scale = usePhoneScale(0.78, 0.66, 88 + 92 + 32);
  const k = (suffix: string) => (tab + suffix) as Key;
  return <section className="lp-tour" id="tour" aria-labelledby="tour-title" ref={section}>
    <div className="lp-tour-device">
      <div className="lp-blocks" role="tablist" aria-label={t('tourOverline')}>
        {TABS.map(({key, label, icon: Icon}) => <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>
          <Icon size={20}/><span>{t(label)}</span>
        </button>)}
      </div>
      <div className="tour-slot" ref={slot}><Phone scale={scale} className="tour-phone"><div className="tour-screen" key={tab}><AppScreen t={t} tab={tab} onSelect={setTab}/></div></Phone></div>
    </div>
    <div className="lp-tour-copy">
      <span className="lp-over">{t('tourOverline')}</span>
      <h2 id="tour-title">{t('tourTitle')}</h2>
      <div className="lp-tour-detail" key={tab} role="tabpanel">
        <h3>{t(k('Title'))}</h3>
        <p>{t(k('Text'))}</p>
        <ul>{['P1', 'P2', 'P3'].map(p => <li key={p}><Check size={16}/>{t(k(p))}</li>)}</ul>
      </div>
    </div>
  </section>;
}

export default function Landing({config,busy,error,signIn,openFleet}:Props){
  const [lang, setLangState] = useState<Lang>(initialLang);
  const t = useCallback((key: Key) => copy[lang][key], [lang]);
  const setLang = (l: Lang) => { setLangState(l); saveLang(l); };
  useEffect(() => { document.documentElement.lang = lang; return () => { document.documentElement.lang = 'en'; }; }, [lang]);

  // The hero phone morphs into the tour's phone as the page scrolls.
  const [tourTab, setTourTab] = useState<Tab>('home');
  const [docking, setDocking] = useState(false);
  const morph = useRef<HTMLDivElement>(null), tilt = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null), tourSection = useRef<HTMLElement>(null);
  usePhoneMotion({morph, tilt, target: slot, section: tourSection}, setDocking);

  const [active, setActive] = useState('top');
  useEffect(() => {
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) setActive(e.target.id);
    }, {rootMargin: '-45% 0px -45% 0px'});
    SECTIONS.forEach(s => { const el = document.getElementById(s.id); if (el) io.observe(el); });
    return () => io.disconnect();
  }, []);

  const [dialog,setDialog]=useState<'garage'|'demo'|null>(null);
  function openDemo(){
    if(config?.passwordRequired)setDialog('demo');
    else void openFleet('');
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const password=String(fields.get('password'));
    if(dialog==='garage')void signIn(String(fields.get('email')),password);
    else void openFleet(password);
  }
  return <main className="lp">
    <header className="lp-top">
      <LangSwitch lang={lang} setLang={setLang} label={t('languageLabel')}/>
      <div className="lp-top-actions">
        {config?.demoEnabled&&<button className="lp-ghost" disabled={busy} onClick={openDemo} aria-label={t('demo')} title={t('demo')}><FlaskConical size={15}/><span>{t('demo')}</span></button>}
        <button className="lp-solid" onClick={()=>setDialog('garage')}>{t('myGarage')}</button>
      </div>
    </header>
    <DotNav t={t} active={active}/>

    <section className="lp-hero" id="top" aria-labelledby="hero-title">
      <h1 id="hero-title" className="lp-word" aria-label="Yazzy">{'YAZZY'.split('').map((c, i) => <span key={i} style={{'--i': i} as CSSProperties} aria-hidden="true">{c}</span>)}</h1>
      <p className="lp-hero-line">{t('heroLine')}</p>
      {error&&!dialog&&<p className="lp-error" role="alert">{error}</p>}
      <HeroPhone t={t} docking={docking} tourTab={tourTab} morph={morph} tilt={tilt}/>
      <a className="lp-scroll" href="#tour" onClick={e=>{e.preventDefault();document.getElementById('tour')?.scrollIntoView({behavior:'smooth'});}}><ChevronDown size={16}/>{t('scroll')}</a>
    </section>

    <Tour t={t} tab={tourTab} setTab={setTourTab} slot={slot} section={tourSection}/>

    <section className="lp-finder" id="finder" aria-labelledby="finder-title">
      <div className="lp-finder-head">
        <span className="lp-over">{t('finderOverline')}</span>
        <h2 id="finder-title">{t('finderTitle')}</h2>
        <p>{t('finderText')}</p>
      </div>
      <Finder t={t} lang={lang}/>
    </section>

    <footer className="lp-foot"><span className="lp-foot-word"><Activity size={18}/>YAZZY</span><p>{t('footerNote')}</p><a href="#top">{t('backToTop')}</a></footer>

    {dialog&&<dialog className="lp-dialog" ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={()=>setDialog(null)} onClick={e=>{if(e.target===e.currentTarget)setDialog(null);}} aria-labelledby="entry-title">
      <div className="lp-dialog-body">
        <button type="button" className="lp-dialog-close" aria-label={t('close')} onClick={()=>setDialog(null)}><X size={18}/></button>
        <span className="lp-over">{t(dialog==='garage'?'signInOverline':'demoOverline')}</span>
        <h2 id="entry-title">{t(dialog==='garage'?'signInTitle':'demoTitle')}</h2>
        <p>{t(dialog==='garage'?'signInText':'demoText')}</p>
        <form onSubmit={submit}>
          {dialog==='garage'&&<label>{t('email')}<input autoFocus name="email" type="email" autoComplete="username" required/></label>}
          <label>{t(dialog==='garage'?'password':'accessPassword')}<input autoFocus={dialog!=='garage'} name="password" type="password" autoComplete="current-password" required/></label>
          {error&&<p className="lp-dialog-error" role="alert">{error}</p>}
          <button disabled={busy} className="lp-dialog-go">{busy?t('opening'):t(dialog==='garage'?'signIn':'openFleet')}</button>
        </form>
        {dialog==='garage'&&config?.oidcEnabled&&<a className="lp-dialog-alt" href="/api/v1/auth/login">{t('orgSignIn')}</a>}
      </div>
    </dialog>}
  </main>;
}
