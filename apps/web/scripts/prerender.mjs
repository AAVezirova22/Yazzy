import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'vite';

const siteUrl = new URL(process.env.YAZZY_SITE_URL || 'https://yazzy-navy.vercel.app');
if (siteUrl.protocol !== 'https:' || siteUrl.href !== `${siteUrl.origin}/`) {
  throw new Error('YAZZY_SITE_URL must be an HTTPS origin without a path, credentials, query, or fragment.');
}
const origin = siteUrl.origin;
const dist = resolve('dist');
const template = await readFile(join(dist, 'index.html'), 'utf8');
const serverBuild = await mkdtemp(join(tmpdir(), 'yazzy-prerender-'));

async function writePage(file, lang, {head, body}, interactive = false) {
  const html = template.replace('<html lang="en">', `<html lang="${lang}">`)
    .replace('<title>Yazzy</title>', () => head)
    .replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
  const output = join(dist, file);
  await mkdir(dirname(output), {recursive: true});
  await writeFile(output, interactive ? html : html.replace(/<script\b[^>]*type="module"[^>]*><\/script>\s*/g, ''));
}

try {
  await build({build: {ssr: 'src/public-site/render.tsx', outDir: serverBuild, emptyOutDir: true,
    rollupOptions: {output: {entryFileNames: 'render.mjs'}}},
    ssr: {noExternal: true},
  });
  const {guideNames, languages, pagePath, renderPage, renderMissing} = await import(pathToFileURL(join(serverBuild, 'render.mjs')).href);
  const pages = ['home', ...guideNames];
  const urls = [];
  for (const page of pages) {
    for (const lang of languages) {
      const path = pagePath(lang, page);
      await writePage(path === '/' ? 'index.html' : `${path.slice(1)}.html`, lang,
        renderPage(lang, page, origin, process.env.YAZZY_GOOGLE_SITE_VERIFICATION), page === 'home');
      const alternates = [...languages, 'x-default'].map(language =>
        `    <xhtml:link rel="alternate" hreflang="${language}" href="${origin}${pagePath(language === 'x-default' ? 'en' : language, page)}"/>`);
      urls.push(['  <url>', `    <loc>${origin}${path}</loc>`, ...alternates, '  </url>'].join('\n'));
    }
  }
  await writePage('404.html', 'en', renderMissing());
  await writeFile(join(dist, 'sitemap.xml'), [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls, '</urlset>', '',
  ].join('\n'));
  await writeFile(join(dist, 'robots.txt'), `User-agent: *\nDisallow: /api/\nDisallow: /health\n\nSitemap: ${origin}/sitemap.xml\n`);
} finally {
  await rm(serverBuild, {recursive: true, force: true});
}
