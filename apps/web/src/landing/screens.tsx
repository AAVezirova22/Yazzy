import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Activity, BatteryFull, ChevronRight, CircleCheck, CloudSnow, FileText, Fuel, Gauge, Globe, Home, LayoutGrid, Map as MapIcon, MessageSquare, Route, Signal, Thermometer, TriangleAlert, User, Wifi, Wrench} from 'lucide-react';
import type {Key} from './i18n';
import {DriveScene, G30, useDrive} from './car';

export type Tab = 'home' | 'trips' | 'health' | 'drive' | 'more';
export const TABS: {key: Tab; label: Key; icon: typeof Home}[] = [
  {key: 'home', label: 'tabHome', icon: Home},
  {key: 'trips', label: 'tabTrips', icon: MapIcon},
  {key: 'health', label: 'tabHealth', icon: Activity},
  {key: 'drive', label: 'tabDrive', icon: Gauge},
  {key: 'more', label: 'tabMore', icon: LayoutGrid},
];
type T = (k: Key) => string;

function StatusBar({dark}: {dark?: boolean}) {
  return <div className={'ap-status' + (dark ? ' dark' : '')}><span>9:41</span><span className="ap-island"/><span className="ap-status-icons"><Signal size={13}/><Wifi size={13}/><BatteryFull size={16}/></span></div>;
}

export function TabBar({t, active, onSelect}: {t: T; active: Tab; onSelect?: (tab: Tab) => void}) {
  const index = TABS.findIndex(x => x.key === active);
  return <div className="ap-dock" role={onSelect ? 'tablist' : undefined}>
    <span className="ap-dock-pill" style={{transform: `translateX(${index * 100}%)`}}/>
    {TABS.map(({key, label, icon: Icon}) => {
      const on = key === active;
      const inner = <><Icon size={19} strokeWidth={on ? 2.4 : 1.8}/><span>{t(label)}</span></>;
      return onSelect
        ? <button key={key} type="button" role="tab" aria-selected={on} tabIndex={-1} className={on ? 'on' : ''} onClick={() => onSelect(key)}>{inner}</button>
        : <span key={key} className={on ? 'on' : ''}>{inner}</span>;
    })}
  </div>;
}

function Tile({icon, title, children}: {icon: ReactNode; title: string; children: ReactNode}) {
  return <div className="ap-tile"><div className="ap-tile-head">{icon}<span>{title}</span></div>{children}</div>;
}

function MiniRoute({events = true}: {events?: boolean}) {
  return <svg className="ap-route" viewBox="0 0 160 90" aria-hidden="true">
    <path d="M0 22 H160 M0 58 H160 M38 0 V90 M104 0 V90 M0 80 L70 0" stroke="#e1e6ee" strokeWidth="5" fill="none"/>
    <path d="M14 76 C30 70 34 52 52 48 S84 40 92 28 S124 16 146 12" stroke="#2f6bff" strokeWidth="3.5" fill="none" strokeLinecap="round"/>
    <circle cx="14" cy="76" r="4.5" fill="#fff" stroke="#2f6bff" strokeWidth="2.5"/>
    <circle cx="146" cy="12" r="4.5" fill="#2f6bff"/>
    {events && <><circle cx="88" cy="32" r="4" fill="#d92d20" stroke="#fff" strokeWidth="1.5"/><circle cx="52" cy="48" r="4" fill="#c77a0a" stroke="#fff" strokeWidth="1.5"/></>}
  </svg>;
}

export function HomeScreen({t}: {t: T}) {
  return <div className="ap-page ap-studio">
    <div className="ap-head"><div><span className="ap-over">BMW 520d · G30</span><h3>{t('appGreeting')}</h3></div><span className="ap-avatar">Y</span></div>
    <div className="ap-car"><G30/></div>
    <div className="ap-ok"><CircleCheck size={20}/><div><strong>{t('appAllClear')}</strong><span>{t('appAllClearSub')}</span></div><ChevronRight size={16}/></div>
    <div className="ap-grid">
      <Tile icon={<Route size={14}/>} title={t('appLastTrip')}><MiniRoute events={false}/><b className="ap-num">24.6 <small>km</small></b><span className="ap-sub">31 min · 07:52</span></Tile>
      <Tile icon={<Fuel size={14}/>} title={t('appFuel')}><b className="ap-num big">6.4</b><span className="ap-sub">L/100 · {t('appAverage')}</span><div className="ap-bars">{[5, 7, 6, 8, 5, 6, 4].map((h, i) => <i key={i} style={{height: h * 4}}/>)}</div></Tile>
      <Tile icon={<Wrench size={14}/>} title={t('appService')}><span className="ap-sub strong">{t('appOilDue')}</span><div className="ap-meter"><i style={{width: '78%'}}/></div></Tile>
      <Tile icon={<Activity size={14}/>} title={t('appThisWeek')}><b className="ap-num">182 <small>km</small></b><span className="ap-sub">7 {t('appTrips')}</span></Tile>
    </div>
    <div className="ap-row"><span>{t('appSmooth')}</span><b>92%</b></div>
  </div>;
}

