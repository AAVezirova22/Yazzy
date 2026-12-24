import {copy, type Lang} from '../landing/i18n';
import {androidReleaseUrl, guideNames, guides, home, languages, pagePath, type GuideName, type PageName} from './content';
import './public-pages.css';

export function LanguageLinks({lang, page = 'home'}: {lang: Lang; page?: PageName}) {
  return <nav className="lp-lang" aria-label={copy[lang].languageLabel}>
    {[...languages].reverse().map(language => <a key={language} href={pagePath(language, page)}
      lang={language} hrefLang={language} aria-current={lang === language ? 'page' : undefined}>
      {language.toUpperCase()}
    </a>)}
  </nav>;
}

function GuideLinks({lang, current}: {lang: Lang; current?: GuideName}) {
  return <ul className="lp-guide-links">
    {guideNames.filter(name => name !== current).map(name => <li key={name}>
      <a href={pagePath(lang, name)}>{guides[lang][name].title}</a>
    </li>)}
  </ul>;
}

export function HomeAnswers({lang}: {lang: Lang}) {
  const content = home[lang];
  return <>
    <section className="lp-answers" id="guides" aria-labelledby="guides-title">
      <h2 id="guides-title">{content.guides}</h2>
      <GuideLinks lang={lang}/>
    </section>
    <section className="lp-answers" id="questions" aria-labelledby="questions-title">
      <h2 id="questions-title">{content.questions}</h2>
      <dl>
        {content.faq.map(([question, answer]) => <div key={question}>
          <dt>{question}</dt>
          <dd>{answer}</dd>
        </div>)}
      </dl>
      <p className="lp-android-download"><a href={androidReleaseUrl}>{content.android}</a></p>
    </section>
  </>;
}

export function GuidePage({lang, page}: {lang: Lang; page: GuideName}) {
  const guide = guides[lang][page];
  const content = home[lang];
  const adapterGuide = page === 'obd2-adapter-guide';
  return <div className="lp lp-guide">
    <header className="lp-guide-header">
      <nav aria-label={content.guides}><a href={pagePath(lang)}>{content.backHome}</a></nav>
      <LanguageLinks lang={lang} page={page}/>
    </header>
    <main>
      <article>
        <h1>{guide.title}</h1>
        <p className="lp-guide-intro">{guide.description}</p>
        {guide.sections.map(section => <section key={section.heading}>
          <h2>{section.heading}</h2>
          <p>{section.text}</p>
          {section.points && <ul>{section.points.map(point => <li key={point}>{point}</li>)}</ul>}
        </section>)}
        <p><a href={`${pagePath(lang)}${adapterGuide ? '#finder' : '#tour'}`}>{adapterGuide ? content.finder : content.tour}</a></p>
      </article>
      <nav aria-labelledby="related-guides">
        <h2 id="related-guides">{content.related}</h2>
        <GuideLinks lang={lang} current={page}/>
      </nav>
    </main>
  </div>;
}

export function MissingPage() {
  return <main className="lp lp-guide">
    <h1>{home.en.missing}</h1>
    <p>{home.en.missingText}</p>
    <a href="/">{home.en.backHome}</a>
    <a href="/bg" hrefLang="bg" lang="bg">{home.bg.backHome}</a>
  </main>;
}
