import {useEffect,useRef,useState} from 'react';
import {Keyboard,KeyboardAvoidingView,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import DateTimePicker,{DateTimePickerAndroid} from '@react-native-community/datetimepicker';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {purchaseKey,purchaseNumber,purchaseTime,type FuelPurchaseInput} from './fuel';
import {Button,Icon,Notice,RoundButton,ScreenHeader,Segment} from './kit';
import {locale,t} from './i18n';
import {kmText} from './service';
import {iosSwipeBack} from './SwipeBack';
import {c,F,ui} from './theme';

type Props={vehicleName:string;odometerKm?:number|null;currency:string;pending:FuelPurchaseInput|null;onBack:()=>void;
 onSave:(purchase:FuelPurchaseInput)=>Promise<void>;busy:boolean;onSavingChange:(busy:boolean)=>void};

export function FuelPurchaseForm({vehicleName,odometerKm,currency,pending,onBack,onSave,busy,onSavingChange}:Props){
 const insets=useSafeAreaInsets(),requestInFlight=useRef(false);
 const [litres,setLitres]=useState(pending?String(pending.litres):''),[cost,setCost]=useState(pending?String(pending.totalPaid):'');
 const [currencyCode,setCurrency]=useState(pending?.currency??currency),[km,setKm]=useState(pending?String(pending.odometerKm):'');
 const [date,setDate]=useState(()=>pending?new Date(pending.observedAt*1000):new Date()),[full,setFull]=useState(pending?.fullTank??false);
 const [dateOpen,setDateOpen]=useState(false),[keyboard,setKeyboard]=useState(0),[error,setError]=useState('');
 useEffect(()=>{
  if(Platform.OS!=='android')return;
  const show=Keyboard.addListener('keyboardDidShow',e=>setKeyboard(e.endCoordinates.height));
  const hide=Keyboard.addListener('keyboardDidHide',()=>setKeyboard(0));
  return()=>{show.remove();hide.remove();};
 },[]);

 const volume=purchaseNumber(litres),amount=purchaseNumber(cost),odometer=purchaseNumber(km),code=currencyCode.trim().toUpperCase();
 const volumeOk=volume!==null&&volume>0&&volume<=500,costOk=amount!==null&&amount<=100000;
 const kmOk=odometer!==null&&odometer<=1e8,currencyOk=/^[A-Z]{3}$/.test(code);
 const formLocked=busy||!!pending,now=new Date(),dateOk=date.toDateString()===now.toDateString()||date<=now;
 const canSave=volumeOk&&costOk&&kmOk&&currencyOk&&dateOk;
 const chooseDate=()=>{
  Keyboard.dismiss();
  if(Platform.OS==='android')DateTimePickerAndroid.open({value:date,mode:'date',maximumDate:new Date(),onChange:(e,day)=>{if(e.type==='set'&&day)setDate(day);}});
  else setDateOpen(value=>!value);
 };
 async function save(){
  if(requestInFlight.current||(!pending&&!canSave))return;
  const purchase=pending??{
   litres:volume!,totalPaid:amount!,currency:code,odometerKm:odometer!,fullTank:full,observedAt:purchaseTime(date,new Date()),idempotencyKey:purchaseKey(),
  };
  requestInFlight.current=true;onSavingChange(true);setError('');setDateOpen(false);Keyboard.dismiss();
  try{await onSave(purchase);}
  catch(e){setError((e as Error).message);}
  finally{requestInFlight.current=false;onSavingChange(false);}
 }

 return <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={[s.page,{paddingBottom:keyboard}]}>
  <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:16,paddingTop:insets.top+10,paddingBottom:24}}>
   {!iosSwipeBack?<View style={s.back}><RoundButton icon="arrow-back" label={t('Back to fuel')} onPress={onBack}/></View>:null}
   <ScreenHeader title={t('Add fuel purchase')} subtitle={vehicleName}
    right={iosSwipeBack?<Button kind="light" title={t('Back')} disabled={busy} onPress={onBack} style={s.backAction}/>:undefined}/>
   {error?<View accessibilityLiveRegion="polite" style={s.notice}><Notice tone="error">{error}</Notice></View>:null}
   {pending&&!busy?<View style={s.notice}><Notice icon="refresh-outline">{t('This purchase is awaiting confirmation. Retry to save it without creating a duplicate.')}</Notice></View>:null}
   <View style={ui.card}>
    <Text style={s.label}>{t('Date')}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={t('Date')} accessibilityState={{disabled:formLocked}} disabled={formLocked}
     onPress={chooseDate} style={[ui.input,s.dateButton]}>
     <Text style={s.dateText}>{date.toLocaleDateString(locale(),{day:'numeric',month:'long',year:'numeric'})}</Text>
     <Icon name="calendar-outline" color={c.muted}/>
    </Pressable>
    {dateOpen&&Platform.OS==='ios'?<DateTimePicker value={date} mode="date" display="inline" maximumDate={now} onChange={(_,day)=>{if(day)setDate(day);}}/>:null}
    <NumberField label={t('Litres')} value={litres} onChange={setLitres} disabled={formLocked} invalid={!!litres.trim()&&!volumeOk}
     error={t('Enter more than 0 and up to 500 litres.')}/>
    <View style={[ui.row,{gap:12,alignItems:'flex-start'}]}>
     <View style={{flex:2}}><NumberField label={t('Total paid')} value={cost} onChange={setCost} disabled={formLocked}
      invalid={!!cost.trim()&&!costOk} error={t('Enter an amount from 0 to 100,000.')}/></View>
     <View style={{flex:1}}>
      <Text style={s.label}>{t('Currency')}</Text>
      <TextInput accessibilityLabel={t('Currency')} value={currencyCode} onChangeText={value=>setCurrency(value.toUpperCase())}
       style={[ui.input,!!currencyCode&&!currencyOk&&s.bad]} editable={!formLocked} autoCapitalize="characters" autoCorrect={false} maxLength={3}
       placeholder="EUR" placeholderTextColor={c.faint}/>
      {currencyCode&&!currencyOk?<Text style={s.error}>{t('Use a 3-letter currency code.')}</Text>:null}
     </View>
    </View>
    <NumberField label={t('Odometer (km)')} value={km} onChange={setKm} disabled={formLocked} invalid={!!km.trim()&&!kmOk}
     error={t('Enter a valid odometer reading.')}/>
    {!formLocked&&date.toDateString()===now.toDateString()&&odometerKm!=null&&km.trim()===''?
     <Pressable accessibilityRole="button" onPress={()=>setKm(String(Math.round(odometerKm)))} style={s.suggestion}>
      <Text style={s.link}>{t("Use the car's {km}",{km:kmText(odometerKm)})}</Text>
     </Pressable>:null}
    <Text style={s.label}>{t('Fill type')}</Text>
    {formLocked?<Text style={ui.body}>{t(full?'Full tank':'Partial fill')}</Text>:
     <Segment items={[["partial",t('Partial fill')],['full',t('Full tank')]]} value={full?'full':'partial'} onChange={value=>setFull(value==='full')}/>}
   </View>
  </ScrollView>
  <View style={[s.footer,{paddingBottom:keyboard?12:Math.max(insets.bottom,12)+4}]}>
   <Button title={t(busy?'Saving…':pending?'Retry purchase':'Save purchase')} icon="checkmark" disabled={busy||(!pending&&!canSave)} onPress={()=>void save()}/>
  </View>
 </KeyboardAvoidingView>;
}

