-- =====================================================================
-- Aniwala website — Supabase schema
--
-- Run this once, whole, in the Supabase dashboard: SQL Editor -> New query
-- -> paste -> Run. It is safe to re-run; every statement is guarded.
--
-- RUN IT WITH NOTHING ELSE OPEN ON THESE TABLES. The file reshapes four
-- tables, and the locks it needs wait behind anything that is reading them —
-- another SQL Editor tab, a Table Editor view, the schema visualiser. Two
-- sessions taking the same tables in opposite orders is a deadlock, and
-- Postgres resolves it by killing one:
--
--   ERROR: 40P01: deadlock detected
--
-- That is not a fault in this file and nothing is half-applied when it
-- happens: the editor sends the whole script as one batch, so Postgres runs
-- it in a single implicit transaction and rolls all of it back. Close the
-- other tabs and run it again.
--
-- ---------------------------------------------------------------------
-- READ THIS BEFORE CHANGING ANYTHING
--
-- The website is static files. It talks to Supabase directly from the
-- visitor's browser using the ANON key, which is PUBLIC — it ships inside
-- the JavaScript bundle and anyone can read it. That is how Supabase is
-- designed to work, and it is only safe because of the Row Level Security
-- policies below.
--
-- RLS is the entire security model here. There is no server in front of it.
-- If you disable RLS on a table, or add a permissive SELECT policy to
-- `enquiries`, every business lead you have ever received becomes readable
-- by anyone who views source. Treat the policies in this file as load
-- bearing.
--
-- The rules that must stay true:
--   1. enquiries  — anon may INSERT. anon may NEVER SELECT, UPDATE, DELETE.
--   2. comments   — anon may INSERT only with approved = false, and may
--                   SELECT only rows where approved = true.
--   3. applications — anon may INSERT. anon may NEVER SELECT, UPDATE,
--                   DELETE. This one holds job applicants' names, phone
--                   numbers and CV links, so a SELECT policy here would be
--                   a personal-data breach, not just a lead leak.
--   4. Column grants, not just row policies. RLS controls which ROWS are
--      visible; the GRANTs in section 4 control which COLUMNS. Commenter
--      email addresses are readable by neither.
--
-- You read enquiries in the Supabase dashboard (Table Editor), which uses
-- the service key and bypasses RLS. Never put the service key in this repo.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. ENQUIRIES — booking requests and contact form submissions
-- ---------------------------------------------------------------------
create table if not exists public.enquiries (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),

  name           text not null check (char_length(name) between 1 and 120),
  email          text not null check (char_length(email) between 3 and 200),
  phone          text check (char_length(phone) <= 40),
  company        text check (char_length(company) <= 160),

  -- Which service the enquiry is about. Free text rather than an enum so
  -- renaming a service in config/services.ts cannot break the form.
  enquiry_type   text check (char_length(enquiry_type) <= 80),
  message        text check (char_length(message) <= 4000),

  -- Booking specifics. Null on a plain contact enquiry.
  duration_mins  int check (duration_mins between 5 and 240),
  slot_label     text check (char_length(slot_label) <= 200),
  slot_utc       timestamptz,
  visitor_tz     text check (char_length(visitor_tz) <= 80),

  -- Who else is coming, comma separated.
  --
  -- ONE TEXT COLUMN AND NOT text[], deliberately. The `submit` Edge Function
  -- refuses any field that is not a scalar, so that a caller-shaped object can
  -- never reach the layer holding the service role key. An array column would
  -- mean carving an exception into that rule for the one field a stranger gets
  -- to fill with addresses. A string keeps the rule whole and costs one split
  -- — see `parseGuests` in functions/_shared/util.ts, which is the only thing
  -- that reads it.
  guest_emails   text check (char_length(guest_emails) <= 500),

  -- Which page it came from, so you can tell a service-page enquiry from a
  -- homepage one without asking.
  source_path    text check (char_length(source_path) <= 300),

  -- ------------------------------------------------------------------
  -- Where the booking has got to.
  --
  -- Only the `schedule` Edge Function writes these, as service_role, after
  -- verifying the HMAC on the link in the notification email. Anon is granted
  -- none of them, and the insert policy below pins the starting state, so a
  -- crafted submission cannot arrive pre-confirmed with a meeting link of
  -- somebody else's choosing in it.
  -- ------------------------------------------------------------------
  status         text not null default 'new'
                   check (status in ('new', 'confirmed', 'declined')),
  confirmed_at   timestamptz,
  meeting_url    text check (char_length(meeting_url) <= 500),

  -- The .ics SEQUENCE, bumped on every re-send.
  --
  -- Load bearing, and invisible until it is missing: a calendar that has
  -- already accepted an invitation IGNORES an update whose SEQUENCE has not
  -- moved. Without this column, correcting a meeting link or resending to an
  -- added guest would appear to work everywhere except the calendars it was
  -- meant to correct.
  invite_seq     int not null default 0,

  -- Set by hand in the dashboard as you work through them.
  handled        boolean not null default false
);

-- Safe to re-run against a database created before phone existed. The contact
-- form asks for one; the booking widget does not, and leaves it null.
alter table public.enquiries
  add column if not exists phone text check (char_length(phone) <= 40);

