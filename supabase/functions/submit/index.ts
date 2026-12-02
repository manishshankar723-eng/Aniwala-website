/**
 * submit — the only door the three public forms are meant to come through.
 *
 * WHY THIS EXISTS
 *
 * Until now every form posted straight to PostgREST with the anon key. That is
 * a supported Supabase pattern and RLS made it safe in the sense that mattered
 * — nobody could read a lead back. What it could never do is tell a person
 * from a script, because the anon key is in the JavaScript bundle and the
 * honeypot and timer are client-side:
 *
 *   curl -X POST 'https://<ref>.supabase.co/rest/v1/enquiries' \
 *     -H "apikey: <key from the bundle>" -d '{"name":"x","email":"x@x.com"}'
 *
 * The database rate limiter (schema.sql section 5) already caps the damage
 * from that, and it is the layer that actually protects the Resend quota. This
 * function is the layer in front of it: a Cloudflare Turnstile token, verified
 * server-side, so automated traffic never reaches the database at all.
 *
 * Deploy:  supabase functions deploy submit --no-verify-jwt
 *
 * `--no-verify-jwt` because visitors have no Supabase session. The
 * authorisation is the Turnstile token, checked below before anything else
 * happens.
 *
 * ------------------------------------------------------------------
 * WHY A FIELD ALLOWLIST AND NOT `...body.data`
 *
 * This function holds the SERVICE ROLE KEY, which bypasses RLS and every
 * column grant in schema.sql. Spreading a caller-supplied object into the
 * insert would hand the internet the ability to set `approved = true` on a
 * comment or `handled = true` on a lead — the precise things the column grants
 * were written to prevent, undone by the layer meant to protect them.
 *
 * So each form has an explicit list of fields, and anything not on it is
 * dropped. The lists below mirror the `grant insert (...)` statements in
 * schema.sql deliberately: if you add a column there, add it here too, and if
 * you are ever unsure whether a field belongs, leave it out.
 */
/* The origin allow-list and the CORS headers are shared with `moderate` and
   `schedule`. Three copies of one list is three chances for one of them to go
   quietly stale, and the stale one is a door left the wrong width. */
import { allowedOrigin, corsHeaders as cors, isEmail } from '../_shared/util.ts';
/* Verification and the hostname check are shared with `chat` — one copy. */
import { verifyTurnstile, clientIp } from '../_shared/turnstile.ts';

/* Exactly the insertable columns listed in schema.sql section 7's rollback
   block (anon itself is granted none — this function writes). Nothing that
   drives moderation or triage state appears in any of them. */
const FIELDS: Record<string, string[]> = {
  enquiry: [
    'name', 'email', 'phone', 'company', 'enquiry_type', 'message',
    'duration_mins', 'slot_label', 'slot_utc', 'visitor_tz', 'guest_emails',
    'source_path',
  ],
  application: [
    'kind', 'role_slug', 'role_title', 'discipline', 'desired_role',
    'name', 'email', 'phone', 'location', 'experience', 'availability',
    'portfolio_url', 'cv_url', 'message', 'source_path',
  ],
  comment: ['post_slug', 'author_name', 'author_email', 'body'],
};

const TABLE: Record<string, string> = {
  enquiry: 'enquiries',
  application: 'applications',
  comment: 'comments',
};

/* ------------------------------------------------------------------
 * CV UPLOADS — an application may carry ONE file, and only through here.
 *
 * Why here and not a browser-to-bucket upload: a bucket the browser can write
 * to needs a key the browser holds, and every key in the bundle is public. That
 * is an open file host for anyone who reads the page source — malware, junk,
 * a storage bill. So the file rides in the SAME request as the application,
 * behind the same Turnstile check, and only this function (service role) ever
 * writes to the bucket. One request, because a Turnstile token is single use:
 * a separate "give me an upload slot" call would spend it.
 *
 * FOUR FORMATS, recognised by their BYTES — the filename and the browser's
 * stated type are the applicant's to choose, so neither is believed:
 *   - PDF    `%PDF-`, and no scripts, launch actions or attached files;
 *   - DOCX   a zip holding `word/document.xml`, and NO macros (vbaProject),
 *            ActiveX or embedded objects. That is what separates a .docx from
 *            the macro-capable .doc/.docm, which are refused outright: they
 *            are still among the commonest ways malware reaches a company,
 *            and the reader here is exactly who it would be aimed at;
 *   - JPG / PNG  their magic numbers. Nothing runs in an image.
 * A CV is opened by the person about to judge the application, so this is
 * the moderation-email problem again (CLAUDE.md) with a file instead of a
 * link. The checks read raw bytes, so a name hidden inside a COMPRESSED part
 * is missed — a screen, not a guarantee. The careers email says how to open
 * each kind safely.
 *
 * Size: 1 byte to CV_MAX_BYTES. The bucket enforces the same cap and the same
 * four types (schema.sql section 9) — this is the friendly error, that is
 * the wall.
 *
 * The path is ours (`<year>/<uuid>.<ext>`, the extension from what the bytes
 * ARE), never the applicant's filename, and `cv_file` is NOT in FIELDS — a
 * caller who sets it is ignored, so nobody can point an application at
 * somebody else's CV.
 * ------------------------------------------------------------------ */
