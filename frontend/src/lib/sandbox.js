// @ts-check
/**
 * What the closet sandbox page draws, read out of the answers file
 * (content/closet-sandbox.json, passed in by the caller). The rules ran when
 * the file was written: nothing here decides which slot a day needs or which
 * piece passes, and every rule number is the file's.
 */

/**
 * @typedef {{ low: number, high: number, occasion: string, bike: boolean }} Day
 * @typedef {{ id: string, name: string, category: string, subtype: string,
 *   color_name: string, primary_hex: string, warmth: number,
 *   formality: number, graphic: boolean | null }} Piece
 * @typedef {{ target: number, formality: number[], formality_target: number,
 *   loosened: string[], ranked: number[][], out: number[][],
 *   still_out: number[][], let_in: number[][] }} Block
 * @typedef {{ rules: string[], pieces: Piece[],
 *   constants: { bike_chill: number, under_coat: number,
 *     layer_below: any[][], swing_layer: number, coldest_warmth: number,
 *     graphic_occasion: string, occasion_formality: Record<string, number[]> },
 *   inputs: { temps: number[], occasions: string[] },
 *   grid: (number | null)[][][][],
 *   days: ({ sentence: string, read_from: Record<string, number> } | null)[][][],
 *   answers: { outfits: number[][], slots: Record<string, number> }[],
 *   blocks: Block[] }} Sandbox
 * @typedef {{ piece: Piece, status: 'picked' | 'ranked' | 'out' | 'unneeded',
 *   rank: number | null, of: number | null, score: number | null,
 *   warmthOff: number | null, formalityOff: number | null,
 *   letIn: string[], rule: string | null, stillOut: string | null,
 *   direction: 'casual' | 'dressy' | null, graphicPenalty: boolean }} Row
 * @typedef {{ kind: 'morning' | 'ride_in' | 'afternoon' | 'midday',
 *   underCoat: boolean, temp: number, low: number, chill: number,
 *   under: number }} ReadFrom
 * @typedef {{ strict: number[], used: number[], target: number,
 *   wide: boolean }} Range
 * @typedef {{ slot: string, needed: boolean, target: number | null,
 *   max: number, readFrom: ReadFrom | null, range: Range | null,
 *   loosened: string[], rows: Row[], passed: number, out: number }} Slot
 * @typedef {{ kind: 'coat_and_mid' | 'coat' | 'mid' | 'swing' | 'none',
 *   below: number, swing: number, bike: boolean }} Layers
 * @typedef {'afternoon_raised' | 'morning_lowered' | null} Clamp
 */

/** @type {Readonly<Day>} */
export const START_DAY = Object.freeze({
  low: 40,
  high: 60,
  occasion: 'office',
  bike: false,
})

/** The order the page lists the slots in, needed or not. */
export const SLOT_KEYS = ['outer', 'mid', 'top', 'bottom', 'shoes']

/**
 * Whether a temperature has a step left that way.
 * @param {Sandbox} data
 * @param {Day} day
 * @param {'low' | 'high'} which
 * @param {-1 | 1} by
 */
export function canStep(data, day, which, by) {
  const { temps } = data.inputs
  return temps[temps.indexOf(day[which]) + by] !== undefined
}

/**
 * One step colder or warmer. The afternoon is never below the morning: moving
 * one past the other takes the other along, and `clamp` says which moved.
 * @param {Sandbox} data
 * @param {Day} day
 * @param {'low' | 'high'} which
 * @param {-1 | 1} by
 * @returns {{ day: Day, clamp: Clamp }}
 */
export function stepTemp(data, day, which, by) {
  if (!canStep(data, day, which, by)) return { day, clamp: null }
  const { temps } = data.inputs
  const value = temps[temps.indexOf(day[which]) + by]
  const next = { ...day, [which]: value }
  if (next.low <= next.high) return { day: next, clamp: null }
  return which === 'low'
    ? { day: { ...next, high: value }, clamp: 'afternoon_raised' }
    : { day: { ...next, low: value }, clamp: 'morning_lowered' }
}

/**
 * Everything the page draws for one day.
 * @param {Sandbox} data
 * @param {Day} day
 */
export function viewDay(data, day) {
  const low = data.inputs.temps.indexOf(day.low)
  const high = data.inputs.temps.indexOf(day.high)
  const bike = day.bike ? 1 : 0
  const occasion = data.inputs.occasions.indexOf(day.occasion)
  const answer = data.answers[data.grid[occasion][bike][low][high]]
  const weather = data.days[bike][low][high]
  const lead = new Set(answer.outfits[0])
  return {
    sentence: weather.sentence,
    outfits: answer.outfits.map((ids) => ids.map((i) => data.pieces[i])),
    slots: SLOT_KEYS.map((slot) =>
      slot in answer.slots
        ? neededSlot(data, day, slot, answer, weather.read_from, lead)
        : unneededSlot(data, slot),
    ),
    layers: layerReason(data, day, answer.slots, weather.read_from.shoes),
  }
}

/**
 * @param {Sandbox} data
 * @param {string} slot
 * @returns {Slot}
 */
function unneededSlot(data, slot) {
  return {
    slot,
    needed: false,
    target: null,
    max: data.constants.coldest_warmth,
    readFrom: null,
    range: null,
    loosened: [],
    rows: data.pieces
      .filter((piece) => piece.category === slot)
      .map((piece) => row(piece, 'unneeded')),
    passed: 0,
    out: 0,
  }
}

