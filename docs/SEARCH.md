# Search visibility for Yazzy

The production site at `https://yazzy-navy.vercel.app/` served an empty React container in the initial
HTML. `/robots.txt`, `/sitemap.xml`, and unknown paths returned the same HTML with status `200`.
The brand query also has an established namesake in music. Yazzy’s public pages now identify the
product directly as a car app for OBD-II diagnostics, trip and fuel tracking, and service history.

The indexable site consists of eight pages. English and Bulgarian each have a homepage and guides
on choosing an OBD-II adapter, tracking trips and fuel, and understanding vehicle health. Each
language version has a canonical URL, reciprocal language links, and a sitemap entry. The homepage
provides answers about hardware, supported builds, read-only diagnostics, and the fleet simulation.
The app answers and guides are in the initial HTML, available to search and answer engines that
read pages without executing JavaScript. Personal garage and fleet data load through authenticated
API calls after the public HTML is delivered.

## Deployment and indexing

The web build generates the public English and Bulgarian pages, `sitemap.xml`, and `robots.txt`.
The canonical origin defaults to `https://yazzy-navy.vercel.app`, the production domain.
If you move to another domain, set `YAZZY_SITE_URL` to that HTTPS origin in the Vercel production
build environment, redirect the previous domain permanently, and update the Railway `WEB_ORIGIN`
so browser sign-in keeps working. For a public nginx build, pass `YAZZY_SITE_URL` as a Docker build argument.

1. In [Google Search Console](https://search.google.com/search-console), add the production HTTPS URL-prefix property.
   If you choose HTML tag verification, set `YAZZY_GOOGLE_SITE_VERIFICATION` to the meta tag's `content`
   value, deploy, and select **Verify**. Keep the token set after verification.
2. Submit `sitemap.xml` under **Sitemaps**. Open **URL Inspection** for the homepage, test the live URL,
   then request indexing. Repeat for `/bg` if it is a priority. The sitemap covers all public guides.
3. In **Performance**, track impressions for `yazzy`, `yazzy obd`, `yazzy car app`, and localized queries
   such as `yazzy диагностика`. In **Pages**, check indexing and Google-selected canonicals.
   Google says recrawling can take days to weeks. [Google recrawl documentation](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)
