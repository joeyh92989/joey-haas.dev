// Taste Match scoring (#860, D2 in docs/planning/2026-12-10-shelf-playful-design.md).
// Pure functions over snapshot items; no imports, so prerender can load it.

/**
 * Integer weights used for all arithmetic, so sums are exact whatever the
 * order of tags or picks. Jaccard is scale-invariant, so scores are the same
 * as with the public 1.0 / 0.7 / 0.5.
 */
const INT_WEIGHTS = { play_style: 10, setting: 7, tone: 5 }

/** Weight of a tag by its group (1.0, 0.7, 0.5). A group missing here counts for nothing. */
export const TAG_WEIGHTS = Object.freeze(
  Object.fromEntries(Object.entries(INT_WEIGHTS).map(([g, w]) => [g, w / 10])),
)

const key = (t) => `${t.group}/${t.tag}`

/** Integer-weighted tag vector of one game: Map of 'group/tag' to weight (a repeated tag counts once). */
function vector(item) {
  const v = new Map()
  for (const t of item?.tags ?? []) {
    const w = INT_WEIGHTS[t.group]
    if (w) v.set(key(t), w)
  }
  return v
}

/** Weighted Jaccard of two integer vectors as an exact fraction {num, den} (sum of min, sum of max). */
function fraction(a, b, scaleB = 1) {
  let num = 0
  let den = 0
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(k) ?? 0
    const y = (b.get(k) ?? 0) * scaleB
    num += Math.min(x, y)
    den += Math.max(x, y)
  }
  return { num, den }
}

/**
 * Weighted Jaccard similarity of two games' curated tags.
 * @param {{tags?: {group: string, tag: string}[]}} a
 * @param {{tags?: {group: string, tag: string}[]}} b
 * @returns {number} 0 to 1; 0 when neither has a weighted tag.
 */
export function similarity(a, b) {
  const { num, den } = fraction(vector(a), vector(b))
  return den === 0 ? 0 : num / den
}

/**
 * Overlap of a visitor's picks: mean pairwise similarity as a whole percent.
 * @param {object[]} picks Snapshot items.
 * @returns {number|null} 0 to 100, or null with fewer than two picks.
 */
export function overlapScore(picks) {
  if (!picks || picks.length < 2) return null
  const vs = picks.map(vector)
  const fr = []
  for (let i = 0; i < vs.length; i += 1) {
    for (let j = i + 1; j < vs.length; j += 1) fr.push(fraction(vs[i], vs[j]))
  }
  // Exact rational mean over a common denominator, rounded half up.
  const live = fr.map((f) => (f.den === 0 ? { num: 0, den: 1 } : f))
  const common = live.reduce((acc, f) => acc * BigInt(f.den), 1n)
  const total = live.reduce(
    (acc, f) => acc + BigInt(f.num) * (common / BigInt(f.den)),
    0n,
  )
  const denom = common * BigInt(fr.length)
  return Number((200n * total + denom) / (2n * denom))
}

/** Owned = a game not on the want list (the snapshot publishes only `wanted`, never the format). */
const isOwned = (item) => item.type === 'game' && !item.wanted

/**
 * Games from the shelf that fit the picks' combined taste.
 * Candidates are owned, rated, carry a weighted tag, are not picks and share
 * at least one weighted tag with them (similarity above 0). The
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
  const n = picks.length
  const counts = new Map()
  for (const p of picks)
    for (const k of vector(p).keys()) counts.set(k, (counts.get(k) ?? 0) + 1)
  // Profile weight = w x count; candidates are scaled by n to match (exact integers).
  const profile = new Map()
  for (const [k, c] of counts) profile.set(k, INT_WEIGHTS[k.split('/')[0]] * c)

  const scored = []
  for (const item of items ?? []) {
    if (pickIds.has(item.id) || !isOwned(item) || item.rating == null) continue
    const v = vector(item)
    if (v.size === 0) continue
    const { num, den } = fraction(profile, v, n)
    if (num === 0) continue
    const sharedTags = [...v.keys()]
      .filter((k) => counts.has(k))
      .map((k) => {
        const i = k.indexOf('/')
        return { group: k.slice(0, i), tag: k.slice(i + 1) }
      })
      .sort(
        (x, y) =>
          INT_WEIGHTS[y.group] - INT_WEIGHTS[x.group] ||
          counts.get(key(y)) - counts.get(key(x)) ||
          (x.tag < y.tag ? -1 : x.tag > y.tag ? 1 : 0),
      )
    scored.push({ item, similarity: num / den, sharedTags, num, den })
  }
  scored.sort(
    (a, b) =>
      b.num * a.den - a.num * b.den ||
      b.item.rating - a.item.rating ||
      a.item.title.localeCompare(b.item.title, 'en') ||
      (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0),
  )
  return scored
    .slice(0, limit)
    .map(({ item, similarity, sharedTags }) => ({
      item,
      similarity,
      sharedTags,
    }))
}
