/**
 * Reads the site's markdown folders (frontend/trips/) for the build scripts.
 *
 * Frontmatter and the first paragraph's plain text only: HTML is never
 * rendered here. A second markdown pipeline would be a second thing to keep
 * in step with vite-plugin-markdown, and the two would drift. Reading the
 * frontmatter means these scripts cannot disagree with the site about how an
 * entry renders.
 *
 * One reader serves prerender.mjs and build-search-index.mjs, so the two
 * agree on what counts as published.
 */
import matter from 'gray-matter'
import fs from 'node:fs/promises'
import path from 'node:path'
import { readingMinutes } from '../src/lib/readingTime.js'

/**
 * Matches the plugin's normalization: a plain 'YYYY-MM-DD' string.
 * gray-matter reads an unquoted YAML date as a Date at UTC midnight.
 *
 * @param {unknown} value The frontmatter date.
 * @returns {string} The date as text.
 */
export function toDateString(value) {
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value)
}

/**
 * Every published entry in a folder of markdown, newest first.
 *
 * Drafts are skipped, by the same rule as the plugin's production build. A
 * missing folder reads as empty, so a site with no notes yet still builds.
 *
 * @param {string} dir The folder to read.
 * @returns {Promise<{slug: string, title: string, date: string, body: string, readingMinutes: number, updated: string | null}[]>}
 */
export async function readPublished(dir) {
  let names
  try {
    names = await fs.readdir(dir)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const entries = []
  for (const name of names.filter((file) => file.endsWith('.md'))) {
    const { data, content } = matter(
      await fs.readFile(path.join(dir, name), 'utf8'),
    )
    if (data.draft === true) continue
    entries.push({
      slug: name.replace(/\.md$/, ''),
      title: String(data.title),
      date: toDateString(data.date),
      body: content,
      readingMinutes: readingMinutes(content),
      // Optional: the date of the latest revision.
      updated: data.updated ? toDateString(data.updated) : null,
      // The rest of the frontmatter, for a reader that needs more than the
      // four fields every kind of entry has (a trip's summary and cover).
      frontmatter: data,
    })
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date))
}
