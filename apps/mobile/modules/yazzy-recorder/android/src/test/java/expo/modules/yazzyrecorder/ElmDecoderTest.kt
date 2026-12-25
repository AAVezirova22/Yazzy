package expo.modules.yazzyrecorder
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
class ElmDecoderTest {
 private fun report(vararg replies:Pair<String,String>)=JSONObject().also{p->replies.forEach{(command,reply)->ElmDecoder.profile(reply,command,p)}}
 private fun list(p:JSONObject,key:String)=p.getJSONArray(key).let{a->(0 until a.length()).map{a.get(it)}}

 @Test fun pressureAndTemperatureArePolledOnCarsWithoutDirectFuelReadings(){
  val supported=setOf("0C","0D","05","06","07","0B","0F","11","04")
  assertEquals(listOf("0D","0C","0B","0F"),(0..3).map{ElmDecoder.nextPoll(supported,it)})
  assertEquals(Triple("INTAKE_PRESSURE",50.0,"kPa"),ElmDecoder.decode("41 0B 32","010B").single())
  assertEquals(Triple("INTAKE_TEMP",25.0,"degC"),ElmDecoder.decode("41 0F 41","010F").single())
  assertEquals("5E",ElmDecoder.nextPoll(supported+"5E",2))
 }

 @Test fun vinFromCanMultiFrame(){
  val p=report("0902" to "014\r0: 49 02 01 4A 54 44\r1: 4B 42 32 30 55 34 30\r2: 33 31 32 33 34 35 36\r\r")
  assertEquals("JTDKB20U403123456",p.getString("vin"))
 }
 @Test fun vinFromOlderProtocolLines(){
  val p=report("0902" to "49 02 01 00 00 00 4A\r49 02 02 54 44 4B 42\r49 02 03 32 30 55 34\r49 02 04 30 33 31 32\r49 02 05 33 34 35 36\r")
  assertEquals("JTDKB20U403123456",p.getString("vin"))
 }
 @Test fun productionYearFromTheEcuManufacturingDate(){
  assertEquals(2009,report("22F18B" to "62 F1 8B 09 03 17\r").getInt("ecuYear"))
  assertEquals(2011,report("22F18B" to "62 F1 8B 20 11 05 30\r").getInt("ecuYear"))
  assertEquals(2014,report("22F18B" to "62 F1 8B 31 34 30 36 31 32\r").getInt("ecuYear"))
  assertEquals(2008,report("1A8B" to "5A 8B 08 11 02\r").getInt("ecuYear"))
  assertFalse(report("22F18B" to "7F 22 31\r").has("ecuYear"))
  assertFalse(report("22F18B" to "NO DATA\r").has("ecuYear"))
  assertFalse(report("22F18B" to "62 F1 8B 99 13 01\r").has("ecuYear"))
  assertTrue(ElmDecoder.allowed("22F18B")&&ElmDecoder.allowed("1A8B")&&!ElmDecoder.allowed("2EF18B"))
 }
 @Test fun faultCodesOnCanAndOlderProtocols(){
  assertEquals(listOf("P0133","P0A80"),list(report("03" to "43 02 01 33 0A 80\r"),"stored"))
  assertEquals(listOf("P0133"),list(report("03" to "43 01 33 00 00 00 00\r"),"stored"))
  assertEquals(listOf("P0A80"),list(report("07" to "43 00\r47 00\r47 01 0A 80\r"),"pending"))
  assertEquals(emptyList<Any>(),list(report("0A" to "4A 00\r"),"permanent"))
  assertEquals(listOf("C0123","B1234","U0100"),list(report("03" to "008\r0: 43 03 41 23 92\r1: 34 C1 00 00 00 00 00\r"),"stored"))
 }
 // On CAN a short frame can be padded with zeros, so its length must not decide the layout: the protocol does.
 @Test fun faultCodesFollowTheProtocolTheAdapterReports(){
  assertEquals(listOf("P0171"),list(report("ATDPN" to "A6\r","03" to "43 01 01 71 00 00 00\r"),"stored"))
  assertEquals(listOf("P0171","P0420"),list(report("ATDPN" to "A6\r","03" to "43 02 01 71 04 20 00\r"),"stored"))
  assertEquals(listOf("P0420"),list(report("ATDPN" to "7\r","03" to "43 01 04 20 00 00 00\r"),"stored"))
  assertEquals(listOf("P0420"),list(report("ATDPN" to "A8\r","0A" to "4A 01 04 20\r"),"permanent"))
  assertEquals(listOf("P0171","P0420","P0133"),list(report("ATDPN" to "A4\r","03" to "43 01 71 04 20 01 33\r"),"stored"))
  assertEquals(listOf("P0171","P0420"),list(report("ATDPN" to "A3\r","03" to "43 01 71 00 00 00 00\r43 04 20 00 00 00 00\r"),"stored"))
  assertEquals(emptyList<Any>(),list(report("ATDPN" to "A6\r","03" to "43 00\r"),"stored"))
 }
 @Test fun monitorStatusGivesLampCodesIgnitionAndReadiness(){
  val p=report("0101" to "41 01 81 07 65 04\r")
  assertTrue(p.getBoolean("mil"));assertEquals(1,p.getInt("dtcCount"));assertEquals("SPARK",p.getString("ignition"))
  val ready=p.getJSONArray("readiness").let{a->(0 until a.length()).associate{a.getJSONObject(it).let{o->o.getString("id") to o.getBoolean("complete")}}}
  assertEquals(false,ready["EVAP"]);assertEquals(true,ready["CATALYST"]);assertEquals(true,ready["MISFIRE"]);assertNull(ready["EGR"])
  assertEquals("COMPRESSION",report("0101" to "41 01 00 0F 00 00\r").getString("ignition"))
 }
 @Test fun hybridFuelTypeWinsOverEngineEcu(){
  assertEquals(17,report("0151" to "41 51 01\r41 51 11\r").getInt("fuelType"))
  assertEquals(4,report("0151" to "41 51 04\r").getInt("fuelType"))
 }
 @Test fun batteryEcuNamesAndDistances(){
  val p=report("ATRV" to "12.6V\r","090A" to "017\r0: 49 0A 01 45 43 4D\r1: 00 2D 45 6E 67 69 6E\r2: 65 43 6F 6E 74 72 6F\r3: 6C 00 00 00 00 00 00\r","0131" to "41 31 01 F4\r","01A6" to "41 A6 00 12 D6 87\r")
  assertEquals(12.6,p.getDouble("batteryVoltage"),0.0);assertEquals(listOf("ECM-EngineControl"),list(p,"ecus"))
  assertEquals(500,p.getInt("distanceSinceClearKm"));assertEquals(123456.7,p.getDouble("odometerKm"),0.001)
 }
 @Test fun newLiveReadings(){
  assertEquals(65.1,ElmDecoder.decode("41 5B A6\r","015B").single().second,0.1)
  assertEquals("ODOMETER",ElmDecoder.decode("41 A6 00 12 D6 87\r","01A6").single().first)
  assertEquals(90.0,ElmDecoder.decode("41 5C 82\r","015C").single().second,0.0)
  assertTrue("HYBRID_BATTERY" in ElmDecoder.uploaded);assertTrue("VEHICLE_SPEED" in ElmDecoder.uploaded)
 }
 @Test fun stillReadOnly(){
  assertFalse(ElmDecoder.allowed("04"));assertFalse(ElmDecoder.allowed("14"));assertFalse(ElmDecoder.allowed("0904"))
  assertTrue(ElmDecoder.allowed("0902"));assertTrue(ElmDecoder.allowed("0101"));assertTrue(ElmDecoder.allowed("01A6"))
  assertTrue(ElmDecoder.identify(setOf("01","51","A6"),full=true).all{ElmDecoder.allowed(it)})
 }
 private fun hv(vararg replies:Pair<String,String>)=report(*replies).getJSONObject("hv")
 private fun numbers(o:JSONObject,key:String)=o.getJSONArray(key).let{a->(0 until a.length()).map{a.getDouble(it)}}
 @Test fun toyotaHybridUnitsNewerLayout(){
  val o=hv("221F5B" to "62 1F 5B 9E\r","221F9A" to "009\r0: 62 1F 9A 00 00 2C\r1: 66 FF 85 00 00 00 00\r","22106C" to "62 10 6C 00 A0 50\r","221829" to "62 18 29 4B\r","22182A" to "62 18 2A 46\r")
  assertEquals(62.0,o.getDouble("soc"),0.1);assertEquals(177.6,o.getDouble("voltage"),0.1);assertEquals(-12.3,o.getDouble("current"),0.01)
  assertEquals(80.0,o.getDouble("socMax"),0.01);assertEquals(40.0,o.getDouble("socMin"),0.01)
  assertEquals(25.0,o.getDouble("tempMax"),0.1);assertEquals(20.0,o.getDouble("tempMin"),0.1)
  val cells=" BD 70".repeat(47)+" BA E0"
  val c=hv("22182E" to "62 18 2E$cells\r","22182E" to "62 18 2E$cells\r")
  assertEquals(48,numbers(c,"cells").size);assertEquals(3.65,numbers(c,"cells").last(),0.001)
  assertEquals(listOf(0.05,0.05),numbers(c,"cellsSpreads").map{Math.round(it*1000)/1000.0})
 }
 @Test fun toyotaHybridMotorInverterFanAndAirConditioning(){
  // Motor speed 0x8000+2500 = 2500 rpm; torque bytes 6-7 = 0x8320 = 33568 -> 33568/8-4096 = 100 Nm; inverters 0x50-40 = 40 C; fan 0x28/2 = 20 %; A/C 0x14/20 = 1 kW
  val o=hv("2210A1" to "62 10 A1 89 C4 00 00 00 00 83 20\r","2210A4" to "62 10 A4 50\r","2210A5" to "62 10 A5 5A 50 60\r","221802" to "62 18 02 00 00 28\r","22106E" to "62 10 6E 14\r")
  assertEquals(2500.0,o.getDouble("motorRpm"),0.5);assertEquals(100.0,o.getDouble("motorTorque"),0.5)
  assertEquals(40.0,o.getDouble("genInverterTemp"),0.5);assertEquals(50.0,o.getDouble("motorInverterTemp"),0.5)
  assertEquals(20.0,o.getDouble("fan"),0.5);assertEquals(1.0,o.getDouble("acKw"),0.01)
 }
 @Test fun toyotaHybridUnitOlderLayout(){
  val o=hv("2181" to "61 81"+" 30 A5".repeat(9)+" 2F AF 00 00 05 ED\r","2187" to "61 87 46 06 4B 07 4D 07 4C 07\r","2198" to "61 98 84 CE\r")
  val blocks=numbers(o,"blocks");assertEquals(10,blocks.size);assertEquals(14.9,blocks.last(),0.01)
  assertEquals(0.3,numbers(o,"blocksSpreads").single(),0.01);assertEquals(151.7,o.getDouble("voltage"),0.1)
  assertEquals(20.0,o.getDouble("intakeTemp"),0.5);assertEquals(27.0,o.getDouble("tempMax"),0.5);assertEquals(25.0,o.getDouble("tempMin"),0.5)
  assertEquals(12.3,o.getDouble("current"),0.01)
 }
 @Test fun toyotaHybridUnitsThatDoNotAnswerLeaveNothing(){
  assertFalse(report("221F5B" to "NO DATA\r","2181" to "7F 21 12\r","22182E" to "62 18 2E 00 00 00 00\r").has("hv"))
 }
 @Test fun hybridReadsOnlyForToyotaOnElevenBitCan(){
  assertTrue(ElmDecoder.asksHybrid(JSONObject().put("protocol","6").put("vin","VNKKBBC3X0A000000")))
  assertTrue(ElmDecoder.asksHybrid(JSONObject().put("protocol","6").put("vin","JTDKB20U403123456")))
  assertFalse(ElmDecoder.asksHybrid(JSONObject().put("protocol","6").put("vin","WVWZZZ1KZ6W000000")))
  assertFalse(ElmDecoder.asksHybrid(JSONObject().put("protocol","3").put("vin","VNKKBBC3X0A000000")))
  assertFalse(ElmDecoder.asksHybrid(JSONObject().put("protocol","6")))
  assertTrue(ElmDecoder.hybridReads.all{ElmDecoder.allowed(it)});assertEquals(listOf("ATAR","ATSH7DF"),ElmDecoder.hybridReads.takeLast(2))
  assertFalse(ElmDecoder.allowed("2E1F5B"));assertFalse(ElmDecoder.allowed("ATSH7E0"));assertFalse(ElmDecoder.allowed("3101"))
 }
}
