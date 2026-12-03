import { defineCollection, z } from 'astro:content';
import { DISCIPLINES, EMPLOYMENT_KINDS, SALARY_UNITS, SALARY_CURRENCIES } from './config/disciplines';
import { IMAGE_SLOT_NAMES } from './config/imageSlots';
import { FONT_CHOICE_NAMES } from './config/fonts';
import { SOCIAL_ICONS } from './config/contact';
import { isSafeHref, findUnsafeHref, UNSAFE_HREF_MESSAGE } from './config/urls';
import { isSitePath } from '../supabase/functions/chat/guards.ts';
import {
  UI_COPY_FIELDS,
  APPLY_COPY_FIELDS,
  BOOKING_COPY_FIELDS,
  CAREERS_CLOSING_FIELDS,
} from './config/copyFields';
import { previewMode } from './lib/sanity/client';
import {
  sanityPosts,
  sanityCaseStudies,
  sanityRoles,
  sanityTeam,
  sanityAnnouncement,
  sanityArtwork,
  sanityPieces,
  sanityTestimonials,
  sanityClients,
  sanityTools,
  sanityMilestones,
  sanityFaqs,
  sanityContactDetails,
  sanitySiteCopy,
  sanityBuiltPages,
  sanityNavigation,
  sanityLoaderSettings,
  sanityChatSettings,
  sanityWorkCategories,
  sanityPostCategories,
  sanityBookingSettings,
  sanityServices,
  sanityCareersContent,
  sanityUiCopy,
  sanityPrivacyPage,
  sanityBrand,
  sanityEngagementModels,
} from './lib/sanity/loader';


/**
 * WHERE CONTENT COMES FROM
 *
 * These collections used to read Markdown files from `src/content/`. They now
 * read from Sanity at build time — see `lib/sanity/loader.ts` for how, and for
 * why the loaders bend over backwards to keep the entry shape identical.
 *
 * The schemas below did NOT become decoration when the files went away. They
 * are the only thing standing between a CMS document and the live site, and
 * they run on every build: `parseData()` in the loader validates each document
 * against the schema here and throws if it does not fit. A missing field fails
 * the build in CI, before the deploy job can FTP it to `public_html`.
 *
 * That matters more now than it did with Markdown. When content lived in this
 * repo, a bad post came with a diff and a review. Now someone can publish from
 * a browser, and these schemas are the review.
 *
 * KEEP THESE IN STEP WITH THE STUDIO. The field definitions in `studio/schemas/`
 * decide what an editor can type; the schemas here decide what the site will
 * accept. When they disagree, the build fails — noisy, but late. Change both.
 */

/**
 * A Sanity image reference.
 *
 * Kept loose on purpose. Sanity attaches hotspot and crop metadata that the
 * URL builder in `lib/sanity/client.ts` consumes and nothing here needs to
 * understand, so validating its internals would only create a second place to
 * update whenever Sanity adds a field.
 *
 * `alt` is the exception and is REQUIRED. It is the one part of an image a
 * machine cannot supply, the Studio schema marks it required too, and an
 * image published without it is an accessibility defect that no test catches.
 */
/**
 * A batch of required, non-empty strings.
 *
 * Used by the three documents that carry interface copy, where every field is
 * the same rule — "a string somebody typed" — and there are around two
 * hundred of them. The names come from `config/copyFields.ts`, which is also
 * what `lib/studio.ts` derives its types from: one list, so the validator
 * can never end up guarding a different set of fields than the templates
 * actually read.
 */
const line = (...names: string[]) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      /*
       * A name ending in `Href` is a link, and a link needs the scheme check
       * — `railPromoHref` renders in the sidebar of every blog post, and the
       * two `cta*Href` on the careers page render under every listing.
       *
       * DERIVED FROM THE NAME rather than listed here, for the same reason
       * the field list itself is derived: a hand-kept list of "which of these
       * two hundred names are links" is a list that is wrong the first time
       * somebody adds one. The convention already holds across all three
       * tuples in `config/copyFields.ts`; this makes it load bearing.
       */
      /href$/i.test(name)
        ? z.string().min(1).refine(isSafeHref, { message: UNSAFE_HREF_MESSAGE })
        : z.string().min(1),
    ])
  );

/**
 * A link an editor typed, refused unless it points somewhere a link may point.
 *
 * ONE definition for every href on the site, imported rather than repeated:
 * the announcement bar, the menus and the CTA each carried their own copy of
 * a similar rule, and around a dozen other href fields carried none at all —
 * which is precisely the drift the `line()` helper above exists to prevent for
 * copy fields. See `config/urls.ts` for what is on the list and why a
 * `javascript:` href is a live cross-site scripting hole on this site rather
 * than a lint failure.
 *
 * Blank passes. Whether a particular field MAY be blank is that field's own
 * business — `.min(1)` and `.optional()` are left exactly as they were, so
 * this only ever adds a check and never changes what is required.
 */
const safeHref = z.string().refine(isSafeHref, { message: UNSAFE_HREF_MESSAGE });

/**
 * Sanity's `_updatedAt`, set by the loader on every entry. Declared only on
 * the collections that build a page with no date of its own — a service, a
 * discipline, a role, a case study — and on the FAQs and pieces those pages
 * are made from, so an edit to one of THOSE moves the page's date too.
 *
 * It becomes the sitemap's `<lastmod>` (see `lastmodOf` in astro.config.mjs).
 * Optional because a type with it missing should lose a hint, not a build.
 */
const updatedAt = z.string().optional();

/** Marks a placeholder testimonial. Same rule in studio/schemas/testimonial.ts. */
const SAMPLE_QUOTE = /^\s*\[sample\]/i;