const CV_BUCKET = 'cvs';
const CV_MAX_BYTES = 5 * 1024 * 1024;
/* Headroom over the file for the other fields and multipart framing. */
const MAX_REQUEST_BYTES = CV_MAX_BYTES + 256 * 1024;
/* A form without a file is text: the longest field is a 4,000-character
   message. 64 KB is generous and stops a JSON body being the cheap way to
   make this function read megabytes before the captcha is checked. */
const MAX_JSON_BYTES = 64 * 1024;
/*
 * TRANSITION SWITCH — true only while a site build that sends uploads WITHOUT
 * the x-turnstile-token header may still be live. The function deploys
 * separately from the site, so it has to accept the old shape until the new
 * form has shipped, or every CV upload fails in the gap. Set false (and
 * redeploy) once the build sending the header is on aniwala.com — false is
 * the secure setting and the one this file should be left in.
 */
const ACCEPT_UPLOAD_WITHOUT_TOKEN_HEADER = false;
const PDF_ACTIVE_CONTENT = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)\b/;
const DOCX_ACTIVE_CONTENT = /vbaProject\.bin|vbaData\.xml|word\/activeX\/|word\/embeddings\/|oleObject/i;
const CV_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg',
  png: 'image/png',
} as const;
type CvExt = keyof typeof CV_TYPES;
const WRONG_TYPE =
  'We can take a PDF, a Word file (.docx), or a JPG or PNG image. Save your CV as one of those, or email it to us instead.';

const startsWith = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

async function checkCv(file: File): Promise<{ ext: CvExt } | { problem: string }> {
  if (file.size === 0) return { problem: 'That file is empty. Choose your CV again, or email it to us instead.' };
  if (file.size > CV_MAX_BYTES) return { problem: 'That file is over 5 MB. Compress it, or email it to us instead.' };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);

  if (text.startsWith('%PDF-')) {
    if (PDF_ACTIVE_CONTENT.test(text)) {
      return { problem: 'That PDF contains scripts or attached files, which we cannot accept. Export it again as a plain PDF, or email it to us instead.' };
    }
    return { ext: 'pdf' };
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    /* Zip entry names are stored uncompressed, so they can be read here. */
    if (!text.includes('word/document.xml') || !text.includes('[Content_Types].xml')) return { problem: WRONG_TYPE };
    if (DOCX_ACTIVE_CONTENT.test(text)) {
      return { problem: 'That Word file contains macros or embedded objects, which we cannot accept. Save it as a plain .docx or a PDF, or email it to us instead.' };
    }
    return { ext: 'docx' };
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { ext: 'jpg' };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: 'png' };
  return { problem: WRONG_TYPE };
}

const json = (status: number, body: unknown, origin: string | null) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin) },
  });

