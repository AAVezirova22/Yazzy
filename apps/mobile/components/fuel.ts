import type {components} from '@yazzy/api-client';
import {locale,t} from './i18n';
import {money} from './service';

export type FuelPurchaseInput=components['schemas']['FuelInput'];
export type FuelPurchase=FuelPurchaseInput&{id:string};
export type TripFuelEstimate=components['schemas']['TripFuelEstimate'];
export type FuelCalibration=components['schemas']['FuelCalibration'];
export type TripView=components['schemas']['TripView'];
export type TripFuelLogInput=components['schemas']['TripFuelLogInput'];
export type FuelReport={fuelLitres:number|null;litresPer100Km:number|null;fuelCoverage:number;purchasedLitres:number;tripCount:number;includesEstimates?:boolean};
export type FuelPeriod='4w'|'12w'|'6m';
export type FuelWindow={from:number;to:number};

const fuelSources={
 VALIDATED_COUNTER:'Validated fuel counter',ECU_RATE:'Fuel rate reported by the car',MAF_ESTIMATE_PETROL:'Estimated from air flow',
 TRIP_LOG:'Measured fuel from your trip log',CALIBRATED_MAF:'Calibrated airflow estimate',
 SPEED_DENSITY_PETROL:'Estimated from intake pressure and RPM',
 CALIBRATED_SPEED_DENSITY:'Calibrated intake pressure and RPM estimate',
 TANK_TO_TANK_DISTANCE:'Trip distance × this car’s tank average',
 TRIP_LOG_DISTANCE:'Distance estimate based on this car’s fuel logs',
} as const;

const measured=new Set(['ECU_RATE','VALIDATED_COUNTER','TRIP_LOG']);

export function fuelSourceLabel(source?:string|null){
 return source&&source in fuelSources?t(fuelSources[source as keyof typeof fuelSources]):null;
}

export function tripFuelCost(estimate?:TripFuelEstimate|null){
 return estimate?.cost!=null&&estimate.price?`≈ ${money(estimate.cost,estimate.price.currency)}`:null;
}

export function tripFuelReadout(metrics?:{fuelLitres?:number|null;litresPer100Km?:number|null;fuelMethod?:string|null},
 estimate?:TripFuelEstimate|null){
 const source=estimate?.source??metrics?.fuelMethod;
 return {
  litres:estimate?.litres??metrics?.fuelLitres??null,
  rate:estimate?.litres!=null?estimate.litresPer100Km:metrics?.litresPer100Km??null,
  estimated:!!source&&source in fuelSources&&!measured.has(source),
  source,
 };
}

export function fuelPriceCaption(price:TripFuelEstimate['price']){
 if(!price)return null;
 const amount=price.perLitre.toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:4});
 const date=new Date(price.observedAt*1000).toLocaleString(locale(),{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});
 return t('Last purchase before departure · {price}/L · {date}',{price:`${amount} ${price.currency}`,date});
}

const seconds=(date:Date)=>date.getTime()/1000;
const shiftDays=(date:Date,days:number)=>new Date(date.getFullYear(),date.getMonth(),date.getDate()+days);

/** Each interval uses local calendar boundaries, including weeks containing a daylight-saving change. */
export function fuelWindows(period:FuelPeriod,today:Date):FuelWindow[]{
 const end=shiftDays(today,1);
 if(period==='6m'){
  const monthStart=(offset:number)=>new Date(today.getFullYear(),today.getMonth()+offset,1);
  return Array.from({length:6},(_,i)=>({from:seconds(monthStart(i-5)),to:seconds(i===5?end:monthStart(i-4))}));
 }
 const weeks=period==='4w'?4:12,count=period==='4w'?4:6,days=weeks*7/count;
 return Array.from({length:count},(_,i)=>({
  from:seconds(shiftDays(end,(i-count)*days)),to:seconds(shiftDays(end,(i+1-count)*days)),
 }));
}

export function fuelReportPath(vehiclePath:string,{from,to}:FuelWindow){
 return `${vehiclePath}/fuel-report?from=${from}&to=${to}`;
}

/** Decimal-pad inputs can use a dot or a comma. Reject mixed separators and partial parses. */
export function purchaseNumber(text:string){
 const value=text.trim().replace(/\s/g,'').replace(',','.');
 if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value))return null;
 const number=Number(value);
 return Number.isFinite(number)?number:null;
}

export function purchaseKey(){
 return `fuel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
