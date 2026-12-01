/**
 * Tell Google a job page was posted, changed or taken down — via the Indexing
 * API, which gets a posting into Google for Jobs in hours rather than waiting
 * for a crawl.
 *
 *   node --env-file=.env scripts/index-jobs.mjs              every live job page
 *   node --env-file=.env scripts/index-jobs.mjs --dry        list them, send nothing
 *   node --env-file=.env scripts/index-jobs.mjs --status     what Google last heard
 *   node --env-file=.env scripts/index-jobs.mjs --removed https://aniwala.com/careers/<slug>/
 *
 * Run it after publishing, editing or closing a role — and once the deploy has
 * finished, because Google fetches the page as soon as it is told to.
 *
 * JOB PAGES ONLY, and that is enforced below rather than left to good
 * behaviour. Google permits this API for pages carrying JobPosting (or
 * BroadcastEvent) markup and nothing else; pushing a service page or a blog
 * post through it is a policy breach that gets the key's access revoked. The
 * list comes from the LIVE sitemap, so it is exactly the set of roles Google
 * can actually fetch, and anything outside /careers/<slug>/ is refused.
 *
 * ITS OWN SERVICE ACCOUNT, NOT THE CHATBOT'S. The API requires the account to
 * be an OWNER of the Search Console property, and an owner can also file
 * removals that take the whole site out of Google. The chat function's key
 * lives on a server answering a public text box; it does not get that power.
 * So this reads a separate key from a file OUTSIDE the repo:
 *
 *   GOOGLE_INDEXING_KEY_FILE=C:\path\outside\the\repo\aniwala-indexing.json
 *
 * Setup is in README.md → "Settings that live outside this repo" → "Google
 * for Jobs". Nothing here prints the key.
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const SITE = 'https://aniwala.com';
const JOB_URL = /^https:\/\/aniwala\.com\/careers\/[a-z0-9-]+\/$/;
const SCOPE = 'https://www.googleapis.com/auth/indexing';
const API = 'https://indexing.googleapis.com/v3/urlNotifications';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const status = args.includes('--status');
const removedAt = args.indexOf('--removed');
const removed = removedAt >= 0 ? args.slice(removedAt + 1).filter((a) => !a.startsWith('--')) : [];

/* ---------------------------------------------------------------- */

async function liveJobUrls() {
  const index = await (await fetch(`${SITE}/sitemap-index.xml`)).text();
  const maps = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const urls = [];
  for (const map of maps) {
    const xml = await (await fetch(map)).text();
    urls.push(...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
  }
  return urls.filter((u) => JOB_URL.test(u));
}

function loadKey() {
  const file = process.env.GOOGLE_INDEXING_KEY_FILE;
  if (!file) {
    console.error('GOOGLE_INDEXING_KEY_FILE is not set — see the header of this script.');
    process.exit(1);
  }
  const key = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof key.client_email !== 'string' || typeof key.private_key !== 'string') {
    console.error(`${file} is not a service-account key (no client_email / private_key).`);
    process.exit(1);
  }
  return key;
}

async function accessToken(key) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: key.client_email,
    scope: SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${sig}`,
    }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Token request refused: ${body.error_description ?? body.error}`);
  return body.access_token;
}

/* ---------------------------------------------------------------- */

for (const u of removed) {
  if (!JOB_URL.test(u)) {
    console.error(`Refusing ${u} — only ${SITE}/careers/<slug>/ pages may use this API.`);
    process.exit(1);
  }
}

const updated = removed.length ? [] : await liveJobUrls();
const jobs = [
  ...updated.map((url) => ({ url, type: 'URL_UPDATED' })),
  ...removed.map((url) => ({ url, type: 'URL_DELETED' })),
];

if (!jobs.length) {
  console.log('No job pages in the live sitemap — nothing to send.');
  process.exit(0);
}

if (dry) {
  for (const j of jobs) console.log(`${j.type.padEnd(12)} ${j.url}`);
  console.log(`\n${jobs.length} URL(s). --dry: nothing sent.`);
  process.exit(0);
}

const key = loadKey();
const token = await accessToken(key);
const auth = { authorization: `Bearer ${token}` };

let failed = 0;
for (const j of jobs) {
  const res = status
    ? await fetch(`${API}/metadata?url=${encodeURIComponent(j.url)}`, { headers: auth })
    : await fetch(`${API}:publish`, {
        method: 'POST',
        headers: { ...auth, 'content-type': 'application/json' },
        body: JSON.stringify(j),
      });
  const body = await res.json().catch(() => ({}));

  if (!res.ok) {
    failed++;
    /* 403 "Permission denied. Failed to verify the URL ownership" means the
       service account is not an OWNER of the property — the one setup step
       that happens in Search Console rather than in Google Cloud. */
    console.log(`FAIL ${res.status}  ${j.url}  ${body.error?.message ?? ''}`);
    continue;
  }
  if (status) {
    const last = body.latestUpdate ?? body.latestRemove;
    console.log(`${j.url}  ${last ? `${last.type} at ${last.notifyTime}` : 'never notified'}`);
  } else {
    console.log(`sent ${j.type.padEnd(12)} ${j.url}`);
  }
}

if (failed) process.exitCode = 1;