Deno.serve(async (req) => {
  const origin = allowedOrigin(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors(origin) });
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'Method not allowed' }, origin);
  }
  if (!origin) {
    // No Origin header, or one that is not ours. A browser always sends it on
    // a cross-origin POST, so this is a script — and it has no business here.
    return json(403, { error: 'Forbidden' }, null);
  }

  const secret = Deno.env.get('TURNSTILE_SECRET_KEY');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret || !supabaseUrl || !serviceKey) {
    console.error('submit is missing TURNSTILE_SECRET_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
    return json(500, { error: 'The form is not configured. Please email us instead.' }, origin);
  }

  /*
   * TWO BODY SHAPES. Plain JSON for every form without a file. Multipart for
   * an application with a CV attached: the same JSON in a `payload` part, the
   * file in a `cv` part.
   *
   * THE CAPTCHA IS CHECKED BEFORE A MULTIPART BODY IS READ. The token comes
   * in the `x-turnstile-token` header, so a request that has not solved the
   * challenge is turned away without this function reading — or anyone
   * paying for — the 5 MB behind it. A multipart request without the header
   * is refused outright. JSON bodies are small (capped below) and may still
   * carry the token inside, which is how the comment and enquiry forms have
   * always sent it.
   *
   * Sizes are checked from the Content-Length header, before reading.
   */
  const declared = Number(req.headers.get('content-length') ?? NaN);
  const contentType = req.headers.get('content-type') ?? '';
  const isMultipart = contentType.startsWith('multipart/form-data');
  const headerToken = req.headers.get('x-turnstile-token') ?? '';

  /* A browser always declares the size of a fetch body; a request that does
     not is a script streaming something it would rather we did not measure. */
  if (!Number.isFinite(declared)) {
    return json(411, { error: 'That submission could not be read. Please try again.' }, origin);
  }
  if (isMultipart) {
    if (!headerToken && !ACCEPT_UPLOAD_WITHOUT_TOKEN_HEADER) {
      return json(400, { error: 'Please complete the verification and try again.' }, origin);
    }
    if (declared > MAX_REQUEST_BYTES) {
      return json(413, { error: 'That file is over 5 MB. Compress it, or email it to us instead.' }, origin);
    }
  } else if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
    return json(413, { error: 'That submission is too long. Please shorten it, or email us instead.' }, origin);
  }

  /* ---------- verify with Cloudflare BEFORE touching the body or the database ---------- */
  const ip = clientIp(req);
  /* Success AND the hostname the widget was solved on — see
     `_shared/turnstile.ts`. Cloudflare being unreachable must not silently
     become "allowed". A token is single use, so it is verified exactly once:
     from the header when there is one, otherwise from the JSON body. */
  const verify = async (token: string): Promise<Response | null> => {
    if (!token) return json(400, { error: 'Please complete the verification and try again.' }, origin);
    const verdict = await verifyTurnstile({ token, secret, origin, ip });
    if (verdict.ok) return null;
    return verdict.reason === 'unreachable'
      ? json(503, { error: 'Could not verify you are human just now. Please try again shortly.' }, origin)
      : json(403, { error: 'That verification did not check out. Please try again.' }, origin);
  };
  if (headerToken) {
    const refused = await verify(headerToken);
    if (refused) return refused;
  }

  let body: { form?: string; token?: string; data?: Record<string, unknown> };
  let cvFile: File | null = null;
  try {
    if (isMultipart) {
      const parts = await req.formData();
      body = JSON.parse(String(parts.get('payload') ?? ''));
      const file = parts.get('cv');
      cvFile = file instanceof File ? file : null;
    } else {
      body = await req.json();
    }
  } catch {
    return json(400, { error: 'Invalid JSON' }, origin);
  }

  if (!headerToken) {
    const refused = await verify(String(body.token ?? ''));
    if (refused) return refused;
  }

  const form = String(body.form ?? '');
  const table = TABLE[form];
  if (!table) return json(400, { error: 'Unknown form' }, origin);
  if (cvFile && form !== 'application') return json(400, { error: 'Unknown form' }, origin);

  /* ---------- build the row from the allowlist ONLY ---------- */
  const incoming = (body.data ?? {}) as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const key of FIELDS[form]) {
    const value = incoming[key];
    if (value === undefined || value === null || value === '') continue;

    /*
     * SHAPE, as well as name.
     *
     * The allowlist above decides WHICH keys survive; this decides what may
     * arrive under one. Without it an object or an array is forwarded to
     * PostgREST as-is, and what happens next depends on the column type
     * rather than on anything decided here — which is the wrong place for the
     * decision to be made. Every column in these three tables is text, an
     * int, a timestamp or a boolean, so a scalar is the whole of what is ever
     * legitimate.
     *
     * The DB's own CHECK constraints still cap the lengths; this is about
     * type, and about not handing a caller-shaped object to the layer holding
     * the service role key.
     */
    const t = typeof value;
    if (t !== 'string' && t !== 'number' && t !== 'boolean') {
      return json(400, { error: 'That submission was malformed.' }, origin);
    }

    // An address a stranger typed is later a To: line — see `isEmail`.
    if ((key === 'email' || key === 'author_email') && !isEmail(value)) {
      return json(400, { error: 'Please enter a valid email address.' }, origin);
    }

    row[key] = value;
  }
  if (Object.keys(row).length === 0) {
    return json(400, { error: 'Nothing to submit.' }, origin);
  }

  /* ---------- the CV, if any: check, then store, then point the row at it ---------- */
  const storage = `${supabaseUrl}/storage/v1/object/${CV_BUCKET}`;
  const serviceAuth = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  let storedCv: string | null = null;
  if (cvFile) {
    const verdict = await checkCv(cvFile);
    if ('problem' in verdict) return json(400, { error: verdict.problem }, origin);

    const path = `${new Date().getUTCFullYear()}/${crypto.randomUUID()}.${verdict.ext}`;
    const up = await fetch(`${storage}/${path}`, {
      method: 'POST',
      headers: { ...serviceAuth, 'Content-Type': CV_TYPES[verdict.ext], 'x-upsert': 'false' },
      body: cvFile,
    });
    if (!up.ok) {
      console.error(`cv upload failed: ${up.status} ${await up.text()}`);
      return json(502, { error: 'Your CV could not be uploaded just now. Try again shortly, or email it to us instead.' }, origin);
    }
    storedCv = path;
    row.cv_file = path;
  }

  /* An application that never lands must not leave its CV behind. */
  const discardCv = async () => {
    if (!storedCv) return;
    const del = await fetch(`${storage}/${storedCv}`, { method: 'DELETE', headers: serviceAuth });
    if (!del.ok) console.error(`orphaned cv ${storedCv} could not be deleted: ${del.status}`);
  };

  /* ---------- insert as the service role ---------- */
  const res = await fetch(`${supabaseUrl}/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
      /*
       * The visitor's address, for the rate-limit trigger.
       *
       * Without this the trigger would see THIS FUNCTION's egress address on
       * every submission — one shared bucket for the whole internet, so the
       * per-address ceiling would either block everybody or mean nothing.
       *
       * The trigger only trusts this header when the caller is `service_role`
       * (see schema.sql section 5), so it cannot be spoofed by anyone holding
       * the public anon key.
       *
       * NEVER EMPTY. The trigger reads a missing address as "not a web
       * request" and skips every ceiling — and writes no log row, so the
       * mail budget stops counting too. A request whose address could not be
       * read is still a web request; it shares one bucket instead.
       */
      'x-client-ip': ip || 'unknown',
    },
    body: JSON.stringify(row),
  });

  if (!res.ok) {
    const text = await res.text();
    /*
     * ONLY A 429 IS PASSED THROUGH, and the narrowness is the point.
     *
     * The rate limiter raises PT429 with a message written for the person
     * reading it — "please wait a little and try again" — so relaying that one
     * is the whole reason this branch exists.
     *
     * Every OTHER failure here is Postgres talking to itself, and it is
     * specific about the schema in a way nobody outside should see:
     *
     *   permission denied for table enquiries
     *   new row for relation "enquiries" violates check constraint
     *     "enquiries_email_check"
     *
     * That names tables, columns and constraints to anyone who can POST a
     * malformed body — a free map of the database, handed out by the layer
     * holding the service role key. It is not a break on its own; it is the
     * reconnaissance step before one, and there is no reason to help with it.
     *
     * So the generic message stands for everything that is not a 429, and the
     * real text goes to `console.error` below, where the person who needs it
     * can read it in the function logs.
     */
    let message = 'Something went wrong sending that. Please email us instead.';
    if (res.status === 429) {
      try {
        const parsed = JSON.parse(text);
        if (parsed?.message) message = parsed.message;
      } catch { /* non-JSON body — keep the generic message */ }
    }
    console.error(`insert into ${table} failed: ${res.status} ${text}`);
    await discardCv();
    return json(res.status === 429 ? 429 : 400, { error: message }, origin);
  }

  return json(200, { ok: true }, origin);
});