export function TripsScreen({t}: {t: T}) {
  const trips: [Key, string, string, string, boolean][] = [
    ['appTripA', '24.6 km', '31 min', '07:52', false],
    ['appTripB', '8.1 km', '17 min', '18:10', true],
    ['appTripC', '214 km', '2 h 24 min', '09:05', true],
  ];
  return <div className="ap-page">
    <div className="ap-head"><h3>{t('appTripsTitle')}</h3></div>
    <div className="ap-seg"><span className="on">{t('appWeek')}</span><span>{t('appMonth')}</span><span>{t('appYear')}</span></div>
    <div className="ap-map"><MiniRoute/><div className="ap-map-card"><b>24.6 km</b><span>31 min · 6.1 L/100</span></div></div>
    <span className="ap-over pad">{t('appToday')}</span>
    {trips.map(([name, km, time, at, event], i) => <div className="ap-trip" key={name}>
      {i === 2 && <span className="ap-over">{t('appYesterday')}</span>}
      <div className="ap-trip-row"><span className="ap-trip-icon"><Route size={16}/></span><div><strong>{t(name)}</strong><span>{at} · {time}{event ? ` · 1 ${t('appHardBrake')}` : ''}</span></div><b>{km}</b></div>
    </div>)}
  </div>;
}

export function HealthScreen({t}: {t: T}) {
  return <div className="ap-page">
    <div className="ap-head"><h3>{t('appHealthTitle')}</h3></div>
    <div className="ap-health"><span className="ap-health-ring"><CircleCheck size={30}/></span><strong>{t('appAllClear')}</strong><span>{t('appEngineOk')}</span></div>
    <div className="ap-list">
      <div><TriangleAlert size={16}/><span>{t('appCheckEngine')}</span><b className="ok">{t('appOff')}</b></div>
      <div><BatteryFull size={16}/><span>{t('appBattery')}</span><b>12.6 V</b></div>
      <div><Activity size={16}/><span>{t('appFindings')}</span><b>{t('appNone')}</b></div>
      <div><CircleCheck size={16}/><span>{t('appReadiness')}</span><b>{t('appReady')}</b></div>
    </div>
    <span className="ap-over pad">{t('appDueNext')}</span>
    <div className="ap-list">
      <div><Wrench size={16}/><span>{t('appOilChange')}</span><b>2 400 km</b></div>
      <div><Wrench size={16}/><span>{t('appBrakeFluid')}</span><b>03.2027</b></div>
    </div>
  </div>;
}

export function DriveScreen({t, live = true}: {t: T; live?: boolean}) {
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = root.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting && !document.hidden));
    io.observe(el); return () => io.disconnect();
  }, []);
  const active = live && visible;
  const {drive, speedRef} = useDrive(active);
  const mm = Math.floor(drive.seconds / 60), ss = Math.floor(drive.seconds % 60);
  return <div className="ap-page ap-drive" ref={root}>
    <div className="ap-head"><div><span className="ap-over">BMW 520d · G30</span><h3>{t('tabDrive')}</h3></div><span className="ap-rec"><i/>{t('appRecording')}</span></div>
    <div className="ap-live">
      <div className="ap-speed"><b>{Math.round(drive.speed)}</b><span>{t('appSpeed')}</span></div>
      <div className="ap-live-side"><span>{t('appGear')} <b>{drive.gear}</b></span><span>{drive.rpm} <small>{t('appRpm')}</small></span></div>
      <div className="ap-rpm"><i style={{width: `${Math.min(100, drive.rpm / 45)}%`}}/></div>
    </div>
    <DriveScene speedRef={speedRef} active={active}/>
    <div className={'ap-event' + (drive.event ? ' show' : '')} role="status"><TriangleAlert size={14}/>{t('appEvent')}</div>
    <div className="ap-gauges">
      <div><Thermometer size={14}/><span>{t('appCoolant')}</span><b>{Math.round(drive.coolant)}°C</b></div>
      <div><Gauge size={14}/><span>{t('appLoad')}</span><b>{drive.load}%</b></div>
      <div><Fuel size={14}/><span>{t('appInstant')}</span><b>{drive.fuel == null ? '—' : drive.fuel.toFixed(1)} <small>L/100</small></b></div>
      <div><Route size={14}/><span>{t('appTripTime')}</span><b>{mm}:{String(ss).padStart(2, '0')} · {drive.km.toFixed(1)} km</b></div>
    </div>
  </div>;
}

export function MoreScreen({t}: {t: T}) {
  const rows: [typeof Home, Key, Key | null][] = [
    [MessageSquare, 'appAsk', 'appAskSub'], [FileText, 'appReport', 'appReportSub'], [FileText, 'appDocuments', 'appDocumentsSub'],
    [CloudSnow, 'appWeather', 'appWeatherSub'], [Globe, 'appLanguage', null], [User, 'appAccount', null],
  ];
  return <div className="ap-page">
    <div className="ap-head"><h3>{t('appMoreTitle')}</h3></div>
    <div className="ap-ask"><MessageSquare size={18}/><div><strong>{t('appAsk')}</strong><span>“{t('appAskSub')}”</span></div></div>
    <div className="ap-menu">{rows.slice(1).map(([Icon, title, sub]) => <div key={title}><span className="ap-menu-icon"><Icon size={16}/></span><div><strong>{t(title)}</strong>{sub && <span>{t(sub)}</span>}</div><ChevronRight size={15}/></div>)}</div>
  </div>;
}

/** One app screen inside a phone: status bar, page and tab bar. */
export function AppScreen({t, tab, onSelect, live}: {t: T; tab: Tab; onSelect?: (tab: Tab) => void; live?: boolean}) {
  const page = tab === 'home' ? <HomeScreen t={t}/> : tab === 'trips' ? <TripsScreen t={t}/> : tab === 'health' ? <HealthScreen t={t}/> : tab === 'drive' ? <DriveScreen t={t} live={live}/> : <MoreScreen t={t}/>;
  return <div className="ap"><StatusBar/><div className="ap-scroll">{page}</div><TabBar t={t} active={tab} onSelect={onSelect}/></div>;
}
