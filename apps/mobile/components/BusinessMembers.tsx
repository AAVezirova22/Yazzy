import {useCallback,useEffect,useState} from 'react';
import {ActivityIndicator,Alert,Pressable,Share,StyleSheet,Text,TextInput,View} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type {components} from '@yazzy/api-client';
import {Button,Icon,ListRow,Notice,Section,Segment,useAction} from './kit';
import {locale,t} from './i18n';
import {businessErrors,server} from './server';
import {c,ui} from './theme';
import {iosSwipeBack,useSwipeBackAction} from './SwipeBack';

type Models=components['schemas'];
type Role=Models['InviteInput']['role'];
type Vehicle=Models['BusinessVehicle'];
type Member=Models['MemberView'];
type CreatedInvitation=Models['IssuedInvitation'];
type Device=Models['BusinessDevice'];
type Team=Models['BusinessTeam'];

export const roleName=(role:string)=>t(({OWNER:'Owner',FLEET_OWNER:'Fleet owner',FLEET_MANAGER:'Fleet manager',DRIVER:'Driver',TECHNICIAN:'Technician'} as Record<string,string>)[role]||role);
const roles=():[string,string][]=>[['DRIVER',roleName('DRIVER')],['FLEET_MANAGER',roleName('FLEET_MANAGER')]];
const errorMessage=(error:Error)=>t(businessErrors[error.message]||error.message);

