import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import * as Notifications from 'expo-notifications';

/**
 * What a person leaves on the phone besides the server's data: the owner's identity numbers, the fine results, the
 * registration certificate photos and the saved weather position. None of it belongs to the next person who signs in
 * on this handset, so a deliberate sign-out removes it. (The background weather check finds no position and stops.)
 */
const KEYS=['yazzy-identity','yazzy-kat','yazzy-weather'];

export async function wipePrivateData(){
 await Promise.all([
  ...KEYS.map(k=>SecureStore.deleteItemAsync(k).catch(()=>{})),
  FileSystem.documentDirectory?FileSystem.deleteAsync(FileSystem.documentDirectory+'talon/',{idempotent:true}).catch(()=>{}):Promise.resolve(),
  Notifications.cancelAllScheduledNotificationsAsync().catch(()=>{}),
 ]);
}
