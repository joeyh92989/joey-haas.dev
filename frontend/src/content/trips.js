/**
 * Trips, compiled from markdown at build time.
 *
 * Trips live in frontend/trips/. A trip's module is
 * { slug, frontmatter, days, cover }: a trip's body is a grammar
 * (see frontend/scripts/trip-markdown.mjs).
 *
 * `frontmatter.date` is the trip's first day, which is what sorts them.
 */
import { findEntry, publishedEntries } from '../lib/markdownEntries.js'

const modules = import.meta.glob('../../trips/*.md', { eager: true })

/** Every published trip, newest first. */
export const trips = publishedEntries(modules)

/** Returns the trip with this slug, or undefined if there is none. */
export function findTrip(slug) {
  return findEntry(trips, slug)
}