export function BusinessMembers(){
 const [team,setTeam]=useState<Team|null>(null),[devices,setDevices]=useState<Device[]>([]),[error,setError]=useState(''),[loading,setLoading]=useState(true);
 const [tab,setTab]=useState('members'),[member,setMember]=useState<Member|null>(null),[device,setDevice]=useState<Device|null>(null);
 const [email,setEmail]=useState(''),[role,setRole]=useState<Role>('DRIVER'),[created,setCreated]=useState<CreatedInvitation|null>(null),[copied,setCopied]=useState(false);
 const [busy,run]=useAction();
 useSwipeBackAction(member||device?()=>{if(!busy){setMember(null);setDevice(null);}}:undefined);
 const action=(fn:()=>Promise<unknown>)=>run(async()=>{try{await fn();}catch(e){throw new Error(errorMessage(e as Error));}});
 const load=useCallback(async()=>{
  try{
   const [nextTeam,nextDevices]=await Promise.all([server.call('/business/members'),server.call('/business/devices')]);
   setTeam(nextTeam);setDevices(nextDevices);setError('');
  }catch(e){setError(errorMessage(e as Error));}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{void load();},[load]);
 const invite=async(address:string,nextRole:Role)=>{
  const result:CreatedInvitation=await server.call('/business/invitations',{email:address,role:nextRole});
  setCreated(result);setCopied(false);setEmail('');await load();
 };
 const newCode=(address:string,nextRole:Role)=>{
  const pending=team?.invitations.some(i=>i.email===address.trim().toLowerCase());
  if(!pending){void action(()=>invite(address,nextRole));return;}
  Alert.alert(t('Generate a new code?'),t('The previous code for this e-mail will expire immediately.'),[
   {text:t('Cancel'),style:'cancel'},{text:t('Generate code'),onPress:()=>{void action(()=>invite(address,nextRole));}},
  ]);
 };
 if(loading)return <ActivityIndicator color={c.blue} style={{padding:20}}/>;
 if(error)return <View style={s.stack}><Notice tone="error">{error}</Notice><Button kind="light" title={t('Try again')} onPress={()=>{setLoading(true);void load();}}/></View>;
 if(!team)return null;
 if(member)return <MemberEditor member={member} vehicles={team.vehicles} canInvite={team.canInvite} busy={busy} onBack={()=>setMember(null)}
  onSave={(nextRole,vehicleIds)=>action(async()=>{
   await server.call('/business/members/'+member.id,{vehicleIds,...(team.canInvite?{role:nextRole}:{})},'PATCH');setMember(null);await load();
  })}
  onRemove={()=>Alert.alert(t('Remove member?'),t('This member will lose access to the workspace and its vehicles.'),[
   {text:t('Cancel'),style:'cancel'},{text:t('Remove'),style:'destructive',onPress:()=>{void action(async()=>{
    await server.call('/business/members/'+member.id,undefined,'DELETE');setMember(null);await load();
   });}},
  ])}/>;
 if(device)return <DeviceEditor device={device} vehicles={team.vehicles} busy={busy} onBack={()=>setDevice(null)} onSave={vehicleId=>action(async()=>{
  await server.call('/business/devices/'+device.id+'/assignment',{vehicleId},'PUT');setDevice(null);await load();
 })}/>;
 return <View style={s.stack}>
  <Segment items={[["members",t('Members')],['devices',t('Devices')]]} value={tab} onChange={setTab}/>
  {tab==='members'?<>
   {team.canInvite?<View style={[ui.card,s.stack]}>
    <Text style={ui.title}>{t('Invite a member')}</Text>
    <TextInput accessibilityLabel={t('E-mail')} placeholder={t('E-mail')} placeholderTextColor={c.faint} style={[ui.input,{marginBottom:0}]}
     value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" maxLength={254}/>
    <Segment items={roles()} value={role} onChange={value=>setRole(value as Role)}/>
    <Button title={t('Generate code')} icon="person-add-outline" disabled={busy||!email.trim()} onPress={()=>newCode(email,role)}/>
   </View>:null}
   {created?<View style={[ui.card,s.stack]}>
    <Text style={ui.title}>{t('Invitation ready')}</Text>
    <Text style={ui.caption}>{created.email} · {roleName(created.role)} · {expiry(created.expiresAt)}</Text>
    <Text selectable style={ui.body}>{created.code}</Text>
    <Button kind="light" title={t(copied?'Code copied':'Copy code')} icon="copy-outline" disabled={busy}
     onPress={()=>action(async()=>{await Clipboard.setStringAsync(created.code);setCopied(true);})}/>
    <Button kind="light" title={t('Share invitation')} icon="share-outline" disabled={busy} onPress={()=>action(()=>Share.share({message:
     t('You have been invited to a Yazzy Business workspace. Open Yazzy, choose Join with an invitation, and enter this code and your invited e-mail.')+'\n\n'+created.code,
    }))}/>
    <Button kind="light" title={t('Done')} onPress={()=>setCreated(null)}/>
   </View>:null}
   <Section title={t('Members')}/>
   {!team.members.length?<Notice icon="people-outline">{t('No drivers have joined this workspace yet.')}</Notice>:null}
   {team.members.map(item=>{
    const assigned=team.vehicles.filter(v=>item.vehicleIds.includes(v.id)).map(v=>v.name);
    const caption=[item.email,roleName(item.role),item.role==='DRIVER'?(assigned.join(', ')||t('No vehicles assigned')):null].filter(Boolean).join(' · ');
    return <ListRow key={item.id} icon="person-outline" title={item.name||item.email||roleName(item.role)} caption={caption}
     onPress={item.editable&&!busy?()=>setMember(item):undefined}/>;
   })}
   {team.invitations.length?<Section title={t('Pending invitations')}/>:null}
   {team.invitations.map(item=><View key={item.id} style={[ui.card,s.stack]}>
    <Text style={ui.title}>{item.email}</Text><Text style={ui.caption}>{roleName(item.role)} · {expiry(item.expiresAt)}</Text>
    <Button kind="light" title={t('Generate new code')} icon="refresh-outline" disabled={busy} onPress={()=>newCode(item.email,item.role)}/>
    <Button kind="light" title={t('Cancel invitation')} disabled={busy} onPress={()=>Alert.alert(t('Cancel invitation?'),item.email,[
     {text:t('Back'),style:'cancel'},{text:t('Cancel invitation'),style:'destructive',onPress:()=>{void action(async()=>{
      await server.call('/business/invitations/'+item.id,undefined,'DELETE');if(created?.id===item.id)setCreated(null);await load();
     });}},
    ])}/>
   </View>)}
  </>:<>
   {!devices.length?<Notice icon="bluetooth">{t('Set up a recorder in Drive on a Business vehicle. It will appear here after it is paired.')}</Notice>:null}
   {devices.map(item=><ListRow key={item.id} icon="bluetooth" title={item.name}
    caption={item.vehicleId?item.lastVehicleName:t('Unassigned')+' · '+t('Last vehicle {name}',{name:item.lastVehicleName})}
    onPress={busy?undefined:()=>setDevice(item)}/>)}
  </>}
 </View>;
}

const expiry=(at:number)=>t('Expires {date}',{date:new Date(at*1000).toLocaleDateString(locale(),{day:'numeric',month:'short',year:'numeric'})});

function MemberEditor({member,vehicles,canInvite,busy,onBack,onSave,onRemove}:{member:Member;vehicles:Vehicle[];canInvite:boolean;busy:boolean;
 onBack:()=>void;onSave:(role:Role,ids:string[])=>void;onRemove:()=>void}){
 const [role,setRole]=useState(member.role as Role),[selected,setSelected]=useState(member.vehicleIds.filter(id=>vehicles.some(v=>v.id===id)));
 return <View style={s.stack}>
  <Button kind="light" title={t('Back to members')} icon={iosSwipeBack?undefined:'arrow-back'} disabled={busy} onPress={onBack}/>
  <View style={[ui.card,s.stack]}>
   <Text style={ui.title}>{member.name||member.email}</Text>
   {member.name&&member.email?<Text style={ui.caption}>{member.email}</Text>:null}
   {canInvite?<Segment items={roles()} value={role} onChange={value=>setRole(value as Role)}/>:null}
   {role==='DRIVER'?<>
    <Text style={ui.body}>{t('Assigned business vehicles')}</Text>
    {vehicles.map(v=><Choice key={v.id} label={v.name} selected={selected.includes(v.id)} disabled={busy}
     onPress={()=>setSelected(ids=>ids.includes(v.id)?ids.filter(id=>id!==v.id):[...ids,v.id])}/>)}
    {!vehicles.length?<Text style={ui.caption}>{t('No business vehicles to assign.')}</Text>:null}
   </>:<Text style={ui.caption}>{t('Fleet managers can access all Business vehicles and manage driver and device assignments.')}</Text>}
   <Button title={t('Save')} disabled={busy} onPress={()=>onSave(role,role==='DRIVER'?selected:[])}/>
   {canInvite?<Button kind="danger" title={t('Remove member')} disabled={busy} onPress={onRemove}/>:null}
  </View>
 </View>;
}

function DeviceEditor({device,vehicles,busy,onBack,onSave}:{device:Device;vehicles:Vehicle[];busy:boolean;onBack:()=>void;onSave:(id:string|null)=>void}){
 const [selected,setSelected]=useState(device.vehicleId);
 return <View style={s.stack}>
  <Button kind="light" title={t('Back to devices')} icon={iosSwipeBack?undefined:'arrow-back'} disabled={busy} onPress={onBack}/>
  <View style={[ui.card,s.stack]}>
   <Text style={ui.title}>{device.name}</Text>
   <Text style={ui.body}>{t('Stop and upload recordings on the recorder phone before moving the device. When you start again, select its new vehicle in Yazzy.')}</Text>
   <Choice label={t('Unassigned')} selected={selected===null} disabled={busy} onPress={()=>setSelected(null)} radio/>
   {vehicles.map(v=><Choice key={v.id} label={v.name} selected={selected===v.id} disabled={busy} onPress={()=>setSelected(v.id)} radio/>)}
   <Button title={t('Save assignment')} disabled={busy||device.vehicleId===selected} onPress={()=>onSave(selected)}/>
  </View>
 </View>;
}

function Choice({label,selected,disabled,onPress,radio=false}:{label:string;selected:boolean;disabled:boolean;onPress:()=>void;radio?:boolean}){
 return <Pressable accessibilityRole={radio?'radio':'checkbox'} accessibilityState={{checked:selected,disabled}} disabled={disabled} onPress={onPress}
  style={({pressed})=>[s.choice,pressed&&{opacity:0.65}]}>
  <Icon name={radio?(selected?'radio-button-on':'radio-button-off'):(selected?'checkbox':'square-outline')} size={20} color={selected?c.blue:c.muted}/>
  <Text style={[ui.body,{flex:1}]}>{label}</Text>
 </Pressable>;
}

const s=StyleSheet.create({
 stack:{gap:10},
 choice:{minHeight:44,flexDirection:'row',alignItems:'center',gap:10,borderBottomColor:c.line,borderBottomWidth:StyleSheet.hairlineWidth},
});