-- Same, for a database created before the booking flow could confirm itself.
-- Existing rows land on 'new', which is exactly right: nothing that predates
-- the Confirm button was ever confirmed through it.
--
-- ONE STATEMENT, FIVE COLUMNS, and that is not a matter of neatness. Every
-- `alter table` takes an ACCESS EXCLUSIVE lock — the strongest there is, and
-- one that waits behind any open read. Five of them in a row is five chances
-- to collide with whatever else is touching this table, and the first run of
-- this file after the booking work went in died exactly that way:
--
--   ERROR: 40P01: deadlock detected
--
-- A dashboard tab left open on the Table Editor is enough to cause it. One
-- statement takes the lock once and lets go once.
alter table public.enquiries
  add column if not exists guest_emails text check (char_length(guest_emails) <= 500),
  add column if not exists status       text not null default 'new',
  add column if not exists confirmed_at timestamptz,
  add column if not exists meeting_url  text check (char_length(meeting_url) <= 500),
  add column if not exists invite_seq   int not null default 0;

-- The CHECK is added separately: `add column if not exists` skips its
-- constraint entirely on a table that already has the column, so a database
-- upgraded in two steps would otherwise be left with an unconstrained status.
do $$
begin
  alter table public.enquiries
    add constraint enquiries_status_check
    check (status in ('new', 'confirmed', 'declined'));
exception when duplicate_object then
  null;
end
$$;

comment on table public.enquiries is
  'Website enquiries and booking requests. Anon may INSERT only — never add a SELECT policy.';

alter table public.enquiries enable row level security;

-- The queue you actually work through: unconfirmed bookings, newest first.
create index if not exists enquiries_status_created_idx
  on public.enquiries (status, created_at desc);

-- Anyone may submit an enquiry.
drop policy if exists "anon can submit enquiries" on public.enquiries;
create policy "anon can submit enquiries"
  on public.enquiries
  for insert
  to anon
  with check (
    -- A submission cannot pre-mark itself handled.
    handled = false
    -- Nor pre-confirm itself. The column grants below already withhold
    -- `status`, so this is the second lock on the same door — and it is the
    -- one that keeps holding if somebody ever widens the grants without
    -- reading this far.
    and status = 'new'
    and confirmed_at is null
  );

-- NO select / update / delete policy for anon. This omission is deliberate
-- and is what keeps your leads private. Do not "fix" it.


-- ---------------------------------------------------------------------
-- 2. COMMENTS — blog post discussion, held for approval
-- ---------------------------------------------------------------------
create table if not exists public.comments (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),

  -- Matches the post's folder name, e.g. 'we-quote-in-shots-not-days'.
  post_slug    text not null check (char_length(post_slug) between 1 and 200),

  author_name  text not null check (char_length(author_name) between 1 and 80),
  author_email text check (char_length(author_email) <= 200),
  body         text not null check (char_length(body) between 2 and 4000),

  -- Nothing appears on the site until you flip this in the dashboard. This
  -- is the actual spam control — client-side honeypots are a speed bump.
  approved     boolean not null default false
);

-- Safe to re-run against a database created before author_email existed.
alter table public.comments
  add column if not exists author_email text check (char_length(author_email) <= 200);

comment on table public.comments is
  'Blog comments. Nothing is visible until approved = true is set by hand.';

create index if not exists comments_post_approved_idx
  on public.comments (post_slug, created_at)
  where approved;

alter table public.comments enable row level security;

-- Anyone may post a comment, but only into the moderation queue.
drop policy if exists "anon can submit comments" on public.comments;
create policy "anon can submit comments"
  on public.comments
  for insert
  to anon
  with check (
    -- Without this a crafted request could publish itself instantly.
    approved = false
  );

-- Anyone may read comments you have approved, and only those.
drop policy if exists "anon can read approved comments" on public.comments;
create policy "anon can read approved comments"
  on public.comments
  for select
  to anon
  using (approved = true);


-- ---------------------------------------------------------------------
-- 3. APPLICATIONS — job applications and open (speculative) applications
--
-- Both doors of the careers form land here. `kind` says which one:
--
--   'role' — an application against a listing in src/config/careers.ts.
--            role_slug and role_title are set; discipline and desired_role
--            are null.
--   'open' — nobody was hiring for what they do. discipline and
--            desired_role are set; role_slug and role_title are null.
--
-- Sort by `kind` in the Table Editor and you have two working queues.
--
-- This table is the most sensitive one in the project. An enquiry leaking is
-- a commercial embarrassment; this leaking is somebody's name, phone number,
-- current employer and CV. It gets the same write-only treatment as
-- `enquiries`, and it matters more here.
-- ---------------------------------------------------------------------
create table if not exists public.applications (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),

  -- Which door they came through. Constrained, unlike enquiry_type, because
  -- this one drives how the row is read rather than just labelling it.
  kind           text not null default 'role' check (kind in ('role', 'open')),

  -- Set when kind = 'role'. Free text rather than a foreign key: the roles
  -- live in a TypeScript config, not in the database, and a filled role is
  -- deleted from that file — which must not orphan the applications that
  -- came in against it.
  role_slug      text check (char_length(role_slug) <= 120),
  role_title     text check (char_length(role_title) <= 160),

  -- Set when kind = 'open'.
  discipline     text check (char_length(discipline) <= 80),
  desired_role   text check (char_length(desired_role) <= 160),

  name           text not null check (char_length(name) between 1 and 120),
  email          text not null check (char_length(email) between 3 and 200),
  phone          text check (char_length(phone) <= 40),
  -- City, and country if outside India. Several seats are on-site, so this
  -- is a real filter rather than a formality.
  location       text check (char_length(location) <= 160),
  experience     text check (char_length(experience) <= 60),
  availability   text check (char_length(availability) <= 80),

  -- Links the applicant typed. An uploaded CV is `cv_file` below, written
  -- by `submit` only — never a bucket the browser can write to. Section 9.
  portfolio_url  text check (char_length(portfolio_url) <= 500),
  cv_url         text check (char_length(cv_url) <= 500),

  message        text check (char_length(message) <= 4000),

  -- Which page it was sent from: the listing page or the careers index.
  source_path    text check (char_length(source_path) <= 300),

  -- Set by hand in the dashboard as you work through them.
  handled        boolean not null default false
);

