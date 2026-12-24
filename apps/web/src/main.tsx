import {StrictMode} from 'react';
import {createRoot, hydrateRoot} from 'react-dom/client';
import WebApp from './WebApp';
import {guideNames, pagePath} from './public-site/content';
import {GuidePage, MissingPage} from './public-site/PublicPages';
import './style.css';
import './studio.css';

const path = window.location.pathname.replace(/\/$/, '') || '/';
const lang = path === '/bg' || path.startsWith('/bg/') ? 'bg' : 'en';
const guide = guideNames.find(name => pagePath(lang, name) === path);
const root = document.getElementById('root')!;
const app = <StrictMode>{guide ? <GuidePage lang={lang} page={guide}/>
  : path === pagePath(lang) ? <WebApp lang={lang}/> : <MissingPage/>}</StrictMode>;

if (root.hasChildNodes()) hydrateRoot(root, app);
else {
  document.documentElement.lang = lang;
  createRoot(root).render(app);
}
