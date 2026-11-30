import {useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Activity, TriangleAlert} from 'lucide-react';
import {api,date,fmt,post} from './api';

const faults:Record<string,string>={P0301:'Cylinder 1 misfire',P0217:'Engine over-temperature',P0562:'Low system voltage'};
type Profile={mil?:boolean;stored?:string[];pending?:string[];permanent?:string[];vin?:string;readAt?:number;signals?:Record<string,number>;parked?:{latitude:number;longitude:number;at:number};vinModel?:{picture?:string}};
export type CarRecord={id:string;name:string;origin:string;profile?:Profile;documents?:Record<string,unknown>;category?:string;powertrain?:string;fuelType?:string;odometerKm?:number;serviceDueKm?:number;serviceDueAt?:number};
const labels:Record<string,string>={gtpUntil:'Technical inspection valid until',insuranceUntil:'Insurance valid until',apiFines:'Toll fines',katFines:'Traffic fines',mil:'Check engine light',stored:'Stored codes',permanent:'Permanent codes',pending:'Pending codes',dtcCount:'Fault code count',odometerKm:'Odometer (km)',batteryVoltage:'Battery voltage (V)',vin:'VIN',readAt:'Report read',signalsAt:'Readings observed',vinModel:'Vehicle identification',signals:'Sensor readings',ecus:'Control units',COOLANT_TEMP:'Coolant temperature (°C)',VEHICLE_SPEED:'Vehicle speed (km/h)',ENGINE_RPM:'Engine speed (rpm)',MODULE_VOLTAGE:'Module voltage (V)',FUEL_LEVEL:'Fuel level (%)'};
function label(key:string){return labels[key]||key.replace(/([a-z])([A-Z])/g,'$1 $2').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());}
function Fields({data}:{data:Record<string,unknown>}){
  return <dl className="data-fields">{Object.entries(data).map(([key,value])=><div key={key}><dt>{label(key)}</dt><dd>{value==null?'—':typeof value==='boolean'?value?'Yes':'No':typeof value==='object'?
    Array.isArray(value)&&value.every(item=>typeof item!=='object')?value.join(', ')||'None':
    <details><summary>View {label(key).toLowerCase()}</summary><Fields data={value as Record<string,unknown>}/></details>:
    typeof value==='number'&&(/At$/.test(key)||key==='at')?date(value):String(value)}</dd></div>)}</dl>;
}
export function GarageReport({car}:{car:CarRecord}){
  const profile=car.profile;
  return <section className="panel padded"><div className="overline">Vehicle record</div><h2>Car report</h2>
    <Fields data={{VIN:profile?.vin,odometerKm:car.odometerKm,powertrain:car.powertrain,fuelType:car.fuelType,category:car.category,serviceDueKm:car.serviceDueKm,serviceDueAt:car.serviceDueAt}}/>
    <details><summary>OBD-II report and sensor readings</summary>{profile?<Fields data={{...profile}}/>:<p>Record a drive on your phone to sync the first report.</p>}</details>
    <details><summary>Vehicle documents</summary>{car.documents&&Object.keys(car.documents).length?<Fields data={car.documents}/>:<p>No documents saved for this vehicle.</p>}</details>
    {profile?.parked&&<p>Last parked at {fmt(profile.parked.latitude,5)}, {fmt(profile.parked.longitude,5)} · {date(profile.parked.at)}</p>}
  </section>;
}
export function Diagnostics({car}:{car:CarRecord}){
  const q=useQuery({queryKey:['diagnostics',car.id],queryFn:()=>api<{code:string;observedAt:number}[]>('/vehicles/'+car.id+'/diagnostics'),refetchInterval:5000});
  const profile=car.profile;
  return <section className="panel padded"><div className="overline"><Activity size={16}/> Diagnostics</div>
    <h2>{profile?.mil==null?'Check engine status unavailable':profile.mil?'Check engine light on':'Check engine light off'}</h2>
    {profile&&<Fields data={{stored:profile.stored,pending:profile.pending,permanent:profile.permanent,readAt:profile.readAt}}/>}
    <h3>Code history</h3>{q.isError?<p role="alert">Diagnostic history could not be loaded.</p>:q.isPending?<p>Loading codes…</p>:q.data?.length?q.data.map(row=><p className="code-row" key={row.code}><strong>{row.code} {faults[row.code]}</strong><span>Last observed {date(row.observedAt)}</span></p>):<p>No diagnostic codes recorded.</p>}
  </section>;
}
export function Emulator({car,runId,busy,act}:{car:CarRecord;runId:string;busy:boolean;act:(fn:()=>Promise<unknown>,message:string)=>Promise<unknown>}){
  const [code,setCode]=useState('P0301');
  const active=!!car.profile?.stored?.includes(code);
  function toggle(){
    const eventId=crypto.randomUUID();
    void act(()=>post('/simulation/runs/'+runId+'/vehicles/'+car.id+'/fault',{eventId,code,active:!active}),
      active?'Simulated fault cleared. The observed code stays in history.':'Fault recorded in Health & alerts.');
  }
  return <section className="panel padded"><div className="overline"><TriangleAlert size={16}/> Vehicle emulator</div>
    <h2>Fault controls · {car.name}</h2><p>Change a simulated sensor condition and inspect its diagnostic record.</p>
    <div className="button-row"><select aria-label="Simulated fault" value={code} onChange={e=>setCode(e.target.value)}>{Object.entries(faults).map(([id,title])=><option key={id} value={id}>{id} · {title}</option>)}</select>
    <button className="primary" onClick={toggle} disabled={busy}>{active?'Clear fault':'Activate fault'}</button>
    <button className="secondary" disabled={busy} onClick={()=>act(()=>post('/simulation/runs/'+runId+'/vehicles/'+car.id+'/drives/'+crypto.randomUUID()),'Drive uploaded. The worker is building its trip record.')}>Simulate a drive</button></div></section>;
}
export function BusinessReport(){
  const q=useQuery({queryKey:['business-dashboard'],queryFn:()=>api('/business/dashboard'),refetchInterval:10000});
  if(!q.data?.cars?.length)return null;
  return <section className="panel padded"><h2>Business vehicles</h2>{q.data.cars.map((c:any)=><details key={c.id}><summary>{c.name} · {fmt(c.km30)} km in 30 days</summary><Fields data={{live:c.live,speedKmh:c.speedKmh,position:c.position,lastTrip:c.lastTrip,km7:c.km7,trips30:c.trips30}}/></details>)}</section>;
}
export function SparkChart({points,unit}:{points:{observedAt:number;value:number}[];unit:string}){
 const values=points.filter(p=>typeof p.value==='number');if(!values.length)return <p>No readings for this signal in the selected interval.</p>;
 const min=Math.min(...values.map(p=>p.value)),max=Math.max(...values.map(p=>p.value)),t0=values[0].observedAt,t1=values.at(-1)!.observedAt;
 const path=values.map((p,i)=>`${i?'L':'M'}${45+(p.observedAt-t0)/Math.max(1,t1-t0)*590},${170-(p.value-min)/Math.max(1,max-min)*130}`).join(' ');
 return <svg className="chart" viewBox="0 0 670 210" role="img" aria-label={`Observed ${unit} from ${date(t0)} to ${date(t1)}`}><line x1="45" y1="170" x2="640" y2="170" stroke="#e6e8e3"/><line x1="45" y1="40" x2="640" y2="40" stroke="#e6e8e3"/><text x="5" y="45">{fmt(max)}</text><text x="5" y="173">{fmt(min)}</text><path d={path} fill="none" stroke="#2f6bff" strokeWidth="2.5" strokeLinejoin="round"/><text x="45" y="200">{date(t0)}</text><text x="465" y="200">{date(t1)}</text></svg>
}