comment on table public.applications is
  'Job and open applications. Contains personal data. Anon may INSERT only — never add a SELECT policy.';

-- An uploaded CV: a path in the private `cvs` bucket (section 9), set by the
-- `submit` function and nothing else. The shape is ours, never a filename the
-- applicant chose, and the CHECK holds it to that. Cleared by `backup` when
-- the file is deleted at twelve months.
-- The extension is the format `submit` found in the file's bytes: PDF, Word
-- (.docx), JPG or PNG. Dropped and re-added so a re-run widens an older
-- PDF-only check instead of leaving it in place.
alter table public.applications
  add column if not exists cv_file text;
alter table public.applications
  drop constraint if exists applications_cv_file_check;
alter table public.applications
  add constraint applications_cv_file_check
    check (cv_file ~ '^[0-9]{4}/[0-9a-f-]{36}\.(pdf|docx|jpg|png)$');

-- The two queues you actually read, newest first.
create index if not exists applications_kind_created_idx
  on public.applications (kind, created_at desc);

alter table public.applications enable row level security;

-- Anyone may apply.
drop policy if exists "anon can submit applications" on public.applications;
create policy "anon can submit applications"
  on public.applications
  for insert
  to anon
  with check (
    -- A submission cannot pre-mark itself handled.
    handled = false
  );

-- NO select / update / delete policy for anon. Same rule as enquiries, and
-- load bearing for a different reason: this table is personal data. Do not
-- "fix" this omission.


-- ---------------------------------------------------------------------
-- 4. COLUMN GRANTS
--
-- RLS decides which ROWS a request may touch. It says nothing about which
-- COLUMNS. Without the grants below, `select=*` on an approved comment
-- would hand back every commenter's email address.
--
-- So the anon role is stripped back to nothing and given exactly the
-- columns it needs, per operation. Postgres then rejects any request that
-- names a column outside the list, whatever the row policy says.
--
-- ANON GETS NO INSERT AT ALL, and nothing in this file grants it one.
-- Every form posts through the `submit` Edge Function, which writes as
-- service_role (see section 7). This section used to GRANT anon its insert
-- columns and rely on section 7, at the very end, to take them back — so a
-- run that stopped anywhere in between left direct-to-PostgREST inserts
-- open with no error. On 27 September 2026 exactly that happened: a re-run
-- of this file reopened all three tables for about two hours. With no grant
-- here, every prefix of this file ends closed.
--
-- The insertable column lists survive as the ROLLBACK in section 7, and they
-- are still the reference for `FIELDS` in functions/submit/index.ts:
-- `approved` (comments) and `status`, `confirmed_at`, `meeting_url`,
-- `invite_seq` (enquiries) are absent from them on purpose. They are the
-- state the moderation and Confirm buttons write; a submission able to set
-- them could publish itself, or book a confirmed meeting with its own
-- joining link, without anybody seeing the request.
-- ---------------------------------------------------------------------
revoke all on public.enquiries from anon;
-- No SELECT grant at all: leads are write-only from the website.

revoke all on public.comments from anon;
grant select (id, created_at, post_slug, author_name, body) on public.comments to anon;
-- author_email is absent from the SELECT list on purpose. It is stored so
-- you can reply to someone, and it can never be read back by the website.

/*
 * AND FROM `authenticated`, which nothing on this site uses.
 *
 * Supabase grants every table in `public` to BOTH API roles by default, and
 * the revokes above only ever named anon — so `authenticated` still held
 * SELECT, INSERT, UPDATE, DELETE and TRUNCATE on all three tables. RLS kept
 * the first four empty, because no policy names that role. TRUNCATE is the one
 * RLS does not govern at all: it is a table privilege, checked before any row
 * policy exists to apply. Anybody holding an authenticated JWT was one exposed
 * code path away from emptying every lead and application in a statement.
 *
 * The site has no logins, email sign-ups are disabled in the dashboard
 * (Authentication -> Providers -> Email), and auth.users is empty — so the
 * role has no legitimate business here, and it gets exactly what anon gets
 * for reading: nothing. `submit`, `moderate`, `schedule` and `backup` write as
 * service_role, which these grants do not touch.
 */
revoke all on public.enquiries, public.comments, public.applications from authenticated;

/*
 * AND THE NEXT TABLE. Every revoke in this section names a table, while the
 * default that caused them is a DEFAULT PRIVILEGE, so it is still in force for
 * whatever is created next: a new table in `public` arrives with full rights
 * for anon and authenticated, TRUNCATE included, and with RLS off. That is a
 * world-writable table the moment it exists, and nothing here would say so.
 * Revoked at the source, a new table starts closed and has to be granted
 * deliberately, the way the three above are.
 *
 * `for role postgres` because default privileges belong to the role that
 * CREATES the object, and the dashboard and migrations create as postgres.
 */
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke execute on functions from anon, authenticated;

revoke all on public.applications from anon;
-- No SELECT grant at all. Applications are write-only from the website.


