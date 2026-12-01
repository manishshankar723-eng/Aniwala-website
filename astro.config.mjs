// @ts-check
import { readFileSync } from 'node:fs';
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import redirects from './src/integrations/redirects.mjs';

/*
 * Put `.env` into `process.env` before anything else runs.
 *
 * Content loaders run in Node during the build and the dev sync, and Vite
 * only exposes variables to `import.meta.env` — not to `process.env`, and
 * not un-prefixed ones to every context. That left `SANITY_READ_TOKEN`
 * invisible to `lib/sanity/client.ts` under `astro dev`, so the dev server
 * asked Sanity for drafts with no credentials and died on
 * "Unauthorized - Session not found".
 *
 * In CI there is no `.env` and the values arrive in the job environment
 * instead, so this finds nothing and changes nothing. An existing environment
 * variable is never overwritten.
 *
 * Parsed by hand rather than with Vite's `loadEnv`, which Astro 7 does not
 * re-export — one fewer thing to break on an upgrade, for six lines.
 */
try {
  for (const line of readFileSync(new URL('.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match;
    /* Strip surrounding quotes. Splitting on /\r?\n/ above already removed
       the carriage return a .env edited in a Windows editor leaves behind,
       which would otherwise have become part of the token. */
    const value = rawValue.trim().replace(/^["']|["']$/g, '');
    /* A real environment variable always wins, so CI is never overridden. */
    if (value && !process.env[key]) process.env[key] = value;
  }
} catch {
  /* No .env — normal in CI, where the values come from the job environment. */
}

/**
 * Keep `noindex` pages out of the sitemap.
 *
 * A sitemap is a request to index; `<meta name="robots" content="noindex">`
 * is a request not to. Sending both about the same URL is a contradiction, and
 * the site was sending it — /admin/ sat in the sitemap while the page itself
 * asked to be dropped.
 *
 * READ OFF THE OUTPUT, not off a list. `noindex` is a CMS field now, so any
 * page can become hidden between one build and the next; a hand-kept
 * exclusion list would go stale the first time somebody ticked the box. By the
 * time the sitemap integration runs its filter, every page has already been
 * written to disk — so the honest answer to "is this page noindex" is to look
 * at the page. Same rule the search index follows: derive, never duplicate.
 *
 * A file that cannot be read is treated as indexable. That is the safe
 * direction: the worst case is a sitemap entry for a page that also carries a
 * noindex tag, which is where this started, rather than silently dropping a
 * real page out of search.
 */
const outDir = new URL('./dist/', import.meta.url);

/** @param {string} pageUrl */
const readPage = (pageUrl) => {
  try {
    const { pathname } = new URL(pageUrl);
    return readFileSync(new URL(`.${pathname}index.html`, outDir), 'utf8');
  } catch {
    return '';
  }
};

/** @param {string} pageUrl */
const isNoindex = (pageUrl) => /<meta name="robots" content="noindex/.test(readPage(pageUrl));

/**
 * `<lastmod>`, off the same built HTML.
 *
 * Without it Google cannot tell from the sitemap which URL is new, so a
 * freshly published post waits for Google's own schedule to be noticed. A
 * post prints `article:modified_time` (updatedDate, else pubDate); a service,
 * discipline, role or case study prints `og:updated_time` — the newest
 * Sanity `_updatedAt` among the documents the page is built from, so a
 * rewritten FAQ re-dates its service page. This reads whichever is there
 * rather than asking the CMS a second time.
 *
 * Pages WITHOUT a real date get no lastmod at all — deliberately not the
 * build time. Every deploy would then claim every page changed, and Google
 * stops trusting a site's lastmod once it learns the value means nothing.
 *
 * @param {string} pageUrl
 */
const lastmodOf = (pageUrl) =>
  /<meta property="(?:article:modified_time|og:updated_time)" content="([^"]+)"/.exec(readPage(pageUrl))?.[1];

// https://astro.build/config
export default defineConfig({
  site: 'https://aniwala.com',

  // Static output — Hostinger shared hosting serves files, not Node.
  output: 'static',

  build: {
    // Hostinger/Apache serves /work/ -> /work/index.html cleanly.
    format: 'directory',

    /*
     * Every stylesheet goes into the document, and this is the single
     * biggest thing on the page's critical path.
     *
     * MEASURED, not assumed. On a PageSpeed run of the homepage the
     * document finished at 511ms and nothing was painted until 1230ms.
     * The whole gap was one stylesheet: four <link> tags were discovered
     * together at 521ms and three of them landed by 673ms, but
     * `Blocks.css` — 54KB raw, 8.8KB over the wire — did not arrive
     * until 1196ms, because it was sharing one h2 connection with two preloaded
     * fonts and a dozen CDN images. First paint followed it 34ms later and
     * LCP followed first paint by 99ms. The curtain in Loader.astro, the
     * fonts and the GSAP chain are all downstream of that and none of them
     * was the constraint; the page simply had nothing to paint yet.
     *
     * A stylesheet that is IN the document cannot lose that race, and on
     * this site it is not even a trade. Measured on the homepage: the
     * document goes from 32.1KB to 47.5KB gzipped, +15.3KB — against the
     * 22.9KB the four stylesheets were transferring separately. The first
     * load moves FEWER bytes than before, over four fewer round trips.
     *
     * WHAT IT COSTS, so the trade is on the record: the CSS is no longer
     * shared between pages, so an internal navigation re-downloads it
     * inside the next page's HTML instead of reading it from cache. That is
     * the right way round for this site. Sessions here start cold — a
     * portfolio is something people arrive at from a link, look at, and
     * leave — and a first paint that is 600ms earlier for every one of them
     * is worth more than a few kilobytes saved on the second click.
     */
    inlineStylesheets: 'always',
  },

  vite: {
    server: {
      allowedHosts: ['.trycloudflare.com'],
    },
  },

  /* Order matters: both of these run at `astro:build:done`, and the sitemap
     filter reads the HTML the build has just written. The redirects
     integration touches only .htaccess, so it is independent. */
  integrations: [
    sitemap({
      filter: (page) => !isNoindex(page),
      serialize(item) {
        const lastmod = lastmodOf(item.url);
        return lastmod ? { ...item, lastmod } : item;
      },
    }),
    redirects(),
  ],
});