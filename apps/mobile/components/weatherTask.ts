import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import {Platform} from 'react-native';
import {alertsFor,forecast,loadWeather,saveWeather,type Alert} from './weather';
import {getLang,loadLang,t} from './i18n';

/**
 * Checks tomorrow's weather a few times a day, also while the app is closed (Android WorkManager through
 * expo-background-task), and sends one notification for tomorrow, in the app's language, when there is a new alert: at 18:00 the evening before, or at once if that has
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

// The Home screen asks again whenever the car's position or battery reading changes; those calls share one check, so
// they cannot each notify before the first one has recorded what it sent.
let running:Promise<Alert[]>|null=null;

/** Fetches the forecast where the car is and notifies new alerts for tomorrow. Returns today's and tomorrow's. */
export function checkWeather(force=false):Promise<Alert[]>{
 if(!running)running=check(force).finally(()=>{running=null;});
 return running;
}

async function check(force:boolean):Promise<Alert[]>{
 const saved=await loadWeather();
 if(!saved.enabled||!saved.context?.place)return [];
 await loadLang();
 const lang=getLang(),relabel=!!saved.lang&&saved.lang!==lang;
 if(!force&&!relabel&&Date.now()/1000-saved.checkedAt<STALE_S)return saved.alerts;
 const alerts=alertsFor(await forecast(saved.context.place),saved.context);
 const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);
 const tomorrowIso=`${tomorrow.getFullYear()}-${String(tomorrow.getMonth()+1).padStart(2,'0')}-${String(tomorrow.getDate()).padStart(2,'0')}`;
 const due=alerts.filter(a=>a.day===tomorrowIso);
 // The background check runs in its own process: read again what was already sent just before sending.
 const notified=(await loadWeather()).notified;
 const fresh=due.filter(a=>!notified.includes(a.id));
 // A language change rewrites a notification that is still waiting for 18:00; one already shown stays as it was.
 const id=`weather-${tomorrowIso}`;
 const scheduled=await Notifications.getAllScheduledNotificationsAsync().catch(()=>[]);
 // Builds before this one scheduled one notification per alert, sometimes several times over; drop those.
 for(const n of scheduled)if(n.content.data?.weather&&!n.identifier.startsWith('weather-'))await Notifications.cancelScheduledNotificationAsync(n.identifier).catch(()=>{});
 const waiting=relabel&&scheduled.some(n=>n.identifier===id);
 if(due.length&&(fresh.length||waiting)&&(await Notifications.getPermissionsAsync()).granted){
  if(Platform.OS==='android')await Notifications.setNotificationChannelAsync(CHANNEL,{name:t('Weather alerts'),importance:Notifications.AndroidImportance.DEFAULT});
  const at=when();
  // One notification for all of tomorrow's alerts. The fixed identifier replaces an earlier one for the same day
  // instead of adding a second.
  await Notifications.scheduleNotificationAsync({
   identifier:id,
   content:{title:due.map(a=>a.title).join(' · '),body:due.map(a=>a.body).join('\n'),data:{weather:due.map(a=>a.id)}},
   trigger:at?{type:Notifications.SchedulableTriggerInputTypes.DATE,date:at,channelId:CHANNEL}:(Platform.OS==='android'?{channelId:CHANNEL}:null),
  });
 }
 await saveWeather({alerts,checkedAt:Date.now()/1000,notified:[...notified,...fresh.map(a=>a.id)],lang});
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