-- ---------------------------------------------------------------------
-- 5. RATE LIMITING
--
-- WHAT THIS IS FOR, because it is not spam in the ordinary sense.
--
-- The anon key is public and RLS lets it INSERT. Both of those are correct
-- and neither is going to change. What follows from them is that anybody can
-- read the key out of the JavaScript bundle and post rows directly:
--
--   curl -X POST 'https://<project>.supabase.co/rest/v1/enquiries' \
--     -H "apikey: <the key from the bundle>" \
--     -H 'Content-Type: application/json' \
--     -d '{"name":"x","email":"x@x.com"}'
--
-- RLS allows that, as designed. The honeypot and the three-second timer on
-- the forms are client-side and never see the request at all.
--
-- The damage is not the rows. It is that every INSERT fires the `notify`
-- webhook, which sends an email through Resend. A loop like the one above
-- empties a free Resend tier in minutes — and once it is empty, REAL
-- enquiries stop arriving in your inbox with nothing to say they have.
-- Losing a client because a script exhausted a mail quota is a worse outcome
-- than any amount of junk in a table.
--
-- Two ceilings, because they stop different things:
--
--   PER ADDRESS  stops one machine hammering the endpoint.
--   GLOBAL       stops a distributed run from thousands of addresses, which
--                the per-address limit cannot see. This is the one that
--                actually protects the mail quota. Set it well above real
--                traffic: a studio site does not take 40 genuine enquiries
--                in an hour, so if that ceiling is ever reached, something
--                is wrong and silence is the correct outcome.
--
-- NOTE ON COUNTING. A rejected insert raises, which rolls back the whole
-- statement — including the log row for that attempt. So what is counted is
-- SUCCESSFUL submissions, which is what the limit is about. A blocked caller
-- can keep making requests; it just cannot make any more email.
-- ---------------------------------------------------------------------

create table if not exists public.submission_log (
  id    bigserial primary key,
  addr  text        not null,
  kind  text        not null,
  at    timestamptz not null default now()
);

create index if not exists submission_log_lookup_idx
  on public.submission_log (kind, addr, at desc);
create index if not exists submission_log_at_idx
  on public.submission_log (at desc);

comment on table public.submission_log is
  'Rate-limit bookkeeping. Written only by the enforce_rate_limit trigger; anon has no access whatsoever.';

-- RLS on with NO policies at all: that is a deny for every role that is not
-- bypassing it. The trigger below reaches the table as its owner instead.
alter table public.submission_log enable row level security;
revoke all on public.submission_log from anon, authenticated;
revoke all on sequence public.submission_log_id_seq from anon, authenticated;

/*
 * The trigger.
 *
 * SECURITY DEFINER is load bearing: it runs as the function's owner, which is
 * how it reads and writes `submission_log` when the caller is `anon` and anon
 * has been stripped of every grant on that table. `search_path` is pinned in
 * the same breath — a SECURITY DEFINER function without a fixed search_path
 * can be redirected to an attacker's objects, which would turn this from a
 * defence into a way in.
 *
 * Arguments: per-address limit, window in minutes, global limit.
 */
create or replace function public.enforce_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  hdrs          json;
  caller_role   text;
  client_addr   text;
  per_addr_max  int := coalesce(nullif(tg_argv[0], ''), '5')::int;
  window_mins   int := coalesce(nullif(tg_argv[1], ''), '60')::int;
  global_max    int := coalesce(nullif(tg_argv[2], ''), '40')::int;
  /* Optional fourth argument. Reading past tg_nargs yields NULL rather than
     erroring, so a trigger created with three arguments simply skips the
     daily ceiling. */
  daily_max     int := nullif(tg_argv[3], '')::int;
  since         timestamptz;
  n             int;
begin
  since := now() - make_interval(mins => window_mins);

  -- PostgREST publishes the request headers here. A direct SQL insert (the
  -- dashboard, a migration, the service key) has no such setting, and the
  -- `true` makes that a NULL rather than an error.
  begin
    hdrs := current_setting('request.headers', true)::json;
  exception when others then
    hdrs := null;
  end;

  /*
   * WHOSE address is this?
   *
   * Two shapes of caller reach these tables:
   *
   *   1. The browser, posting straight to PostgREST with the anon key. The
   *      edge sets cf-connecting-ip / x-forwarded-for and the visitor cannot
   *      forge them.
   *
   *   2. The `submit` Edge Function, which verifies a Turnstile token and
   *      then inserts as service_role. Its OWN address is on those headers —
   *      the same one for every visitor on earth — so reading them here would
   *      put the whole internet in one bucket. It forwards the real visitor
   *      address on x-client-ip instead.
   *
   * x-client-ip is trusted ONLY for service_role. The anon key is public, so
   * an anon caller allowed to set its own address could send a different one
   * on every request and never reach a limit — which would quietly undo this
   * entire section.
   *
   * `current_user` is NOT usable for that test: this function is SECURITY
   * DEFINER, so inside it current_user is the owner, not the caller. The
   * role PostgREST authenticated as is in the verified JWT claims.
   */
  begin
    caller_role := current_setting('request.jwt.claims', true)::json ->> 'role';
  exception when others then
    caller_role := null;
  end;

  if caller_role = 'service_role' then
    client_addr := nullif(btrim(coalesce(hdrs ->> 'x-client-ip', '')), '');
  else
    client_addr := nullif(btrim(coalesce(
      hdrs ->> 'cf-connecting-ip',
      split_part(hdrs ->> 'x-forwarded-for', ',', 1),
      hdrs ->> 'x-real-ip',
      ''
    )), '');
  end if;

  -- No identifiable caller means this is not a web request: the dashboard,
  -- psql, or the service role doing something deliberate. Never limit those,
  -- or you will one day be unable to fix your own data.
  if client_addr is null then
    return new;
  end if;

  -- Ceiling one: this address.
  select count(*) into n
    from public.submission_log l
   where l.kind = tg_table_name
     and l.addr = client_addr
     and l.at > since;

  if n >= per_addr_max then
    raise exception
      'Too many submissions from this address. Please wait a little and try again.'
      using errcode = 'PT429';
  end if;

  -- Ceiling two: everybody. This is the one protecting the mail quota.
  select count(*) into n
    from public.submission_log l
   where l.kind = tg_table_name
     and l.at > since;

  if n >= global_max then
    raise exception
      'We are receiving an unusual number of submissions right now. Please try again shortly.'
      using errcode = 'PT429';
  end if;

  /*
   * Ceiling three: everybody, per DAY.
   *
   * An HOURLY ceiling limits the rate and not the total — at 40 an hour a
   * script running flat out still puts 960 rows a day into a table. This
   * bounds the total.
   *
   * It no longer bounds the MAIL bill, and must not be lowered to do so again:
   * that is capped in `notify` (see the note on the triggers below), which
   * keeps saving submissions after it stops emailing about them. A low
   * ceiling here refuses real people; a low budget there only delays an email.
   */
  if daily_max is not null then
    select count(*) into n
      from public.submission_log l
     where l.kind = tg_table_name
       and l.at > now() - interval '24 hours';

    if n >= daily_max then
      raise exception
        'We have taken a lot of submissions today. Please email us directly instead.'
        using errcode = 'PT429';
    end if;
  end if;

  insert into public.submission_log (addr, kind) values (client_addr, tg_table_name);
  return new;
