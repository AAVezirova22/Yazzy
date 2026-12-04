import ExpoModulesCore
import CoreBluetooth
import CoreLocation
import Foundation

public class YazzyRecorderModule: Module {
  private var recorder: NativeRecorder { NativeRecorder.shared }
  public func definition() -> ModuleDefinition {
    Name("YazzyRecorder")
    AsyncFunction("discover") { (promise:Promise) in DispatchQueue.main.async { self.recorder.discover { promise.resolve($0) } } }
    AsyncFunction("inspect") { (id:String,promise:Promise) in DispatchQueue.main.async { self.recorder.inspect(id) { list,failure in if let failure=failure{promise.reject("RECORDER_INSPECT",failure)}else{promise.resolve(list)} } } }
    AsyncFunction("configure") { (json:String,promise:Promise) in DispatchQueue.main.async {
      do {
        guard !self.recorder.hasPendingCapture else { throw NSError(domain:"UploadQueueBeforeReassignment",code:1) }
        guard let data=json.data(using:.utf8),let config=(try JSONSerialization.jsonObject(with:data)) as? [String:String] else {throw NSError(domain:"Configuration",code:1)}
        for key in ["apiUrl","deviceId","assignmentId","deviceToken","peripheralId","serviceUuid","writeUuid","notifyUuid"] {guard let value=config[key],!value.isEmpty else {throw NSError(domain:"MissingConfiguration",code:1)}}
        guard let url=URL(string:config["apiUrl"]!),url.scheme=="https" || ["localhost","127.0.0.1"].contains(url.host ?? "") else {throw NSError(domain:"UseHTTPS",code:1)}
        let previous=RecorderSecret.read(),sameAssignment=previous != nil && ["apiUrl","deviceId","assignmentId","deviceToken"].allSatisfy{previous?[$0]==config[$0]}
        try RecorderSecret.save(data);if !sameAssignment{self.recorder.resetProfile()};promise.resolve(nil)
      } catch {promise.reject("RECORDER_CONFIGURE",error.localizedDescription)}
    } }
    AsyncFunction("start") { (promise:Promise) in DispatchQueue.main.async { do{try self.recorder.start();promise.resolve(nil)}catch{promise.reject("RECORDER_START",error.localizedDescription)} } }
    AsyncFunction("stop") { DispatchQueue.main.async { self.recorder.stop() } }
    AsyncFunction("reset") { (promise:Promise) in DispatchQueue.main.async { do{try self.recorder.reset();promise.resolve(nil)}catch{promise.reject("RECORDER_RESET",error.localizedDescription)} } }
    AsyncFunction("sync") { DispatchQueue.main.async { self.recorder.sync() } }
    // "Connect now": links up to the saved adapter immediately instead of waiting for the system's background connection.
    AsyncFunction("reconnect") { (promise:Promise) in DispatchQueue.main.async { do{try self.recorder.reconnect{promise.resolve($0)}}catch{promise.reject("RECORDER_RECONNECT",error.localizedDescription)} } }
    // The phone's newest known position, without switching GPS on; nil without location permission.
    AsyncFunction("lastLocation") { (promise:Promise) in DispatchQueue.main.async { promise.resolve(self.recorder.lastLocation()) } }
    AsyncFunction("snapshot") { (promise:Promise) in DispatchQueue.main.async { promise.resolve(self.recorder.snapshot()) } }
  }
}

