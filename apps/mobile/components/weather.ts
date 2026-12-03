import * as SecureStore from 'expo-secure-store';
import {t} from './i18n';

/**
 * Weather alerts for the car (GitHub issue #88): tomorrow's forecast where the car is, from Open-Meteo (free, no
 * key), turned into alerts by fixed rules. Only a rounded position (about 10 km, the town) is sent. Each alert may
 * carry the car's own last 12 V battery reading as context, never as a prediction that something will fail.
 */
export type Place={latitude:number;longitude:number};
export type CarContext={place:Place|null;carName?:string|null;batteryV?:number|null;batteryAt?:number|null;electric?:boolean};
export type Alert={id:string;day:string;kind:'freeze'|'snow'|'heat'|'storm';title:string;body:string};
type Day={date:string;min:number;max:number;snow:number;code:number;gusts:number};

const KEY='yazzy-weather';
/** lang: the language the pending notification was written in. */
type Saved={enabled:boolean;context:CarContext|null;notified:string[];dismissed:string[];alerts:Alert[];checkedAt:number;lang?:string};
const blank:Saved={enabled:true,context:null,notified:[],dismissed:[],alerts:[],checkedAt:0};

export async function loadWeather():Promise<Saved>{
 try{return {...blank,...JSON.parse(await SecureStore.getItemAsync(KEY)||'{}')};}catch{return {...blank};}
}
export async function saveWeather(patch:Partial<Saved>){
 const next={...await loadWeather(),...patch};
 // Keep the remembered ids short: only the last few weeks of alerts matter.
 next.notified=next.notified.slice(-40);next.dismissed=next.dismissed.slice(-40);
 await SecureStore.setItemAsync(KEY,JSON.stringify(next)).catch(()=>{});
 return next;
}

const round=(x:number)=>Math.round(x*10)/10;

export async function forecast(place:Place):Promise<Day[]>{
 const q=`latitude=${round(place.latitude)}&longitude=${round(place.longitude)}&daily=temperature_2m_min,temperature_2m_max,snowfall_sum,weather_code,wind_gusts_10m_max&timezone=auto&forecast_days=3`;
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),20000);
 try{
  const r=await fetch(`https://api.open-meteo.com/v1/forecast?${q}`,{signal:abort.signal});
  if(!r.ok)throw new Error(`Open-Meteo HTTP ${r.status}`);
  const d=(await r.json()).daily;
  return d.time.map((date:string,i:number)=>({date,min:d.temperature_2m_min[i],max:d.temperature_2m_max[i],snow:d.snowfall_sum[i]||0,code:d.weather_code[i]||0,gusts:d.wind_gusts_10m_max?.[i]||0}));
 }finally{clearTimeout(timer);}
}

const deg=(n:number)=>`${Math.round(n)}°C`;

/** Fixed rules for tomorrow (and today, for the in-app warning). The battery line is context only. */
export function alertsFor(days:Day[],ctx:CarContext,today=new Date()):Alert[]{
 const iso=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
 const tomorrow=new Date(today.getFullYear(),today.getMonth(),today.getDate()+1),wanted=[iso(today),iso(tomorrow)];
 const weak=ctx.batteryV!=null&&ctx.batteryV<12.4&&ctx.batteryAt&&Date.now()/1000-ctx.batteryAt<14*86400;
 // An electric car has no engine to crank; the cold costs it range, and a weak 12 V battery can still stop it starting.
 const battery=ctx.electric
  ?' '+t("Cold lowers an electric car's range; expect less than usual.")+(weak?' '+t('Its 12 V battery last read {v} V; a weak one can stop the car from starting.',{v:ctx.batteryV!.toFixed(1)}):'')
  :weak?' '+t('Your battery last read {v} V with the engine off; a cold start can be harder on it.',{v:ctx.batteryV!.toFixed(1)}):'';
 const out:Alert[]=[];
 for(const day of days.filter(d=>wanted.includes(d.date))){
  const when=day.date===wanted[0]?t('Today'):t('Tomorrow');
  if(day.snow>=1)out.push({id:`snow-${day.date}`,day:day.date,kind:'snow',title:t('{when}: snow',{when}),
   body:t('Up to {cm} cm of snow and {min} at night. Leave time to clear the car and drive gently.',{cm:Math.round(day.snow),min:deg(day.min)})+battery});
  else if(day.min<=0)out.push({id:`freeze-${day.date}`,day:day.date,kind:'freeze',title:t('{when}: freezing, down to {min}',{when,min:deg(day.min)}),
   body:t('Expect ice on the windscreen and roads. Leave a few minutes to defrost.')+battery});
  if(day.code>=95)out.push({id:`storm-${day.date}`,day:day.date,kind:'storm',title:t('{when}: thunderstorms',{when}),
   body:t('Gusts up to {g} km/h. Avoid parking under trees.',{g:Math.round(day.gusts)})});
  if(day.max>=35)out.push({id:`heat-${day.date}`,day:day.date,kind:'heat',title:t('{when}: heat, up to {max}',{when,max:deg(day.max)}),
   body:t('Park in the shade if you can and keep an eye on the coolant temperature.')});
 }
 return out;
}
