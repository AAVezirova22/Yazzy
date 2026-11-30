import {Alert,PermissionsAndroid,Platform} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {t} from './i18n';

/**
 * The recorder runs in a foreground service that Android usually starts in the background (after an update, at boot,
 * when the adapter connects). Such a service only gets GPS with "Allow all the time"; with "While using the app" the
 * route has holes wherever Yazzy was not on screen. Asks for it, at most once a week, after explaining why.
 */
const KEY='yazzy-bg-location-asked';
const WEEK_MS=7*24*3600*1000;

export async function hasBackgroundLocation(){
 if(Platform.OS!=='android'||Number(Platform.Version)<29)return true;
 return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION);
}

export async function askBackgroundLocation(){
 if(await hasBackgroundLocation())return;
 // "All the time" can only be asked for once location while in use is allowed.
 if(!(await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION)))return;
 const last=Number(await SecureStore.getItemAsync(KEY).catch(()=>null))||0;
 if(Date.now()-last<WEEK_MS)return;
 await SecureStore.setItemAsync(KEY,String(Date.now())).catch(()=>{});
 const allow=await new Promise<boolean>(resolve=>Alert.alert(
  t('Record the whole route'),
  t('To draw the full route while Yazzy is closed, Android needs location set to "Allow all the time". The next screen opens the setting: choose "Allow all the time". Location is only used while a trip is being recorded.'),
  [{text:t('Not now'),style:'cancel',onPress:()=>resolve(false)},{text:t('Open setting'),onPress:()=>resolve(true)}],
  {cancelable:true,onDismiss:()=>resolve(false)},
 ));
 if(allow)await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION).catch(()=>null);
}
