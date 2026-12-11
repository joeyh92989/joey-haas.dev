// Taste Match scoring (#860, D2 in docs/planning/2026-12-10-shelf-playful-design.md).
// Pure functions over snapshot items; no imports, so prerender can load it.

/** Weight of a tag by its group. A group missing here counts for nothing. */
export const TAG_WEIGHTS = Object.freeze({ play_style: 1.0, setting: 0.7, tone: 0.5 })

const key = (t) => `${t.group}/${t.tag}`

/** Weighted tag vector of one game: Map of 'group/tag' to weight. */
function vector(item) {
  const v = new Map()
  for (const t of item?.tags ?? []) {
    const w = TAG_WEIGHTS[t.group]
    if (w) v.set(key(t), w)
  }
  return v
}

/** Weighted Jaccard of two vectors: sum of min over sum of max; 0 when both are empty. */
function jaccard(a, b) {
  let min = 0
  let max = 0
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k) ?? 0
    const y = b.get(k) ?? 0
    min += Math.min(x, y)
    max += Math.max(x, y)
  }
  return max === 0 ? 0 : min / max
}

/**
 * Weighted Jaccard similarity of two games' curated tags.
 * @param {{tags?: {group: string, tag: string}[]}} a
 * @param {{tags?: {group: string, tag: string}[]}} b
 * @returns {number} 0 to 1; 0 when neither has a weighted tag.
 */
export function similarity(a, b) {
  return jaccard(vector(a), vector(b))
}

/**
 * Overlap of a visitor's picks: mean pairwise similarity as a whole percent.
 * @param {object[]} picks Snapshot items.
 * @returns {number|null} 0 to 100, or null with fewer than two picks.
 */
export function overlapScore(picks) {
  if (!picks || picks.length < 2) return null
  let sum = 0
  let pairs = 0
  for (let i = 0; i < picks.length; i += 1) {
    for (let j = i + 1; j < picks.length; j += 1) {
      sum += similarity(picks[i], picks[j])
      pairs += 1
    }
  }
  return Math.round((sum / pairs) * 100)
}

/** Owned = a game not on the want list (the snapshot publishes only `wanted`, never the format). */
const isOwned = (item) => item.type === 'game' && !item.wanted

/**
 * Games from the shelf that fit the picks' combined taste.
 * Candidates are owned, rated, carry a weighted tag and are not picks. The
 * picks' profile is the union of their tags, each weighted by group weight
 * times the share of picks carrying it. Ties: rating desc, title, id.
 * @param {object[]} picks Snapshot items.
 * @param {object[]} items Snapshot items to choose from.
 * @param {{limit?: number}} [options] `limit` defaults to 3.
 * @returns {{item: object, similarity: number, sharedTags: {group: string, tag: string}[]}[]}
 */
export function matches(picks, items, { limit = 3 } = {}) {
  if (!picks?.length) return []
  const pickIds = new Set(picks.map((p) => p.id))
  const counts = new Map()
  for (const p of picks) for (const k of vector(p).keys()) counts.set(k, (counts.get(k) ?? 0) + 1)
  const profile = new Map()
  for (const [k, c] of counts) profile.set(k, TAG_WEIGHTS[k.split('/')[0]] * (c / picks.length))

  const scored = []
  for (const item of items ?? []) {
    if (pickIds.has(item.id) || !isOwned(item) || item.rating == null) continue
    const v = vector(item)
    if (v.size === 0) continue
    const sharedTags = (item.tags ?? [])
      .filter((t) => counts.has(key(t)))
      .map((t) => ({ group: t.group, tag: t.tag }))
      .sort(
        (x, y) =>
          TAG_WEIGHTS[y.group] - TAG_WEIGHTS[x.group] ||
          counts.get(key(y)) - counts.get(key(x)) ||
          (x.tag < y.tag ? -1 : x.tag > y.tag ? 1 : 0),
      )
    scored.push({ item, similarity: jaccard(v, profile), sharedTags })
  }
  scored.sort(
    (a, b) =>
      b.similarity - a.similarity ||
      b.item.rating - a.item.rating ||
      a.item.title.localeCompare(b.item.title) ||
      (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0),
  )
  return scored.slice(0, limit)
}
