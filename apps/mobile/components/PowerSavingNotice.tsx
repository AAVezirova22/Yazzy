import {useEffect,useState} from 'react';
import {AppState,Linking,Platform,Pressable,StyleSheet,Text,View} from 'react-native';
import {Recorder} from '../modules/yazzy-recorder/src';
import {c,F,radius} from './theme';
import {Icon} from './kit';
import {t} from './i18n';

/**
 * Battery saver (Power saving on Samsung) switches GPS off whenever the screen is off. The recorder then gets no
 * positions and a trip is drawn as straight lines between the moments the screen was on. Shown while that is so.
 */
export function PowerSavingNotice(){
 const [limited,setLimited]=useState(false);
 useEffect(()=>{
  if(Platform.OS!=='android')return;
  const check=()=>{void Recorder.gpsLimitedByPowerSaving().then(setLimited);};
  check();
  const sub=AppState.addEventListener('change',s=>{if(s==='active')check();});
  return()=>sub.remove();
 },[]);
 if(!limited)return null;
 const open=()=>{void Linking.sendIntent('android.settings.BATTERY_SAVER_SETTINGS').catch(()=>Linking.openSettings());};
 return <Pressable accessibilityRole="button" onPress={open} style={s.box}>
  <Icon name="battery-half" size={18} color={c.amber}/>
  <View style={{flex:1}}>
   <Text style={s.title}>{t('Power saving turns GPS off')}</Text>
   <Text style={s.body}>{t('With the screen off the phone stops GPS, so trips are drawn as straight lines. Turn Power saving off while you drive.')}</Text>
   <Text style={s.link}>{t('Open battery settings')}</Text>
  </View>
 </Pressable>;
}

const s=StyleSheet.create({
 box:{flexDirection:'row',alignItems:'flex-start',gap:10,backgroundColor:c.amber50,borderRadius:radius.md,paddingVertical:10,paddingHorizontal:12,marginBottom:10},
 title:{fontFamily:F[700],fontSize:13.5,color:c.ink},
 body:{fontFamily:F[500],fontSize:12.5,lineHeight:17,color:c.ink2,marginTop:2},
 link:{fontFamily:F[700],fontSize:12.5,color:c.blue,marginTop:6},
});
