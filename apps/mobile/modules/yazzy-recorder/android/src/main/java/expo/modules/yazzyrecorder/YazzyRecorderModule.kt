package expo.modules.yazzyrecorder

import android.Manifest
import android.app.*
import android.bluetooth.*
import android.bluetooth.le.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.*
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.min
import kotlin.math.pow

class YazzyRecorderModule:Module(){
 override fun definition()=ModuleDefinition {
  Name("YazzyRecorder")
  // Re-arm after the app is opened again: the recorder keeps waiting for the adapter until it is stopped on purpose.
  // Otherwise finish uploading whatever an earlier recording left on the phone.
  OnCreate{appContext.reactContext?.let{c->if(RecorderManager.isArmed(c)&&RecorderSecret.read(c)!=null){try{val intent=Intent(c,RecordingService::class.java);if(Build.VERSION.SDK_INT>=26)c.startForegroundService(intent)else c.startService(intent)}catch(_:Exception){}}else try{val r=RecorderManager.get(c);if(r.store.count()>0)r.sync(true)}catch(_:Exception){}}}
  AsyncFunction("discover") Coroutine { -> val r=RecorderManager.get(appContext.reactContext!!);r.scan();delay(5000);r.stopScan();r.devices()}
  AsyncFunction("inspect") Coroutine {id:String->RecorderManager.get(appContext.reactContext!!).inspect(id)}
  AsyncFunction("configure"){json:String->val c=appContext.reactContext!!;val config=JSONObject(json);for(key in listOf("apiUrl","deviceId","assignmentId","deviceToken","peripheralId","serviceUuid","writeUuid","notifyUuid"))require(config.getString(key).isNotEmpty());val r=RecorderManager.get(c);check(!r.recording){"Stop recording before changing the adapter"}
   // Queued samples belong to the saved device and assignment, so only a change of those needs an empty queue; re-picking characteristics does not.
   val previous=RecorderSecret.read(c);val sameAssignment=previous!=null&&listOf("apiUrl","deviceId","assignmentId","deviceToken").all{previous.optString(it)==config.getString(it)}
   check(sameAssignment||r.store.count()==0){"Stop and upload queued samples before changing assignment"};RecorderSecret.save(c,json);if(!sameAssignment)r.resetProfile()}
  // startService returns a ComponentName, which cannot cross to JS; return nothing so the call resolves.
  AsyncFunction("start"){val c=appContext.reactContext!!;val intent=Intent(c,RecordingService::class.java);if(Build.VERSION.SDK_INT>=26)c.startForegroundService(intent)else c.startService(intent);Unit}
  AsyncFunction("reconnect") Coroutine { -> RecorderManager.get(appContext.reactContext!!).reconnect()}
  // Opens Android's package installer for a downloaded update without waiting for a result: an installer that never
  // answers (closed from recents, a parse error) can then never block the next attempt.
  AsyncFunction("openInstaller"){uri:String->val c=appContext.reactContext!!
   c.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(android.net.Uri.parse(uri),"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))}
  AsyncFunction("lastLocation"){RecorderManager.get(appContext.reactContext!!).lastLocation()}
  // Battery saver can switch GPS off while the screen is off (PowerManager location power save mode); then the
  // recorder gets no positions and the route turns into straight lines. The app warns while this is the case.
  AsyncFunction("gpsLimitedByPowerSaving"){
   val pm=appContext.reactContext!!.getSystemService(Context.POWER_SERVICE) as PowerManager
   pm.isPowerSaveMode&&Build.VERSION.SDK_INT>=28&&pm.locationPowerSaveMode in setOf(PowerManager.LOCATION_MODE_GPS_DISABLED_WHEN_SCREEN_OFF,PowerManager.LOCATION_MODE_ALL_DISABLED_WHEN_SCREEN_OFF,PowerManager.LOCATION_MODE_THROTTLE_REQUESTS_WHEN_SCREEN_OFF)
  }
  AsyncFunction("stop"){val c=appContext.reactContext!!;RecorderManager.get(c).stop();c.stopService(Intent(c,RecordingService::class.java));Unit}
  AsyncFunction("sync"){RecorderManager.get(appContext.reactContext!!).sync(true)}
  AsyncFunction("reset"){val c=appContext.reactContext!!;RecorderManager.get(c).reset();c.stopService(Intent(c,RecordingService::class.java));Unit}
  AsyncFunction("snapshot"){RecorderManager.get(appContext.reactContext!!).snapshot()}
 }
}

class RecordingService:Service(){
 override fun onBind(intent:Intent?) :IBinder? =null
 override fun onStartCommand(intent:Intent?,flags:Int,startId:Int):Int {
  if(intent?.action=="STOP"){RecorderManager.get(this).stop();stopSelf();return START_NOT_STICKY}
  val channel="yazzy-recording"
  if(Build.VERSION.SDK_INT>=26)getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(channel,"Vehicle recording",NotificationManager.IMPORTANCE_LOW))
  val stop=PendingIntent.getService(this,1,Intent(this,RecordingService::class.java).setAction("STOP"),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  val notification=Notification.Builder(this,channel).setContentTitle("Yazzy is recording your vehicle").setContentText("Read-only diagnostics. Tap Stop to end recording.").setSmallIcon(android.R.drawable.ic_menu_mylocation).setOngoing(true).addAction(Notification.Action.Builder(null,"Stop",stop).build()).build()
  // Started at boot or after an update, Android may refuse the location type until the app is opened again; record
  // over Bluetooth meanwhile rather than crash.
  if(Build.VERSION.SDK_INT>=29){try{startForeground(42,notification,android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)}
   catch(e:SecurityException){startForeground(42,notification,android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)}}
  else startForeground(42,notification)
  try{RecorderManager.get(this).start()}catch(e:Exception){RecorderManager.get(this).error="Start failed: check Bluetooth and location permissions";stopSelf()}
  return START_STICKY
 }
 // Android ends the service on its own too (an app update, memory pressure): that pauses recording but keeps it
 // armed, so it resumes by itself (START_STICKY, RestartReceiver, the next app launch). Only Stop disarms it.
 override fun onDestroy(){RecorderManager.get(this).suspend();super.onDestroy()}
}

@Suppress("MissingPermission","DEPRECATION")
class RecorderManager private constructor(private val context:Context):BluetoothGattCallback(),LocationListener {
 companion object { fun isArmed(c:Context)=c.applicationContext.getSharedPreferences("yazzy-armed",Context.MODE_PRIVATE).getBoolean("armed",false); @Volatile private var instance:RecorderManager?=null; fun get(c:Context):RecorderManager=instance?:synchronized(this){instance?:RecorderManager(c.applicationContext).also{instance=it}} }
 val store=RecorderStore(context)
 private val handler=Handler(Looper.getMainLooper())
 private val network=Executors.newSingleThreadExecutor()
 private val manager=context.getSystemService(BluetoothManager::class.java)
 private val adapter get()=manager.adapter
 private val location=context.getSystemService(LocationManager::class.java)
 private val seen=mutableMapOf<String,ScanResult>()
 private val names=mutableMapOf<String,String>()
 private var gatt:BluetoothGatt?=null
 private var discovered=listOf<Map<String,Any>>()
 @Volatile private var inspecting:CompletableDeferred<List<Map<String,Any>>>?=null
 private var writing:BluetoothGattCharacteristic?=null
 private var config:JSONObject?=null
 @Volatile var recording=false
 @Volatile private var connected=false
 @Volatile var error:String?=null
 private val signals=mutableMapOf<String,Double>()
 private val armedPrefs=context.getSharedPreferences("yazzy-armed",Context.MODE_PRIVATE)
 @Volatile private var locating=false
 private val tripPrefs=context.getSharedPreferences("yazzy-trip-state",Context.MODE_PRIVATE)
 private val trip=TripState(state=tripPrefs.getString("state","IDLE")?:"IDLE",start=tripPrefs.getString("start",null)?.toDoubleOrNull(),last=tripPrefs.getString("last",null)?.toDoubleOrNull())
 private var setup=ArrayDeque<String>()
 // The car report: identification and diagnostics read once per connection, refreshed every 3 minutes, kept across restarts.
 private var identify=ArrayDeque<String>()
 private var nextReportAt=0L
 // Toyota hybrid battery reads (ElmDecoder.hybridReads) run once a minute. While they have moved the adapter off the
 // broadcast address, a lost reply must not leave it there: the standard polls would then go to the hybrid unit.
 private var nextHybridAt=0L
 private var headerMoved=false
 // Moving with the engine at 0 rpm only happens in a hybrid or electric car; each sighting (at most one per 30 s) is counted.
 private var lastRpm=-1.0
 private var lastRpmAt=0L
 private var lastElectricAt=0L
 private val reportPrefs=context.getSharedPreferences("yazzy-car-profile",Context.MODE_PRIVATE)
 private var profile=runCatching{JSONObject(reportPrefs.getString("profile",null)?:"{}")}.getOrDefault(JSONObject())
 @Volatile private var profileJson:String?=reportPrefs.getString("profile",null)
 // Where the car is: the last GPS fix taken while the car was moving or its engine ran, so the phone is still inside it.
 // Fixes after that (car switched off, you walking away while Bluetooth still reaches) never move the spot.
 @Volatile private var parkedJson:String?=reportPrefs.getString("parked",null)
 @Volatile private var lastMovingAt=0L
 // Ignition as the phone sees it: on with the first speed or RPM answer, off when the car stops answering while
 // standing still (switched off). The markers let the server start and close trips without waiting for a later drive.
 private var ignitionOn=false
 private var lastEcuAt=0L
 private var lastSpeed=0.0
 // A dropped Bluetooth link is not the car being switched off (it drops at red lights too), so it writes no
 // ignition-off marker: the server would end the trip there. Readings resume on reconnect; a car that really was
 // switched off shows as a long silence while standing.
 private fun linkLost(){ignitionOn=false;sync(true)}
 private fun ignitionOff(){if(!ignitionOn)return;ignitionOn=false;uploadCodes(true);if(lastSpeed<=1)try{store.enqueue("IGNITION",0,"bool")}catch(_:Exception){};sync(true)}
 // Fault codes: what the car reports as stored (03), pending (07) and permanent (0A) is uploaded as DTC readings the first
 // time it is read on a connection (a new code mid-drive goes up when it first shows) and again when the drive ends
 // (ignition off or Stop), so the server's diagnostics list has them after a real drive. Only codes read on this connection are sent.
 // stop() runs on the caller's thread while readings arrive on the handler, so these are thread-safe collections.
 private val codesRead=java.util.concurrent.ConcurrentHashMap<String,List<String>>()
 private val codesSent=java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
 private fun uploadCodes(everything:Boolean){
  for(code in codesRead.values.flatten().distinct()){
   if(!everything&&code in codesSent)continue
   try{store.enqueue("DTC",code,"code");codesSent.add(code)}catch(_:Exception){/* a full queue is reported by the next reading */}
  }
 }
 fun resetProfile(){handler.post{profile=JSONObject();profileJson=null;parkedJson=null;reportPrefs.edit().clear().apply()}}
 private var supported=mutableSetOf<String>()
 // An adapter that stays powered stays connected while the car is off; asked then, the car only reports what its
 // sleeping gateway answers (voltage, outside air), never speed or rpm. So while those two are missing, ask again.
 private var nextScanAt=0L
 private val RESCAN_MS=30000L
 private var pollIndex=0
 private var inFlight:String?=null
 private var sentAt=0L
 private var buffer=""
 private var failures=0
 @Volatile private var answered=false
 @Volatile private var lastObdAt=0L
 @Volatile private var syncing=false
 @Volatile private var syncFailures=0
 @Volatile private var nextSync=0L
 @Volatile private var lastSyncAt=0L
 // Upload problems are kept apart from adapter errors so a successful upload can clear its own message.
 @Volatile var uploadError:String?=null
 private val retry=Runnable{sync()}
 private val scanCallback=object:ScanCallback(){override fun onScanResult(type:Int,result:ScanResult){synchronized(seen){seen[result.device.address]=result;
  // The advertised name needs no BLUETOOTH_CONNECT permission and often arrives only in the scan response, so remember it.
  val advertised=result.scanRecord?.deviceName?.trim();if(!advertised.isNullOrEmpty())names[result.device.address]=advertised}}}
 // Scanning is fine while the recorder only waits for the adapter; it is refused only while connected to it.
 fun scan(){check(!(recording&&connected)){"Already connected to your adapter. Stop recording on the Record tab to look for another one"};check(adapter?.isEnabled==true){"Bluetooth is off. Turn it on and try again"};synchronized(seen){seen.clear();names.clear()};adapter.bluetoothLeScanner.startScan(scanCallback)}
 fun stopScan(){adapter?.bluetoothLeScanner?.stopScan(scanCallback)}
 fun devices():List<Map<String,Any>> = synchronized(seen){seen.values.map{mapOf("id" to it.device.address,"name" to (names[it.device.address]?:runCatching{it.device.name}.getOrNull()?.trim()?:""),"rssi" to it.rssi)}}
 /** Connects, lists the adapter's characteristics and disconnects. Fails with a reason instead of returning an empty list. */
 suspend fun inspect(id:String):List<Map<String,Any>>{
  check(!recording){"Auto-connect is on with your saved adapter. Turn it off on the Record tab before setting up another adapter"}
  check(adapter?.isEnabled==true){"Bluetooth is off or unavailable"}
  inspecting?.completeExceptionally(IllegalStateException("Superseded by a new inspection"))
  val result=CompletableDeferred<List<Map<String,Any>>>();inspecting=result;discovered=emptyList()
  handler.post{try{gatt?.close();gatt=adapter.getRemoteDevice(id).connectGatt(context,false,this,BluetoothDevice.TRANSPORT_LE)}catch(e:Exception){result.completeExceptionally(IllegalStateException("Adapter not found. Scan again and retry"))}}
  try{return withTimeout(15000){result.await()}}
  catch(e:TimeoutCancellationException){throw IllegalStateException("Timed out connecting to the adapter. Close other apps that may hold it (for example VgateFwUpdater), then retry")}
  finally{if(inspecting===result)inspecting=null;handler.post{if(!recording){gatt?.disconnect();gatt?.close();gatt=null}}}
 }
 fun snapshot():Map<String,Any?> = mapOf("recording" to recording,"connected" to connected,"configured" to (RecorderSecret.read(context)!=null),"waitingForAdapter" to (recording&&!connected),"queued" to store.count(),"error" to listOfNotNull(error,uploadError).joinToString("\n").ifEmpty{null},"signals" to synchronized(signals){signals.toMap()},"qualification" to "PENDING_DEVICE_TEST","tripState" to trip.snapshot(System.currentTimeMillis()/1000.0),"profile" to profileJson,"parked" to parkedJson)
 /** Arms the recorder: it connects to the saved adapter now, or whenever the adapter next powers on, until stopped. */
 fun start(){if(recording)return;config=RecorderSecret.read(context)?:error("Configure the recorder first");recording=true;error=null;armedPrefs.edit().putBoolean("armed",true).apply();handler.post{try{connect(true)}catch(e:SecurityException){error="Bluetooth permission needed: open the app and allow nearby devices";recording=false;return@post};handler.removeCallbacks(ticker);handler.post(ticker)}}
 // autoConnect keeps one passive connection request open, so the phone links up when the adapter powers on without scanning or draining the battery.
 // autoConnect=false links up within seconds when the adapter is advertising but gives up after ~30 s; then the
 // disconnect handler falls back to autoConnect, which waits indefinitely but which some phones run only now and then.
 private fun connect(direct:Boolean=false){val c=config?:return;gatt?.close();gatt=adapter.getRemoteDevice(c.getString("peripheralId")).connectGatt(context,!direct,this,BluetoothDevice.TRANSPORT_LE)}
 @Volatile private var finding:CompletableDeferred<Boolean>?=null
 private val findCallback=object:ScanCallback(){override fun onScanResult(type:Int,result:ScanResult){if(result.device.address.equals(config?.optString("peripheralId"),true))finding?.complete(true)}}
 /**
  * "Connect now": looks for the saved adapter for up to 10 s and connects straight away when it advertises, instead of
  * waiting for Android's background auto-connect. A scan also refreshes Android's device cache, which auto-connect needs
  * after a phone restart. Returns whether the adapter was found (or already connected).
  */
 suspend fun reconnect():Boolean{
  if(!recording||connected)return connected
  check(adapter?.isEnabled==true){"Bluetooth is off. Turn it on and try again"}
  val id=config?.optString("peripheralId")?.takeIf{it.isNotEmpty()}?:return false
  val found=CompletableDeferred<Boolean>();finding?.complete(false);finding=found
  val scanner=adapter.bluetoothLeScanner
  scanner.startScan(listOf(ScanFilter.Builder().setDeviceAddress(id).build()),ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(),findCallback)
  val seen=try{withTimeout(10000){found.await()}}catch(e:TimeoutCancellationException){false}finally{if(finding===found)finding=null;runCatching{scanner.stopScan(findCallback)}}
  if(seen)handler.post{if(recording&&!connected)try{connect(true)}catch(_:SecurityException){error="Bluetooth permission needed: open the app and allow nearby devices"}}
  return seen
 }
 // GPS only runs while the adapter answers, so waiting for the car costs no battery and never records the phone wandering around.
 // Battery saver can switch GPS off while the screen is off; Wi-Fi and cell positions (network) keep coming, and the
 // passive provider hands over fixes other apps (navigation) get. Those fill the holes; see onLocationChanged.
 private fun startLocation(){if(locating)return;try{location.requestLocationUpdates(LocationManager.GPS_PROVIDER,2000,3f,this,Looper.getMainLooper());locating=true}catch(e:SecurityException){error="Location permission needed: GPS not recorded"}catch(e:Exception){error="GPS unavailable; OBD capture continues"}
  if(locating)for((provider,every) in listOf(LocationManager.NETWORK_PROVIDER to 5000L,LocationManager.PASSIVE_PROVIDER to 1000L))runCatching{if(provider==LocationManager.PASSIVE_PROVIDER||location.isProviderEnabled(provider))location.requestLocationUpdates(provider,every,0f,this,Looper.getMainLooper())}}
 @Volatile private var lastGpsFixAt=0L
 @Volatile private var lastFixTime=0L
 private fun stopLocation(){if(!locating)return;location.removeUpdates(this);locating=false}
 /** The phone's newest known position from any provider, without switching GPS on; null without permission. */
 fun lastLocation():Map<String,Any>?=try{listOf(LocationManager.GPS_PROVIDER,LocationManager.NETWORK_PROVIDER,"fused").mapNotNull{runCatching{location.getLastKnownLocation(it)}.getOrNull()}.maxByOrNull{it.time}?.let{mapOf("latitude" to it.latitude,"longitude" to it.longitude,"accuracy" to it.accuracy.toDouble(),"at" to it.time/1000.0)}}catch(_:SecurityException){null}
 /** Forgets the pairing and drops the readings that were never uploaded, as after a fresh install. Unlike stop(),
  *  nothing is uploaded first: this is for readings no server can take any more, e.g. after moving to a new server. */
 fun reset(){ignitionOn=false;armedPrefs.edit().putBoolean("armed",false).apply();recording=false;connected=false;handler.removeCallbacks(ticker);stopLocation();gatt?.disconnect();gatt?.close();gatt=null;trip.stop(System.currentTimeMillis()/1000.0);tripPrefs.edit().clear().putString("state","CLOSED").apply();RecorderSecret.clear(context);store.clear();resetProfile()}
 /** Lets go of the adapter without ending the trip or disarming: recording picks up where it left off on restart. */
 fun suspend(){ignitionOn=false;recording=false;connected=false;handler.removeCallbacks(ticker);stopLocation();gatt?.disconnect();gatt?.close();gatt=null;sync(true)}
 fun stop(){if(recording)uploadCodes(true);if(recording)try{store.enqueue("USER_STOP",1,"bool")}catch(_:Exception){};ignitionOn=false;armedPrefs.edit().putBoolean("armed",false).apply();recording=false;connected=false;handler.removeCallbacks(ticker);stopLocation();gatt?.disconnect();gatt?.close();gatt=null;trip.stop(System.currentTimeMillis()/1000.0);tripPrefs.edit().clear().putString("state","CLOSED").apply();store.newSession();sync(true)}
 override fun onConnectionStateChange(g:BluetoothGatt,status:Int,newState:Int){handler.post{if(newState==BluetoothProfile.STATE_CONNECTED)g.discoverServices() else if(newState==BluetoothProfile.STATE_DISCONNECTED){inspecting?.completeExceptionally(IllegalStateException(if(status==BluetoothGatt.GATT_SUCCESS)"The adapter disconnected during inspection" else "Could not connect to the adapter (Bluetooth status $status)"));if(g!==gatt)return@post;val was=connected;linkLost();connected=false;inFlight=null;stopLocation();if(was)error="Bluetooth disconnected; waiting for the adapter to come back";if(recording)handler.postDelayed({if(recording&&gatt===g)connect()},5000)}}}
 override fun onServicesDiscovered(g:BluetoothGatt,status:Int){handler.post{
  if(status!=BluetoothGatt.GATT_SUCCESS){error="Service discovery failed";inspecting?.completeExceptionally(IllegalStateException("Service discovery failed (Bluetooth status $status)"));return@post}
  discovered=g.services.flatMap{s->s.characteristics.map{c->mapOf("service" to s.uuid.toString(),"uuid" to c.uuid.toString(),"write" to (c.properties and (BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE)!=0),"notify" to (c.properties and (BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_INDICATE)!=0))}}
  if(!recording){if(discovered.isEmpty())inspecting?.completeExceptionally(IllegalStateException("The adapter exposed no characteristics")) else inspecting?.complete(discovered);g.disconnect();return@post}
  val c=config?:return@post;val service=g.getService(UUID.fromString(c.getString("serviceUuid")))
  writing=service?.getCharacteristic(UUID.fromString(c.getString("writeUuid")))
  val notify=service?.getCharacteristic(UUID.fromString(c.getString("notifyUuid")))
  if(writing==null||notify==null){error="Selected GATT characteristics are unavailable";return@post}
  g.setCharacteristicNotification(notify,true)
  val descriptor=notify.getDescriptor(UUID.fromString("00002902-0000-1000-8000-00805f9b34fb"))
  if(descriptor==null){error="Notification descriptor missing";return@post}
  descriptor.value=if(notify.properties and BluetoothGattCharacteristic.PROPERTY_NOTIFY!=0)BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE else BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
  g.writeDescriptor(descriptor)
 }}
 override fun onDescriptorWrite(g:BluetoothGatt,d:BluetoothGattDescriptor,status:Int){handler.post{if(status==BluetoothGatt.GATT_SUCCESS){connected=true;lastObdAt=SystemClock.elapsedRealtime();error=null;if(recording)startLocation();codesRead.clear();codesSent.clear();setup=ArrayDeque(ElmDecoder.setup);identify.clear();nextReportAt=0L;nextHybridAt=0L;headerMoved=false;lastRpm=-1.0;supported.clear();buffer="";inFlight=null;failures=0;answered=false}else error="Notification subscription failed"}}
 override fun onCharacteristicChanged(g:BluetoothGatt,c:BluetoothGattCharacteristic){val bytes=c.value?.copyOf()?:return;handler.post{receive(bytes)}}
 private fun receive(bytes:ByteArray){val command=inFlight?:return;buffer+=bytes.toString(Charsets.US_ASCII);if(buffer.length>8192){buffer="";inFlight=null;error="Malformed adapter response";return};if(!buffer.contains('>'))return;val frame=buffer.substringBefore('>');buffer="";inFlight=null;failures=0;answered=true;lastObdAt=SystemClock.elapsedRealtime()
  if(command=="ATSH7DF")headerMoved=false
  if(command in ElmDecoder.setup&&command.startsWith("01")){
   val engine="0C" in supported||"0D" in supported
   supported.addAll(ElmDecoder.supported(frame.replace('\r','\n'),command))
   // The car just woke up: read the whole car report again (VIN, codes, readiness) on the next round.
   if(!engine&&("0C" in supported||"0D" in supported))nextReportAt=0
  }
  if(ElmDecoder.isReport(command))try{
   ElmDecoder.profile(frame,command,profile)
   if(command=="ATRV"&&profile.has("batteryVoltage"))synchronized(signals){signals["ADAPTER_VOLTAGE"]=profile.getDouble("batteryVoltage")}
   // The hybrid unit's own charge reading stands in when the car does not share PID 5B; shown live, not uploaded.
   if(command=="221F5B"&&"5B" !in supported)profile.optJSONObject("hv")?.takeIf{it.has("soc")}?.let{hv->synchronized(signals){signals["HYBRID_BATTERY"]=hv.getDouble("soc")}}
   profile.put("readAt",System.currentTimeMillis()/1000.0).put("supported",org.json.JSONArray(supported.sorted()))
   profileJson=profile.toString();reportPrefs.edit().putString("profile",profileJson).apply()
   if(command=="03"||command=="07"||command=="0A"){
    profile.optJSONArray(when(command){"03"->"stored";"07"->"pending";else->"permanent"})?.let{a->codesRead[command]=List(a.length()){a.getString(it)}}
    uploadCodes(false)
   }
  }catch(_:Exception){/* a malformed reply only leaves that line of the report empty */}
  for((signal,value,unit) in ElmDecoder.decode(frame.replace('\r','\n'),command)){synchronized(signals){signals[signal]=value};if(signal=="ENGINE_RPM"){lastRpm=value;lastRpmAt=SystemClock.elapsedRealtime()};if(signal=="VEHICLE_SPEED")electricDrive(value);if(signal=="VEHICLE_SPEED"||signal=="ENGINE_RPM"){lastEcuAt=SystemClock.elapsedRealtime();if(signal=="VEHICLE_SPEED")lastSpeed=value;if(value>0)lastMovingAt=lastEcuAt;if(!ignitionOn){ignitionOn=true;try{store.enqueue("IGNITION",1,"bool")}catch(_:Exception){}}};if(signal !in ElmDecoder.uploaded)continue;if(signal=="VEHICLE_SPEED"){trip.observe(System.currentTimeMillis()/1000.0,value,null);tripPrefs.edit().putString("state",trip.state).putString("start",trip.start?.toString()).putString("last",trip.last?.toString()).apply()};try{store.enqueue(signal,value,unit)}catch(_:Exception){error="Queue full; recording stopped";stop();return}}
  handler.postDelayed({poll()},20)
 }
 private fun electricDrive(speed:Double){
  val now=SystemClock.elapsedRealtime()
  if(speed<20||lastRpm!=0.0||now-lastRpmAt>2000||now-lastElectricAt<30000)return
  lastElectricAt=now
  try{profile.put("electricDrive",profile.optInt("electricDrive")+1);profileJson=profile.toString();reportPrefs.edit().putString("profile",profileJson).apply()}catch(_:Exception){}
 }
 // Uploads go out every 5 s while recording: each one empties the queue, and fewer, larger batches keep a small server responsive.
 private val ticker=object:Runnable {override fun run(){if(!recording)return;if(ignitionOn&&SystemClock.elapsedRealtime()-lastEcuAt>20000)ignitionOff();if(SystemClock.elapsedRealtime()-lastSyncAt>=5000)sync();poll();handler.postDelayed(this,500)}}
 /** Sends the next command only when none is in flight. Called by the 0.5 s watchdog and straight after each reply. */
 private fun poll(){if(!recording||!connected)return
  val ch=writing?:run{error="Write characteristic not found on the adapter; re-select it on the Connect tab";return}
  if(inFlight!=null){if(SystemClock.elapsedRealtime()-sentAt>8000){inFlight=null;buffer="";failures++;error=if(answered)"Diagnostic timeout; capture gap" else "Adapter not answering on this channel. Stop, then pick the recommended write/notify pair on Drive › Adapter";if(headerMoved){identify.removeAll{it in ElmDecoder.hybridReads};ElmDecoder.hybridEnd.reversed().forEach{identify.addFirst(it)}};if(failures>=3)gatt?.disconnect()};return}
  if(setup.isEmpty()&&"0C" !in supported&&"0D" !in supported&&SystemClock.elapsedRealtime()>=nextScanAt){
   setup=ArrayDeque(ElmDecoder.setup.filter{it.startsWith("01")});nextScanAt=SystemClock.elapsedRealtime()+RESCAN_MS}
  if(setup.isEmpty()&&identify.isEmpty()&&supported.isNotEmpty()&&SystemClock.elapsedRealtime()>=nextReportAt){identify=ArrayDeque(ElmDecoder.identify(supported,full=nextReportAt==0L));nextReportAt=SystemClock.elapsedRealtime()+180000}
  if(setup.isEmpty()&&identify.isEmpty()&&SystemClock.elapsedRealtime()>=nextHybridAt&&("0C" in supported||"0D" in supported)&&ElmDecoder.asksHybrid(profile)){identify=ArrayDeque(ElmDecoder.hybridReads);nextHybridAt=SystemClock.elapsedRealtime()+60000}
  val command=if(setup.isNotEmpty())setup.removeFirst()else if(identify.isNotEmpty())identify.removeFirst()else{
   val polls=ElmDecoder.pids.filter{it in supported};if(polls.isEmpty()){error="No supported PIDs detected";return}
   // Speed and RPM drive trip detection, so they are polled every cycle; the remaining PIDs rotate in between.
   val fast=ElmDecoder.fastPids.filter{it in supported};val slow=polls.filter{it !in fast}
   val n=pollIndex++;val slot=n%(fast.size+1)
   "01"+(if(fast.isNotEmpty()&&(slot<fast.size||slow.isEmpty()))fast[slot%fast.size] else slow[(n/(fast.size+1))%slow.size])}
  if(!ElmDecoder.allowed(command))return;if(command.startsWith("ATSH")&&command!="ATSH7DF")headerMoved=true;inFlight=command;sentAt=SystemClock.elapsedRealtime();ch.writeType=if(ch.properties and BluetoothGattCharacteristic.PROPERTY_WRITE!=0)BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT else BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE;ch.value=(command+"\r").toByteArray(Charsets.US_ASCII);if(gatt?.writeCharacteristic(ch)!=true){inFlight=null;error="GATT write failed"}
 }
 override fun onLocationChanged(fix:Location){if(!recording||(!connected&&SystemClock.elapsedRealtime()-lastObdAt>20000))return
  // The same fix can arrive twice (our GPS request and the passive one). Network fixes only count while GPS is silent.
  if(fix.time==lastFixTime)return;lastFixTime=fix.time
  val source=fix.provider?:LocationManager.GPS_PROVIDER
  if(source==LocationManager.GPS_PROVIDER)lastGpsFixAt=SystemClock.elapsedRealtime() else if(SystemClock.elapsedRealtime()-lastGpsFixAt<10000)return
  val age=(SystemClock.elapsedRealtimeNanos()-fix.elapsedRealtimeNanos)/1e9
  if(age<=10&&fix.accuracy<=100&&SystemClock.elapsedRealtime()-lastMovingAt<=15000){parkedJson=JSONObject().put("latitude",fix.latitude).put("longitude",fix.longitude).put("accuracy",fix.accuracy.toDouble()).put("at",System.currentTimeMillis()/1000.0).toString();reportPrefs.edit().putString("parked",parkedJson).apply()}
 val position=JSONObject().put("latitude",fix.latitude).put("longitude",fix.longitude).put("accuracy",fix.accuracy.toDouble()).put("fixAge",age.coerceAtLeast(0.0)).put("validFix",age<=10).put("provider","PHONE").put("source",source);try{store.enqueue("GPS",position,"deg")}catch(_:Exception){error="Queue full; recording stopped";stop()}}
 override fun onProviderDisabled(provider:String){if(provider==LocationManager.GPS_PROVIDER)error="GPS unavailable; OBD capture continues"}
 /**
  * Uploads queued readings batch after batch until the queue is empty. Runs every 5 s while recording, straight
  * after a stop and when the app opens; after a failure it retries with backoff, also when nothing is recording,
  * so a finished drive always reaches the server. force skips the backoff (Upload now, stop, app start).
  */
 fun sync(force:Boolean=false){
  if(syncing||(!force&&SystemClock.elapsedRealtime()<nextSync))return
  val c=RecorderSecret.read(context)?:return
  syncing=true;lastSyncAt=SystemClock.elapsedRealtime();handler.removeCallbacks(retry)
  network.execute{
   try{
    while(true){
     val (id,body)=store.batch(c,500)?:break
     val (code,answer)=post(c,body)
     if(code==202&&runCatching{JSONObject(answer).optBoolean("accepted")}.getOrDefault(false)){store.ack(id);syncFailures=0;nextSync=0;uploadError=null}
     // 422 and a 409 that is not a passing write conflict are final for this exact batch: resending it can never succeed and would block every reading queued behind it. A concurrent-write conflict is temporary: the batch stays queued and is retried.
     else if((code==409&&!answer.contains("CONCURRENT_WRITE_CONFLICT"))||code==422){val n=runCatching{JSONObject(body).getJSONArray("samples").length()}.getOrDefault(0);store.ack(id);uploadError="Skipped $n readings the server cannot accept (${reason(code,answer)})"}
     else throw IllegalStateException("Server refused the upload (${reason(code,answer)})")
     // While recording, new readings keep arriving: leave a part-batch for the next round instead of a stream of tiny uploads.
     if(recording&&store.count()<500)break
    }
   }catch(e:Exception){
    syncFailures++;val wait=min(300000.0,2.0.pow(min(syncFailures,8))*1000).toLong();nextSync=SystemClock.elapsedRealtime()+wait
    uploadError=when(e){is java.net.SocketTimeoutException->"Upload timed out: the server is busy or waking up";is java.io.IOException->"Upload waiting for an internet connection";else->e.message?:"Upload failed"}+". Readings stay on the phone and are retried automatically."
    if(!recording)handler.postDelayed(retry,wait)
   }finally{syncing=false}
  }
 }
 private fun post(c:JSONObject,body:String):Pair<Int,String>{
  val url=URL(c.getString("apiUrl")+"/api/v1/telemetry/batches");require(url.protocol=="https"||url.host in listOf("localhost","10.0.2.2","127.0.0.1")||url.host.startsWith("192.168.")){"Use HTTPS for remote recording"}
  val connection=url.openConnection() as HttpURLConnection
  try{
   // A free host can take most of a minute to wake up, so wait for its answer rather than retrying into the same delay.
   connection.requestMethod="POST";connection.connectTimeout=15000;connection.readTimeout=60000;connection.doOutput=true
   connection.setRequestProperty("Authorization","Device "+c.getString("deviceToken"));connection.setRequestProperty("Content-Type","application/json")
   connection.outputStream.use{it.write(body.toByteArray())}
   val code=connection.responseCode
   return code to ((if(code<400)connection.inputStream else connection.errorStream)?.bufferedReader()?.use{it.readText()}?:"")
  }finally{connection.disconnect()}
 }
 /** The server's error code (for example DEVICE_REVOKED_OR_UNKNOWN) and HTTP status, so an upload problem can be diagnosed from a screenshot. */
 private fun reason(code:Int,answer:String):String{
  val detail=runCatching{JSONObject(answer).opt("detail")}.getOrNull()
  val name=(detail as? JSONObject)?.optString("code").orEmpty().ifEmpty{if(detail is org.json.JSONArray)"INVALID_READINGS" else ""}
  val why=(detail as? JSONObject)?.optString("reason").orEmpty()
  return listOf(name,why,"HTTP $code").filter{it.isNotEmpty()}.joinToString(", ")
 }
}

/** Restarts armed recording after the phone boots or the app is updated, without the app being opened. */
class RestartReceiver:android.content.BroadcastReceiver(){
 override fun onReceive(c:Context,i:Intent){
  if(i.action!=Intent.ACTION_BOOT_COMPLETED&&i.action!=Intent.ACTION_MY_PACKAGE_REPLACED)return
  if(!RecorderManager.isArmed(c)||RecorderSecret.read(c)==null)return
  try{val s=Intent(c,RecordingService::class.java);if(Build.VERSION.SDK_INT>=26)c.startForegroundService(s) else c.startService(s)}catch(_:Exception){/* the next app launch starts it */}
 }
}