function NumberField({label,value,onChange,disabled,invalid,error}:{label:string;value:string;onChange:(value:string)=>void;disabled:boolean;invalid:boolean;error:string}){
 return <>
  <Text style={s.label}>{label}</Text>
  <TextInput accessibilityLabel={label} style={[ui.input,invalid&&s.bad]} value={value} onChangeText={onChange}
   editable={!disabled} keyboardType="decimal-pad" maxLength={14} placeholder="0" placeholderTextColor={c.faint}/>
  {invalid?<Text style={s.error}>{error}</Text>:null}
 </>;
}

const s=StyleSheet.create({
 page:{flex:1,backgroundColor:c.bg},back:{alignSelf:'flex-start',marginBottom:14},backAction:{marginVertical:0,paddingHorizontal:14},notice:{marginBottom:12},
 label:{fontFamily:F[700],fontSize:13,color:c.ink2,marginBottom:6},bad:{borderColor:c.red},error:{...ui.caption,color:c.red,marginBottom:10},
 dateButton:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},dateText:{fontFamily:F[600],fontSize:15,color:c.ink},
 link:{fontFamily:F[700],fontSize:13,color:c.blue},suggestion:{alignSelf:'flex-start',paddingVertical:8,marginTop:-6,marginBottom:10},
 footer:{backgroundColor:c.frost,borderTopWidth:StyleSheet.hairlineWidth,borderColor:c.frostLine,paddingHorizontal:16,paddingTop:12},
});
