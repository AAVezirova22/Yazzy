import {useEffect, useRef, useState} from 'react';
import {Activity, BatteryFull, Bluetooth, CloudUpload, Fuel, Gauge, Home, LayoutGrid, Link2, Map as MapIcon, Route, Signal, Thermometer, TriangleAlert, Wifi} from 'lucide-react';
import type {Key} from './i18n';
import {DriveScene, useDrive} from './car';
import home from '../assets/screens/home.webp';
import trips from '../assets/screens/trips.webp';
import health from '../assets/screens/health.webp';
import more from '../assets/screens/more.webp';

// Real screenshots from the Android app (Toyota Yaris test car). Android's own status and navigation bars are
// cropped off; the plate is a sample and the VIN is hidden.
const SHOTS = {home, trips, health, more};

export type Tab = 'home' | 'trips' | 'health' | 'drive' | 'more';
export const TABS: {key: Tab; label: Key; icon: typeof Home}[] = [
  {key: 'home', label: 'tabHome', icon: Home},
  {key: 'trips', label: 'tabTrips', icon: MapIcon},
  {key: 'health', label: 'tabHealth', icon: Activity},
  {key: 'drive', label: 'tabDrive', icon: Gauge},
  {key: 'more', label: 'tabMore', icon: LayoutGrid},
];
type T = (k: Key) => string;

function StatusBar() {
  return <div className="ap-status"><span>9:41</span><span className="ap-island"/><span className="ap-status-icons"><Signal size={13}/><Wifi size={13}/><BatteryFull size={16}/></span></div>;
}

/** The app's tab bar, drawn for the simulated Drive screen (the screenshots carry their own). */
function TabBar({t, active}: {t: T; active: Tab}) {
  const index = TABS.findIndex(x => x.key === active);
  return <div className="ap-dock">
    <span className="ap-dock-pill" style={{transform: `translateX(${index * 100}%)`}}/>
    {TABS.map(({key, label, icon: Icon}) => <span key={key} className={key === active ? 'on' : ''}><Icon size={22} strokeWidth={key === active ? 2.4 : 1.8}/><span>{t(label)}</span></span>)}
  </div>;
}

/** The Drive tab, live: a simulated BMW 5 Series (G30) on a short drive, laid out like the app's Drive › Record. */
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
    <div className="ap-head"><div><span className="ap-over">BMW 520d · G30</span><h3>{t('tabDrive')}</h3></div></div>
    <div className="ap-tabs"><span className="on">{t('appRecord')}</span><span>{t('appAdapter')}</span></div>
    <div className="ap-live">
      <div className="ap-live-top"><span className="ap-rec"><i/>{t('appRecording')}</span><Bluetooth size={18}/></div>
      <div className="ap-live-main">
        <div className="ap-speed"><b>{Math.round(drive.speed)}</b><span>{t('appSpeed')}</span></div>
        <div className="ap-rpm-box"><b>{drive.rpm}</b><span>{t('appRpm')} · {t('appGear')} {drive.gear}</span></div>
      </div>
      <div className="ap-chips"><span><Link2 size={13}/>{t('appConnected')}</span><span><CloudUpload size={13}/>{t('appQueue')}</span></div>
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

/** One app screen inside a phone. `onSelect` makes the screen's tab bar switch tabs, as in the app. */
export function AppScreen({t, tab, onSelect, live, priority}: {t: T; tab: Tab; onSelect?: (tab: Tab) => void; live?: boolean; priority?: boolean}) {
  return <div className="ap">
    <StatusBar/>
    {tab === 'drive'
      ? <><div className="ap-scroll"><DriveScreen t={t} live={live}/></div><TabBar t={t} active={tab}/></>
      : <img className="ap-shot" src={SHOTS[tab]} alt={onSelect ? t('screenshotLabel').replace('{tab}', t(TABS.find(item => item.key === tab)!.label)) : ''}
        width={780} height={1567} draggable={false} decoding="async" loading={onSelect ? 'lazy' : 'eager'} fetchPriority={priority ? 'high' : undefined}/>}
    {onSelect && <div className="ap-tab-hits">{TABS.map(x => <button key={x.key} type="button" tabIndex={-1} aria-label={t(x.label)} onClick={() => onSelect(x.key)}/>)}</div>}
  </div>;
}