end;
$$;

/*
 * Limits per table: (per address, window in minutes, per window, PER DAY).
 *
 * Ceilings on abuse, not targets — every number is many times what real use
 * looks like.
 *
 * THESE ARE NO LONGER SIZED AGAINST THE MAIL PLAN, and they used to be. The
 * daily column was once 20 / 30 / 20 so that the emails the three tables could
 * cause stayed inside a free Resend tier. That made a daily ceiling do two
 * jobs — cap the bill AND refuse the submission — and the second is what an
 * attacker wants: one person solving twenty Turnstile challenges closed the
 * contact form to every real client for a day. A refused lead is lost; an
 * unmailed one is only late.
 *
 * The mail bill is now capped in the `notify` function (`mailBudget` in
 * functions/_shared/util.ts), which saves every submission and stops EMAILING
 * past the budget. So these ceilings only bound how much junk a determined
 * caller can put in the tables, and can sit far above real traffic. Blocking
 * the forms for a day now takes 150 solved challenges, not 20.
 *
 * Change a daily number here and change DAILY_CEILING in
 * functions/backup/index.ts too, or the morning tripwire measures pressure
 * against a limit that is no longer the limit.
 *
 * Applications keep a 24-hour window rather than an hour: somebody may
 * genuinely apply for two or three roles in one sitting, so the per-address
 * allowance is generous and long. Its window IS a day, which makes the third
 * argument its daily ceiling already — hence no fourth.
 */
drop trigger if exists enquiries_rate_limit on public.enquiries;
create trigger enquiries_rate_limit
  before insert on public.enquiries
  for each row execute function public.enforce_rate_limit('3', '60', '40', '150');

drop trigger if exists comments_rate_limit on public.comments;
create trigger comments_rate_limit
  before insert on public.comments
  for each row execute function public.enforce_rate_limit('5', '60', '60', '150');

drop trigger if exists applications_rate_limit on public.applications;
create trigger applications_rate_limit
  before insert on public.applications
  for each row execute function public.enforce_rate_limit('5', '1440', '100');

/*
 * Housekeeping. The log only ever needs the current window, and nothing reads
 * a row older than a day. Left alone the table is still tiny — a row is a few
 * dozen bytes — but it grows forever, so trim it.
 *
 * Run this once if the pg_cron extension is available (Database -> Extensions
 * in the dashboard). If it is not, this whole block is skipped and you can
 * delete old rows by hand occasionally; nothing breaks either way.
 */
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'purge-submission-log',
      '17 4 * * *',
      $cron$delete from public.submission_log where at < now() - interval '7 days'$cron$
    );
    raise notice 'Scheduled the daily submission_log purge.';
  else
    raise notice 'pg_cron is not installed — submission_log will not be purged automatically.';
  end if;
exception when others then
  -- Housekeeping is a convenience and must never take the schema run down with
  -- it. An older pg_cron with a different signature, or a permissions quirk,
  -- lands here: the rate limiter above is already installed and working, and
  -- the only consequence is a table that grows slowly and can be emptied by
  -- hand with the DELETE above.
  raise notice 'Could not schedule the submission_log purge (%). Rate limiting is unaffected.', sqlerrm;
end
$$;


-- ---------------------------------------------------------------------
-- 6. Sanity check
--
-- After running this, confirm all three tables show "RLS enabled" in
-- Table Editor. If any says otherwise, stop and fix it before going
-- live — an RLS-disabled table with a public anon key is world readable
-- and world writable.
-- ---------------------------------------------------------------------
select
  tablename,
  rowsecurity as rls_enabled
from pg_tables
where schemaname = 'public'
  and tablename in ('enquiries', 'comments', 'applications', 'submission_log');

-- And that the rate limiter is actually attached. Three rows expected; none
-- means section 5 did not run and the forms are unthrottled again.
select
  event_object_table as table_name,
  trigger_name
from information_schema.triggers
where trigger_schema = 'public'
  and trigger_name like '%_rate_limit'
order by event_object_table;


