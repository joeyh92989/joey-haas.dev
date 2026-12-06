/**
 * Writes the changelog feed, dist/changelog.xml, from frontend/changelog.md.
 *
 * Runs after `vite build`, so dist/ already exists.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseChangelog } from '../src/lib/changelog.js'
import { changelogFeed } from './prerender-lib.mjs'

const frontend = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(frontend, 'dist')

const changes = parseChangelog(
  await fs.readFile(path.join(frontend, 'changelog.md'), 'utf8'),
)
await fs.writeFile(
  path.join(dist, 'changelog.xml'),
  changelogFeed(changes),
  'utf8',
)
console.log(
  `changelog.xml written with ${Math.min(changes.length, 20)} item(s)`,
)
