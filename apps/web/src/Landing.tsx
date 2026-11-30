import {useState, type FormEvent} from 'react';
import {Activity, Bluetooth, CarFront, CircuitBoard, FlaskConical, Radio, Waypoints} from 'lucide-react';
const carImage = new URL('./assets/car-hero.webp', import.meta.url).href;

type Props = {
  config?: {demoEnabled:boolean; passwordRequired:boolean; oidcEnabled:boolean};
  busy:boolean; error:string;
  signIn:(email:string,password:string)=>Promise<void>;
  openFleet:(password:string)=>Promise<void>;
};

export default function Landing({config,busy,error,signIn,openFleet}:Props){
  const [dialog,setDialog]=useState<'garage'|'demo'|null>(null);
  function openDemo(){
    if(config?.passwordRequired)setDialog('demo');
    else void openFleet('');
  }
  function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const password=String(fields.get('password'));
    if(dialog==='garage')void signIn(String(fields.get('email')),password);
    else void openFleet(password);
  }
  return <main className="landing">
    <header className="landing-nav"><a className="wordmark" href="#top"><Activity/>yazzy</a>
      <nav aria-label="About Yazzy"><a href="#how">How it works</a><a href="#adapter">Adapter guide</a></nav>
      <button className="secondary" onClick={()=>setDialog('garage')}>My garage</button>
    </header>
    <section className="studio" id="top"><div className="studio-copy">
      <span className="overline"><span className="accent-rule"/> Vehicle intelligence</span>
      <h1>Your car,<br/><em>in focus.</em></h1>
      <p>Turn the readings behind your dashboard into a record of every drive, warning light and service visit.</p>
      <div className="button-row"><button className="primary" onClick={()=>setDialog('garage')}>Open my garage</button>
      {config?.demoEnabled&&<button className="secondary" disabled={busy} onClick={openDemo}><FlaskConical size={16}/>Explore the demo fleet</button>}</div>
      {error&&!dialog&&<p className="error" role="alert">{error}</p>}
    </div><div className="studio-art"><div className="studio-ring"/><img src={carImage} alt="Blue hatchback in profile" width="1774" height="887"/>
      <div className="studio-caption"><span>YAZZY / GARAGE VIEW</span><span>OBD-II</span></div></div></section>
    <section className="story" id="how"><div className="overline"><Radio size={16}/> How it works</div>
      <h2>From the engine,<br/>to your phone,<br/><em>to your garage.</em></h2>
      <div className="story-steps">{[
        [Bluetooth,'Connect','Plug the adapter into the diagnostic port and pair it with Yazzy on your phone.'],
        [Waypoints,'Record','As you drive, your phone records supported readings and groups them into trips.'],
        [CarFront,'Review','Sign in here with your phone account to see the same car, its history and the evidence behind each finding.']
      ].map(([IconValue,title,copy])=>{const Icon=IconValue as typeof Bluetooth;return <article key={String(title)}><Icon/><h3>{String(title)}</h3><p>{String(copy)}</p></article>})}</div>
    </section>
    <section className="adapter-guide" id="adapter"><div><span className="overline"><CircuitBoard size={16}/> Adapter guide</span><h2>Meet the<br/>OBD-II port.</h2></div>
      <div><p>OBD-II means on-board diagnostics. Your car already uses this system to monitor its engine and emissions. A small reader plugs into the diagnostic socket, usually below the steering wheel.</p>
      <p>Yazzy asks the car for readings such as speed, engine temperature and stored trouble codes. The adapter passes them to your phone over Bluetooth. Your phone uploads those readings to your Yazzy account. You can unplug the reader when you finish. The fault controls on this website operate only on virtual cars in the demo fleet.</p>
      <h3>Choosing a reader</h3><p>Yazzy targets the Vgate iCar Pro BLE 4.0. Check the BLE version and your vehicle’s compatibility before buying. Physical qualification with Yazzy is still in progress.</p>
      <a className="secondary" href="https://www.vgatemall.com/products-detail/i-9/" target="_blank" rel="noreferrer">Buy from Vgate</a></div>
    </section>
    <footer><span className="wordmark"><Activity/>yazzy</span><a href="#top">Back to top</a></footer>
    {dialog&&<dialog className="entry-dialog" ref={el=>{if(el&&!el.open)el.showModal()}} onCancel={()=>setDialog(null)} aria-labelledby="entry-title">
      <button className="close-entry" aria-label="Close dialog" onClick={()=>setDialog(null)}>×</button>
      <span className="overline">{dialog==='garage'?'Personal workspace':'Simulation workspace'}</span>
      <h2 id="entry-title">{dialog==='garage'?'Sign in to your garage':'Open the demo fleet'}</h2>
      <p>{dialog==='garage'?'Use the email and password you use in the Yazzy mobile app.':'Enter the access password for this demo.'}</p>
      <form onSubmit={submit}>{dialog==='garage'&&<label>Email<input autoFocus name="email" type="email" autoComplete="username" required/></label>}
      <label>{dialog==='garage'?'Password':'Access password'}<input name="password" type="password" autoComplete="current-password" required/></label>
      {error&&<p className="error" role="alert">{error}</p>}
      <button disabled={busy} className="primary wide">{busy?'Opening…':dialog==='garage'?'Sign in':'Open fleet'}</button></form>
      {dialog==='garage'&&config?.oidcEnabled&&<a className="text-button" href="/api/v1/auth/login">Sign in with your organisation</a>}
    </dialog>}
  </main>;
}
