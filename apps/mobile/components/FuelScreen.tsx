import {useEffect,useState} from 'react';
import {ActivityIndicator,Pressable,RefreshControl,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {StatusBar} from 'expo-status-bar';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {FuelPurchaseForm} from './FuelPurchaseForm';
import {fuelReportPath,fuelWindows,purchaseNumber,type FuelCalibration,type FuelPeriod,type FuelPurchase,type FuelPurchaseInput,type FuelReport,type FuelWindow} from './fuel';
import {TripFuelLogForm} from './TripFuelLogForm';
import {Button,Group,ListRow,Notice,RoundButton,Section,Segment,Tile} from './kit';
import {LightSurface} from './LightSurface';
import {locale,t} from './i18n';
import {kmText,money} from './service';
import {readCache,server,writeCache} from './server';
import {BackModal,iosSwipeBack} from './SwipeBack';
import {c,F,radius,type,ui} from './theme';

type Props={open:boolean;vehicleId:string;vehicleName:string;odometerKm?:number|null;canAdd:boolean;canCalibrate?:boolean;
 canLog:boolean;engineCc?:number|null;onSetEngineCc?:(cc:number|null)=>Promise<void>;onClose:()=>void;onDataChanged:()=>void};
type Trends={period:FuelPeriod;summary:FuelReport;reports:FuelReport[];windows:FuelWindow[]};
const PURCHASE_PAGE=12;
const decimal=(n:number|null,digits=1)=>n===null?'—':n.toLocaleString(locale(),{maximumFractionDigits:digits,minimumFractionDigits:digits===1?1:0});
const coverage=(report:FuelReport)=>report.tripCount>0?`${Math.round(report.fuelCoverage*100)}%`:'—';
const shortDate=(at:number)=>new Date(at*1000).toLocaleDateString(locale(),{day:'numeric',month:'short'});
const dateRange=({from,to}:FuelWindow)=>`${shortDate(from)} – ${shortDate(to-1)}`;

export function FuelScreen({open,vehicleId,vehicleName,odometerKm,canAdd,canCalibrate=true,canLog,engineCc,onSetEngineCc,onClose,onDataChanged}:Props){
 const insets=useSafeAreaInsets(),vehiclePath=`/vehicles/${encodeURIComponent(vehicleId)}`,pendingKey=`fuel-pending-${vehicleId}`;
 const [period,setPeriod]=useState<FuelPeriod>('4w'),[trends,setTrends]=useState<Trends|null>(null),[trendError,setTrendError]=useState(false);
 const [purchases,setPurchases]=useState<FuelPurchase[]|null>(null),[purchaseError,setPurchaseError]=useState(false),[shown,setShown]=useState(PURCHASE_PAGE);
 const [pending,setPending]=useState<FuelPurchaseInput|null|undefined>(undefined),[adding,setAdding]=useState(false),[saving,setSaving]=useState(false);
 const [revision,setRevision]=useState(0),[savingNotice,setSavingNotice]=useState(''),[pulling,setPulling]=useState(false);
 const [logging,setLogging]=useState(false);
 const [trendBusy,setTrendBusy]=useState(true),[historyBusy,setHistoryBusy]=useState(true),[point,setPoint]=useState<number|null>(null);
 const [calibration,setCalibration]=useState<FuelCalibration|null|undefined>(undefined),[calibrationError,setCalibrationError]=useState(false);
 const activeTrends=trends?.period===period?trends:null;

 useEffect(()=>{
  if(!open)return;
  let active=true;
  readCache<FuelPurchaseInput>(pendingKey).then(value=>{if(active)setPending(value);});
  return()=>{active=false;};
 },[open,pendingKey]);

 useEffect(()=>{
  if(!open)return;
  let active=true;
  setHistoryBusy(true);setPurchaseError(false);
  server.call(`${vehiclePath}/fuel-entries`).then((entries:FuelPurchase[])=>{
   if(active)setPurchases(entries);
  }).catch(()=>{if(active)setPurchaseError(true);}).finally(()=>{if(active)setHistoryBusy(false);});
  return()=>{active=false;};
 },[open,revision,vehiclePath]);

 useEffect(()=>{
  if(!open||!canCalibrate)return;
  let active=true;
  setCalibrationError(false);
  server.call(`${vehiclePath}/fuel-calibration`).then((value:FuelCalibration|null)=>{if(active)setCalibration(value);})
   .catch((error:{status?:number})=>{if(active&&error.status!==404)setCalibrationError(true);});
  return()=>{active=false;};
 },[open,canCalibrate,revision,vehiclePath]);

 useEffect(()=>{
  if(!open)return;
  let active=true;
  const windows=fuelWindows(period,new Date()),bounds={from:windows[0].from,to:windows[windows.length-1].to};
  const report=(range:FuelWindow):Promise<FuelReport>=>server.call(fuelReportPath(vehiclePath,range));
  setTrendBusy(true);setTrendError(false);
  Promise.all([report(bounds),Promise.all(windows.map(report))]).then(([summary,reports])=>{
   if(active)setTrends({period,summary,reports,windows});
  }).catch(()=>{if(active)setTrendError(true);}).finally(()=>{if(active)setTrendBusy(false);});
  return()=>{active=false;};
 },[open,period,revision,vehiclePath]);

 useEffect(()=>{if(!historyBusy&&!trendBusy)setPulling(false);},[historyBusy,trendBusy]);
 const reload=()=>setRevision(value=>value+1);
 function back(){
  if(saving)return;
  if(adding){setAdding(false);return;}
  if(logging){setLogging(false);return;}
  setSavingNotice('');setShown(PURCHASE_PAGE);onClose();
 }
 async function save(purchase:FuelPurchaseInput){
  setPending(purchase);
  await writeCache(pendingKey,purchase);
  let saved:FuelPurchase;
  try{saved=await server.call(`${vehiclePath}/fuel-entries`,purchase);}
  catch(e){
   const {status,code}=e as {status?:number;code?:string};
   // A timeout or server error may have happened after the insert. Keep the same body and key for that retry.
   const rejected=status!==undefined&&status>=400&&status<500&&status!==408&&status!==429&&code!=='CONCURRENT_WRITE_CONFLICT';
   if(rejected){
    setPending(null);await writeCache(pendingKey,null);
   }
   throw new Error(t(code==='ROLE_ACCESS_DENIED'?'Your role does not allow this action.':status===422?'Check the purchase details and try again.':
    status===404?'This vehicle is no longer available.':rejected?'Could not save the purchase. Try again.':'The server did not confirm the purchase.'));
  }
  await writeCache(pendingKey,null);setPending(null);
  setPurchases(entries=>[saved,...(entries??[]).filter(entry=>entry.id!==saved.id)].sort((a,b)=>b.observedAt-a.observedAt));
  setSavingNotice('Fuel purchase saved.');setAdding(false);reload();onDataChanged();
 }

 return <BackModal visible={open} animationType="slide" onRequestClose={back} swipeEnabled={!saving}>
  <StatusBar style="dark"/>
  {open&&adding?<FuelPurchaseForm vehicleName={vehicleName} odometerKm={odometerKm} currency={purchases?.[0]?.currency??'EUR'}
   pending={pending??null} onBack={back} onSave={save} busy={saving} onSavingChange={setSaving}/>:
   open&&logging?<TripFuelLogForm vehiclePath={vehiclePath} vehicleName={vehicleName} busy={saving} onBusy={setSaving} onBack={back}
    onSaved={removed=>{setLogging(false);setSavingNotice(removed?'Trip fuel log removed.':'Trip fuel log saved.');reload();onDataChanged();}}/>:
   <ScrollView style={s.page} contentContainerStyle={{padding:16,paddingTop:insets.top+10,paddingBottom:insets.bottom+32}}
    refreshControl={<RefreshControl refreshing={pulling} onRefresh={()=>{setPulling(true);reload();}} tintColor={c.blue} colors={[c.blue]}/> }>
    <View style={s.header}>
     {!iosSwipeBack?<RoundButton icon="arrow-back" label={t('Back to Home')} onPress={back}/>:null}
     <View style={s.heading}>
      <Text style={type.overline} numberOfLines={1}>{vehicleName}</Text>
      <Text style={type.h1} accessibilityRole="header">{t('Fuel')}</Text>
     </View>
     {iosSwipeBack?<Button kind="light" title={t('Back')} onPress={back} style={s.backAction}/>:null}
    </View>
    {canAdd?<Button title={t(pending?'Resume fuel purchase':'Add fuel purchase')} icon="add" disabled={pending===undefined} style={s.add}
     onPress={()=>{setSavingNotice('');setAdding(true);}}/>:null}
    {canLog?<Button title={t('Log trip fuel')} kind="light" icon="water-outline" style={s.add}
     onPress={()=>{setSavingNotice('');setLogging(true);}}/>:null}
    {savingNotice?<View accessibilityLiveRegion="polite" style={s.notice}><Notice tone="ok">{t(savingNotice)}</Notice></View>:null}
    <Section title={t('Trends')}/>
    <View style={s.period}><Segment items={[["4w",t('4 weeks')],['12w',t('12 weeks')],['6m',t('6 months')]]} value={period}
     onChange={value=>{setPoint(null);setPeriod(value as FuelPeriod);}}/></View>
    {trendError?<View style={s.notice}><Notice tone="warn">{t('Could not load fuel trends. Pull down to refresh.')}</Notice></View>:null}
    {activeTrends?<FuelTrends data={activeTrends} selectedPoint={point} onSelect={setPoint}/>:
     !trendError?<ActivityIndicator accessibilityLabel={t('Loading fuel trends')} color={c.blue} style={s.loading}/>:null}
    {onSetEngineCc?<EngineDisplacement cc={engineCc??null} busy={saving} onBusy={setSaving}
     onSave={async cc=>{await onSetEngineCc(cc);setSavingNotice('Engine displacement saved.');reload();onDataChanged();}}/>:null}
    {canCalibrate&&calibration!==undefined?<TankCalibration calibration={calibration}/>:null}
    {canCalibrate&&calibrationError?<View style={s.notice}><Notice tone="warn">{t('Could not load tank calibration. Pull down to refresh.')}</Notice></View>:null}
    <Section title={t('Purchase history')}/>
    {purchaseError?<View style={s.notice}><Notice tone="warn">{t('Could not load fuel purchases. Pull down to refresh.')}</Notice></View>:null}
    {purchases?.length?<>
     <Group>{purchases.slice(0,shown).map((purchase,i)=><PurchaseRow key={purchase.id} purchase={purchase} first={i===0}/>)}</Group>
     {purchases.length>shown?<Button kind="light" title={t('Show more purchases')} onPress={()=>setShown(count=>count+PURCHASE_PAGE)}/>:null}
    </>:historyBusy?<ActivityIndicator accessibilityLabel={t('Loading fuel purchases')} color={c.blue} style={s.loading}/>:
     !purchaseError?<Notice icon="receipt-outline">{t('No fuel purchases yet.')}</Notice>:null}
   </ScrollView>}
 </BackModal>;
}

function EngineDisplacement({cc,busy,onBusy,onSave}:{cc:number|null;busy:boolean;onBusy:(busy:boolean)=>void;onSave:(cc:number|null)=>Promise<void>}){
 const [editing,setEditing]=useState(false),[value,setValue]=useState(''),[error,setError]=useState(false);
 const entered=purchaseNumber(value),valid=!value.trim()||Number.isInteger(entered)&&entered!==null&&entered>=200&&entered<=12000;
 async function save(){
  if(busy||!valid)return;
  onBusy(true);setError(false);
  try{await onSave(entered);setEditing(false);}
  catch{setError(true);}
  finally{onBusy(false);}
 }
 return <View style={[ui.card,{gap:8}]}>
  <Text style={type.overline}>{t('Engine displacement')}</Text>
  <Text style={ui.body}>{t('For petrol cars without a fuel reading, engine displacement helps estimate fuel from intake pressure and RPM.')}</Text>
  {editing?<>
   <TextInput accessibilityLabel={t('Engine displacement (cm³)')} placeholder={t('Engine displacement (cm³)')}
    keyboardType="number-pad" value={value} onChangeText={setValue} editable={!busy} maxLength={5} style={ui.input}/>
   <Text style={ui.caption}>{t('Use the value in cm³ from the registration document. Leave blank to clear it.')}</Text>
   {!valid?<Notice tone="warn">{t('Enter a whole number from 200 to 12,000 cm³.')}</Notice>:null}
   {error?<Notice tone="error">{t('Could not save engine displacement. Try again.')}</Notice>:null}
   <Button title={t('Save')} disabled={busy||!valid||entered===cc} onPress={()=>{void save();}}/>
   <Button kind="light" title={t('Cancel')} disabled={busy} onPress={()=>setEditing(false)}/>
  </>:<Button kind="light" title={cc==null?t('Set engine displacement'):t('Edit {n} cm³',{n:cc})} disabled={busy}
   onPress={()=>{setValue(cc?.toString()??'');setError(false);setEditing(true);}}/>}
 </View>;
}

function TankCalibration({calibration}:{calibration:FuelCalibration|null}){
 return <View style={[ui.card,{gap:8}]}>
  <Text style={type.overline}>{t('Tank-to-tank calibration')}</Text>
  {calibration?<>
   <View style={[ui.row,s.efficiency]}><Text style={type.metric}>{decimal(calibration.litresPer100Km)}</Text><Text style={ui.unit}>{t('L/100 km')}</Text></View>
   <Text style={ui.caption}>{t('Full-tank intervals used: {n}',{n:calibration.intervalCount})} · {kmText(calibration.distanceKm)}</Text>
   <Text style={ui.body}>{t('This car’s tank average is used when a trip has reliable distance but too little fuel data.')}</Text>
   {calibration.mafFactor!=null?<Text style={ui.caption}>{t('Airflow correction ×{factor} from matched tanks: {n}',{
    factor:decimal(calibration.mafFactor,2),n:calibration.mafIntervalCount,
   })}</Text>:null}
   {calibration.speedDensityIntervalCount?<Text style={ui.caption}>
    {t('Intake pressure calibration tanks: {n}',{n:calibration.speedDensityIntervalCount})}</Text>:null}
  </>:<Text style={ui.body}>{t('Log two full tanks at least 100 km apart, plus any partial fills between them.')}</Text>}
 </View>;
}

function FuelTrends({data,selectedPoint,onSelect}:{data:Trends;selectedPoint:number|null;onSelect:(point:number)=>void}){
 const {summary,reports,windows}=data;
 const [metric,setMetric]=useState<'litresPer100Km'|'fuelLitres'>('litresPer100Km');
 const rate=metric==='litresPer100Km',unit=t(rate?'L/100 km':'L');
 const top=Math.max(1,...reports.map(report=>report[metric]??0));
 const current=selectedPoint??reports.reduce((last,report,i)=>report[metric]!==null?i:last,reports.length-1);
 const selected=reports[current],interval=windows[current];
 const periodLabel=dateRange({from:windows[0].from,to:windows[windows.length-1].to});
 const hasValues=reports.some(report=>report[metric]!==null),hasFuel=reports.some(report=>report.fuelLitres!==null);
 return <>
  <View style={[ui.card,s.hero]}>
   <LightSurface/>
   <Text style={type.overline}>{t('Average consumption')}</Text>
   <View style={[ui.row,s.efficiency]}>
    <Text style={type.display} numberOfLines={1} adjustsFontSizeToFit>{summary.includesEstimates&&summary.litresPer100Km!=null?'≈ ':''}{decimal(summary.litresPer100Km)}</Text>
    <Text style={ui.unit}>{t('L/100 km')}</Text>
   </View>
   <Text style={ui.caption}>{periodLabel}</Text>
   {hasFuel?<View style={s.metrics}>
    <Segment items={[["litresPer100Km",t('L/100 km')],['fuelLitres',t('Fuel used')]]} value={metric}
     onChange={value=>setMetric(value as typeof metric)}/>
   </View>:null}
   {hasValues?<View style={s.chart}>
    {reports.map((report,i)=>{
     const value=report[metric],chosen=current===i,bounds=windows[i];
     return <Pressable key={bounds.from} accessibilityRole="button" accessibilityState={{selected:chosen}}
      accessibilityLabel={`${dateRange(bounds)}. ${value===null?t(rate?'No consumption rate':'No fuel readings'):decimal(value)+' '+unit}`}
      onPress={()=>onSelect(i)} style={({pressed})=>[s.column,pressed&&{opacity:0.6}]}>
      <View style={s.barSpace}><View style={[s.bar,{height:value===null?3:Math.max(3,78*value/top),backgroundColor:value===null?c.track:chosen?c.blue:c.blue300}]}/></View>
      <Text style={[s.barLabel,chosen&&s.barLabelSelected]} numberOfLines={1} adjustsFontSizeToFit>{shortDate(bounds.from)}</Text>
     </Pressable>;
    })}
   </View>:<Text style={[ui.body,{marginTop:16}]}>{t(rate?'There aren’t enough fuel and distance readings for a consumption trend yet.':'No fuel readings')}</Text>}
   {hasValues?<View style={s.point}>
    <Text style={type.label}>{dateRange(interval)}</Text>
    <Text style={ui.caption}>{t('{rate} L/100 km · {fuel} L used · {coverage} coverage',{
     rate:decimal(selected.litresPer100Km),fuel:decimal(selected.fuelLitres),coverage:coverage(selected),
    })}</Text>
   </View>:null}
  </View>
  <View style={s.tiles}>
   <Tile style={s.half} icon="water" label={t('Fuel used')} value={(summary.includesEstimates&&summary.fuelLitres!=null?'≈ ':'')+decimal(summary.fuelLitres)}
    unit={t('L')} caption={t('From recorded trips')}/>
   <Tile style={s.half} icon="receipt-outline" label={t('Fuel purchased')} value={decimal(summary.purchasedLitres)} unit={t('L')} caption={t('Logged fill-ups')}/>
  </View>
  <View style={ui.card}>
   <View style={s.coverageRow}><Text style={ui.title}>{t('Fuel coverage')}</Text><Text style={type.label}>{coverage(summary)}</Text></View>
   <View style={s.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
    <View style={[s.fill,{width:`${Math.max(0,Math.min(1,summary.fuelCoverage))*100}%`}]}/>
   </View>
   <Text style={ui.caption}>{t('Share of recorded trip time covered by a fuel reading, log or estimate.')}</Text>
  </View>
 </>;
}

function PurchaseRow({purchase,first}:{purchase:FuelPurchase;first:boolean}){
 const date=new Date(purchase.observedAt*1000).toLocaleDateString(locale(),{day:'numeric',month:'short',year:'numeric'});
 return <ListRow card={false} first={first} icon="receipt-outline" title={t('{n} L',{n:decimal(purchase.litres,3)})}
  caption={[date,kmText(purchase.odometerKm),t(purchase.fullTank?'Full tank':'Partial fill')].join(' · ')}
  right={<Text style={s.price}>{money(purchase.totalPaid,purchase.currency)}</Text>}/>;
}

const s=StyleSheet.create({
 page:{flex:1,backgroundColor:c.bg},header:{flexDirection:'row',alignItems:'center',gap:12,marginBottom:16},
 heading:{flex:1,minWidth:0,gap:2},backAction:{marginVertical:0,paddingHorizontal:14},add:{marginBottom:16},notice:{marginBottom:12},
 period:{marginBottom:12},loading:{paddingVertical:16},hero:{overflow:'hidden'},efficiency:{gap:7,marginTop:5,alignItems:'baseline'},metrics:{marginTop:12},
 chart:{flexDirection:'row',gap:6,marginTop:14,alignItems:'flex-end'},column:{flex:1,alignItems:'stretch',minWidth:0,gap:5},
 barSpace:{height:80,justifyContent:'flex-end'},bar:{borderRadius:radius.sm,width:'100%'},
 barLabel:{...ui.caption,fontSize:10.5,textAlign:'center'},barLabelSelected:{fontFamily:F[700],color:c.ink},
 point:{marginTop:12,paddingTop:10,borderTopWidth:StyleSheet.hairlineWidth,borderColor:c.skyLine,gap:3},
 tiles:{flexDirection:'row',gap:12,marginBottom:12},half:{flex:1,minWidth:0},
 coverageRow:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:8},
 track:{height:5,borderRadius:radius.sm,backgroundColor:c.track,overflow:'hidden',marginVertical:10},fill:{height:5,backgroundColor:c.blue},
 price:{...type.label,textAlign:'right',fontVariant:['tabular-nums'],maxWidth:'36%'},
});
