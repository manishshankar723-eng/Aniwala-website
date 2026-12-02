/**
 * The block library — every section an editor can put on a page.
 *
 * A page is an ordered list of these. Adding, reordering and deleting them is
 * the whole point of the builder, so unlike `pageCopy` (which only filled in
 * slots the template had already decided on) the page's shape now genuinely
 * lives in the CMS.
 *
 * TWO KINDS OF BLOCK, and the distinction is the most important idea here.
 *
 *   CONTENT blocks carry their own words: a statement, a rich-text passage, an
 *   image, a CTA panel. What you type is what renders.
 *
 *   DATA blocks carry only a heading and pull their contents from elsewhere in
 *   the CMS — the work grid reads the portfolio categories, the testimonial
 *   wall reads the testimonials, the FAQ block reads the FAQs for a scope.
 *   They exist so that "show the testimonials here" does not mean copying the
 *   testimonials into this page, where they would immediately start drifting
 *   from the ones on the homepage.
 *
 * So: if something appears in two places, it is a data block reading one
 * source. If it is genuinely written for this page and nowhere else, it is a
 * content block. Getting that wrong is how a site ends up with four slightly
 * different versions of the same paragraph.
 *
 * WHAT A BLOCK DOES NOT CONTROL: colour, spacing, type scale, grid columns.
 * Those come from the components in `src/components/blocks/` and from
 * `global.css`. An editor arranges sections; a designer decides what a section
 * looks like. Fields that would blur that line — a text-colour picker, a
 * padding number — are deliberately absent.
 */
import { defineType, defineField, defineArrayMember } from 'sanity';
import { R2VideoInput } from '../components/R2VideoInput';
import { IMAGE_SLOTS } from '../../src/config/imageSlots';

/* Reused by nearly every block. Defined as plain field arrays rather than a
   shared object type so the Studio renders them inline, at the top of the
   block, instead of behind a collapsed "heading" sub-form. */
const headingFields = [
  defineField({
    name: 'eyebrow',
    title: 'Eyebrow',
    type: 'string',
    description: 'The small label above the heading. Two or three words. Optional.',
  }),
  defineField({
    name: 'title',
    title: 'Heading',
    type: 'string',
    description: 'Leave blank to render the section with no heading.',
  }),
  defineField({
    name: 'anchor',
    title: 'Anchor',
    type: 'string',
    description:
      'Makes the section linkable as /page/#anchor. Only needed when something links straight to this section — most sections do not need one. Lowercase, no spaces.',
    validation: (Rule) =>
      Rule.custom((value) =>
        !value || /^[a-z0-9][a-z0-9-]*$/.test(value)
          ? true
          : 'Lowercase letters, numbers and hyphens only, starting with a letter or number.'
      ),
  }),
];

const linkFields = [
  defineField({
    name: 'linkLabel',
    title: 'Link label',
    type: 'string',
    description: 'Leave blank for no link.',
  }),
  defineField({
    name: 'linkHref',
    title: 'Link target',
    type: 'string',
    description: 'A site path like /portfolio/ , or a full https:// URL.',
    validation: (Rule) =>
      Rule.custom((value) =>
        !value || value.startsWith('/') || /^(https?:\/\/|mailto:)/.test(value)
          ? true
          : 'Use a path starting with / , a full http(s) URL, or a mailto: address.'
      ),
  }),
];

/** Every block gets one, so the Studio's collapsed list is readable. */
const preview = (label: string, subtitleField = 'title') => ({
  select: { title: subtitleField, eyebrow: 'eyebrow' },
  prepare: ({ title, eyebrow }: { title?: string; eyebrow?: string }) => ({
    title: label,
    subtitle: title || eyebrow || '—',
  }),
});