export function TripReport({trip,vehicleId}:{trip:{startAt:number;endAt?:number;metrics:Record<string,any>};vehicleId:string}){
  const m=trip.metrics;
  const [expanded,setExpanded]=useState(false);
  const [signal,setSignal]=useState('VEHICLE_SPEED');
  const from=trip.startAt-1,to=(trip.endAt??trip.startAt)+1;
  const readings=useQuery({
    queryKey:['trip-signal',vehicleId,from,to,signal],
    queryFn:()=>api('/vehicles/'+vehicleId+'/telemetry?signal='+signal+'&from='+from+'&to='+to+'&resolution=200'),
    enabled:expanded
  });
  const points=(m.route||[]).filter((p:any)=>Number.isFinite(p.latitude)&&Number.isFinite(p.longitude));
  const lat=points.map((p:any)=>p.latitude),lon=points.map((p:any)=>p.longitude);
  const west=Math.min(...lon),north=Math.max(...lat),spanX=Math.max(...lon)-west,spanY=north-Math.min(...lat);
  const scale=Math.min(290/(spanX||.000001),135/(spanY||.000001));
  const {route,drivingEvents,...metrics}=m;
  return <div className="trip-report">{points.length>1&&<svg viewBox="0 0 320 165" role="img" aria-label="Recorded trip route"><polyline fill="none" stroke="#2f6bff" strokeWidth="3" points={points.map((p:any)=>[160+(p.longitude-west-spanX/2)*scale,82+(north-p.latitude-spanY/2)*scale].join(',')).join(' ')}/></svg>}
    <details onToggle={e=>setExpanded(e.currentTarget.open)}><summary>Trip readings and driving events</summary>
    {expanded&&<><select aria-label="Trip signal" value={signal} onChange={e=>setSignal(e.target.value)}><option value="VEHICLE_SPEED">Speed</option><option value="ENGINE_RPM">Engine speed</option></select>
    {readings.isError?<p role="alert">Trip readings could not be loaded.</p>:readings.isPending?<p>Loading readings…</p>:<SparkChart points={readings.data.points} unit={readings.data.unit}/>}</>}<Fields data={{...metrics,drivingEvents:drivingEvents||[]}}/></details></div>;
}