final class NativeRecorder: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate, CLLocationManagerDelegate {
  static let shared=NativeRecorder()
  private var central:CBCentralManager!
  private let location=CLLocationManager()
  private let store=RecorderStore()
  private var found=[UUID:CBPeripheral]()
  private var rssi=[UUID:Int]()
  private var names=[UUID:String]()
  private var peripheral:CBPeripheral?
  private var writeCharacteristic:CBCharacteristic?
  private var inspectDone: (([[String:Any]],String?)->Void)?
  private var inspectToken=0
  private var discovered=[[String:Any]]()
  private var pendingServices=0
  private var trip=TripState.load()
  private var recording=false
  private var connected=false
  private var error:String?
  private var signals=[String:Double]()
  private var timer:Timer?
  private var buffer=""
  private var inFlight:String?
  private var sentAt=Date.distantPast
  private var setup=[String]()
  private var supported=Set<String>()
  // The car report: identification and diagnostics read once per connection, refreshed every 3 minutes, kept across restarts.
  private var identify=[String]()
  private var afterReport=false
  private var headerSet=false
  private var nextReportAt=Date.distantPast
  private let profileKey="yazzy.car-profile",parkedKey="yazzy.car-parked"
  private var profile:[String:Any]
  private var profileJson:String?
  // Where the car is: the last GPS fix taken while the car was moving or its engine ran, so the phone is still inside it.
  private var parkedJson:String?
  private var lastMovingAt=Date.distantPast
  // Ignition as the phone sees it: on with the first speed or RPM answer, off when the car stops answering while standing
  // still (switched off). The markers let the server start and close trips without waiting for a later drive.
  // A dropped Bluetooth link is not the car being switched off (it drops at red lights too), so it writes no ignition-off marker.
  private var ignitionOn=false
  private var lastEcuAt=Date.distantPast
  private var lastSpeed=0.0
  private var codesRead=[String:[String]]()
  private var codesSent=Set<String>()
  private var pollIndex=0
  private var failures=0
  private var lastObdAt=Date.distantPast
  private var startWhenReady=false
  private let armedKey="yazzy.armed"
  private var syncing=false
  private var syncFailures=0
  private var nextSync=Date.distantPast
  override init(){
    let saved=UserDefaults.standard.string(forKey:profileKey)
    profileJson=saved;profile=saved.flatMap{$0.data(using:.utf8)}.flatMap{try? JSONSerialization.jsonObject(with:$0) as? [String:Any]} ?? [:]
    parkedJson=UserDefaults.standard.string(forKey:parkedKey)
    super.init();central=CBCentralManager(delegate:self,queue:.main,options:[CBCentralManagerOptionRestoreIdentifierKey:"yazzy.obd.central"]);location.delegate=self;location.desiredAccuracy=kCLLocationAccuracyBest;location.distanceFilter=5;location.activityType = .automotiveNavigation}
  var hasPendingCapture:Bool { recording || store.count>0 }
  func snapshot()->[String:Any]{["recording":recording,"connected":connected,"configured":RecorderSecret.read() != nil,"waitingForAdapter":recording && !connected,"queued":store.count,"error":error as Any? ?? NSNull(),"signals":signals,"qualification":"PENDING_DEVICE_TEST","tripState":trip.snapshot(now:Date().timeIntervalSince1970),"profile":profileJson as Any? ?? NSNull(),"parked":parkedJson as Any? ?? NSNull()]}
  func resetProfile(){profile=[:];profileJson=nil;parkedJson=nil;UserDefaults.standard.removeObject(forKey:profileKey);UserDefaults.standard.removeObject(forKey:parkedKey)}
  func discover(_ done:@escaping ([[String:Any]])->Void){
    guard !recording,central.state == .poweredOn else{error="Stop recording and enable Bluetooth before scanning";done([]);return}
    found.removeAll();rssi.removeAll();names.removeAll()
    // Duplicates are allowed so the scan-response packet (which usually carries the local name) is not dropped.
    central.scanForPeripherals(withServices:nil,options:[CBCentralManagerScanOptionAllowDuplicatesKey:true])
    DispatchQueue.main.asyncAfter(deadline:.now()+5){self.central.stopScan();done(self.found.map{["id":$0.key.uuidString,"name":self.names[$0.key] ?? $0.value.name ?? "","rssi":self.rssi[$0.key] ?? 0]})}
  }
  func inspect(_ id:String,_ done:@escaping ([[String:Any]],String?)->Void){
    guard !recording else{done([],"Stop recording before inspecting an adapter");return}
    guard central.state == .poweredOn else{done([],"Bluetooth is off or unavailable");return}
    guard let uuid=UUID(uuidString:id),let p=found[uuid] else{done([],"Adapter not found. Scan again and retry");return}
    if inspectDone != nil,let old=peripheral{finishInspect("Superseded by a new inspection",cancel:old)}
    inspectToken+=1;let token=inspectToken
    inspectDone=done;discovered=[];pendingServices=0;peripheral=p;p.delegate=self;central.connect(p)
    DispatchQueue.main.asyncAfter(deadline:.now()+15){if self.inspectToken==token{self.finishInspect("Timed out connecting to the adapter. Close other apps that may hold it (for example VgateFwUpdater), then retry",cancel:p)}}
  }
  private func finishInspect(_ failure:String?,cancel p:CBPeripheral?=nil){
    guard let completion=inspectDone else{return}
    inspectDone=nil;inspectToken+=1
    if let p=p{central.cancelPeripheralConnection(p)}
    if let failure=failure,discovered.isEmpty{completion([],failure)}
    else if discovered.isEmpty{completion([],"The adapter exposed no characteristics")}
    else{completion(discovered,nil)}
  }
  /// Arms the recorder: it connects to the saved adapter now, or whenever the adapter next powers on, until stopped.
  func start() throws {
    guard !recording else{return}
    switch central.state {
    case .poweredOn:break
    case .unknown,.resetting:startWhenReady=true;return
    default:throw NSError(domain:"BluetoothUnavailable",code:1)
    }
    guard let c=RecorderSecret.read(),let id=c["peripheralId"],let uuid=UUID(uuidString:id),let p=central.retrievePeripherals(withIdentifiers:[uuid]).first else{throw NSError(domain:"SelectDiscoveredAdapter",code:1)}
    for key in ["apiUrl","deviceId","assignmentId","deviceToken","serviceUuid","writeUuid","notifyUuid"] {guard let value=c[key],!value.isEmpty else{throw NSError(domain:"MissingConfiguration",code:1)}}
    startWhenReady=false;UserDefaults.standard.set(true,forKey:armedKey)
    recording=true;error=nil;peripheral=p;p.delegate=self;central.connect(p)
    location.requestAlwaysAuthorization();location.allowsBackgroundLocationUpdates=true;location.pausesLocationUpdatesAutomatically=false;setLocation(active:false);location.startUpdatingLocation()
    timer?.invalidate();timer=Timer.scheduledTimer(withTimeInterval:0.5,repeats:true){[weak self]_ in self?.tick()}
  }
  /// While waiting for the adapter the phone only needs coarse, rarely-updated location to stay alive in the background; full accuracy starts once the adapter answers.
  private func setLocation(active:Bool){
    location.desiredAccuracy=active ? kCLLocationAccuracyBest:kCLLocationAccuracyThreeKilometers
    location.distanceFilter=active ? 5:1000
  }
  private func resumeIfArmed(){if UserDefaults.standard.bool(forKey:armedKey) && !recording{try? start()}}
  func stop(){
    if recording{uploadCodes(everything:true);try? store.enqueue(signal:"USER_STOP",value:1,unit:"bool")}
    UserDefaults.standard.set(false,forKey:armedKey);startWhenReady=false
    recording=false;connected=false;ignitionOn=false;timer?.invalidate();location.stopUpdatingLocation()
    if let p=peripheral{central.cancelPeripheralConnection(p)};trip.stop(time:Date().timeIntervalSince1970);trip.save();sync();try? store.newSession()
  }
  /// Explicit user reset: stop, discard the queue and forget the pairing (server, device, assignment, adapter).
  func reset() throws {
    UserDefaults.standard.set(false,forKey:armedKey);startWhenReady=false
    recording=false;connected=false;ignitionOn=false;timer?.invalidate();location.stopUpdatingLocation()
    if let p=peripheral{central.cancelPeripheralConnection(p)};peripheral=nil
    trip.stop(time:Date().timeIntervalSince1970);trip.save()
    try store.clear();RecorderSecret.clear()
    error=nil;signals=[:];syncFailures=0;nextSync=Date();resetProfile()
  }
  func centralManagerDidUpdateState(_ central:CBCentralManager){
    if central.state != .poweredOn{connected=false;ignitionOn=false;error="Bluetooth unavailable";return}
    if recording{if let p=peripheral{error=nil;central.connect(p)}}  // Bluetooth came back while armed
    else if startWhenReady{try? start()}
    else{resumeIfArmed()}                                          // relaunched while armed: re-arm without the UI
  }
  func centralManager(_ central:CBCentralManager,didDiscover peripheral:CBPeripheral,advertisementData:[String:Any],rssi RSSI:NSNumber){
    let id=peripheral.identifier
    found[id]=peripheral
    if RSSI.intValue != 127 {rssi[id]=RSSI.intValue}
    // peripheral.name is frequently nil/stale while scanning; the advertised local name is authoritative.
    let advertised=(advertisementData[CBAdvertisementDataLocalNameKey] as? String)?.trimmingCharacters(in:.whitespacesAndNewlines)
    if let n=advertised,!n.isEmpty{names[id]=n}else if names[id]==nil,let n=peripheral.name?.trimmingCharacters(in:.whitespacesAndNewlines),!n.isEmpty{names[id]=n}
  }
  func centralManager(_ central:CBCentralManager,willRestoreState dict:[String:Any]){if let p=(dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral])?.first{peripheral=p;p.delegate=self;error="Bluetooth state restored; verify recording continuity"}}
  func centralManager(_ central:CBCentralManager,didConnect peripheral:CBPeripheral){peripheral.discoverServices(nil)}
  func centralManager(_ central:CBCentralManager,didFailToConnect peripheral:CBPeripheral,error:Error?){connected=false;self.error="Connection failed";if recording{DispatchQueue.main.asyncAfter(deadline:.now()+5){if self.recording{central.connect(peripheral)}}};finishInspect("Could not connect to the adapter"+(error.map{": "+$0.localizedDescription} ?? ""),cancel:peripheral)}
  func centralManager(_ central:CBCentralManager,didDisconnectPeripheral peripheral:CBPeripheral,error:Error?){finishInspect("The adapter disconnected during inspection");connected=false;ignitionOn=false;inFlight=nil;setLocation(active:false);self.error="Connection lost; measurements unavailable";if recording{DispatchQueue.main.asyncAfter(deadline:.now()+5){if self.recording{central.connect(peripheral)}}}}
  func peripheral(_ peripheral:CBPeripheral,didDiscoverServices error:Error?){guard error==nil else{self.error="Service discovery failed";finishInspect("Service discovery failed: "+(error?.localizedDescription ?? ""),cancel:peripheral);return};pendingServices=peripheral.services?.count ?? 0;if pendingServices==0{finishInspect("The adapter exposed no services",cancel:peripheral);return};for service in peripheral.services ?? []{peripheral.discoverCharacteristics(nil,for:service)}}
  func peripheral(_ peripheral:CBPeripheral,didDiscoverCharacteristicsFor service:CBService,error:Error?){
    let c=RecorderSecret.read()
    for ch in service.characteristics ?? [] {
      let canWrite=ch.properties.contains(.write) || ch.properties.contains(.writeWithoutResponse)
      let canNotify=ch.properties.contains(.notify) || ch.properties.contains(.indicate)
      discovered.append(["service":service.uuid.uuidString,"uuid":ch.uuid.uuidString,"write":canWrite,"notify":canNotify])
      if recording,let c=c,service.uuid==CBUUID(string:c["serviceUuid"]!) {
        if ch.uuid==CBUUID(string:c["writeUuid"]!),canWrite{writeCharacteristic=ch}
        if ch.uuid==CBUUID(string:c["notifyUuid"]!),canNotify{peripheral.setNotifyValue(true,for:ch)}
      }
    }
    pendingServices-=1
    if pendingServices==0{finishInspect(nil,cancel:peripheral)}
  }
  func peripheral(_ peripheral:CBPeripheral,didUpdateNotificationStateFor characteristic:CBCharacteristic,error:Error?){
    if error != nil || !characteristic.isNotifying{self.error="Adapter does not accept the selected notification characteristic";return}
    connected=true;codesRead=[:];codesSent=[];lastObdAt=Date();setLocation(active:true);setup=ElmDecoder.setup;identify=[];afterReport=false;headerSet=false;nextReportAt=Date.distantPast;supported=[];inFlight=nil;buffer="";failures=0;self.error=nil
  }
  private func tick(){guard recording else{return};if ignitionOn&&Date().timeIntervalSince(lastEcuAt)>20{ignitionOff()};sync();pump()}
  // Fault codes: what the car reports as stored (03), pending (07) and permanent (0A) is uploaded as DTC readings the first
  // time it is read on a connection (a new code mid-drive goes up when it first shows) and again when the drive ends
  // (ignition off or Stop), so the server's diagnostics list has them after a real drive. Only codes read on this connection are sent.
  private func uploadCodes(everything:Bool){
    for code in Set(codesRead.values.flatMap{$0}).sorted() where everything || !codesSent.contains(code){
      if (try? store.enqueue(signal:"DTC",value:code,unit:"code")) != nil{codesSent.insert(code)}
    }
  }
  private func ignitionOff(){guard ignitionOn else{return};ignitionOn=false;uploadCodes(everything:true);if lastSpeed<=1{try? store.enqueue(signal:"IGNITION",value:0,unit:"bool")};sync()}
  /// "Connect now": reissues the connection to the saved adapter and waits up to 10 s for it to answer. Calls `done` with
  /// whether the adapter is connected (it is also true when it already was). Throws when Bluetooth is off.
  func reconnect(_ done:@escaping (Bool)->Void) throws {
    guard recording,!connected else{done(connected);return}
    guard central.state == .poweredOn else{throw NSError(domain:"BluetoothUnavailable",code:1,userInfo:[NSLocalizedDescriptionKey:"Bluetooth is off. Turn it on and try again"])}
    var adapter=peripheral
    if adapter==nil,let id=RecorderSecret.read()?["peripheralId"],let uuid=UUID(uuidString:id){adapter=central.retrievePeripherals(withIdentifiers:[uuid]).first}
    guard let p=adapter else{done(false);return}
    peripheral=p;p.delegate=self
    if p.state == .disconnected{error=nil;central.connect(p)}
    let deadline=Date().addingTimeInterval(10)
    func wait(){
      if connected || !recording || Date()>=deadline{done(connected);return}
      DispatchQueue.main.asyncAfter(deadline:.now()+0.25){wait()}
    }
    wait()
  }
  /// The phone's newest known position, without switching GPS on. Asks for permission the first time; nil until it is given.
  func lastLocation()->[String:Any]?{
    switch location.authorizationStatus {
    case .notDetermined:location.requestWhenInUseAuthorization();return nil
    case .authorizedAlways,.authorizedWhenInUse:break
    default:return nil
    }
    guard let fix=location.location,fix.horizontalAccuracy>=0 else{return nil}
    return ["latitude":fix.coordinate.latitude,"longitude":fix.coordinate.longitude,"accuracy":fix.horizontalAccuracy,"at":fix.timestamp.timeIntervalSince1970]
  }
  /// The next car-report request. The VIN reads that need the car to lack a VIN, or a CAN bus to address its engine ECU, are skipped otherwise.
  private func nextReport()->String?{
    while !identify.isEmpty{
      let command=identify.removeFirst(),haveVin=(profile["vin"] as? String) != nil
      if command=="22F190"||command=="1A90"{if haveVin{continue}}
      if command=="ATSH7E0"&&(haveVin || !["6","8"].contains(profile["protocol"] as? String ?? "")){
        while let x=identify.first{identify.removeFirst();if x=="ATSH7DF"{break}}
        continue
      }
      return command
    }
    return nil
  }
  /// Sends the next command only when none is in flight. Called by the 0.5 s watchdog timer and immediately after each reply, so polling is limited by the adapter instead of a fixed delay.
  private func pump(){
    guard recording,connected,let p=peripheral else{return}
    guard let write=writeCharacteristic else{error="Write characteristic not found on the adapter; re-select it on the Connect tab";return}
    if inFlight != nil {if Date().timeIntervalSince(sentAt)>8{inFlight=nil;buffer="";failures+=1;error="Diagnostic timeout; capture gap";if failures>=3{central.cancelPeripheralConnection(p)}};return}
    if setup.isEmpty && identify.isEmpty && !supported.isEmpty && Date()>=nextReportAt {// The car says in 0900 which VIN requests it offers: asking one it lacks only wastes a second each time.
      let offered=(profile["mode09"] as? [String]).map{$0.contains("02")} ?? true
      let needVin=(profile["vin"] as? String)==nil && offered;identify=ElmDecoder.identify(supported:supported,full:nextReportAt==Date.distantPast,needVin:needVin);nextReportAt=Date().addingTimeInterval(needVin ? 45:180)}
    let command:String
    if !setup.isEmpty{command=setup.removeFirst()}else if !identify.isEmpty && (!afterReport || headerSet),let next=nextReport(){command=next;afterReport=true;if command=="ATSH7E0"{headerSet=true}else if command=="ATSH7DF"{headerSet=false}}else{
      // Between two report requests one live reading is polled, so fuel and trip data never go quiet while the report refreshes.
      afterReport=false
      guard let pid=ElmDecoder.nextPoll(supported:supported,index:pollIndex) else{error="No supported PIDs detected";return}
      pollIndex+=1;command="01"+pid
    }
    guard ElmDecoder.allowed(command) else{return};inFlight=command;sentAt=Date()
    p.writeValue(Data((command+"\r").utf8),for:write,type:write.properties.contains(.write) ? .withResponse:.withoutResponse)
  }
  func peripheral(_ peripheral:CBPeripheral,didUpdateValueFor characteristic:CBCharacteristic,error:Error?){
    guard error==nil,let bytes=characteristic.value,let command=inFlight else{return}
    buffer+=String(data:bytes,encoding:.ascii) ?? ""
    guard buffer.count<=8192 else{buffer="";inFlight=nil;self.error="Malformed adapter response";return}
    guard buffer.contains(">") else{return};lastObdAt=Date();let frame=buffer.components(separatedBy:">")[0];buffer="";inFlight=nil;failures=0
    if ElmDecoder.setup.contains(command),command.hasPrefix("01"){supported.formUnion(ElmDecoder.supported(frame,command:command))}
    if ElmDecoder.isReport(command){
      ElmDecoder.profile(frame,command:command,into:&profile)
      if command=="ATRV",let volts=profile["batteryVoltage"] as? Double{signals["ADAPTER_VOLTAGE"]=volts}
      profile["readAt"]=Date().timeIntervalSince1970;profile["supported"]=supported.sorted()
      if let data=try? JSONSerialization.data(withJSONObject:profile),let json=String(data:data,encoding:.utf8){profileJson=json;UserDefaults.standard.set(json,forKey:profileKey)}
      if ["03","07","0A"].contains(command){
        codesRead[command]=profile[command=="03" ? "stored":command=="07" ? "pending":"permanent"] as? [String] ?? []
        uploadCodes(everything:false)
      }
    }
    for (signal,value,unit) in ElmDecoder.decode(frame,command:command){
      signals[signal]=value
      if signal=="VEHICLE_SPEED"||signal=="ENGINE_RPM"{
        lastEcuAt=Date();if signal=="VEHICLE_SPEED"{lastSpeed=value};if value>0{lastMovingAt=Date()}
        if !ignitionOn{ignitionOn=true;try? store.enqueue(signal:"IGNITION",value:1,unit:"bool")}
      }
      guard ElmDecoder.uploaded.contains(signal) else{continue}
      if signal=="VEHICLE_SPEED"{trip.observe(time:Date().timeIntervalSince1970,speed:value,ignition:nil);trip.save()}
      do{try store.enqueue(signal:signal,value:value,unit:unit)}catch{self.error="Durable queue unavailable or full; recording stopped";stop();return}
    }
    DispatchQueue.main.asyncAfter(deadline:.now()+0.02){self.pump()}
  }
  func locationManager(_ manager:CLLocationManager,didUpdateLocations locations:[CLLocation]){
    // Only keep positions while the adapter is answering, so waiting for the car never records the phone wandering around.
    guard recording,connected || Date().timeIntervalSince(lastObdAt)<=20,let fix=locations.last else{return};let age=max(0,Date().timeIntervalSince(fix.timestamp))
    // The car's spot is the last fix taken while it moved or its engine ran; fixes after it (you walking away) never move it.
    if age<=10,fix.horizontalAccuracy>=0,fix.horizontalAccuracy<=100,Date().timeIntervalSince(lastMovingAt)<=15,
       let data=try? JSONSerialization.data(withJSONObject:["latitude":fix.coordinate.latitude,"longitude":fix.coordinate.longitude,"accuracy":fix.horizontalAccuracy,"at":Date().timeIntervalSince1970]),let json=String(data:data,encoding:.utf8){parkedJson=json;UserDefaults.standard.set(json,forKey:parkedKey)}
    let value:[String:Any]=["latitude":fix.coordinate.latitude,"longitude":fix.coordinate.longitude,"accuracy":max(0,fix.horizontalAccuracy),"fixAge":age,"validFix":fix.horizontalAccuracy>=0 && age<=10,"provider":"PHONE"]
      do{try store.enqueue(signal:"GPS",value:value,unit:"deg")}catch{self.error="Queue full; GPS capture stopped";stop()}
  }
  func locationManager(_ manager:CLLocationManager,didFailWithError error:Error){self.error="GPS unavailable; OBD capture continues"}
  func sync(){
    guard !syncing,Date()>=nextSync,let c=RecorderSecret.read(),let url=URL(string:(c["apiUrl"] ?? "")+"/api/v1/telemetry/batches") else{return}
    do{guard let (id,payload)=try store.nextBatch(config:c) else{return};syncing=true
      var request=URLRequest(url:url);request.httpMethod="POST";request.timeoutInterval=20;request.httpBody=payload
      request.setValue("application/json",forHTTPHeaderField:"Content-Type");request.setValue("Device "+c["deviceToken"]!,forHTTPHeaderField:"Authorization")
      URLSession.shared.dataTask(with:request){data,response,err in DispatchQueue.main.async{
        self.syncing=false
        let accepted=data.flatMap{try? JSONSerialization.jsonObject(with:$0) as? [String:Any]}?["accepted"] as? Bool
        let httpStatus=(response as? HTTPURLResponse)?.statusCode
        if err==nil,httpStatus==202,accepted==true{do{try self.store.acknowledge(id);self.syncFailures=0;self.nextSync=Date();self.sync()}catch{self.error="Acknowledgement persistence failed; batch retained"}}
        // 422 and a 409 that is not a passing write conflict are final for this exact batch; a concurrent-write conflict is temporary, so the batch stays queued and is retried.
        else if err == nil,
                (httpStatus == 409 && !(data.flatMap { String(data: $0, encoding: .utf8) }?.contains("CONCURRENT_WRITE_CONFLICT") ?? false))
                || httpStatus == 422 {
          let n=((try? JSONSerialization.jsonObject(with:payload) as? [String:Any])?["samples"] as? [Any])?.count ?? 0
          do{try self.store.acknowledge(id);self.syncFailures=0;self.nextSync=Date();self.error="Skipped \(n) readings the server cannot accept (HTTP \(httpStatus!))";self.sync()}catch{self.error="Acknowledgement persistence failed; batch retained"}
        }
        else{self.syncFailures+=1;self.nextSync=Date().addingTimeInterval(min(300,pow(2,Double(min(self.syncFailures,8)))));
          let status=(response as? HTTPURLResponse)?.statusCode
          let code=((data.flatMap{try? JSONSerialization.jsonObject(with:$0) as? [String:Any]}?["detail"]) as? [String:Any])?["code"] as? String
          let why=err.map{($0 as NSError).localizedDescription} ?? status.map{"HTTP \($0)"+(code.map{" "+$0} ?? "")} ?? "no response"
          self.error="Upload to \(url.host ?? "?") pending (\(why)); observations retained locally"}
      }}.resume()
    }catch{self.error="Could not read durable upload queue"}
  }
}
