import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import {Platform} from 'react-native';
import {alertsFor,forecast,loadWeather,saveWeather,type Alert} from './weather';
import {loadLang,t} from './i18n';

/**
 * Checks tomorrow's weather a few times a day, also while the app is closed (Android WorkManager through
 * expo-background-task), and notifies each new alert once: at 18:00 the evening before, or at once if that has
 * passed (not at night: then at 07:00). Imported from app/_layout.tsx so the task is defined in the global scope.
 */
const TASK='yazzy-weather';
const CHANNEL='weather';
const STALE_S=3*3600;

Notifications.setNotificationHandler({handleNotification:async()=>({shouldShowBanner:true,shouldShowList:true,shouldPlaySound:false,shouldSetBadge:false})});

TaskManager.defineTask(TASK,async()=>{
 try{await checkWeather(true);return BackgroundTask.BackgroundTaskResult.Success;}
 catch{return BackgroundTask.BackgroundTaskResult.Failed;}
});

function when():Date|null{
 const now=new Date(),h=now.getHours();
 if(h<18)return new Date(now.getFullYear(),now.getMonth(),now.getDate(),18,0);
 if(h<22)return null; // straight away
 return new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,7,0);
}

/** Fetches the forecast where the car is and notifies new alerts for tomorrow. Returns today's and tomorrow's. */
export async function checkWeather(force=false):Promise<Alert[]>{
 const saved=await loadWeather();
 if(!saved.enabled||!saved.context?.place)return [];
 if(!force&&Date.now()/1000-saved.checkedAt<STALE_S)return saved.alerts;
 await loadLang();
 const alerts=alertsFor(await forecast(saved.context.place),saved.context);
 const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
 const tomorrowIso=`${tomorrow.getFullYear()}-${String(tomorrow.getMonth()+1).padStart(2,'0')}-${String(tomorrow.getDate()).padStart(2,'0')}`;
 const fresh=alerts.filter(a=>a.day===tomorrowIso&&!saved.notified.includes(a.id));
 if(fresh.length&&(await Notifications.getPermissionsAsync()).granted){
  if(Platform.OS==='android')await Notifications.setNotificationChannelAsync(CHANNEL,{name:t('Weather alerts'),importance:Notifications.AndroidImportance.DEFAULT});
  const at=when();
  for(const a of fresh)await Notifications.scheduleNotificationAsync({
   content:{title:a.title,body:a.body,data:{weather:a.id}},
   trigger:at?{type:Notifications.SchedulableTriggerInputTypes.DATE,date:at,channelId:CHANNEL}:(Platform.OS==='android'?{channelId:CHANNEL}:null),
  });
 }
 await saveWeather({alerts,checkedAt:Date.now()/1000,notified:[...saved.notified,...fresh.map(a=>a.id)]});
 return alerts;
}

/** Turns the alerts on (asks for notification permission, schedules the background check) or off. */
export async function setWeatherAlerts(enabled:boolean){
 await saveWeather({enabled});
 if(enabled){
  await Notifications.requestPermissionsAsync().catch(()=>null);
  await BackgroundTask.registerTaskAsync(TASK,{minimumInterval:180}).catch(()=>{});
 }else{
  await BackgroundTask.unregisterTaskAsync(TASK).catch(()=>{});
  await Notifications.cancelAllScheduledNotificationsAsync().catch(()=>{});
 }
}

/** On by default: registers the background check once, the first time the app runs with this feature. */
export async function ensureWeatherAlerts(){
 const saved=await loadWeather();
 if(!saved.enabled)return;
 const registered=await TaskManager.isTaskRegisteredAsync(TASK).catch(()=>false);
 if(!registered)await setWeatherAlerts(true);
}