-- ---------------------------------------------------------------------
-- 7. THE TURNSTILE CUTOVER  —  APPLIED. ACTIVE ON PURPOSE.
--
-- STATUS: run on production, and verified from outside on 15 September 2026
-- — a direct insert with the anon key returns 42501, and anon's only
-- remaining grant is SELECT on five columns of `comments`.
--
-- SECTION 4 NO LONGER GRANTS WHAT THIS SECTION REVOKES. It used to, and
-- these revokes "won" only by running last — so a partial run reopened
-- inserts (it did, on 27 September 2026). Now nothing grants anon INSERT,
-- and the three revokes below are a second lock: idempotent, harmless to
-- re-run, and correct for a database that still holds the old grants.
--
-- The history of how it was switched on, kept because the order still
-- matters if this project is ever rebuilt from scratch:
--
-- Once every form posts through the `submit` Edge Function, the anon role
-- has no remaining reason to write to these tables, and taking the grants
-- away is what finally closes the direct-to-PostgREST door:
--
--   curl -X POST '.../rest/v1/enquiries' -H "apikey: <key from the bundle>"
--
-- After this, that returns 401 no matter what it sends. `submit` is
-- unaffected — it writes as service_role, which bypasses grants and RLS.
--
-- ORDER MATTERS, AND GETTING IT WRONG TAKES THE FORMS DOWN.
--
-- The live site keeps posting under the anon key until a build made WITH
-- TURNSTILE_SITE_KEY is actually deployed to Hostinger. Run this before that
-- build is live and every form on aniwala.com starts failing immediately,
-- with a permission error the visitor cannot do anything about.
--
-- So the sequence is, in this order and not another:
--
--   1. Get a Turnstile site key and secret key from Cloudflare.
--   2. supabase secrets set TURNSTILE_SECRET_KEY=0x... --project-ref <ref>
--   3. supabase functions deploy submit --no-verify-jwt
--   4. Put TURNSTILE_SITE_KEY in .env AND in the GitHub Actions secrets.
--   5. Deploy the site. CONFIRM a real submission works on aniwala.com.
--   6. Only then, run the three statements below.
--
-- ON A FRESH PROJECT, those steps still apply: a build without
-- TURNSTILE_SITE_KEY posts straight to PostgREST, which has no grant to post
-- with. Run the ROLLBACK below until step 5 works, then this section.
--
-- ROLLBACK — ONLY if the `submit` function is down and the forms must work
-- without Turnstile. It reopens direct inserts for anyone holding the public
-- anon key. Run these three statements ALONE (never uncomment them in this
-- file), and run this section again the moment `submit` is back:
--
--   grant insert (
--     name, email, phone, company, enquiry_type, message,
--     duration_mins, slot_label, slot_utc, visitor_tz, guest_emails, source_path
--   ) on public.enquiries to anon;
--   grant insert (post_slug, author_name, author_email, body)
--     on public.comments to anon;
--   grant insert (
--     kind, role_slug, role_title, discipline, desired_role,
--     name, email, phone, location, experience, availability,
--     portfolio_url, cv_url, message, source_path
--   ) on public.applications to anon;
-- ---------------------------------------------------------------------

revoke insert on public.enquiries    from anon;
revoke insert on public.comments     from anon;
revoke insert on public.applications from anon;

-- The comment SELECT grant must SURVIVE this: reading approved comments is
-- how the blog thread renders, and it has nothing to do with submitting one.
-- Section 4 grants it as `grant select (id, created_at, post_slug,
-- author_name, body)`. Do not revoke that, and do not use a bare
-- `revoke all` here, which would take it with everything else.

-- ---------------------------------------------------------------------
-- 8. CHAT — the chatbot's limits and its refused-turn log
--
-- CHATBOT-PLAN.md sections 4.5 and 7. Safe to run on its own, and safe to
-- re-run. NOTHING HERE GRANTS ANYTHING TO anon OR authenticated: the `chat`
-- Edge Function is the only reader and writer, as service_role.
--
-- SEPARATE FROM submission_log ON PURPOSE. `mailDemandLast24h()` in
-- functions/_shared/util.ts counts every row in submission_log as mail
-- demand, so chat rows there would stop lead emails; and chat traffic would
-- fill the forms' daily ceilings. The bot running out closes the bot, never
-- the forms.
--
-- No `notify_insert` trigger on either table (mirror-events.sql): nothing
-- here is emailed or mirrored into Sanity, and neither table is in the
-- backup function's TABLES. Do not add one.
-- ---------------------------------------------------------------------

-- One row per model call: a visitor message, or the one retry it may cause.
-- `tokens` is the RESERVATION made before the call, which is what bounds the
-- bill — see chat_take() below.
create table if not exists public.chat_usage (
  id           bigserial primary key,
  at           timestamptz not null default now(),
  -- HMAC(CHAT_SECRET, address) from the function; never the raw address.
  addr         text not null check (char_length(addr) between 1 and 64),
  sid          text not null check (char_length(sid) between 1 and 32),
  kind         text not null check (kind in ('message', 'retry')),
  new_session  boolean not null default false,
  tokens       int not null check (tokens between 0 and 200000)
);

-- The browser id (mintVisitor in chat/guards.ts): random, signed, issued with
-- a session. Null on rows written before it existed. Purged with the rest of
-- the table after two days.
alter table public.chat_usage
  add column if not exists visitor text check (visitor is null or char_length(visitor) between 1 and 32);

create index if not exists chat_usage_addr_idx    on public.chat_usage (addr, at desc);
create index if not exists chat_usage_sid_idx     on public.chat_usage (sid, at desc);
create index if not exists chat_usage_at_idx      on public.chat_usage (at desc);
create index if not exists chat_usage_visitor_idx on public.chat_usage (visitor, at desc) where visitor is not null;

comment on table public.chat_usage is
  'Chatbot limits. Written only by chat_take() as service_role; no anon or authenticated access.';

-- Refused turns, and turns a visitor marked unhelpful, scrubbed of emails and
-- phone numbers before they arrive, for the weekly eval review. Purged after
-- 30 days.
create table if not exists public.chat_flags (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  addr      text not null check (char_length(addr) between 1 and 64),
  sid       text not null check (char_length(sid) between 1 and 32),
  reason    text not null check (reason in ('off_topic', 'bad_reply', 'unhelpful')),
  question  text not null check (char_length(question) <= 500)
);

