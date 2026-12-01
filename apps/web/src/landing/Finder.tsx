import {useEffect, useState, type FormEvent} from 'react';
import {ArrowUpRight, BatteryCharging, Bluetooth, Check, CircleHelp, Link2, LockOpen, Sparkles, X} from 'lucide-react';
import {api, ApiError} from '../api';
import type {Key, Lang} from './i18n';

type Adapter = {id: string; name: string; priceEur: number; ble: boolean; autoSleep: boolean; appLocked: boolean; sleepNote: string; sleepNoteBg: string; noteEn: string; noteBg: string; url: string};
type Result = {
  product: string | null; verdict: 'good' | 'fair' | 'bad' | 'unsure'; reasons: string[];
  facts: {ble: boolean | null; autoSleep: boolean | null; appLocked: boolean};
  price: {amount: number | null; currency: string | null; eur: number | null; estimated: boolean};
  pageRead: boolean; summary: string; provider: 'AI' | 'RULES'; recommendations: Adapter[];
};
const VERDICT: Record<Result['verdict'], Key> = {good: 'verdictGood', fair: 'verdictFair', bad: 'verdictBad', unsure: 'verdictUnsure'};
const euro = (n: number, lang: Lang) => new Intl.NumberFormat(lang === 'bg' ? 'bg-BG' : 'en-IE', {style: 'currency', currency: 'EUR', maximumFractionDigits: n < 100 ? 2 : 0}).format(n);

function Pick({a, t, lang}: {a: Adapter; t: (k: Key) => string; lang: Lang}) {
  return <article className="lp-pick">
    <div className="lp-pick-top"><strong>{a.name}</strong><span className="lp-pick-price">≈ {euro(a.priceEur, lang)}<small>{t('typical')}</small></span></div>
    <p>{lang === 'bg' ? a.noteBg : a.noteEn}</p>
    <div className="lp-pick-tags"><span><BatteryCharging size={13}/>{t('checkSleep')}</span><span><Bluetooth size={13}/>BLE</span></div>
    <small className="lp-pick-sleep">{lang === 'bg' ? a.sleepNoteBg : a.sleepNote}</small>
    {a.url && <a href={a.url} target="_blank" rel="noreferrer noopener">{t('view')}<ArrowUpRight size={14}/></a>}
  </article>;
}

function Check3({label, value, t, main}: {label: string; value: boolean | null; t: (k: Key) => string; main?: boolean}) {
  const tone = value === true ? 'yes' : value === false ? 'no' : 'unknown';
  return <li className={"lp-check " + tone + (main ? " key" : "")}>
    <span className="lp-check-icon">{value === true ? <Check size={14}/> : value === false ? <X size={14}/> : <CircleHelp size={14}/>}</span>
    <span>{label}</span><b>{t(value === true ? 'yes' : value === false ? 'no' : 'unknown')}</b>
  </li>;
}

export default function Finder({t, lang}: {t: (k: Key) => string; lang: Lang}) {
  const [url, setUrl] = useState(''), [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState<Result | null>(null);
  const [picks, setPicks] = useState<Adapter[]>([]);
  useEffect(() => { api<Adapter[]>('/obd-finder/adapters').then(list => setPicks(list.slice(0, 3))).catch(() => setPicks([])); }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setResult(null);
    try {
      setResult(await api<Result>('/obd-finder/evaluate', {method: 'POST', body: JSON.stringify({url: url.trim(), price: price.trim() || null, language: lang})}));
    } catch (e) {
      const key = ('err' + (e instanceof ApiError ? e.code : 'Network')) as Key;
      setError(t(key) || t('errNetwork'));
    } finally { setBusy(false); }
  }

  const r = result;
  const listTitle: Key = !r ? 'finderPicks' : r.verdict === 'good' || r.verdict === 'fair' ? 'finderCheaper' : 'finderBetter';
  const list = r ? r.recommendations : picks;
  return <div className="lp-finder-body">
    <form className="lp-form" onSubmit={submit}>
      <label className="lp-field url"><span>{t('finderLink')}</span>
        <span className="lp-input"><Link2 size={18}/><input type="url" inputMode="url" required placeholder={t('finderLinkPlaceholder')} value={url} onChange={e => setUrl(e.target.value)} autoComplete="off"/></span></label>
      <label className="lp-field price"><span>{t('finderPrice')}</span>
        <span className="lp-input"><input type="text" placeholder={t('finderPricePlaceholder')} value={price} onChange={e => setPrice(e.target.value)} autoComplete="off" maxLength={40}/></span></label>
      <button className="lp-go" disabled={busy || !url.trim()}>{busy ? <><span className="lp-spin" aria-hidden="true"/>{t('finderChecking')}</> : <><Sparkles size={17}/>{t('finderCheck')}</>}</button>
    </form>
    {error && <p className="lp-error" role="alert">{error}</p>}
    <div aria-live="polite">
      {r && <div className={'lp-result ' + r.verdict}>
        <div className="lp-result-head">
          <span className="lp-verdict">{t(VERDICT[r.verdict])}</span>
          <h3>{r.product || url}</h3>
          <span className="lp-result-price">{r.price.eur != null
            ? <>{t(r.price.estimated ? 'priceEstimated' : r.pageRead && !price ? 'priceRead' : 'priceTyped')}: <b>{r.price.amount != null && r.price.currency && r.price.currency !== 'EUR' ? `${r.price.amount} ${r.price.currency} ≈ ` : r.price.estimated ? '≈ ' : ''}{euro(r.price.eur, lang)}</b></>
            : t('priceUnknown')}</span>
        </div>
        <ul className="lp-checks">
          <Check3 main label={t('checkSleep')} value={r.facts.autoSleep} t={t}/>
          <Check3 label={t('checkBle')} value={r.facts.ble} t={t}/>
          <Check3 label={t('checkOpen')} value={!r.facts.appLocked} t={t}/>
        </ul>
        <ul className="lp-reasons">{r.reasons.map(code => <li key={code}>{t(('reason' + code) as Key)}</li>)}</ul>
        <p className="lp-summary">{r.summary}</p>
        {!r.pageRead && <p className="lp-note">{t('pageBlocked')}</p>}
        <small className="lp-provider">{r.provider === 'AI' ? <><Sparkles size={12}/>{t('byAi')}</> : <><LockOpen size={12}/>{t('byRules')}</>}</small>
      </div>}
      {(list.length > 0 || r) && <>
        <h3 className="lp-list-title">{t(listTitle)}</h3>
        {list.length ? <div className="lp-picks">{list.map(a => <Pick key={a.id} a={a} t={t} lang={lang}/>)}</div> : <p className="lp-note">{t('finderNone')}</p>}
      </>}
      <p className="lp-fine">{t('pricesNote')}</p>
    </div>
  </div>;
}
