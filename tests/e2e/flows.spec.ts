import {test,expect} from '@playwright/test';

test('fleet evidence, advisor confirmation, quote, export and navigation',async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Browser error:',e.message)});
 await page.goto('/');await page.getByRole('button',{name:/Explore the demo fleet/}).click();
 await expect(page.getByRole('heading',{name:'Your fleet, at a glance.'})).toBeVisible();
 await expect(page.getByText('YAZ 001',{exact:true}).first()).toBeVisible();
 await page.screenshot({path:'artifacts/fleet-overview.png',fullPage:true});
 await page.getByRole('button',{name:/Health & alerts/}).click();
 await expect(page.getByText('Fuel compensation increased in comparable warm-idle windows.',{exact:true})).toBeVisible({timeout:60000});
 await expect(page.getByText('INSPECTION RECOMMENDED',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Advisor',exact:true}).click();
 await page.getByRole('button',{name:'Prepare an inspection work order'}).click();
 await expect(page.getByRole('button',{name:'Confirm work order',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Confirm work order',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Work order confirmed'})).toBeVisible();
 await page.getByLabel('Description',{exact:true}).fill('Replace thermostat');
 await page.getByLabel('Verified total (€)').fill('400');
 await page.getByRole('button',{name:'Review evidence',exact:true}).click();
 await expect(page.getByText('REQUIRES ADDITIONAL DIAGNOSTIC EVIDENCE',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Maintenance',exact:true}).click();
 await page.getByRole('button',{name:'Start inspection'}).first().click();
 await expect(page.getByRole('button',{name:'Mark completed'}).first()).toBeVisible();
 await page.getByRole('button',{name:'Trips',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Trips & stationary sessions'})).toBeVisible();
 await page.locator('.trip-row > summary').first().click();
 await expect(page.getByText(/OBD_SPEED · \d+% coverage/).first()).toBeVisible();
 await page.getByRole('button',{name:'Vehicles',exact:true}).click();
 await page.getByLabel('Telemetry signal').selectOption('ENGINE_RPM');
 await expect(page.getByRole('img',{name:/Observed rpm/})).toBeVisible();
 await page.getByLabel('Search vehicles').fill('YAZ 004');
 await expect(page.locator('tbody tr')).toHaveCount(1);
 await page.getByRole('button',{name:'Reports',exact:true}).click();
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download scoped CSV'}).click();
 expect((await download).suggestedFilename()).toBe('yazzy-vehicle-report.csv');
 expect(errors).toEqual([]);
});

test('personal garage reads phone telemetry and saves vehicle and fuel',async({page,request})=>{
 const email='driver-'+crypto.randomUUID()+'@example.test';
 const password='test-garage-password';
 const registration=await request.post('/api/v1/auth/register',{data:{email,password}});
 expect(registration.status()).toBe(201);
 const auth={Authorization:'Bearer '+(await registration.json()).token};
 const created=await request.post('/api/v1/vehicles',{headers:auth,data:{name:'Phone vehicle'}});
 expect(created.status()).toBe(201);
 const car=await created.json();
 const synced=await request.patch('/api/v1/vehicles/'+car.id,{headers:auth,data:{version:car.version,profile:{mil:true,stored:['P0420']},documents:{plate:'CB1234AB'}}});
 expect(synced.ok()).toBeTruthy();
 const enrol=await request.post('/api/v1/devices/enrolments',{headers:auth,data:{vehicleId:car.id}});
 expect(enrol.ok()).toBeTruthy();
 const device=await enrol.json();
 const start=Date.now();
 const samples=[0,10,20,30,40].map((seconds,sequence)=>({
   observedAt:new Date(start+1000*seconds).toISOString(),sequence,
   signal:sequence===4?'USER_STOP':'VEHICLE_SPEED',value:sequence===4?1:32+sequence,unit:sequence===4?'bool':'km/h'
 }));
 const upload=await request.post('/api/v1/telemetry/batches',{headers:{Authorization:'Device '+device.deviceToken},data:{
   deviceId:device.deviceId,assignmentId:device.assignmentId,batchId:crypto.randomUUID(),sessionId:crypto.randomUUID(),
   sequenceStart:0,source:'MOBILE_OBD',platform:'ANDROID',samples
 }});
 expect(upload.status()).toBe(202);
 await page.goto('/');await page.getByRole('button',{name:'My garage',exact:true}).click();
 await page.getByLabel('Email',{exact:true}).fill(email);
 await page.getByLabel('Password',{exact:true}).fill(password);
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Phone vehicle'})).toBeVisible();
 await page.reload();
 await expect(page.getByRole('heading',{name:'Phone vehicle'})).toBeVisible();
 await page.getByRole('button',{name:'Health & alerts',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Check engine light on'})).toBeVisible();
 await expect(page.getByText('P0420',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Activate fault'})).toHaveCount(0);
 await page.getByRole('button',{name:'Vehicles',exact:true}).click();
 await page.getByRole('button',{name:'Drive',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Drive readings'})).toBeVisible();
 await expect(page.getByRole('img',{name:/Observed km.h/})).toBeVisible();
 await page.getByRole('button',{name:'Trips',exact:true}).click();
 await page.locator('.trip-row > summary').first().click();
 await page.getByText('Trip readings and driving events').first().click();
 await expect(page.getByRole('img',{name:/Observed km.h/})).toBeVisible();
 await page.getByRole('button',{name:'Vehicles',exact:true}).click();
 await page.getByText('Vehicle documents',{exact:true}).click();
 await expect(page.getByText('CB1234AB')).toBeVisible();
 await page.getByRole('button',{name:'Add vehicle',exact:true}).click();
 await page.getByLabel('Vehicle name').fill('Test Golf');await page.getByLabel('Make',{exact:true}).fill('Volkswagen');await page.getByLabel('Model',{exact:true}).fill('Golf');
 await page.getByRole('button',{name:'Save record'}).click();
 await expect(page.getByText('Test Golf',{exact:true}).first()).toBeVisible();
 await page.getByRole('button',{name:'Vehicles',exact:true}).click();
 await page.getByRole('button',{name:'Add fuel purchase'}).click();
 await page.getByLabel('Litres',{exact:true}).fill('40');await page.getByLabel('Total paid (€)').fill('65');await page.getByLabel('Odometer (km)').fill('100000');
 await page.getByRole('button',{name:'Save record'}).click();
 await expect(page.getByText('40 L',{exact:true})).toBeVisible();
 const report=await request.get('/api/v1/vehicles/'+car.id+'/fuel-report',{headers:auth});
 expect((await report.json()).purchasedLitres).toBe(40);
 await page.getByRole('button',{name:'Advisor',exact:true}).click();await page.getByLabel('Selected vehicle').selectOption({label:'Test Golf · Volkswagen Golf'});await page.getByRole('button',{name:'Will my battery fail tomorrow?'}).click();
 await expect(page.getByText('INSUFFICIENT DATA',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:/Personal owner/}).click();
 await expect(page.getByRole('button',{name:/Explore the demo fleet/})).toBeVisible();
 await page.getByRole('button',{name:/Explore the demo fleet/}).click();
 await expect(page.getByText('YAZ 001',{exact:true}).first()).toBeVisible();
 await expect(page.getByText('Test Golf',{exact:true})).toHaveCount(0);
});

test('mobile viewport has no horizontal overflow',async({page})=>{
 await page.setViewportSize({width:390,height:844});await page.goto('/');await page.getByRole('button',{name:/Explore the demo fleet/}).click();
 await expect(page.getByRole('heading',{name:'Your fleet, at a glance.'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await page.screenshot({path:'artifacts/mobile-web.png',fullPage:true});
});

test('vehicle emulator records a fault and a drive, then retains the diagnostic history',async({page})=>{
  await page.goto('/');
  await page.getByRole('link',{name:'How to choose an OBD-II adapter for Yazzy'}).click();
  await expect(page.getByRole('heading',{name:'How to choose an OBD-II adapter for Yazzy'})).toBeVisible();
  await page.getByRole('link',{name:'Check an adapter with the OBD Finder'}).click();
  await page.getByRole('button',{name:'Explore the demo fleet'}).click();
  await page.getByRole('button',{name:'Health & alerts',exact:true}).click();
  await page.getByLabel('Selected vehicle').selectOption({index:1});
  await page.getByLabel('Simulated fault').selectOption('P0562');
  await page.getByRole('button',{name:'Activate fault'}).click();
  await expect(page.getByRole('heading',{name:'Check engine light on'})).toBeVisible();
  await expect(page.getByText('P0562 Low system voltage',{exact:true})).toBeVisible();
  const driveResponse=page.waitForResponse(r=>r.url().includes('/drives/')&&r.request().method()==='POST');
  await page.getByRole('button',{name:'Simulate a drive'}).click();
  const drive=await driveResponse;
  expect(drive.status()).toBe(202);
  const eventId=drive.url().split('/').pop();
  const vehicleId=drive.url().split('/vehicles/')[1].split('/')[0];
  await expect.poll(async()=>{
    const r=await page.request.get('/api/v1/vehicles/'+vehicleId+'/trips');
    return (await r.json()).some((t:any)=>t.sessionId===eventId&&t.metrics.distanceKm>0);
  },{timeout:60000}).toBe(true);
  await page.getByRole('button',{name:'Clear fault'}).click();
  await expect(page.getByRole('heading',{name:'Check engine light off'})).toBeVisible();
  await expect(page.getByText('P0562 Low system voltage',{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'Health & alerts',exact:true}).click();
  await page.getByLabel('Selected vehicle').selectOption(vehicleId);
  await expect(page.getByText('P0562 Low system voltage',{exact:true})).toBeVisible();
});

test('landing page fits mobile with reduced motion and keyboard sign-in',async({page})=>{
 await page.setViewportSize({width:360,height:780});
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('/');
 await expect(page.getByRole('heading',{level:1})).toHaveText('Yazzy OBD-II car diagnostics and trip tracking');
 const artwork=page.locator('.hero-screen.first img');
 await expect(artwork).toBeVisible();
 expect(await artwork.evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0)).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'My garage',exact:true}).focus();
 await page.keyboard.press('Enter');
 await expect(page.getByRole('dialog')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog')).toHaveCount(0);
});