-- 'unhelpful' is the widget's thumbs-down (the `feedback` path in the chat
-- function) and the only reason that carries the ANSWER and the turn's
-- position. Both come from a turn the function signed — never from text the
-- page supplied. The reason check is dropped and re-added so a database made
-- before 'unhelpful' existed takes it; re-running is harmless.
alter table public.chat_flags
  add column if not exists answer text check (answer is null or char_length(answer) <= 1200),
  add column if not exists turn smallint check (turn is null or turn between 0 and 12);
alter table public.chat_flags drop constraint if exists chat_flags_reason_check;
alter table public.chat_flags
  add constraint chat_flags_reason_check check (reason in ('off_topic', 'bad_reply', 'unhelpful'));

create index if not exists chat_flags_at_idx on public.chat_flags (at desc);
-- One flag per turn: a double click, or a script clicking a thousand times,
-- is one row. The function reads the resulting 409 as success.
create unique index if not exists chat_flags_one_per_turn
  on public.chat_flags (sid, turn) where turn is not null;

comment on table public.chat_flags is
  'Refused or unhelpful chatbot turns, scrubbed. Visitor text: service_role only, never mirrored, purged at 30 days.';

-- What each model call actually cost, for `npm run chat:usage`: whether the
-- implicit cache is hitting, what a message really costs, how often retrieval
-- falls back. NUMBERS ONLY — no address, no session, no text — so it can be
-- kept for 90 days and read by anyone looking at cost.
create table if not exists public.chat_calls (
  id              bigserial primary key,
  at              timestamptz not null default now(),
  kind            text not null check (kind in ('message', 'retry')),
  mode            text not null check (mode in ('selective', 'full')),
  fallback        boolean not null,
  outcome         text not null check (char_length(outcome) <= 40),
  estimate        int check (estimate between 0 and 200000),
  prompt_tokens   int check (prompt_tokens between 0 and 2000000),
  cached_tokens   int check (cached_tokens between 0 and 2000000),
  output_tokens   int check (output_tokens between 0 and 200000),
  thought_tokens  int check (thought_tokens between 0 and 200000)
);

create index if not exists chat_calls_at_idx on public.chat_calls (at desc);

comment on table public.chat_calls is
  'Chatbot token usage per model call. Numbers only; service_role only; purged at 90 days.';

-- RLS on with NO policies, and no grants: a deny for everything that is not
-- service_role. New tables already start closed (section 4's default
-- privileges); these revokes say so out loud and cover an older database.
alter table public.chat_usage enable row level security;
alter table public.chat_flags enable row level security;
alter table public.chat_calls enable row level security;
revoke all on public.chat_usage, public.chat_flags, public.chat_calls from anon, authenticated;
revoke all on sequence public.chat_usage_id_seq, public.chat_flags_id_seq, public.chat_calls_id_seq
  from anon, authenticated;

/*
 * chat_take — check every limit and reserve the tokens, in one statement.
 *
 * Returns 'ok', or the name of the limit that was hit. Called by the `chat`
 * function BEFORE each Vertex call, the retry included, so the daily spend is
 * bounded by p_daily_tokens × price whatever the traffic does.
 *
 * THE ADVISORY LOCK is what makes the budget a budget. Edge Functions run as
 * many isolates at once; without serialising, two requests both read "under
 * budget" and both spend. It is transaction-scoped, released when this
 * returns, and held for a handful of indexed counts.
 *
 * THE LIMITS ARE HERE, not in the function, except the daily budget, which is
 * a Supabase secret (CHAT_DAILY_TOKENS) so it moves without running SQL. The
 * caller is service_role and is trusted to pass it.
 *
 *   sessions  20 new sessions per address per hour
 *   visitor   10 messages per BROWSER per rolling 24 hours — "one visitor"
 *             is the browser id (mintVisitor in chat/guards.ts), because an
 *             office, a college or a mobile carrier puts many people behind
 *             one address, and counting by address let one of them close the
 *             chat for all the rest. Returned to the page as 'address', the
 *             name it locks its composer on.
 *   crowd     60 messages per ADDRESS per rolling 24 hours — the ceiling that
 *             stops one machine minting browser ids to flood it. An address
 *             is keyed as an HMAC, and IPv6 by /64.
 *   session   12 messages per session (a new one costs a Turnstile solve)
 *   budget    reserved tokens in the last 24 hours — the bound on the BILL,
 *             whatever the per-visitor numbers are
 *
 * THE BROWSER ID IS BOUND TO THE SESSION HERE. It is passed only on a
 * session's first message, and every later message in that session — which
 * arrives without one — is counted against the id that first row recorded,
 * so a session cannot be moved onto another browser's allowance. A session
 * with no id at all (minted before ids existed) gets the address ceiling
 * only.
 *
 * CHANGING THE SIGNATURE: the drop, the create and the revoke run in ONE
 * transaction. Between a create and its revoke, PUBLIC can execute the new
 * function — see the note below the function — and between a drop and a
 * create the live chat has nothing to call and fails closed.
 */
begin;

drop function if exists public.chat_take(text, text, text, boolean, int, int);

