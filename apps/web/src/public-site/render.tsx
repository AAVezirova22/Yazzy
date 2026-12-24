import {StrictMode} from 'react';
import {renderToStaticMarkup, renderToString} from 'react-dom/server';
import WebApp from '../WebApp';
import type {Lang} from '../landing/i18n';
import {GuidePage, MissingPage} from './PublicPages';
import {androidReleaseUrl, guides, home, languages, pagePath, type PageName} from './content';

export {guideNames, languages, pagePath} from './content';

export function renderPage(lang: Lang, page: PageName, origin: string, verification?: string) {
  const url = `${origin}${pagePath(lang, page)}`;
  const homepage = page === 'home';
  const content = homepage ? home[lang] : guides[lang][page];
  const {title, description} = content;
  const siteId = `${origin}/#website`;
  const appId = `${origin}/#app`;
  const image = `${origin}/yazzy-preview.jpg`;
  const imageAlt = lang === 'bg' ? 'Yazzy с екрани за пътувания и диагностика' : 'Yazzy app showing trip tracking and vehicle diagnostics';
  const locale = {en: 'en_US', bg: 'bg_BG'};
  const alternate = lang === 'en' ? 'bg' : 'en';
  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage', '@id': `${url}#page`, url, name: title, description,
        inLanguage: lang, isPartOf: {'@id': siteId}, about: {'@id': appId},
      },
      ...(homepage ? [
        {'@type': 'WebSite', '@id': siteId, url: `${origin}/`, name: 'Yazzy', inLanguage: languages, about: {'@id': appId}},
        {
          '@type': 'SoftwareApplication', '@id': appId, name: 'Yazzy', url: `${origin}/`,
          description, operatingSystem: 'Android, iOS', applicationCategory: 'LifestyleApplication',
          installUrl: androidReleaseUrl, image,
        },
      ] : []),
    ],
  };
  const head = renderToStaticMarkup(<>
    <title>{title}</title>
    <meta name="description" content={description}/>
    <meta name="robots" content="max-image-preview:large"/>
    {lang === 'en' && homepage && verification && <meta name="google-site-verification" content={verification}/>}
    <link rel="canonical" href={url}/>
    {languages.map(language => <link key={language} rel="alternate" hrefLang={language} href={`${origin}${pagePath(language, page)}`}/>)}
    <link rel="alternate" hrefLang="x-default" href={`${origin}${pagePath('en', page)}`}/>
    <meta property="og:site_name" content="Yazzy"/>
    <meta property="og:type" content="website"/>
    <meta property="og:title" content={title}/>
    <meta property="og:description" content={description}/>
    <meta property="og:url" content={url}/>
    <meta property="og:locale" content={locale[lang]}/>
    <meta property="og:locale:alternate" content={locale[alternate]}/>
    <meta property="og:image" content={image}/>
    <meta property="og:image:type" content="image/jpeg"/>
    <meta property="og:image:width" content="1200"/>
    <meta property="og:image:height" content="630"/>
    <meta property="og:image:alt" content={imageAlt}/>
    <meta name="twitter:card" content="summary_large_image"/>
    <meta name="twitter:image:alt" content={imageAlt}/>
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html: JSON.stringify(graph).replace(/</g, '\\u003c')}}/>
  </>);
  const body = homepage
    ? renderToString(<StrictMode><WebApp lang={lang}/></StrictMode>)
    : renderToStaticMarkup(<GuidePage lang={lang} page={page}/>);
  return {head, body};
}

export function renderMissing() {
  return {
    head: '<title>Page not found | Yazzy</title>\n<meta name="robots" content="noindex"/>',
    body: renderToStaticMarkup(<MissingPage/>),
  };
}
