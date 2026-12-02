/**
 * The portfolio disciplines, read from the CMS.
 *
 * Replaces the `workCategories` array in `config/portfolio.ts`. The flat shape
 * is the one that config exported, so the homepage grid, the discipline pages
 * and the search index did not have to be rewritten around a new object.
 *
 * `categoryHref` stays derived rather than stored, so a slug is never written
 * out twice and a rename cannot leave one of the two behind.
 */
import { getCollection, type CollectionEntry } from 'astro:content';
import { previewMode, type SanityImage } from './sanity/client';

export interface WorkCategory {
  slug: string;
  title: string;
  shortName: string;
  blurb: string;
  intro: string;
  /** Longer copy under the gallery, paragraphs split on blank lines. */
  about?: string;
  /** Justified rows (each picture at its own shape) or the fixed grid. */
  galleryLayout: 'justified' | 'grid';
  tint: string;
  /** Tile picture, or undefined — the tile falls back to `tint`. */
  image?: SanityImage;
  /** Hero loop for the discipline page. Direct .mp4/.webm; needs `image` as
      its poster. Undefined leaves the band as a still. */
  video?: string;
  order: number;
  /** Service slugs. Already dereferenced by the loader. */
  services: string[];
  seoTitle?: string;
  seoDescription?: string;
  /** Optional social card. Blank falls back to the studio default. */
  ogImage?: SanityImage;
  noindex: boolean;
  /** Set only when this page deliberately duplicates another. */
  canonicalUrl?: string;
  /** Last edit, from Sanity. Feeds the sitemap's lastmod. */
  updatedAt?: string;
}

const live = ({ data }: { data: { draft: boolean } }) => previewMode || !data.draft;

const flatten = (entry: CollectionEntry<'workCategories'>): WorkCategory => ({
  slug: entry.id,
  ...entry.data,
});

export async function getWorkCategories(): Promise<WorkCategory[]> {
  const entries = await getCollection('workCategories', live);
  return entries
    .map(flatten)
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title));
}

export async function categoryBySlug(slug: string): Promise<WorkCategory | undefined> {
  return (await getWorkCategories()).find((c) => c.slug === slug);
}

/** `/portfolio/animation/`. Derived, so a slug is never written out twice. */
export const categoryHref = (slug: string) => `/portfolio/${slug}/`;