create or replace function public.chat_take(
  p_addr text,
  p_sid text,
  p_kind text,
  p_new_session boolean,
  p_tokens int,
  p_daily_tokens int,
  -- Defaulted, so a caller that predates the browser id still resolves here.
  p_visitor text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  n    int;
  used bigint;
  v    text;
begin
  if p_addr is null or p_sid is null or p_kind not in ('message', 'retry')
     or p_tokens is null or p_tokens < 0 or p_tokens > 200000
     or p_daily_tokens is null or p_daily_tokens < 0
     or (p_visitor is not null and char_length(p_visitor) not between 1 and 32) then
    return 'invalid';
  end if;

  perform pg_advisory_xact_lock(hashtext('public.chat_take'));

  -- The session's id is the one its first row recorded; only a session with
  -- no row yet takes the one passed in.
  select visitor into v from public.chat_usage
   where sid = p_sid and visitor is not null
   order by at
   limit 1;
  v := coalesce(v, p_visitor);

  if p_kind = 'message' then
    if p_new_session then
      select count(*) into n from public.chat_usage
       where addr = p_addr and new_session and at > now() - interval '1 hour';
      if n >= 20 then return 'sessions'; end if;
    end if;

    -- Ten typed messages per browser per rolling 24 hours. The retry a
    -- message may cause is kind 'retry' and does not count against them;
    -- the suggestion buttons and small talk never reach this function.
    if v is not null then
      select count(*) into n from public.chat_usage
       where visitor = v and kind = 'message' and at > now() - interval '24 hours';
      if n >= 10 then return 'visitor'; end if;
    end if;

    select count(*) into n from public.chat_usage
     where addr = p_addr and kind = 'message' and at > now() - interval '24 hours';
    if n >= 60 then return 'crowd'; end if;

    select count(*) into n from public.chat_usage
     where sid = p_sid and kind = 'message';
    if n >= 12 then return 'session'; end if;
  end if;

  select coalesce(sum(tokens), 0) into used from public.chat_usage
   where at > now() - interval '24 hours';
  if used + p_tokens > p_daily_tokens then return 'budget'; end if;

  insert into public.chat_usage (addr, sid, kind, new_session, tokens, visitor)
  values (p_addr, p_sid, p_kind, p_new_session and p_kind = 'message', p_tokens, v);
  return 'ok';
end;
$$;

/*
 * PUBLIC MUST BE NAMED. Postgres grants EXECUTE on every new function to
 * PUBLIC, and anon inherits PUBLIC. Section 4's default-privilege revoke names
 * anon and authenticated, not PUBLIC — so without the first line this is
 * callable at /rest/v1/rpc/chat_take with the anon key from the bundle, and a
 * stranger could spend the whole day's budget in one call.
 */
revoke execute on function public.chat_take(text, text, text, boolean, int, int, text)
  from public, anon, authenticated;
grant execute on function public.chat_take(text, text, text, boolean, int, int, text)
  to service_role;

commit;

-- Housekeeping, on the same terms as section 5's: skipped without pg_cron,
-- and never able to take the schema run down with it.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'purge-chat-usage',
      '23 4 * * *',
      $cron$delete from public.chat_usage where at < now() - interval '2 days'$cron$
    );
    perform cron.schedule(
      'purge-chat-flags',
      '29 4 * * *',
      $cron$delete from public.chat_flags where at < now() - interval '30 days'$cron$
    );
    perform cron.schedule(
      'purge-chat-calls',
      '31 4 * * *',
      $cron$delete from public.chat_calls where at < now() - interval '90 days'$cron$
    );
    raise notice 'Scheduled the chat purges.';
  else
    raise notice 'pg_cron is not installed — chat_usage and chat_flags will not be purged automatically.';
  end if;
exception when others then
  raise notice 'Could not schedule the chat purges (%). The chat limits are unaffected.', sqlerrm;
end
$$;

-- Run with this section alone to see it (the editor shows only the last
-- result). Expected: the owner (postgres) and service_role, nothing else. A
-- row for anon, authenticated or PUBLIC means the budget is spendable by
-- anyone holding the anon key.
select grantee, privilege_type
from information_schema.routine_privileges
where routine_schema = 'public' and routine_name = 'chat_take'
order by grantee;


-- =====================================================================
-- 9. CV UPLOADS — the private `cvs` bucket
-- =====================================================================
--
-- The careers form can attach one PDF. It reaches this bucket ONE way: in
-- the same request as the application, through the Turnstile-verified
-- `submit` function, which writes with the service role. Nothing else does.
--
-- PRIVATE, AND NO POLICIES. `public = false` means no URL serves a file
-- without a signature, and storage.objects has row level security with no
-- policy here for anon or authenticated — so neither can list, read, write
-- or delete. Do not add one. A browser-writable bucket is a free file host
-- for anyone who reads the page source, and a readable one is every
-- applicant's CV.
--
-- The limits are enforced by Storage itself, as a wall behind the checks in
-- `submit`: 5 MB, and four types — PDF, Word .docx, JPEG, PNG. `submit`
-- decides the type from the bytes, refuses scripts in a PDF and macros or
-- embedded objects in a .docx. The macro-capable .doc/.docm are never on
-- this list; adding them is a decision about who opens these files.
--
-- Read access is a SIGNED link, valid seven days, in the careers email (see
-- `notify`). Files are deleted at twelve months by the daily `backup` run —
-- the retention the careers FAQ promises.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cvs', 'cvs', false, 5242880, array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'image/jpeg',
  'image/png'
])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Run alone to check. Expected: one row, cvs | false | 5242880 | the four types above.
select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'cvs';


-- ---------------------------------------------------------------------
-- LAST, SO IT IS THE RESULT THE SQL EDITOR SHOWS: what anon may do now.
--
-- Expected: ONE row — comments | SELECT | 5. Any INSERT row means direct
-- writes are open and Turnstile is optional; run section 7 again. These are
-- column grants, so role_table_grants would answer empty; this reads the
-- column-level view instead.
-- ---------------------------------------------------------------------
select table_name, privilege_type, count(*) as columns
from information_schema.column_privileges
where grantee = 'anon'
  and table_schema = 'public'
  and table_name in ('enquiries', 'comments', 'applications', 'submission_log',
                     'chat_usage', 'chat_flags', 'chat_calls')
group by table_name, privilege_type
order by table_name, privilege_type;
