import type {components} from '@yazzy/api-client';

export type FuelPurchaseInput=components['schemas']['FuelInput'];
export type FuelPurchase=FuelPurchaseInput&{id:string};
export type FuelReport={fuelLitres:number|null;litresPer100Km:number|null;fuelCoverage:number;purchasedLitres:number;tripCount:number};
export type FuelPeriod='4w'|'12w'|'6m';
export type FuelWindow={from:number;to:number};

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

export function purchaseTime(date:Date,now:Date){
 const today=date.toDateString()===now.toDateString();
 return Math.floor(seconds(today?now:new Date(date.getFullYear(),date.getMonth(),date.getDate(),12)));
}

export function purchaseKey(){
 return `fuel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
