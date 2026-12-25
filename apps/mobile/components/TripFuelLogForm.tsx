import {useEffect,useRef,useState} from 'react';
import {ActivityIndicator,Alert,Keyboard,KeyboardAvoidingView,Platform,ScrollView,Text,TextInput,View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {purchaseNumber,tripFuelReadout,type TripFuelLogInput,type TripView} from './fuel';
import {locale,t} from './i18n';
import {Button,Group,ListRow,Notice,ScreenHeader} from './kit';
import {server} from './server';
import {kmText} from './service';
import {c,ui} from './theme';

const PAGE=20;
const tripDate=(trip:TripView)=>new Date(trip.startAt*1000).toLocaleString(locale(),{
 day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit',
});
const litresText=(n:number)=>t('{n} L',{n:n.toLocaleString(locale(),{maximumFractionDigits:3})});
const tripKm=(trip:TripView)=>typeof trip.metrics.distanceKm==='number'?kmText(trip.metrics.distanceKm):'—';

type Props={vehiclePath:string;vehicleName:string;busy:boolean;onBusy:(busy:boolean)=>void;onBack:()=>void;
 onSaved:(removed:boolean)=>void};

export function TripFuelLogForm({vehiclePath,vehicleName,busy,onBusy,onBack,onSaved}:Props){
 const insets=useSafeAreaInsets(),requestInFlight=useRef(false);
 const [trips,setTrips]=useState<TripView[]>([]),[offset,setOffset]=useState(0),[more,setMore]=useState(false);
 const [loading,setLoading]=useState(true),[listError,setListError]=useState(false),[retry,setRetry]=useState(0);
 const [selected,setSelected]=useState<TripView|null>(null),[litres,setLitres]=useState(''),[error,setError]=useState('');
 const volume=purchaseNumber(litres),valid=volume!==null&&volume>0&&volume<=500;

 useEffect(()=>{
  let active=true;
  setLoading(true);setListError(false);
  server.call(`${vehiclePath}/trips?completed=true&limit=${PAGE}&offset=${offset}`).then((rows:TripView[])=>{
   if(!active)return;
   setTrips(old=>offset===0?rows:[...old,...rows.filter(row=>!old.some(item=>item.id===row.id))]);
   setMore(rows.length===PAGE);
  }).catch(()=>{if(active)setListError(true);}).finally(()=>{if(active)setLoading(false);});
  return()=>{active=false;};
 },[vehiclePath,offset,retry]);

 function choose(trip:TripView|null){
  setSelected(trip);setError('');setLitres(trip?.fuelEstimate?.loggedLitres?.toString()??'');
 }

 async function save(remove=false){
  if(requestInFlight.current||!selected||selected.endAt==null||(!remove&&(!valid||volume==null)))return;
  const input:TripFuelLogInput={litres:volume??0,startAt:selected.startAt,endAt:selected.endAt};
  requestInFlight.current=true;onBusy(true);setError('');Keyboard.dismiss();
  try{
   const path=`/trips/${encodeURIComponent(selected.id)}/fuel-log`;
   await server.call(path,remove?undefined:input,remove?'DELETE':'PUT');
   onSaved(remove);
  }catch(e){
   const {code,status}=e as {code?:string;status?:number};
   if(status===404||code==='TRIP_FUEL_BOUNDS_CHANGED'||code==='TRIP_FUEL_NOT_AVAILABLE'){
    choose(null);setOffset(0);setRetry(n=>n+1);setError(t('This trip changed. Select it again to log fuel.'));
   }else setError(t(code==='ROLE_ACCESS_DENIED'?'Your role does not allow this action.':'Could not save the trip fuel log. Try again.'));
  }finally{requestInFlight.current=false;onBusy(false);}
 }

 const remove=()=>Alert.alert(t('Remove fuel log?'),t('This measurement will stop contributing to your estimates.'),[
  {text:t('Cancel'),style:'cancel'},{text:t('Remove'),style:'destructive',onPress:()=>{void save(true);}},
 ]);
 return <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={{flex:1,backgroundColor:c.bg}}>
  <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16,paddingTop:insets.top+10,paddingBottom:insets.bottom+24,gap:12}}>
   <ScreenHeader title={t('Log trip fuel')} subtitle={vehicleName}
    right={<Button kind="light" title={t('Back')} disabled={busy} onPress={()=>selected?choose(null):onBack()}/>}/>
   {error?<Notice tone="error">{error}</Notice>:null}
   {selected?<View style={[ui.card,{gap:10}]}>
    <Text style={ui.title}>{tripDate(selected)}</Text>
    <Text style={ui.caption}>{tripKm(selected)}</Text>
    <Text style={ui.body}>{t('Enter the litres you measured for this entire trip.')}</Text>
    <Text style={ui.title}>{t('Measured litres')}</Text>
    <TextInput accessibilityLabel={t('Measured litres')} keyboardType="decimal-pad" style={ui.input}
     value={litres} onChangeText={setLitres} editable={!busy} maxLength={12}/>
    {litres.trim()&&!valid?<Text style={ui.caption}>{t('Enter more than 0 and up to 500 litres.')}</Text>:null}
    <Button title={t('Save')} disabled={busy||!valid} onPress={()=>{void save();}}/>
    {selected.fuelEstimate?.loggedLitres!=null?<Button kind="light" title={t('Remove fuel log')} disabled={busy} onPress={remove}/>:null}
   </View>:<>
    <Text style={ui.body}>{t('Choose a completed trip to log or edit the fuel you measured.')}</Text>
    {trips.length?<Group>{trips.map((trip,i)=>{
     const fuel=tripFuelReadout(trip.metrics,trip.fuelEstimate),logged=trip.fuelEstimate?.loggedLitres;
     const volumeLabel=logged!=null?t('Logged {fuel}',{fuel:litresText(logged)}):
      fuel.litres!=null?(fuel.estimated?'≈ ':'')+litresText(fuel.litres):null;
     return <ListRow key={trip.id} first={i===0} card={false} icon="car-outline" title={tripDate(trip)}
      caption={[tripKm(trip),volumeLabel].filter(Boolean).join(' · ')} onPress={()=>choose(trip)}/>;
    })}</Group>:!loading&&!listError?<Notice>{t('No completed trips yet.')}</Notice>:null}
    {loading?<ActivityIndicator color={c.blue}/>:listError?
     <Button kind="light" title={t('Retry')} onPress={()=>setRetry(n=>n+1)}/>:
     more?<Button kind="light" title={t('Show more trips')} onPress={()=>setOffset(n=>n+PAGE)}/>:null}
   </>}
  </ScrollView>
 </KeyboardAvoidingView>;
}