/* ------------------------------------------------------------------ */
/* Hero                                                                */
/* ------------------------------------------------------------------ */
export const heroBlock = defineType({
  name: 'heroBlock',
  title: 'Hero',
  type: 'object',
  fields: [
    defineField({
      name: 'variant',
      title: 'Style',
      type: 'string',
      description:
        'Full screen fills the window and is meant for the homepage — one per site, or it stops being an arrival. It shows the video below when one is set and the still on its own when it is not. Standard is the compact band every inner page uses.',
      options: {
        list: [
          /* The stored value stays 'video' — renaming it would orphan every
             page already using it. Only the label an editor reads changes. */
          { title: 'Full screen — video or still', value: 'video' },
          { title: 'Standard — compact band', value: 'page' },
        ],
        layout: 'radio',
      },
      initialValue: 'page',
      validation: (Rule) => Rule.required(),
    }),
    defineField({ name: 'eyebrow', title: 'Eyebrow', type: 'string' }),
    defineField({
      name: 'headline',
      title: 'Headline',
      type: 'string',
      description:
        'The biggest text on the page. To stop an awkward two-word break, type a non-breaking space (Alt+0160) rather than a normal one.',
      validation: (Rule) => Rule.required(),
    }),
    defineField({ name: 'sub', title: 'Sub-heading', type: 'text', rows: 3 }),
    defineField({ name: 'ctaLabel', title: 'Button label', type: 'string' }),
    defineField({
      name: 'ctaHref',
      title: 'Button link',
      type: 'string',
      validation: (Rule) =>
        Rule.custom((value) =>
          !value || value.startsWith('/') || /^(https?:\/\/|mailto:)/.test(value)
            ? true
            : 'Use a path starting with / , a full http(s) URL, or a mailto: address.'
        ),
    }),
    defineField({
      name: 'crumbLabel',
      title: 'Breadcrumb label',
      type: 'string',
      description:
        'The trail above the title reads "Home / <this>". Leave blank for no trail. Not used on a video hero.',
      hidden: ({ parent }) => parent?.variant === 'video',
    }),
    /*
     * The picture behind the headline.
     *
     * WHY THIS AND NOT A SLOT: a hero background belongs to the page it is
     * the top of. Filed against a named slot it would need a code change and
     * a Studio redeploy before a newly written page could have one — see the
     * long note in `src/config/imageSlots.ts` about the twelve slots that
     * turned out to be wrong for exactly this reason. Here it is created with
     * the page, deleted with the page, and a page an editor invents on a
     * Tuesday can have its own picture on the same Tuesday.
     *
     * Leave it blank and the hero falls back to the site-wide picture filed
     * under Images → "Every page — hero background", and then to the colour
     * wash if that is empty too. No page ever renders broken for want of one.
     *
     * There is no alt text because there is nothing to say: the headline
     * sitting on top of it already names the page, and a screen reader
     * reading the same thing twice is worse than reading it once.
     */
    defineField({
      name: 'image',
      title: 'Background image',
      type: 'image',
      options: { hotspot: true },
      description:
        'Sits behind the headline, dimmed under a wash so the text stays readable whatever you upload. Leave blank to use the site-wide hero background from Images.',
      hidden: ({ parent }) => parent?.variant === 'video',
    }),
    /**
     * The background video, as a URL rather than an upload.
     *
     * NOT a Sanity file field, and the reason is worth writing down. Sanity
     * serves an uploaded file byte-for-byte: no transcoding, no adaptive
     * bitrate, no second encoding for browsers that want one. A 60MB export
     * would be a 60MB download on a phone, and it would come out of the
     * project's metered CDN bandwidth every time somebody opened the
     * homepage. Sanity's own guidance is to use a video host and store the
     * link, which is exactly what this is.
     *
     * So: encode the loop properly, put it anywhere that serves files over
     * https — Bunny, Cloudflare R2, Mux, or `public/` in the site repo — and
     * paste the address. Swapping hosts later is a change to this one field.
     */
    /*
     * THERE IS NO "PLAY WITH SOUND" FIELD, and that is deliberate.
     *
     * There was one. It did not mean "autoplay with sound" — no browser
     * permits that — it armed a script that waited for the visitor's first
     * click, scroll or keypress and used that as the gesture, then put a mute
     * button beside the call to action.
     *
     * It worked, which was the problem. A full-screen showreel that starts
     * talking the moment you scroll is the thing people close the tab over,
     * and a checkbox in here made it one click away on every hero on the site,
     * with the consequence landing on visitors rather than on whoever ticked
     * it. A hero is decoration behind a headline; if the sound is the work,
     * the work belongs in the portfolio, where the tile has a real player with
     * a volume control the visitor operates.
     *
     * The site now re-asserts `muted` on every hero video on every event that
     * could have changed it — see `src/lib/video.ts`. Re-adding the field here
     * would not turn the sound back on; it would just be a switch wired to
     * nothing. If hero audio is ever genuinely wanted, that module is where
     * the argument has to be had.
     */

    defineField({
      name: 'videoUrl',
      title: 'Background video',
      components: { input: R2VideoInput },
      type: 'string',
      /* Where the drop zone files the still it offers after an upload — the
         field directly below, not the slot below that. See the note on
         `poster`. */
      options: { posterField: 'poster' },
      description:
        'Direct link to an .mp4 or .webm — the file itself, not a YouTube or Vimeo page. TO CHANGE IT: run `node --env-file=.env scripts/upload-r2.mjs <file> video/home-hero.mp4` and paste the URL it prints. It plays muted and on a loop behind the headline, so keep it short and heavily compressed: under about 5MB, or a phone spends its data allowance on decoration. Leave blank to show only the still below.',
      hidden: ({ parent }) => parent?.variant !== 'video',
      validation: (Rule) =>
        Rule.custom((v: string | undefined) => {
          if (!v) return true;
          if (!/^(https?:\/\/|\/)/.test(v))
            return 'Use a full https:// address, or a path starting with / for a file in the site itself.';
          if (/youtube\.com|youtu\.be|vimeo\.com/i.test(v))
            return 'That is a page to watch a video on, not a video file. A background loop needs a direct .mp4 or .webm link.';
          if (!/\.(mp4|webm|ogv|ogg)(\?|#|$)/i.test(v))
            return 'That does not look like a video file. It should end in .mp4 or .webm.';
          return true;
        }),
    }),

    /*
     * THE STILL, ON THE BLOCK.
     *
     * This replaced `posterSlot`, which named an `artwork` document filed
     * against a slot from a hardcoded list. That indirection is exactly the
     * arrangement `config/imageSlots.ts` argues against at length and has been
     * unwinding everywhere else: a picture belongs to the thing it depicts, so
     * it is created with it, deleted with it, and cannot be orphaned.
     *
     * It was also the specific cause of a real fault. Swapping the hero video
     * left the still behind in a different document that nobody thought to
     * open, so the homepage spent a while opening on a dark frame from the
     * middle of a previous cut — while the new video opened on a bright title
     * card. Two fields that must agree, kept in two documents, will not agree.
     *
     * Here the drop zone can fill it in directly: upload a video and it offers
     * a frame from that same file, scrubber included. `posterSlot` is still
     * read by the site as a fallback so nothing broke on the way, but nothing
     * new should be filed that way.
     */
    defineField({
      name: 'poster',
      title: 'Still image',
      type: 'image',
      options: { hotspot: true },
      description:
        'Shown before the video loads and wherever it cannot play — on a slow connection this may be the only thing seen, so it should look like the video does when it starts. Drop a video above and it will offer you a frame from it.',
      hidden: ({ parent }) => parent?.variant !== 'video',
    }),

    defineField({
      name: 'posterSlot',
      title: 'Still image (old slot)',
      type: 'string',
      description:
        'Superseded by the Still image above, and only still here so heroes filed the old way keep their picture. Set the field above instead; when both are filled, the one above wins.',
      options: {
        list: IMAGE_SLOTS.filter((s) => s.group === 'Home').map((s) => ({
          title: s.title,
          value: s.name,
        })),
      },
      /* Hidden unless it is already carrying something, so it stops being an
         option for new work without stranding the heroes that use it. */
      hidden: ({ parent }) => parent?.variant !== 'video' || !parent?.posterSlot,
    }),
  ],
  preview: {
    select: { headline: 'headline', variant: 'variant' },
    prepare: ({ headline, variant }) => ({
      title: variant === 'video' ? 'Hero — video' : 'Hero',
      subtitle: headline,
    }),
  },
});

/* ------------------------------------------------------------------ */
/* Content blocks                                                      */
/* ------------------------------------------------------------------ */
export const statementBlock = defineType({
  name: 'statementBlock',
  title: 'Statement',
  type: 'object',
  description: 'One short paragraph, set large. Use it once per page at most.',
  fields: [
    defineField({
      name: 'source',
      title: 'Where the text comes from',
      type: 'string',
      description:
        'The studio positioning statement is shared with every page that shows it, so editing it once updates all of them. Pick custom only for a paragraph that belongs to this page alone.',
      options: {
        list: [
          { title: 'The studio positioning statement', value: 'positioning' },
          { title: 'A custom paragraph, typed below', value: 'custom' },
        ],
        layout: 'radio',
      },
      initialValue: 'custom',
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'body',
      title: 'Statement',
      type: 'text',
      rows: 4,
      description: 'Two or three sentences. It loses its force at five.',
      hidden: ({ parent }) => parent?.source !== 'custom',
    }),
  ],
  preview: {
    select: { body: 'body' },
    prepare: ({ body }) => ({ title: 'Statement', subtitle: body }),
  },
});

export const richTextBlock = defineType({
  name: 'richTextBlock',
  title: 'Text',
  type: 'object',
  description: 'Headings, paragraphs, lists and links — the same editor the blog uses.',
  fields: [
    ...headingFields,
    defineField({
      name: 'body',
      title: 'Text',
      type: 'blockContent',
      validation: (Rule) => Rule.required(),
    }),
  ],
  preview: preview('Text'),
});

export const imageBlock = defineType({
  name: 'imageBlock',
  title: 'Image',
  type: 'object',
  fields: [
    defineField({
      name: 'image',
      title: 'Image',
      type: 'image',
      options: { hotspot: true },
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'alt',
      title: 'Alt text',
      type: 'string',
      description:
        'What the picture shows, for people who cannot see it. Describe the content, not the file — "a rigged character mid-run", not "hero image".',
      validation: (Rule) => Rule.required(),
    }),
    defineField({ name: 'caption', title: 'Caption', type: 'string' }),
    defineField({
      name: 'width',
      title: 'Width',
      type: 'string',
      options: {
        list: [
          { title: 'Text width', value: 'text' },
          { title: 'Full width', value: 'full' },
        ],
        layout: 'radio',
      },
      initialValue: 'text',
    }),
  ],
  preview: {
    select: { media: 'image', alt: 'alt' },
    prepare: ({ media, alt }) => ({ title: 'Image', subtitle: alt, media }),
  },
});

export const tagListBlock = defineType({
  name: 'tagListBlock',
  title: 'Tag list',
  type: 'object',
  description: 'A wrapped row of short labels — the tools list, a list of formats.',
  fields: [
    ...headingFields,
    defineField({
      name: 'source',
      title: 'Where the tags come from',
      type: 'string',
      description:
        'The studio tools list is shared with every other page that shows it, so editing it once updates all of them. Pick custom only for a list that belongs to this page alone.',
      options: {
        list: [
          { title: 'The studio tools list', value: 'capabilities' },
          { title: 'Every tool named on a service page', value: 'serviceTools' },
          { title: 'The enquiry types the booking form offers', value: 'enquiryTypes' },
          { title: 'A custom list, typed below', value: 'custom' },
        ],
        layout: 'radio',
      },
      initialValue: 'capabilities',
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'items',
      title: 'Tags',
      type: 'array',
      of: [{ type: 'string' }],
      options: { layout: 'tags' },
      hidden: ({ parent }) => parent?.source !== 'custom',
    }),

    /**
     * Logos only.
     *
     * The strip's names come from wherever the list already lives — a
     * service's Tools field, say — and a Tool document only attaches a logo to
     * one of them. So deleting a tool's logo in Studio → Tools does NOT take
     * the name off the strip: it falls back to a text pill, on purpose, so a
     * tool is never silently dropped. That surprised the person who deleted
     * six empty logo rows expecting their names to go.
     *
     * This is the switch for a strip that should be a wall of logos. It hides
     * the pills HERE only; the names stay in the service pages' own tool lists,
     * which is where a tool with no logo still belongs. Off by default, so no
     * existing strip changes by itself.
     */
    defineField({
      name: 'logosOnly',
      title: 'Only show tools with a logo',
      type: 'boolean',
      description:
        'Hides any tool without a logo in Studio → Tools from this strip. The names still appear in each service page’s own tool list. Off: tools without a logo show as text.',
      initialValue: false,
      hidden: ({ parent }) => parent?.source === 'enquiryTypes',
    }),

    /**
     * How fast the strip scrolls.
     *
     * PIXELS PER SECOND, deliberately, where the marquee block next door
     * takes seconds per loop. The two are not interchangeable here: this
     * strip's list is CMS content that grows, and a fixed loop time would
     * mean every tool added to a service made the strip move faster. Rate is
     * the thing an editor actually means by "speed", and it holds whether the
     * list is three tools or forty.
     */
    defineField({
      name: 'speed',
      title: 'Scroll speed',
      type: 'number',
      description:
        'HIGHER IS FASTER, measured in pixels per second. 85 is the default. Around 40 is a slow drift; past about 150 the logos are moving too fast to take in. Leave blank for the default.',
      placeholder: '85',
      validation: (Rule) => Rule.min(10).max(300),
    }),

    ...linkFields,
  ],
  preview: preview('Tag list'),
});

export const marqueeBlock = defineType({
  name: 'marqueeBlock',
  title: 'Marquee',
  type: 'object',
  description: 'The scrolling strip of disciplines.',
  fields: [
    defineField({
      name: 'source',
      title: 'Where the items come from',
      type: 'string',
      options: {
        list: [
          { title: 'The studio marquee list', value: 'marquee' },
          { title: 'A custom list, typed below', value: 'custom' },
        ],
        layout: 'radio',
      },
      initialValue: 'marquee',
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: 'items',
      title: 'Items',
      type: 'array',
      of: [{ type: 'string' }],
      options: { layout: 'tags' },
      description: 'Short noun phrases. Ten to twenty reads best — too few and the loop is obvious.',
      hidden: ({ parent }) => parent?.source !== 'custom',
    }),

    /**
     * How the strip moves.
     *
     * The component always took these; the block never passed them, so every
     * marquee on the site ran at the same speed in the same direction whether
     * that suited the page or not. Two marquees on one page moving the same
     * way read as one broken element.
     */
    defineField({
      name: 'speed',
      title: 'Seconds per loop',
      type: 'number',
      description:
        'How long one full pass takes. HIGHER IS SLOWER. Around 45 is a calm drift; below about 20 it is fast enough to be hard to read and to pull the eye off whatever is next to it.',
      initialValue: 45,
      validation: (Rule) => Rule.min(10).max(200),
    }),
    defineField({
      name: 'reverse',
      title: 'Scroll the other way',
      type: 'boolean',
      description:
        'Left to right instead of right to left. Worth using when two strips sit near each other — moving them oppositely reads as deliberate, where two identical ones read as a mistake.',
      initialValue: false,
    }),
  ],
  preview: {
    select: { source: 'source', items: 'items' },
    prepare: ({ source, items }) => ({
      title: 'Marquee',
      subtitle:
        source === 'custom'
          ? `${(items ?? []).length} custom item(s)`
          : 'The studio marquee list',
    }),
  },
});

export const ctaPanelBlock = defineType({
  name: 'ctaPanelBlock',
  title: 'Call to action — panel',
  type: 'object',
  description: 'A bordered panel with a heading, a paragraph and one button.',
  fields: [
    ...headingFields,
    defineField({ name: 'body', title: 'Body', type: 'text', rows: 3 }),
    defineField({
      name: 'measure',
      title: 'Body width',
      type: 'string',
      description:
        'Short is a one- or two-line blurb. Long gives a longer paragraph the extra characters it needs so it does not read as a narrow column.',
      options: {
        list: [
          { title: 'Short', value: 'short' },
          { title: 'Long', value: 'long' },
        ],
        layout: 'radio',
      },
      initialValue: 'short',
    }),
    ...linkFields,
  ],
  preview: preview('Call to action'),
});

export const ctaBandBlock = defineType({
  name: 'ctaBandBlock',
  title: 'Call to action — band',
  type: 'object',
  description:
    'The full-width closing panel most pages end on. Leave the fields blank to use the site-wide default.',
  fields: [
    ...headingFields,
    defineField({ name: 'body', title: 'Body', type: 'text', rows: 3 }),
    ...linkFields,
  ],
  preview: preview('Closing CTA'),
});

/* ------------------------------------------------------------------ */
/* Data blocks — a heading, and contents read from elsewhere           */
/* ------------------------------------------------------------------ */
const dataBlock = (
  name: string,
  title: string,
  description: string,
  extra: ReturnType<typeof defineField>[] = [],
  withLink = false
) =>
  defineType({
    name,
    title,
    type: 'object',
    description,
    fields: [...headingFields, ...extra, ...(withLink ? linkFields : [])],
    preview: preview(title),
  });

export const workGridBlock = dataBlock(
  'workGridBlock',
  'Work grid',
  'The six discipline tiles, with their pictures. Edit them under Portfolio categories and Images.',
  [
    /**
     * Filters the TILES, in place, by the service each discipline is hired
     * as — which is the axis a visitor who arrived knowing their budget
     * actually thinks in. It is not the discipline bar the piece grid shows:
     * that one navigates away to a discipline page, and a row of links to the
     * same six things the tiles already link to is furniture, not a filter.
     *
     * Off by default, and worth leaving off anywhere the grid is a menu
     * rather than the page's job. On the homepage the six tiles ARE the
     * answer, and a control that can hide four of them only gets in the way.
     */
    defineField({
      name: 'showFilter',
      title: 'Show the service filter',
      type: 'boolean',
      description:
        'Filters the tiles by the service each discipline is hired as. Only on a page whose job IS the grid — on a marketing page it just lets a reader hide most of what you do.',
      initialValue: false,
    }),
  ],
  true
);

export const caseStudyListBlock = dataBlock(
  'caseStudyListBlock',
  'Case studies',
  'Cards for the case studies. Featured ones come first.',
  [
    defineField({
      name: 'layout',
      title: 'Layout',
      type: 'string',
      description:
        'Grid is a row of cards under a heading. Featured leads with the newest at full width and is meant for a page whose whole job is listing them — it also shows a message when there are none, instead of vanishing.',
      options: {
        list: [
          { title: 'Grid', value: 'grid' },
          { title: 'Featured — lead card, then a grid', value: 'featured' },
        ],
        layout: 'radio',
      },
      initialValue: 'grid',
    }),
    defineField({
      name: 'limit',
      title: 'How many',
      type: 'number',
      description: 'Three fits the grid. Leave blank to show them all.',
      validation: (Rule) => Rule.min(1).max(24),
    }),
    defineField({
      name: 'emptyTitle',
      title: 'Empty message — heading',
      type: 'string',
      description: 'Shown when nothing is published yet.',
      hidden: ({ parent }) => parent?.layout !== 'featured',
    }),
    defineField({
      name: 'emptyBody',
      title: 'Empty message — body',
      type: 'text',
      rows: 3,
      hidden: ({ parent }) => parent?.layout !== 'featured',
    }),
    defineField({
      name: 'emptyCtaLabel',
      title: 'Empty message — link label',
      type: 'string',
      hidden: ({ parent }) => parent?.layout !== 'featured',
    }),
    defineField({
      name: 'emptyCtaHref',
      title: 'Empty message — link target',
      type: 'string',
      hidden: ({ parent }) => parent?.layout !== 'featured',
    }),
  ],
  true
);

export const serviceGridBlock = dataBlock(
  'serviceGridBlock',
  'Services',
  'The six services, read from the services list.',
  [
    defineField({
      name: 'layout',
      title: 'Layout',
      type: 'string',
      description:
        'Tiles is the compact grid. Rows is the full-width numbered list, which has room for each service to say something — use it on a page about the services themselves, not as a summary.',
      options: {
        list: [
          { title: 'Tiles', value: 'grid' },
          { title: 'Rows — numbered, full width', value: 'rows' },
        ],
        layout: 'radio',
      },
      initialValue: 'grid',
    }),

    /*
     * The tile after the last service.
     *
     * Optional as a set: fill all three in and the grid ends with a way to
     * ask for something the six disciplines do not name; leave them blank and
     * the grid simply ends. It was hardcoded, which meant the one page that
     * wanted the grid WITHOUT it could not have that.
     */
    defineField({
      name: 'ctaTitle',
      title: 'Closing tile — heading',
      type: 'string',
      description:
        'An extra tile after the last service, for work that none of them names. Leave blank for no tile.',
    }),
    defineField({
      name: 'ctaBody',
      title: 'Closing tile — body',
      type: 'string',
    }),
    defineField({
      name: 'ctaHref',
      title: 'Closing tile — link',
      type: 'string',
      description: 'Where the tile goes. A path such as /contact/.',
      validation: (Rule) =>
        Rule.custom((v: string | undefined, ctx) => {
          const title = (ctx.parent as { ctaTitle?: string } | undefined)?.ctaTitle;
          if (title && !v) return 'A tile with a heading needs somewhere to go.';
          if (v && !/^(\/|https?:\/\/|mailto:)/.test(v))
            return 'Use a path starting with / , a full URL, or a mailto: address.';
          return true;
        }),
    }),
  ]
);

export const engagementBlock = dataBlock(
  'engagementBlock',
  'Engagement models',
  'How a client can hire the studio. Edited under Engagement models — one list, so every block that shows them shows the same three.'
);

export const processBlock = dataBlock(
  'processBlock',
  'Process steps',
  'The numbered "how we work" sequence.'
);

export const clientWallBlock = dataBlock(
  'clientWallBlock',
  'Client logos',
  'Hides itself entirely while no clients are published — an empty logo wall reads worse than none.'
);

export const testimonialBlock = dataBlock(
  'testimonialBlock',
  'Testimonials',
  'Hides itself while no testimonials are published.'
);

export const pieceGridBlock = dataBlock(
  'pieceGridBlock',
  'Portfolio pieces',
  'Cards for individual pieces.',
  [
    defineField({
      name: 'category',
      title: 'Only this discipline',
      type: 'string',
      description: 'Leave blank to show every piece.',
    }),
    defineField({
      name: 'limit',
      title: 'How many',
      type: 'number',
      validation: (Rule) => Rule.min(1).max(48),
    }),
    defineField({
      name: 'showFilter',
      title: 'Show the filter row',
      type: 'boolean',
      description:
        'Only on a page whose job IS the listing. On a marketing page a filter row navigates the reader away from what they were reading.',
      initialValue: false,
    }),
    defineField({
      name: 'layout',
      title: 'Gallery layout',
      type: 'string',
      options: {
        list: [
          { title: 'Justified rows — every picture at its own shape, nothing cropped, rows edge to edge', value: 'justified' },
          { title: 'Fixed grid — tiles sized by each piece’s Width, pictures by its Fit', value: 'grid' },
        ],
        layout: 'radio',
      },
      initialValue: 'justified',
      description:
        'Justified is right for most galleries. Fixed grid gives you control of each tile’s width, at the cost of cropping or bands when a picture is not the tile’s shape.',
    }),
    defineField({
      name: 'emptyTitle',
      title: 'Empty message — heading',
      type: 'string',
      description:
        'Shown instead of the list when nothing is published. Leave blank and the whole section vanishes instead, which is what you want anywhere except the listing page itself.',
    }),
    defineField({ name: 'emptyBody', title: 'Empty message — body', type: 'text', rows: 3 }),
    defineField({ name: 'emptyCtaLabel', title: 'Empty message — link label', type: 'string' }),
    defineField({ name: 'emptyCtaHref', title: 'Empty message — link target', type: 'string' }),
  ],
  true
);

export const postListBlock = dataBlock(
  'postListBlock',
  'Blog posts',
  'The newest post at full width, the rest in a grid below.',
  [
    defineField({
      name: 'limit',
      title: 'How many',
      type: 'number',
      validation: (Rule) => Rule.min(1).max(48),
    }),
    defineField({
      name: 'showFilter',
      title: 'Show the filter row',
      type: 'boolean',
      description:
        'Only on a page whose job IS the listing. On a marketing page a filter row navigates the reader away from what they were reading.',
      initialValue: false,
    }),
    defineField({
      name: 'emptyTitle',
      title: 'Empty message — heading',
      type: 'string',
      description:
        'Shown instead of the list when nothing is published. Leave blank and the whole section vanishes instead, which is what you want anywhere except the listing page itself.',
    }),
    defineField({ name: 'emptyBody', title: 'Empty message — body', type: 'text', rows: 3 }),
    defineField({ name: 'emptyCtaLabel', title: 'Empty message — link label', type: 'string' }),
    defineField({ name: 'emptyCtaHref', title: 'Empty message — link target', type: 'string' }),
  ],
  true
);

export const factGridBlock = defineType({
  name: 'factGridBlock',
  title: 'Fact strip',
  type: 'object',
  description:
    'A row of label + value facts. NOT a stat counter: every row should be something a visitor could check, not a number that grows to flatter us. "0 years" behind a big number is worse than no section.',
  fields: [
    ...headingFields,
    defineField({
      name: 'facts',
      title: 'Facts',
      type: 'array',
      validation: (Rule) => Rule.min(1),
      of: [
        defineArrayMember({
          type: 'object',
          name: 'fact',
          fields: [
            defineField({ name: 'label', title: 'Label', type: 'string', validation: (R) => R.required() }),
            defineField({ name: 'value', title: 'Value', type: 'string', validation: (R) => R.required() }),
            defineField({ name: 'note', title: 'Note', type: 'string', description: 'One line of context. Optional.' }),
          ],
          preview: {
            select: { title: 'value', subtitle: 'label' },
          },
        }),
      ],
    }),
  ],
  preview: preview('Fact strip'),
});

export const principleListBlock = defineType({
  name: 'principleListBlock',
  title: 'Titled list',
  type: 'object',
  description:
    'Titled paragraphs. Write commitments somebody could hold you to rather than adjectives about yourself — "we quote in shots, not days" beats "passionate about quality".',
  fields: [
    ...headingFields,
    defineField({
      name: 'variant',
      title: 'Style',
      type: 'string',
      options: {
        list: [
          { title: 'Numbered — two across, large', value: 'numbered' },
          { title: 'Compact — four across, small', value: 'compact' },
        ],
        layout: 'radio',
      },
      initialValue: 'numbered',
    }),
    defineField({
      name: 'items',
      title: 'Items',
      type: 'array',
      validation: (Rule) => Rule.min(1),
      of: [
        defineArrayMember({
          type: 'object',
          name: 'item',
          fields: [
            defineField({ name: 'title', title: 'Title', type: 'string', validation: (R) => R.required() }),
            defineField({ name: 'body', title: 'Body', type: 'text', rows: 4, validation: (R) => R.required() }),
          ],
          preview: { select: { title: 'title', subtitle: 'body' } },
        }),
      ],
    }),
  ],
  preview: preview('Titled list'),
});

export const teamGridBlock = dataBlock(
  'teamGridBlock',
  'Team',
  'The people cards. Unpublished members show only in preview.',
  [defineField({ name: 'intro', title: 'Intro line', type: 'text', rows: 2 })]
);

export const milestoneBlock = dataBlock(
  'milestoneBlock',
  'Timeline',
  'Studio milestones. Hides itself while empty.'
);

export const faqBlock = dataBlock(
  'faqBlock',
  'FAQs',
  'Questions for one scope, read from the FAQs list.',
  [
    defineField({
      name: 'scope',
      title: 'Which set',
      type: 'string',
      description: 'For example "careers", or "service:vfx".',
      validation: (Rule) => Rule.required(),
    }),
  ]
);

export const reachBlock = defineType({
  name: 'reachBlock',
  title: 'Contact details',
  type: 'object',
  description:
    'The inbox, the address and the social accounts, read from Contact details. Change any of those there and every page showing them follows.',
  fields: [
    ...headingFields,
    defineField({
      name: 'note',
      title: 'Note beside the email',
      type: 'text',
      rows: 4,
      description: 'What to send, and what happens next.',
    }),
    defineField({
      name: 'hints',
      title: 'Hints',
      type: 'array',
      of: [{ type: 'string' }],
      description: 'Short lines under the note. Advice on writing a brief worth answering.',
    }),
    defineField({ name: 'emailLabel', title: 'Email card label', type: 'string' }),
    defineField({ name: 'studioLabel', title: 'Address card label', type: 'string' }),
    defineField({ name: 'mapsLabel', title: 'Maps link label', type: 'string' }),
    defineField({ name: 'socialLabel', title: 'Social card label', type: 'string' }),
    defineField({
      name: 'showSocial',
      title: 'Show the social accounts',
      type: 'boolean',
      description:
        'Off by default. The footer already lists every account on every page, so switching this on puts the same links twice on one screen — worth it only on a page where following the studio is the point.',
      initialValue: false,
    }),
  ],
  preview: preview('Contact details'),
});

export const enquiryFormBlock = defineType({
  name: 'enquiryFormBlock',
  title: 'Enquiry form',
  type: 'object',
  description:
    'A form somebody can write to the studio from without opening their mail client. Lands in the same enquiries table as a booked call, with the slot columns empty.',
  fields: [
    ...headingFields,
    defineField({
      name: 'lead',
      title: 'Lead',
      type: 'text',
      rows: 3,
      description: 'One or two sentences above the form. What to send, and what happens next.',
    }),
    defineField({
      name: 'submitLabel',
      title: 'Button label',
      type: 'string',
      description: 'Leave blank for "Send enquiry".',
    }),
    defineField({
      name: 'consent',
      title: 'Note beside the button',
      type: 'text',
      rows: 2,
      description:
        'What happens to what they send. Says nothing your privacy policy does not — one contradicting the other is worse than neither.',
    }),
    defineField({
      name: 'doneTitle',
      title: 'After sending — heading',
      type: 'string',
      description: '{{name}} becomes their first name. Leave blank for the default.',
    }),
    defineField({
      name: 'doneBody',
      title: 'After sending — body',
      type: 'text',
      rows: 3,
      description:
        'The reply time promised here is the one the studio has to keep, so change it only when that changes. {{name}} works here too.',
    }),
    /*
     * The field labels, the placeholders and the validation messages are NOT
     * here. They are fallbacks in EnquiryForm.astro, which explains why: two
     * dozen fields in the Studio so somebody can rename "Email" is a worse
     * trade than one edit in code on the rare occasion it is wanted.
     *
     * The service list is not here either — it is `enquiryTypes` on the
     * booking settings, shared with the booking widget and the "briefs we can
     * scope quickly" tags so all three cannot disagree.
     */
  ],
  preview: preview('Enquiry form'),
});

export const bookCallBlock = defineType({
  name: 'bookCallBlock',
  title: 'Book a call',
  type: 'object',
  description: 'The multi-step booking widget. Settings live in the site config.',
  fields: [
    defineField({
      name: 'note',
      title: 'Note',
      type: 'string',
      readOnly: true,
      initialValue: 'This block has no options — it renders the booking widget.',
    }),
  ],
  preview: { prepare: () => ({ title: 'Book a call' }) },
});

/** Every block type, for registration and for the page's array. */
export const blockTypes = [
  heroBlock,
  statementBlock,
  richTextBlock,
  imageBlock,
  tagListBlock,
  factGridBlock,
  principleListBlock,
  marqueeBlock,
  ctaPanelBlock,
  ctaBandBlock,
  workGridBlock,
  caseStudyListBlock,
  serviceGridBlock,
  engagementBlock,
  processBlock,
  clientWallBlock,
  testimonialBlock,
  pieceGridBlock,
  postListBlock,
  teamGridBlock,
  milestoneBlock,
  faqBlock,
  reachBlock,
  enquiryFormBlock,
  bookCallBlock,
];

/** Array members for the page builder, in the order the "Add" menu shows them. */
export const blockArrayMembers = blockTypes.map((b) =>
  defineArrayMember({ type: b.name, name: b.name })
);
