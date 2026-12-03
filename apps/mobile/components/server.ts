import * as SecureStore from 'expo-secure-store';
import {wipePrivateData} from './privacy';
import * as FileSystem from 'expo-file-system/legacy';
import {t} from './i18n';

/**
 * The one connection to the Yazzy server, remembered on the phone. People sign in to their own account with
 * e-mail and password; the app keeps the account's token and opens straight into the garage on every launch,
 * after fingerprint or face unlock. Only signing out (More) forgets it.
 */
export const defaultApi=process.env.EXPO_PUBLIC_API_URL||'http://localhost:8000';
// The Render server was shut down in November 2026 (its database ran out of free transfer). Phones that saved it
// move to this build's server on launch, with the same access password.
const RETIRED=['https://yazzy-api.onrender.com'];
const PENDING='yazzy-pending-revoke';
// account: e-mail and password, with a long-lived token kept on the phone (unlocked by fingerprint or face).
// demo: the shared garage of the app before accounts; it is only kept so the first account can take it over.
type Mode='account'|'demo'|'oidc';
export type Account={id:string;email:string;name:string};
export type Access={role:string;businessOnly?:boolean};
export const businessErrors:Record<string,string>={
 INVALID_INVITATION:'This invitation is invalid, expired or already used. Check the code and e-mail.',
 PASSWORD_TOO_SHORT:'The password needs at least 8 characters.',
 ALREADY_A_MEMBER:'This person is already a member of this workspace.',
 INVITATION_CHANGED:'The invitation changed. Reload and try again.',
 INVITATION_NOT_FOUND:'This invitation is no longer available.',
 MEMBER_NOT_FOUND:'This member is no longer available.',
 WORKSPACE_NOT_FOUND:'This workspace is no longer available.',
 PRIMARY_SOURCE_ALREADY_ASSIGNED:'That vehicle already has a recorder. Unassign it before moving another recorder there.',
 OVERLAPPING_ASSIGNMENT:'This change overlaps a scheduled device assignment.',
 VEHICLE_NOT_FOUND:'This vehicle is no longer available.',
 DEVICE_NOT_FOUND:'This device is no longer available.',
 ROLE_ACCESS_DENIED:'Your role does not allow this action.',
};
const st={api:defaultApi,mode:null as Mode|null,token:'',csrf:'',login:null as Promise<void>|null,account:null as Account|null,access:null as Access|null};
let onExpired:(()=>void)|null=null;

/** Trims, adds https:// when no scheme is typed and drops trailing slashes. */
export function normaliseApi(value:string){const v=value.trim().replace(/\/+$/,'');return /^https?:\/\//i.test(v)?v:'https://'+v;}

// A sleeping free-plan server takes up to a minute to wake; without a timeout a dropped request would hang forever.
async function request(url:string,init:RequestInit,ms=75000){
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),ms);
 try{return await fetch(url,{...init,signal:abort.signal});}
 catch(e){throw new Error(t((e as Error).name==='AbortError'?'The server did not answer in time. It may be waking up; try again in a minute.':'Cannot reach the server. Check your connection.'));}
 finally{clearTimeout(timer);}
}

async function demoLogin(api:string,password:string){
 const r=await request(api+'/api/v1/auth/demo?mode=personal',{method:'POST',credentials:'include',headers:password?{'X-Access-Password':password}:{}});
 const data=await r.json().catch(()=>({}));
 if(r.status===401)throw new Error(t('The server rejected the access password. Update it in More › Server.'));
 // Wrong passwords lock the login for a while (even the right one), so guessing a short password gets nowhere.
 if(r.status===429)throw new Error(t('Too many wrong passwords. Try again in {n} min.',{n:Math.max(1,Math.ceil((Number(data?.detail?.retryAfter)||60)/60))}));
 if(!r.ok)throw new Error(r.status===404?t('This server does not offer a personal garage.'):t('The server could not sign you in (HTTP {status}).',{status:r.status}));
 return data.csrfToken as string;
}

/** Signs in again with the saved password when the server session has lapsed. Concurrent callers share one attempt. */
function relogin(){
 if(!st.login)st.login=(async()=>{
  const csrf=await demoLogin(st.api,await SecureStore.getItemAsync('yazzy-access-password')||'');
  st.csrf=csrf;await SecureStore.setItemAsync('yazzy-csrf',csrf);
 })().finally(()=>{st.login=null;});
 return st.login;
}