/**
 * @param {Piece} piece
 * @param {Row['status']} status
 * @param {Partial<Row>} [more]
 * @returns {Row}
 */
function row(piece, status, more) {
  return {
    piece,
    status,
    rank: null,
    of: null,
    score: null,
    warmthOff: null,
    formalityOff: null,
    letIn: [],
    rule: null,
    stillOut: null,
    direction: null,
    graphicPenalty: false,
    ...more,
  }
}

/**
 * @param {Sandbox} data
 * @param {Day} day
 * @param {string} slot
 * @param {Sandbox['answers'][number]} answer
 * @param {Record<string, number>} readFrom
 * @param {Set<number>} lead
 * @returns {Slot}
 */
function neededSlot(data, day, slot, answer, readFrom, lead) {
  const block = data.blocks[answer.slots[slot]]
  const strict = data.constants.occasion_formality[day.occasion].slice(0, 2)
  const used = block.formality
  const wide = used[0] !== strict[0] || used[1] !== strict[1]
  /** @param {number} i @param {number[][]} pairs */
  const rulesFor = (i, pairs) =>
    pairs.filter(([p]) => p === i).map(([, rule]) => data.rules[rule])

  const ranked = block.ranked.map(([i, score], n) => {
    const piece = data.pieces[i]
    return row(piece, lead.has(i) ? 'picked' : 'ranked', {
      rank: n + 1,
      of: block.ranked.length,
      score,
      warmthOff: piece.warmth - block.target,
      formalityOff: piece.formality - block.formality_target,
      letIn: rulesFor(i, block.let_in),
      graphicPenalty:
        piece.graphic === true &&
        piece.category === 'top' &&
        day.occasion === data.constants.graphic_occasion,
    })
  })
  const out = block.out.map(([i, rule]) => {
    const piece = data.pieces[i]
    const key = data.rules[rule]
    return row(piece, 'out', {
      rule: key,
      stillOut: rulesFor(i, block.still_out)[0] ?? null,
      direction:
        key !== 'formality'
          ? null
          : piece.formality < used[0]
            ? 'casual'
            : 'dressy',
    })
  })

  // A widened range is read from the range itself: the formality step can
  // widen it, add no piece and so go unrecorded while a later step adds one.
  const loosened = block.loosened.filter((step) => step !== 'formality')
  if (wide) loosened.unshift('formality')

  return {
    slot,
    needed: true,
    target: block.target,
    max: data.constants.coldest_warmth,
    readFrom: source(data, day, slot, answer.slots, readFrom),
    range: { strict, used, target: block.formality_target, wide },
    loosened,
    rows: [...ranked, ...out],
    passed: ranked.length,
    out: out.length,
  }
}

/**
 * The temperature a slot's warmth was read from. The morning is what the
 * shoes are read from; a mid layer under a coat counts it warmer.
 * @param {Sandbox} data
 * @param {Day} day
 * @param {string} slot
 * @param {Record<string, number>} needed
 * @param {Record<string, number>} readFrom
 * @returns {ReadFrom}
 */
function source(data, day, slot, needed, readFrom) {
  const afternoonOrMidday = slot === 'top' || slot === 'bottom'
  return {
    kind:
      slot === 'top'
        ? 'afternoon'
        : slot === 'bottom'
          ? 'midday'
          : day.bike
            ? 'ride_in'
            : 'morning',
    underCoat: slot === 'mid' && 'outer' in needed,
    temp: afternoonOrMidday ? readFrom[slot] : readFrom.shoes,
    low: day.low,
    chill: data.constants.bike_chill,
    under: data.constants.under_coat,
  }
}

/**
 * Why the day has the layers it has. On a bike `morning` is the ride in.
 * `below` is the line the morning is under
 * ('coat_and_mid', 'coat', 'mid') or has reached ('swing', 'none').
 * @param {Sandbox} data
 * @param {Day} day
 * @param {Record<string, number>} needed
 * @param {number} morning
 * @returns {Layers}
 */
function layerReason(data, day, needed, morning) {
  const { layer_below, swing_layer: swing } = data.constants
  const { bike } = day
  /** @param {string} layers @returns {number} */
  const line = (layers) =>
    layer_below.find(([, slots]) => slots.join() === layers)[0]
  const coat = 'outer' in needed
  const mid = 'mid' in needed
  if (coat && mid)
    return { kind: 'coat_and_mid', below: line('outer,mid'), swing, bike }
  if (coat) return { kind: 'coat', below: line('outer'), swing, bike }
  const below = line('mid')
  if (!mid) return { kind: 'none', below, swing, bike }
  return { kind: morning < below ? 'mid' : 'swing', below, swing, bike }
}

/** @param {string} hex */
const channels = (hex) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/** @param {string} hex */
function luminance(hex) {
  const [r, g, b] = channels(hex)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** @param {string} hex @param {string} other @param {number} amount */
function mix(hex, other, amount) {
  const to = channels(other)
  return `#${channels(hex)
    .map((v, i) => Math.round(v * (1 - amount) + to[i] * amount))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`
}

/**
 * A garment drawing's outline and detail lines, from the piece's own colour.
 * The outline is what stands 3:1 off the light tile behind it.
 * @param {string} hex
 */
export function drawingColors(hex) {
  return luminance(hex) < 0.12
    ? { outline: mix(hex, '#000000', 0.35), detail: mix(hex, '#ffffff', 0.5) }
    : { outline: mix(hex, '#231f1a', 0.62), detail: mix(hex, '#231f1a', 0.5) }
}