/** A six-digit hex colour, or blank to mean "leave the stylesheet alone". */
const hexColour = z
  .string()
  .regex(/^(#[0-9a-fA-F]{6})?$/, 'Use a hex colour like #e4c24c, or leave it blank.')
  .default('');

/* A typeface key, or blank for "keep the face the site ships with".
   Validated against the same list the Studio dropdown is built from, so a key
   that no longer exists fails the build by name instead of resolving to no
   stack and silently leaving the font unchanged. */
const fontChoice = z
  .string()
  .refine((v) => v === '' || FONT_CHOICE_NAMES.includes(v), {
    message: 'Unknown font. It must be one of the keys in src/config/fonts.ts.',
  })
  .default('');

/**
 * Optional search-result overrides.
 *
 * Every page derives a perfectly serviceable title and description from its
 * own content. These exist for the cases where the derived one is wrong for
 * search specifically — a tagline that reads well under a heading and badly
 * in a result list. Blank means "derive it", which is what most pages do.
 */
const sanityImage = z
  .object({
    asset: z.object({ _ref: z.string() }).passthrough(),
    alt: z.string().min(1, 'Every image needs alt text.'),
  })
  .passthrough();

const seoOverrides = {
  seoTitle: z.string().max(70).optional(),
  seoDescription: z.string().max(300).optional(),
  /* The card a pasted link shows. Blank means "use this page's own cover",
     which is what nearly every page wants — see the Studio schema. No `alt`:
     the sharing card carries the page title as its own alt text, so asking an
     editor to retype it would only create a second copy to keep in step. */
  ogImage: sanityImage.omit({ alt: true }).optional(),
  /* Off everywhere by default. The one field here that can quietly cost
     traffic, so it is never inferred — only ever set on purpose. */
  noindex: z.boolean().default(false),
  /* Blank means "this page is its own canonical", which is what nearly every
     page wants. See the Studio schema for the one case that is not. */
  /* Through the href allowlist: it is emitted into <link rel=canonical> and
     og:url, and the Studio's own check is UI-only (see CLAUDE.md). */
  canonicalUrl: safeHref.optional(),
};

/**
 * The blog.
 *
 * The Sanity slug becomes the entry id, which becomes the URL — a post with
 * slug `pipeline-notes` renders at `/blog/pipeline-notes/`. Changing a slug in
 * the Studio breaks that post's existing links, exactly as renaming the file
 * used to. The Studio warns about this; nothing here can enforce it.
 *
 * Reading time is NOT stored. It is counted from the body at build time in
 * `lib/posts.ts`, because a hand-typed number goes stale the moment anyone
 * edits a paragraph.
 */
const blog = defineCollection({
  loader: sanityPosts(),
  schema: z.object({
    title: z.string(),
    /**
     * Shown on cards AND used as the meta description.
     *
     * Google truncates around 160 characters, and the Studio warns past that
     * while you type. It is NOT a hard limit here, deliberately: a 165-
     * character description is slightly worse, not broken, and failing a
     * production build over it would block a deploy for a copy-editing
     * nitpick. The cap below is a different thing — it catches somebody
     * pasting a paragraph into the field, which does render badly.
     *
     * Compare `posted` on the roles collection, which IS strict, because a
     * malformed date there silently removes the job from Google entirely.
     * Hard-fail what is broken; warn about what is merely worse.
     */
    description: z.string().min(1).max(300, 'This is a summary line, not a paragraph — keep it under ~160 for search results.'),
    pubDate: z.coerce.date(),
    updatedDate: z.coerce.date().optional(),
    /** One only. Drives the category filter pages. */
    /* The category's TITLE, dereferenced by the loader — free text now that
       the list is a set of documents rather than a fixed union. What stops a
       typo is the Studio's reference field, which cannot point at a category
       that does not exist. */
    category: z.string().min(1),
    /* Its slug, which is the URL. Stored rather than derived from the title:
       lower-casing "Studio Life" gives "studio life", and that is a broken
       link nobody would notice until they shared one. */
    categorySlug: z.string().min(1),
    tags: z.array(z.string()).default([]),
    /** Slugs of the services this post supports. Puts it in the "keep
        reading" row on those service pages — see `getPostsForService`. */
    services: z.array(z.string()).default([]),
    /* Blank is normal and means "the studio". `blog/[slug].astro` renders
       `ui.siteName` for it, so the studio's name lives in exactly one place
       and a rename in the Studio reaches every post that never named a
       person. */
    author: z.string().default(''),
    /** Card and hero artwork. Falls back to the `tint` placeholder when unset. */
    cover: sanityImage.optional(),
    /**
     * HSL triple for the card's placeholder art, e.g. '210 70% 22%'.
     * Still used wherever `cover` is unset, and behind a cover while it loads.
     */
    tint: z.string().default('210 70% 22%'),
    ...seoOverrides,
    /**
     * Set by the loader from Sanity's own draft state, not typed by anyone.
     * Unpublished documents are visible under `astro dev` and excluded from
     * production builds.
     */
    draft: z.boolean().default(false),
  }),
});

/**
 * Case studies — one project each.
 *
 * `kind` is not decoration. A new studio's own pieces belong in the portfolio,
 * but a visitor must never mistake one for commissioned work, so every card
 * and page renders this badge. Set 'Client project' only when there was a
 * client, and only when they have agreed to be named.
 */
const caseStudies = defineCollection({
  loader: sanityCaseStudies(),
  schema: z.object({
    updatedAt,
    title: z.string(),
    /** One line. Used on cards and as the meta description. See the note on
        the blog collection's `description` for why 300 and not 160. */
    description: z.string().min(1).max(300, 'This is a summary line, not a paragraph — keep it under ~160 for search results.'),
    kind: z.enum(['Client project', 'Studio project']),
    /** Who it was for. Use the studio's own name on a self-directed piece. */
    client: z.string(),
    /** Their industry, or the format — 'Mobile game', 'Broadcast', 'Short film'. */
    sector: z.string(),
    year: z.number(),
    /** Slugs from config/services.ts. Drive the cross-links back to services. */
    services: z.array(z.string()).default([]),
    /** Plain-English list of what was actually handed over. */
    deliverables: z.array(z.string()).default([]),
    tools: z.array(z.string()).default([]),
    /**
     * Two or three factual outcomes. Shot counts, asset counts, runtimes —
     * things that can be pointed at. NOT invented percentages.
     */
    results: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
    cover: sanityImage.optional(),
    /** HSL triple for the placeholder art, e.g. '210 70% 22%'. */
    tint: z.string().default('210 70% 22%'),
    /** Pins the study to the top of every listing. */
    featured: z.boolean().default(false),
    ...seoOverrides,
    draft: z.boolean().default(false),
  }),
});

/**
 * Open roles.
 *
 * These lived in `config/careers.ts` as a hand-edited TypeScript array. They
 * moved here so that hiring does not require a developer — which was the whole
 * point of the CMS — and the validation below is what makes that safe.
 *
 * READ THIS BEFORE LOOSENING ANYTHING. Every role emits `JobPosting`
 * structured data, and that is how these listings reach Google's job results.
 * Google silently ignores a posting with a malformed or missing `datePosted`;
 * there is no error, the page simply never appears in the jobs index and no
 * one finds out for weeks. `posted` is therefore validated as a real ISO date
 * rather than accepted as a string. `kind` is an enum because it maps to the
 * exact string Google expects in `employmentType`, and `discipline` is one so
 * that a typo cannot split the derived filter row into two near-identical
 * chips.
 *
 * The honesty rule from the old config still stands and cannot be enforced by
 * a schema: close a role by UNPUBLISHING it, not by leaving it up with a note.
 * A listing still live three months after it was filled is the fastest way to
 * lose the next good applicant.
 */
const roles = defineCollection({
  loader: sanityRoles(),
  schema: z.object({
    updatedAt,
    /** The job title as it would appear on a contract. */
    title: z.string(),
    /** Constrained to the list in config/disciplines.ts. */
    discipline: z.enum(DISCIPLINES),
    kind: z.enum(EMPLOYMENT_KINDS),
    /** Human-readable. Say "on-site" or "remote" plainly — people filter on it. */
    location: z.string(),
    /** Fully remote: the JobPosting says TELECOMMUTE instead of the studio's address. */
    remote: z.boolean().default(false),
    /** A band, not a number. "2–5 years" is honest; "3 years" is a lie by precision. */
    experience: z.string(),
    /** How many seats. Rendered as "2 openings". */
    openings: z.number().int().positive().default(1),
    /**
     * ISO date the listing went up, emitted as `datePosted`.
     * Validated strictly: Google drops postings it cannot parse, without
     * telling anyone.
     */
    posted: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD — this is emitted as datePosted.'),
    /** Optional ISO date the listing expires. Emitted as `validThrough`. */
    closes: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD — this is emitted as validThrough.')
      .optional(),
    /**
     * Optional pay, emitted as `baseSalary` and shown on the role page.
     *
     * Checked HERE rather than trusted from the Studio, because a wrong
     * figure is worse than none: it is published to Google's job results
     * under the studio's name. `unit` has no default for the same reason —
     * a month read as a year is a figure twelve times too small, and the
     * build should stop rather than guess which one was meant. The loader
     * passes `salary` only when `min` is set, so a half-filled object in the
     * Studio emits nothing rather than failing here.
     */
    salary: z
      .object({
        min: z.number().positive(),
        max: z.number().positive().optional(),
        currency: z.enum(SALARY_CURRENCIES),
        unit: z.enum(SALARY_UNITS),
      })
      .refine((s) => s.max === undefined || s.max >= s.min, {
        message: 'salary.max is below salary.min.',
      })
      .optional(),
    /** HSL triple driving the page tint, same as the service pages. */
    tint: z.string().default('265 60% 28%'),
    /** One line under the title, in listings and cards. */
    summary: z.string(),
    /** Two or three sentences of real context: the work, not the adjectives. */
    about: z.string(),
    /** What the person actually does, day to day. */
    responsibilities: z.array(z.string()).min(1),
    /** The floor. If someone missing one of these should still apply, say so. */
    requirements: z.array(z.string()).min(1),
    /** Genuinely optional. Never park a real requirement here. */
    niceToHave: z.array(z.string()).optional(),
    /** Software they will be in every day. */
    software: z.array(z.string()).default([]),
    /**
     * What to put in the portfolio for THIS role.
     *
     * The single most useful line on a creative job ad and the one almost
     * nobody writes. An animator and a character artist are judged on
     * entirely different things, and saying which saves everyone a round.
     */
    reelNote: z.string(),
    ...seoOverrides,
    draft: z.boolean().default(false),
  }),
});

/**
 * The team.
 *
 * These were a hand-written array in `config/about.ts`, with photos dropped
 * into `/public/team/`. Moving them here means a new hire does not need a
 * developer, a commit and a deploy — and their photo gets the same CDN
 * resizing and hotspot cropping everything else now gets, instead of being
 * served at whatever size it was exported at.
 *
 * `order` is the field that matters. An array had an order for free; CMS
 * documents do not, and sorting by name would put the production manager
 * above the creative director on the page a client reads to decide who they
 * would be working with.
 *
 * There is deliberately no `alt` on the photo. The card renders
 * `"{name}, {role}"` as the alt text, which is exactly what a screen reader
 * should say, so asking an editor to retype it would only create a second
 * copy to keep in step.
 */
const team = defineCollection({
  loader: sanityTeam(),
  schema: z.object({
    name: z.string(),
    /** Discipline and what they own — "Creative Director | External Game Art". */
    role: z.string(),
    /** Two or three sentences. What they actually do here, not adjectives. */
    bio: z.string(),
    /** Optional. The card falls back to initials, never to a stock avatar. */
    photo: sanityImage.omit({ alt: true }).optional(),
    /**
     * ArtStation, LinkedIn, a reel. No link means no button is rendered.
     *
     * NOT `z.url()`, which was here and which checks the wrong thing: it
     * validates that a string parses as a URL, and `javascript:alert(1)`
     * parses as a URL perfectly well. So does `data:text/html,...`. Both were
     * accepted, and both run when the member's card is clicked.
     */
    href: safeHref.optional(),
    /** Lower first. Gaps are intentional so someone can be slotted in later. */
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

/**
 * The announcement strip. A singleton — one entry, id `announcement`.
 *
 * `href` is validated as a path or an absolute URL rather than left free, and
 * it is the field worth being strict about: the strip renders on every page,
 * so a broken link here is 65 broken links, and `check-links.mjs` fails the
 * whole deploy over it. That has happened on this site before — see the note
 * in the deploy workflow.
 *
 * What this schema CANNOT check is whether the path exists. That is the link
 * checker's job, at the end of the build, which is the right place for it.
 */
const announcement = defineCollection({
  loader: sanityAnnouncement(),
  schema: z.object({
    enabled: z.boolean().default(false),
    text: z.string().default(''),
    cta: z.string().default(''),
    /** A site path ("/services/") or an absolute URL. */
    href: safeHref.default(''),
    /**
     * Versions the dismissal. Bump it and the bar returns for people who
     * dismissed the previous one, instead of staying hidden forever.
     */
    id: z.string().default('announcement'),
    draft: z.boolean().default(false),
  }),
});

/**
 * Artwork, keyed by slot.
 *
 * The entry id IS the slot name, so a page asks for its picture by a stable
 * key — `getArtwork('home-hero-poster')` — rather than by hunting through a
 * list.
 *
 * `slot` is validated against `config/imageSlots.ts` rather than left free.
 * An image filed against a slot nothing renders is invisible with no error,
 * which is the worst kind of bug: the editor uploaded something, the site
 * looks unchanged, and there is nothing to read. Failing the build names the
 * bad slot instead.
 *
 * That validation is also what makes shrinking the slot list safe. The
 * `portfolio-*` and `service-*` slots were removed when those pictures moved
 * onto their own documents, and anything still filed against one now fails
 * the build by name rather than quietly rendering nowhere.
 */
const artwork = defineCollection({
  loader: sanityArtwork(),
  schema: z.object({
    slot: z.enum(IMAGE_SLOT_NAMES as [string, ...string[]]),
    image: sanityImage.omit({ alt: true }),
    alt: z.string().default(''),
    draft: z.boolean().default(false),
  }),
});


/**
 * Portfolio pieces.
 *
 * `category` is validated against the categories still defined in
 * `config/portfolio.ts`, because those drive the /portfolio/ URLs and the
 * filter chips. A piece filed under a category that does not exist would
 * build fine and then be unreachable from every route that lists it.
 */
const pieces = defineCollection({
  loader: sanityPieces(),
  schema: z.object({
    updatedAt,
    title: z.string(),
    category: z.string(),
    /** One line: what it is, not how good it looks. Optional — the tile
        drops the line when it is empty. */
    blurb: z.string().optional(),
    image: sanityImage.optional(),
    /** A direct video URL or a Cloudflare Stream id. The Studio's R2 drop
        zone writes the first kind; both can also be pasted by hand. */
    video: z.string().optional(),
    kind: z.enum(['Client project', 'Studio project']),
    /* Optional: a client project may stay unnamed (NDA), and a studio
       project shows the studio's own name whatever this says. */
    client: z.string().optional(),
    year: z.number(),
    tools: z.array(z.string()).default([]),
    /** Slug of a case study, when one has been written. */
    caseStudy: z.string().optional(),
    tint: z.string().default('210 70% 22%'),
    /* Two keywords and nothing else — this reaches `object-fit`. */
    fit: z.enum(['cover', 'contain']).default('cover'),
    /* Overrides the gallery's layout for this piece — see lib/pieces.ts galleryRuns. */
    layoutMode: z.enum(['inherit', 'justified', 'fixed']).default('inherit'),
    /* Sixths of a row. Normalised by the loader, so `wide` is only ever a
       fallback for documents written before this existed. */
    span: z.enum(['third', 'half', 'twoThirds', 'full']).default('half'),
    wide: z.boolean().default(false),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

/**
 * Proof — testimonials, clients, milestones.
 *
 * All three replace arrays that were deliberately left EMPTY, with notes
 * reading "add real ones as they arrive" and "an empty logo wall is worse
 * than none". Each section still hides itself when its collection is empty,
 * so moving them to the CMS changed nothing on the site: it only removed the
 * need for a deploy the day something real turns up.
 */
const testimonials = defineCollection({
  loader: sanityTestimonials(),
  schema: z.object({
    /*
     * A SAMPLE QUOTE NEVER SHIPS. Placeholder testimonials are kept in the
     * Studio as drafts beginning `[SAMPLE]`, as slots to overwrite with a real
     * client's words. Published as they are, they would be invented
     * endorsements on a live site — a consumer-protection problem in India
     * and the US, and the end of the studio's name in a small industry.
     *
     * The Studio refuses to publish one (studio/schemas/testimonial.ts), but
     * Studio validation is not a boundary — any write token skips it. This
     * is: a live build with a published sample fails, and the deploy that
     * would have shown it never runs. Allowed only in a local preview, which
     * is where the drafts are looked at.
     */
    quote: z
      .string()
      .refine((q) => previewMode || !SAMPLE_QUOTE.test(q), {
        message: 'A [SAMPLE] testimonial was published. Replace it with a real quote, or unpublish it.',
      }),
    name: z.string(),
    role: z.string(),
    company: z.string(),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

const clients = defineCollection({
  loader: sanityClients(),
  schema: z.object({
    name: z.string(),
    /** Optional: without one the wall renders the name as text. */
    logo: sanityImage.omit({ alt: true }).optional(),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

/**
 * Logos for the "What we run" strip.
 *
 * Deliberately NOT the list of tools. That list already exists twice over —
 * `siteCopy.capabilities` for the studio-wide strip, `tools` on each service
 * for the per-discipline one — and a third copy here is how a service page
 * ends up naming a tool the strip below it does not. These documents only
 * attach a logo to a name, so a tool with no logo needs no document and the
 * strip still shows it as text.
 */
/*
 * How a logo is drawn on each theme's badge. The same three values as
 * `TREATMENT_OPTIONS` in studio/components/logoTheme.ts, repeated because the
 * Studio is a separate package. `.catch` rather than failing the build: an
 * unknown value only means a Studio newer than this site, and the logo still
 * shows as uploaded — which is exactly what the strip did before this existed.
 */
const logoTreatment = z.enum(['asIs', 'invert', 'plate']).catch('asIs');

const tools = defineCollection({
  loader: sanityTools(),
  schema: z.object({
    /** Matched against the pipeline lists by exact spelling. */
    name: z.string(),
    logo: sanityImage.omit({ alt: true }).optional(),
    /** A separate file for the light theme, when the brand publishes one. */
    logoLight: sanityImage.omit({ alt: true }).optional(),
    appearance: z
      .object({ onDark: logoTreatment, onLight: logoTreatment })
      .default({ onDark: 'asIs', onLight: 'asIs' }),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

/**
 * How a client can hire the studio.
 *
 * A list rather than fields on the block that draws it, because these three
 * describe how the business is structured and have to mean the same thing on
 * every page that mentions them. Unlike the other three "proof" collections
 * below, this one does NOT hide itself when empty — the block renders a
 * heading above it, so an empty list is a visible hole rather than a hidden
 * section. That is why the block's own description tells an editor where the
 * models live.
 */
const engagementModels = defineCollection({
  loader: sanityEngagementModels(),
  schema: z.object({
    title: z.string().min(1),
    body: z.string().min(1),
    bestFor: z.string().min(1),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

const milestones = defineCollection({
  loader: sanityMilestones(),
  schema: z.object({
    /** A string, not a date, so a quarter fits: '2026' or '2026 Q1'. */
    when: z.string(),
    title: z.string(),
    body: z.string(),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

/**
 * FAQs for the service pages and the careers page.
 *
 * `scope` is what separates them: 'careers', or 'service:<slug>'. Validated
 * loosely on purpose — a scope that matches nothing renders nowhere, which is
 * invisible but harmless, whereas an enum here would have to be regenerated
 * every time a service is added and would fail the build until it was.
 */
const faqs = defineCollection({
  loader: sanityFaqs(),
  schema: z.object({
    updatedAt,
    scope: z.string(),
    question: z.string(),
    answer: z.string(),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

/** Contact details and social links. A singleton. */
const contactDetails = defineCollection({
  loader: sanityContactDetails(),
  schema: z.object({
    email: z.string(),
    careersEmail: z.string(),
    /* The copyright holder, and the party the privacy policy names. One
       copy, because two is how the footer and the policy end up naming
       different entities. */
    legalName: z.string().min(1),
    addressLines: z.array(z.string()).default([]),
    country: z.string().default('India'),
    /* The machine-readable half of the address — see the note on the Studio
       schema for why this is entered rather than parsed out of the lines
       above. Every one is optional: `SiteSchema` omits whatever is blank, so
       a half-filled record produces less structured data rather than wrong
       structured data. */
    phone: z.string().default(''),
    streetAddress: z.string().default(''),
    locality: z.string().default(''),
    region: z.string().default(''),
    postalCode: z.string().default(''),
    /* Validated as a real coordinate rather than "a number". A latitude of
       411057 — the postcode, pasted into the wrong box — is the mistake this
       catches, and it would otherwise put the studio in the sea. */
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    /* Schema.org's own shorthand, e.g. 'Mo-Fr 10:00-19:00'. Checked here as
       well as in the Studio because Studio validation is UI-only — see the
       note at the top of this file. A line Google cannot parse is dropped
       along with the rest of the block, so a typo costs the whole record. */
    openingHours: z
      .array(
        z
          .string()
          .regex(
            /^(Mo|Tu|We|Th|Fr|Sa|Su)(-(Mo|Tu|We|Th|Fr|Sa|Su))?( \d{2}:\d{2}-\d{2}:\d{2})$/,
            "Use e.g. 'Mo-Fr 10:00-19:00' — days are Mo Tu We Th Fr Sa Su, times 24-hour."
          )
      )
      .default([]),
    areaServed: z.array(z.string()).default([]),
    socials: z
      .array(
        z.object({
          icon: z.enum(SOCIAL_ICONS),
          label: z.string(),
          /** Blank means "no account yet" — the icon is dropped, not linked. */
          href: safeHref.default(''),
        })
      )
      .default([]),
    draft: z.boolean().default(false),
  }),
});

/** Standalone lines of copy. A singleton. */
const siteCopy = defineCollection({
  loader: sanitySiteCopy(),
  schema: z.object({
    positioning: z.string().default(''),
    teamIntro: z.string().default(''),
    marqueeItems: z.array(z.string()).default([]),
    capabilities: z.array(z.string()).default([]),
    /* Shown on the homepage AND the services page, so one list rather than
       two that drift. Required to be non-empty: both pages render a heading
       above it unconditionally. */
    processSteps: z
      .array(
        z.object({
          title: z.string().min(1),
          body: z.string().min(1),
          image: sanityImage.optional(),
        })
      )
      .min(1),
    /* `categoryBlurbs` was here. It moved onto the `postCategory` documents,
       where a category and its description are one thing rather than two
       lists keyed by a matching string. */
    draft: z.boolean().default(false),
  }),
});

/**
 * Built pages — the page builder.
 *
 * The block array is validated loosely ON PURPOSE, which is the opposite of
 * every other collection here and worth explaining.
 *
 * Elsewhere the shape is known in code, so a schema can insist on it and fail
 * a build when a document does not fit. A built page's shape is chosen by the
 * editor: any block, any number, any order. There is no correct shape to check
 * against. What CAN be checked is that each block is a type the renderer knows
 * — which is done here — and that its own required fields are present, which
 * is done in the Studio where the editor can see the error while typing.
 *
 * The renderer is the backstop: an unknown `_type` throws in a production
 * build rather than rendering nothing, so a block that exists in Sanity but
 * has no component cannot ship as a silent gap in a page.
 */
const builtPages = defineCollection({
  loader: sanityBuiltPages(),
  schema: z.object({
    title: z.string(),
    seoTitle: z.string().min(1),
    seoDescription: z.string().min(1).max(300),
    ogImage: sanityImage.omit({ alt: true }).optional(),
    noindex: z.boolean().default(false),
    canonicalUrl: safeHref.optional(),
    blocks: z
      .array(
        z
          .object({
            _type: z.string(),
            _key: z.string(),
          })
          .passthrough()
      )
      .min(1, 'A page with no sections would render as an empty document.')
      /*
       * ONE rule that survives `.passthrough()`.
       *
       * What a section is allowed to contain cannot be pinned down field by
       * field without freezing the page builder, and that is the right trade
       * — but it left every link on a CMS-built page unchecked: `ctaHref`,
       * `linkHref` and `emptyCtaHref` all reach an `href` attribute, and none
       * of them passed through a schema on the way.
       *
       * So this checks the one property that holds for every block that
       * exists and every block anybody adds later: no link on this page points
       * at a script. Walked rather than named, for the same reason.
       */
      .superRefine((blocks, ctx) => {
        const bad = findUnsafeHref(blocks);
        if (bad) {
          ctx.addIssue({
            code: 'custom',
            message: `Unsafe link at blocks.${bad}. ${UNSAFE_HREF_MESSAGE}`,
          });
        }
      }),
    draft: z.boolean().default(false),
  }),
});

/**
 * The header and footer menus. A singleton.
 *
 * The strictest thing here is the href, and it should be: a menu renders on
 * every page, so one bad path is 65 broken links. Validated as a path or an
 * absolute URL, exactly as the announcement bar's is, for the same reason.
 * Whether the path RESOLVES is 's job at the end of the
 * build, which is the right place for it.
 */
const navChild = z.object({
  label: z.string().min(1),
  href: safeHref,
  blurb: z.string().optional(),
});

const navigation = defineCollection({
  loader: sanityNavigation(),
  schema: z.object({
    items: z
      .array(
        z.object({
          label: z.string().min(1),
          /* Absent means "this item only opens a dropdown". Blank does not:
             an empty href renders a link to the current page. */
          href: safeHref.min(1).optional(),
          hiddenInHeader: z.boolean().default(false),
          children: z.array(navChild).default([]),
        })
      )
      .min(1, 'A site with no menu has no way to reach any page but the one you are on.'),
    ctaLabel: z.string().min(1),
    ctaHref: safeHref.min(1),
    /* The pages search cannot find on its own — those whose text lives in a
       template rather than in a document. Everything else is folded into the
       index from the document itself, so it cannot fall out of step. */
    searchPages: z
      .array(
        z.object({
          title: z.string().min(1),
          /* safeHref as well as the leading slash: `//evil.com` and `/\evil.com`
             both start with one, and these reach /search.json, which
             check-links.mjs never scans. */
          href: safeHref.refine((v) => v.startsWith('/'), 'Use a path starting with /.'),
          section: z.string().min(1),
          keywords: z.string().default(''),
        })
      )
      .default([]),
    draft: z.boolean().default(false),
  }),
});

/**
 * The six disciplines. One document each, one page each.
 *
 * `related` is validated as a plain string array because the loader has
 * already dereferenced it. Whether those slugs point at services that exist
 * is guaranteed by Sanity's reference field, not by this schema — which is
 * the reason the Studio uses references there rather than free text.
 */
const titleBodyEntry = z.object({
  title: z.string().min(1),
  body: z.string().min(1),
  tools: z.string().optional(),
  /* Pipeline steps only, and optional there — a stage with no picture falls
     back to text, which is what every stage did before any of them had one. */
  image: sanityImage.optional(),
});

const servicesCollection = defineCollection({
  loader: sanityServices(),
  schema: z.object({
    updatedAt,
    title: z.string().min(1),
    label: z.string().min(1),
    shortName: z.string().min(1),
    article: z.enum(['a', 'an']),
    tagline: z.string().min(1).max(300),
    intro: z.string().min(1),
    tint: z.string(),
    /* The hero behind the page title. Optional — an empty one leaves the
       tint gradient exactly as it was. It lives on the service rather than
       in the Images list so that a service created in the Studio can have
       one without a code change; see `config/imageSlots.ts`. */
    hero: sanityImage.optional(),
    order: z.number().int().default(50),
    offerings: z.array(titleBodyEntry).min(1),
    pipeline: z.array(titleBodyEntry).min(1),
    tools: z.array(z.string()).default([]),
    deliverables: z.array(z.string()).default([]),
    related: z.array(z.string()).default([]),
    ...seoOverrides,
    draft: z.boolean().default(false),
  }),
});

/**
 * The careers page's copy. A singleton.
 *
 * Every string is required and non-empty. That is stricter than it looks
 * necessary, and it is deliberate: unlike a section that hides itself when
 * empty, these are headings the template renders unconditionally — a blank one
 * is a visible hole, not a hidden section. Failing the build names the field.
 */
const careers = defineCollection({
  loader: sanityCareersContent(),
  schema: z.object({
    hiringOpen: z.boolean().default(true),
    heroEyebrow: z.string().min(1),
    heroTitle: z.string().min(1),
    heroLead: z.string().min(1),
    heroStatDays: z.string().min(1),
    heroStatDaysLabel: z.string().min(1),
    heroStatMonths: z.string().min(1),
    heroStatMonthsLabel: z.string().min(1),
    heroActRoles: z.string().min(1),
    heroActOpen: z.string().min(1),
    rolesEyebrow: z.string().min(1),
    rolesTitle: z.string().min(1),
    rolesTitleEmpty: z.string().min(1),
    rolesLinkLabel: z.string().min(1),
    emptyOpen: z.string().min(1),
    emptyPaused: z.string().min(1),
    emptyBody: z.string().min(1),
    emptyAct: z.string().min(1),
    specEyebrow: z.string().min(1),
    specTitle: z.string().min(1),
    specBody: z.string().min(1),
    specAct: z.string().min(1),
    studioEyebrow: z.string().min(1),
    studioTitle: z.string().min(1),
    studioNote: z.string().min(1),
    processEyebrow: z.string().min(1),
    processTitle: z.string().min(1),
    values: z.array(z.object({ title: z.string().min(1), body: z.string().min(1) })).min(1),
    hiringSteps: z
      .array(
        z.object({
          title: z.string().min(1),
          when: z.string().min(1),
          body: z.string().min(1),
        })
      )
      .min(1),

    /*
     * The application form.
     *
     * It renders on this page AND at the foot of every role page, so its
     * wording lives on this one document — two copies is how the listing page
     * and the role page end up promising an applicant two different reply
     * times. Every string is required for the same reason the rest of this
     * schema's are: they are labels a form renders unconditionally, and a
     * blank one is an unlabelled input, not a hidden section.
     */
    /* The FAQ and the closing panel. The panel is the one place this page
       deliberately addresses somebody who is NOT job hunting, so both of its
       actions are set here rather than falling back to the site-wide ones. */
    ...line(...CAREERS_CLOSING_FIELDS),

    ...line(...APPLY_COPY_FIELDS),
    /* The two dropdowns on the application form. Lists rather than free text
       so an application stays sortable afterwards — see the Studio schema. */
    experienceBands: z.array(z.string().min(1)).min(2),
    availabilityOptions: z.array(z.string().min(1)).min(2),
    applyPromises: z
      .array(
        z.object({
          label: z.string().min(1),
          body: z.string().min(1),
          linkLabel: z.string().optional(),
          linkHref: safeHref.optional(),
        })
      )
      .min(1),

    ...seoOverrides,
    draft: z.boolean().default(false),
  }),
});

/**
 * The loading screen. A singleton, and the only one that is genuinely
 * OPTIONAL — a site with no loaderSettings document simply shows the built-in
 * mark, because a missing setting here costs nothing and failing a build over
 * a decorative curtain would be absurd.
 */
const loaderSettings = defineCollection({
  loader: sanityLoaderSettings(),
  schema: z.object({
    enabled: z.boolean().default(true),
    image: sanityImage.omit({ alt: true }).optional(),
    alt: z.string().default(''),
    maxDuration: z.number().min(500).max(5000).default(2200),
    draft: z.boolean().default(false),
  }),
});

/**
 * The chat assistant's switch and opening line. A singleton, OPTIONAL like
 * loaderSettings: no document means the widget is hidden, which is the safe
 * reading of "nobody has turned it on". See studio/schemas/chatSettings.ts.
 */
const chatSettings = defineCollection({
  loader: sanityChatSettings(),
  schema: z.object({
    enabled: z.boolean().default(false),
    welcome: z.string().max(280).default(''),
    launcherLabel: z.string().max(24).default(''),
    title: z.string().max(40).default(''),
    subtitle: z.string().max(60).default(''),
    placeholder: z.string().max(60).default(''),
    footnote: z.string().max(160).default(''),
    /* The suggestion LINKS become <a href> in the widget, so they get the
       chat's own path rule here — the Studio's check is UI-only (CLAUDE.md).
       Chat.astro then also requires each to be a page the bot knows about. */
    suggestions: z
      .array(
        z.object({
          question: z.string().min(1).max(60),
          answer: z.string().min(1).max(400),
          links: z
            .array(z.string().refine(isSitePath, 'Suggestion links must be a path on this site, starting with /.'))
            .max(4)
            .default([]),
        })
      )
      .max(4)
      .default([]),
    draft: z.boolean().default(false),
  }),
});

/**
 * Portfolio disciplines.
 *
 * `services` arrives as plain slugs — the loader dereferences the references
 * — and is validated as strings for that reason. Sanity's reference field is
 * what guarantees they point at services that exist, which is why the Studio
 * uses references rather than free text.
 */
/**
 * Blog categories.
 *
 * Documents rather than the four strings that used to be in
 * `config/categories.ts` — see the Studio schema for why that argument did
 * not survive contact with the portfolio disciplines, which are the same
 * shape and moved first.
 */
const postCategories = defineCollection({
  loader: sanityPostCategories(),
  schema: z.object({
    title: z.string().min(1),
    blurb: z.string().min(1),
    order: z.number().int().default(50),
    draft: z.boolean().default(false),
  }),
});

const workCategories = defineCollection({
  loader: sanityWorkCategories(),
  schema: z.object({
    updatedAt,
    title: z.string().min(1),
    shortName: z.string().min(1),
    blurb: z.string().min(1),
    intro: z.string().min(1),
    /* Longer copy under the gallery. Optional: a discipline without it renders
       exactly as before. Plain text, paragraphs split on blank lines, set with
       textContent — never markup (see the CSP note in CLAUDE.md). */
    about: z.string().max(3000).optional(),
    /* How the discipline page lays out its pieces — see PieceCard. */
    galleryLayout: z.enum(['justified', 'grid']).default('justified'),
    tint: z.string(),
    /* The tile picture. Optional, on the discipline for the same reason the
       service hero is on the service — see there. */
    image: sanityImage.optional(),
    /* The hero loop. A bare string, checked for shape where it is rendered
       rather than here: `isSafeMediaSrc` in config/urls.ts is the boundary,
       and a discipline with a malformed one should lose its video, not fail
       the build for every other page. */
    video: z.string().optional(),
    order: z.number().int().default(50),
    services: z.array(z.string()).default([]),
    ...seoOverrides,
    draft: z.boolean().default(false),
  }),
});

/**
 * The booking widget. A singleton.
 *
 * The timezone is deliberately absent — it stays in code. IST has no daylight
 * saving, which is exactly why the fixed offset is safe and exactly why an
 * editor must not be able to point it somewhere that does.
 */
const bookingSettings = defineCollection({
  loader: sanityBookingSettings(),
  schema: z.object({
    hostName: z.string().min(1),
    hostRole: z.string().min(1),
    hostPhoto: sanityImage.omit({ alt: true }).optional(),
    callDurations: z.array(z.number().int().positive()).min(1),
    dayStart: z.string().regex(/^\d{2}:\d{2}$/),
    dayEnd: z.string().regex(/^\d{2}:\d{2}$/),
    stepMinutes: z.number().int().min(5).max(120),
    closedDays: z.array(z.number().int().min(0).max(6)).default([]),
    bookingWindowDays: z.number().int().min(1).max(365),
    whatToExpect: z.array(z.string()).default([]),
    enquiryTypes: z.array(z.string()).default([]),

    /* Every visible word in the widget, including the ones its client script
       writes after the page has loaded. Required, because these are labels on
       a form that renders whatever happens. */
    ...line(...BOOKING_COPY_FIELDS),
    /* Exactly seven, Sunday first — the grid is laid out Sunday-first, so a
       Monday-first list labels every column one day out. */
    weekdayLabels: z.array(z.string().min(1)).length(7),

    draft: z.boolean().default(false),
  }),
});

/**
 * Interface copy. A singleton.
 *
 * The field names come from `config/copyFields.ts` rather than being written
 * out here, because `lib/studio.ts` needs exactly the same list to type them
 * — and two hand-kept copies of two hundred names drift in the worst possible
 * direction, with the validator quietly guarding fields the templates no
 * longer read. The shapes that are NOT plain strings are declared below.
 *
 * THE 404 IS THE EXCEPTION. Its fields are optional, and blank falls back to
 * the text in `lib/studio.ts`. Every other page on this site fails the build
 * rather than render a hole; the 404 is the page somebody reaches when
 * something has ALREADY gone wrong, and it must not be able to break in turn.
 */
const uiCopy = defineCollection({
  loader: sanityUiCopy(),
  schema: z.object({
    ...line(...UI_COPY_FIELDS),

    /* The footer's small print. Whether each path RESOLVES is
       `check-links.mjs`'s job at the end of the build, which is the right
       place for it — the same division the menus already use. */
    legalLinks: z
      .array(z.object({ label: z.string().min(1), href: safeHref.min(1) }))
      .min(1),

    /* Whether comments are shown at all. Defaults to ON, so a document
       written before this field existed behaves exactly as it did. */
    commentsEnabled: z.boolean().default(true),

    /* --- The 404. Optional, and the only group here that is. --------- */
    notFoundCode: z.string().default(''),
    notFoundTitle: z.string().default(''),
    notFoundLead: z.string().default(''),
    notFoundRoutes: z
      .array(
        z.object({
          label: z.string().min(1),
          href: safeHref.min(1),
          blurb: z.string().min(1),
        })
      )
      .default([]),
    notFoundCareersLabel: z.string().default(''),
    notFoundCareersHref: safeHref.default(''),
    notFoundCareersOne: z.string().default(''),
    notFoundCareersMany: z.string().default(''),
    notFoundFoot: z.string().default(''),
    notFoundFootLinkLabel: z.string().default(''),
    notFoundFootLinkHref: safeHref.default(''),
    notFoundSeoTitle: z.string().default(''),
    notFoundSeoDescription: z.string().default(''),

    draft: z.boolean().default(false),
  }),
});

/**
 * The logo and the browser icon. A singleton, and OPTIONAL.
 *
 * Every field may be blank, because the defaults are already right: the
 * built-in inline mark, and the icon set committed in `public/`. That puts
 * this in the same category as the loading screen rather than the same one as
 * the menus — a missing document costs nothing, and failing a build over a
 * setting nobody has changed would be absurd.
 *
 * The one rule worth enforcing is that the two logos come as a PAIR, and it
 * is enforced in the Studio rather than here, where an editor can see the
 * message while they are looking at the two fields. This schema only has to
 * agree that either may be absent.
 */
const brand = defineCollection({
  loader: sanityBrand(),
  schema: z.object({
    logoDark: sanityImage.omit({ alt: true }).optional(),
    logoLight: sanityImage.omit({ alt: true }).optional(),
    showWordmark: z.boolean().default(true),
    wordmark: z.string().default(''),
    wordmarkSub: z.string().default(''),
    /* Null, not 100, and for the same reason as the layout numbers below:
       "untouched" has to survive to Base.astro so it emits no custom property
       and the stylesheet's own value stands. */
    logoScale: z.number().min(50).max(300).nullable().default(null),
    /* Blank means "keep the site's own gold". A malformed value is rejected
       rather than defaulted, because a bad hex in a custom property makes the
       whole declaration invalid and the colour silently reverts — which looks
       exactly like the field not working.

       Written out rather than generated in a loop: four is few enough that
       the loop saves nothing, and a spread of computed keys does not survive
       into the inferred type, so the templates would lose autocomplete on
       every one of them. */
    accentDark: hexColour,
    accentLight: hexColour,
    buttonFill: hexColour,
    buttonInk: hexColour,
    /* --- The page palette --------------------------------------------
       The eight tokens the accent sits on, per theme, plus the error red.
       Blank means "keep the palette the site shipped with" — the same rule
       the four brand colours above follow, and the reason a malformed value
       is rejected rather than defaulted. */
    groundDark: hexColour,
    surfaceDark: hexColour,
    surface2Dark: hexColour,
    lineDark: hexColour,
    lineStrongDark: hexColour,
    inkDark: hexColour,
    inkMutedDark: hexColour,
    inkFaintDark: hexColour,
    groundLight: hexColour,
    surfaceLight: hexColour,
    surface2Light: hexColour,
    lineLight: hexColour,
    lineStrongLight: hexColour,
    inkLight: hexColour,
    inkMutedLight: hexColour,
    inkFaintLight: hexColour,
    dangerDark: hexColour,
    dangerLight: hexColour,
    contentWidth: z.number().min(900).max(4000).nullable().default(null),
    radiusScale: z.number().min(0).max(300).nullable().default(null),
    gutterScale: z.number().min(25).max(250).nullable().default(null),

    /* --- Typography -------------------------------------------------
       Written out rather than generated, for the reason the colours above
       give: a spread of computed keys does not survive into the inferred
       type, and the templates would lose autocomplete on every one.

       A blank face means "keep the one the site ships with". The numbers
       default to the values that reproduce the original design, so an
       absent field and a deliberate 100 are the same thing. */
    fontDisplay: fontChoice,
    fontBody: fontChoice,
    fontLabel: fontChoice,
    fontMono: fontChoice,
    textScale: z.number().min(50).max(200).default(100),
    typeDisplayScale: z.number().min(50).max(200).default(100),
    typeDisplayWeight: z.number().min(-300).max(300).default(0),
    typeDisplayTrack: z.number().min(-0.1).max(0.5).default(0),
    typeHeadingScale: z.number().min(50).max(200).default(100),
    typeHeadingWeight: z.number().min(-300).max(300).default(0),
    typeHeadingTrack: z.number().min(-0.1).max(0.5).default(0),
    typeBodyScale: z.number().min(50).max(200).default(100),
    typeBodyWeight: z.number().min(-300).max(300).default(0),
    typeBodyTrack: z.number().min(-0.1).max(0.5).default(0),
    typeLabelScale: z.number().min(50).max(200).default(100),
    typeLabelWeight: z.number().min(-300).max(300).default(0),
    typeLabelTrack: z.number().min(-0.1).max(0.5).default(0),
    typeMonoScale: z.number().min(50).max(200).default(100),
    typeMonoWeight: z.number().min(-300).max(300).default(0),
    typeMonoTrack: z.number().min(-0.1).max(0.5).default(0),
    favicon: sanityImage.omit({ alt: true }).optional(),
    /* Hex or blank. Validated in the Studio too, where the editor can see the
       message; the pattern here is what stops a malformed one reaching the
       manifest, which browsers reject silently and whole. */
    themeColor: z
      .string()
      .regex(/^(#[0-9a-fA-F]{6})?$/, 'Use a hex colour like #0b0c10, or leave it blank.')
      .default(''),
    themeColorLight: z
      .string()
      .regex(/^(#[0-9a-fA-F]{6})?$/, 'Use a hex colour like #faf9f5, or leave it blank.')
      .default(''),
    backgroundColor: z
      .string()
      .regex(/^(#[0-9a-fA-F]{6})?$/, 'Use a hex colour like #0b0c10, or leave it blank.')
      .default(''),
    appName: z.string().default(''),
    appShortName: z.string().default(''),
    appDescription: z.string().default(''),
    draft: z.boolean().default(false),
  }),
});

/**
 * The privacy policy. A singleton.
 *
 * The body is validated as "a non-empty array of blocks" and no further, for
 * the same reason a built page's blocks are: what a policy has to SAY cannot
 * be checked by a schema, and pretending otherwise would only add a rule
 * somebody works around. What can be checked is that there is a policy at
 * all, and that it carries a date — which the page prints as a promise that
 * the date changes whenever the text does.
 */
const privacyPage = defineCollection({
  loader: sanityPrivacyPage(),
  schema: z.object({
    eyebrow: z.string().min(1),
    title: z.string().min(1),
    lead: z.string().min(1),
    lastUpdated: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
    lastUpdatedLabel: z.string().min(1),
    body: z
      .array(z.object({ _type: z.string(), _key: z.string() }).passthrough())
      .min(1, 'A privacy policy with no text is worse than no page at all.'),
    contactHeading: z.string().min(1),
    contactLead: z.string().min(1),
    ...seoOverrides,
    draft: z.boolean().default(false),
  }),
});

export const collections = {
  blog,
  caseStudies,
  roles,
  team,
  pieces,
  testimonials,
  clients,
  tools,
  milestones,
  engagementModels,
  faqs,
  artwork,
  announcement,
  contactDetails,
  siteCopy,
  builtPages,
  navigation,
  loaderSettings,
  chatSettings,
  services: servicesCollection,
  careers,
  workCategories,
  postCategories,
  bookingSettings,
  uiCopy,
  privacyPage,
  brand,
};