export const server={
 get api(){return st.api;},
 get mode(){return st.mode;},
 get account(){return st.account;},
 get access(){return st.access;},
 rememberAccess(access:Access){
  st.access=access;
  if(st.mode==='account')void SecureStore.setItemAsync('yazzy-access-policy',JSON.stringify(access)).catch(()=>{});
 },
 /** Called when the server no longer accepts the account's token (signed out elsewhere, expired). */
 onExpired(fn:(()=>void)|null){onExpired=fn;},
 /** The saved connection, read once at launch. No network: the app opens at once and signs in lazily if needed. */
 async restore(){
  st.api=await SecureStore.getItemAsync('yazzy-api')||defaultApi;
  if(RETIRED.includes(st.api)&&!RETIRED.includes(defaultApi)){
   // A new server holds none of the old garage: start from an empty cache and pick its car again.
   st.api=defaultApi;await SecureStore.setItemAsync('yazzy-api',st.api);await clearCache();
   await Promise.all(['yazzy-vehicle','yazzy-configured','yazzy-csrf'].map(k=>SecureStore.deleteItemAsync(k).catch(()=>{})));
  }
  const account=await SecureStore.getItemAsync('yazzy-account-token'),access=await SecureStore.getItemAsync('yazzy-access');
  if(account){
   st.mode='account';st.token=account;
   try{st.account=JSON.parse(await SecureStore.getItemAsync('yazzy-account')||'null');}catch{st.account=null;}
   try{st.access=JSON.parse(await SecureStore.getItemAsync('yazzy-access-policy')||'null');}catch{st.access=null;}
  }
  else if(access){st.mode='oidc';st.token=access;}
  else if(await SecureStore.getItemAsync('yazzy-sandbox')==='1'){st.mode='demo';st.token='LOCAL_DEMO';st.csrf=await SecureStore.getItemAsync('yazzy-csrf')||'';}
  return st.mode;
  void server.retryRevocation();
 },
 /** Connects to a server's personal garage and remembers it. A different server starts from an empty cache. */
 async connect(address:string,password:string){
  const api=normaliseApi(address),previous=await SecureStore.getItemAsync('yazzy-api')||defaultApi;
  // Reconnecting to the same server may leave the password blank: the saved one is used.
  const csrf=await demoLogin(api,password||(api===previous?await SecureStore.getItemAsync('yazzy-access-password')||'':''));
  if(api!==previous){await clearCache();await Promise.all(['yazzy-vehicle','yazzy-configured'].map(k=>SecureStore.deleteItemAsync(k).catch(()=>{})));}
  await SecureStore.setItemAsync('yazzy-api',api);
  if(password)await SecureStore.setItemAsync('yazzy-access-password',password);
  await SecureStore.setItemAsync('yazzy-csrf',csrf);
  await SecureStore.setItemAsync('yazzy-sandbox','1');
  await SecureStore.deleteItemAsync('yazzy-access').catch(()=>{});
  Object.assign(st,{api,mode:'demo',token:'LOCAL_DEMO',csrf,access:null});
 },
 async signInWithToken(address:string,token:string,refresh?:string){
  const api=normaliseApi(address);
  await SecureStore.setItemAsync('yazzy-api',api);await SecureStore.setItemAsync('yazzy-access',token);
  if(refresh)await SecureStore.setItemAsync('yazzy-refresh',refresh);
  Object.assign(st,{api,mode:'oidc',token,access:null});
 },
 /** Creates an account. A phone still signed in to the old shared garage asks to keep it (only the first account
  * on the server gets it). Returns true for a new account, so the app can welcome it. */
 async register(email:string,password:string,name:string,address?:string){
  const api=normaliseApi(address||st.api),claim=st.mode==='demo'&&api===st.api;
  if(claim)await relogin().catch(()=>{});
  const r=await request(api+'/api/v1/auth/register',{method:'POST',credentials:'include',
   headers:{'Content-Type':'application/json',...(claim?{'X-CSRF-Token':st.csrf}:{})},body:JSON.stringify({email,password,name,claim})});
  await this.accountSignedIn(api,r);
 },
 /** Ends a sign-in the phone has already forgotten but the server may not know about yet. */
 async retryRevocation(){
  try{
   const raw=await SecureStore.getItemAsync(PENDING);if(!raw)return;
   const {api,token}=JSON.parse(raw) as {api:string;token:string};
   const r=await request(api+'/api/v1/auth/sign-out',{method:'POST',headers:{Authorization:'Bearer '+token}},10000);
   // 401: the server no longer knows this token, which is what we wanted.
   if(r.ok||r.status===401)await SecureStore.deleteItemAsync(PENDING).catch(()=>{});
  }catch{/* offline: try again at the next start */}
 },
 /** Ends every sign-in of this account on every phone; throws if the server could not be reached. */
 async signOutEverywhere(){
  if(st.mode!=='account')return;
  const r=await request(st.api+'/api/v1/auth/sign-out-all',{method:'POST',headers:{Authorization:'Bearer '+st.token}},15000);
  if(!r.ok)throw new Error(t('Request failed (HTTP {status})',{status:r.status}));
 },
 async login(email:string,password:string,address?:string){
  const api=normaliseApi(address||st.api);
  const r=await request(api+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
  await this.accountSignedIn(api,r);
 },
 async acceptInvitation(email:string,password:string,name:string,code:string,address?:string){
  const api=normaliseApi(address||st.api);
  const r=await request(api+'/api/v1/auth/invitations/accept',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({email,password,name,code})});
  await this.accountSignedIn(api,r);
 },
 async selectWorkspace(tenantId:string){
  const api=st.api;
  const r=await request(api+'/api/v1/auth/workspaces/select',{method:'POST',headers:{Authorization:'Bearer '+st.token,'Content-Type':'application/json'},
   body:JSON.stringify({tenantId})});
  await this.accountSignedIn(api,r);
 },
 async accountSignedIn(api:string,r:Response){
  const data=await r.json().catch(()=>({}));
  if(!r.ok){
   const code=data?.detail?.code;
   if(r.status===429)throw new Error(t('Too many wrong passwords. Try again in {n} min.',{n:Math.max(1,Math.ceil((Number(data?.detail?.retryAfter)||60)/60))}));
   throw new Error(code==='INVALID_LOGIN'?t('Wrong e-mail or password.'):code==='EMAIL_TAKEN'?t('An account with this e-mail already exists. Sign in instead.')
    :code==='INVALID_EMAIL'?t('Enter a valid e-mail address.'):businessErrors[code]?t(businessErrors[code]):r.status===422?t('The password needs at least 8 characters.'):t('The server could not sign you in (HTTP {status}).',{status:r.status}));
  }
  const previous=await SecureStore.getItemAsync('yazzy-api')||defaultApi;
  // Another workspace holds other cars: start from an empty cache and pick a car again.
  const [tenant,savedAccount]=await Promise.all(['yazzy-tenant','yazzy-account'].map(key=>SecureStore.getItemAsync(key)));
  if(api!==previous||data.tenantId!==tenant||savedAccount!==JSON.stringify(data.account)){
   Object.assign(st,{mode:null,token:''});
   await clearCache();
   await Promise.all(['yazzy-vehicle','yazzy-configured'].map(k=>SecureStore.deleteItemAsync(k).catch(()=>{})));
  }
  await SecureStore.setItemAsync('yazzy-api',api);await SecureStore.setItemAsync('yazzy-tenant',String(data.tenantId||''));
  await SecureStore.setItemAsync('yazzy-account-token',data.token);await SecureStore.setItemAsync('yazzy-account',JSON.stringify(data.account));
  if(data.new)await SecureStore.setItemAsync('yazzy-welcome','1');
  else await SecureStore.deleteItemAsync('yazzy-welcome').catch(()=>{});
  await Promise.all(['yazzy-sandbox','yazzy-access','yazzy-refresh','yazzy-csrf','yazzy-access-password'].map(k=>SecureStore.deleteItemAsync(k).catch(()=>{})));
  const access:Access|null=data.role?{role:data.role,businessOnly:!!data.businessOnly}:null;
  if(access)await SecureStore.setItemAsync('yazzy-access-policy',JSON.stringify(access)).catch(()=>{});
  else await SecureStore.deleteItemAsync('yazzy-access-policy').catch(()=>{});
  Object.assign(st,{api,mode:'account',token:data.token,csrf:'',account:data.account,access});
 },
 /** Signs this phone out of its account; the e-mail and password sign it in again. */
 /** wipe: also removes this person's identity numbers, fines, certificate photos and weather position from the phone. */
 async signOut(wipe=true){
  // The server must end the sign-in too, or a copy of the token would stay valid. The token is written down first and
  // removed once the server confirms, so a lost connection (or a closed app) cannot leave it silently active:
  // retryRevocation() finishes the job at the next start.
  if(st.mode==='account'){await SecureStore.setItemAsync(PENDING,JSON.stringify({api:st.api,token:st.token})).catch(()=>{});void server.retryRevocation();}
  Object.assign(st,{mode:null,token:'',csrf:'',account:null,access:null});
  await Promise.all([clearCache(),wipe?wipePrivateData():Promise.resolve(),...['yazzy-account-token','yazzy-account','yazzy-sandbox','yazzy-access','yazzy-refresh','yazzy-csrf','yazzy-vehicle','yazzy-access-policy'].map(k=>SecureStore.deleteItemAsync(k).catch(()=>{}))]);
 },
 /** Forgets the sign-in but keeps the address, so connecting again only needs the button. */
 async disconnect(){
  if(st.mode==='demo')request(st.api+'/api/v1/auth/logout',{method:'POST',credentials:'include',headers:{'X-CSRF-Token':st.csrf}},10000).catch(()=>{});
  await Promise.all(['yazzy-sandbox','yazzy-access','yazzy-refresh','yazzy-csrf'].map(k=>SecureStore.deleteItemAsync(k).catch(()=>{})));
  Object.assign(st,{mode:null,token:'',csrf:''});
 },
 async call(path:string,body?:unknown,method?:'PATCH'|'PUT'|'DELETE'){
  const {api,mode,token}=st;
  const assertCurrent=()=>{
   if(st.api!==api||st.token!==token||st.mode!==mode)throw Object.assign(new Error(t('The workspace changed. Try again.')),{code:'SESSION_CHANGED'});
  };
  const send=async()=>{
   try{return await request(api+'/api/v1'+path,{method:method||(body?'POST':'GET'),credentials:'include',
    headers:{...(mode==='demo'?{'X-CSRF-Token':st.csrf}:{Authorization:'Bearer '+token}),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});}
   catch(e){assertCurrent();throw e;}
  };
  let r=await send(),value=await r.json().catch(()=>({}));
  // The session cookie lasts 8 hours; after that (or after a reinstall) sign back in once and repeat the request.
  if(mode==='demo'&&st.mode===mode&&st.api===api&&(r.status===401||value?.detail?.code==='CSRF_FAILED')){await relogin();r=await send();value=await r.json().catch(()=>({}));}
  assertCurrent();
  const code=value?.detail?.code;
  if(st.mode==='account'&&(r.status===401||code==='MEMBERSHIP_REVOKED')){
   await server.signOut(false);onExpired?.();throw Object.assign(new Error(t('Your sign-in has expired. Sign in again.')),{code:'SESSION_CHANGED'});
  }
  if(!r.ok)throw Object.assign(new Error(typeof code==='string'?code:t('Request failed (HTTP {status})',{status:r.status})),{code,status:r.status});
  return value;
 },
};

// Last-known server data on the phone, so every screen opens instantly (even while the server wakes up) and refreshes behind.
const dir=FileSystem.documentDirectory?FileSystem.documentDirectory+'yazzy-cache/':null;
let made:Promise<unknown>|null=null;
let cacheWrites=Promise.resolve();
export async function readCache<T>(key:string):Promise<T|null>{
 if(!dir)return null;
 try{return JSON.parse(await FileSystem.readAsStringAsync(dir+key+'.json')) as T;}catch{return null;}
}
export function writeCache(key:string,value:unknown){
 if(!dir)return Promise.resolve();
 cacheWrites=cacheWrites.then(async()=>{
  try{if(!made)made=FileSystem.makeDirectoryAsync(dir,{intermediates:true}).catch(()=>{});await made;await FileSystem.writeAsStringAsync(dir+key+'.json',JSON.stringify(value));}catch{/* a cache miss only costs a network round trip */}
 });
 return cacheWrites;
}
export function clearCache(){
 cacheWrites=cacheWrites.then(async()=>{if(dir)await FileSystem.deleteAsync(dir,{idempotent:true}).catch(()=>{});made=null;});
 return cacheWrites;
}
