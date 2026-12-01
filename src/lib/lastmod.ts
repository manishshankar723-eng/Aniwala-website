/**
 * The newest of several edit times — a page's date when it is built from more
 * than one document.
 *
 * A service page is the service PLUS the FAQs scoped to it; a discipline page
 * is the discipline PLUS its pieces. Dating either by its own document alone
 * would leave the sitemap saying "unchanged" after an FAQ was rewritten, which
 * is exactly the edit Google most needs to hear about.
 *
 * Sanity's `_updatedAt` is always UTC ISO-8601 with a `Z`, so the strings sort
 * correctly as strings. Undefined when nothing has a date — the page then gets
 * no lastmod at all, never a made-up one.
 */
export function latest(...dates: (string | undefined)[]): string | undefined {
  return dates.filter((d): d is string => Boolean(d)).sort().at(-1);
}
