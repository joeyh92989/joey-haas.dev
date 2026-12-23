// @vitest-environment node
import { describe, expect, it } from 'vitest'
import data from '../content/closet-sandbox.json'
import { CLOSET_SANDBOX as words } from '../content/closetSandbox.js'
import { readCss } from '../testing/readCss.js'
import {
  SLOT_KEYS,
  START_DAY,
  canStep,
  drawingColors,
  stepTemp,
  viewDay,
} from './sandbox.js'

const day = (changes) => ({ ...START_DAY, ...changes })
const slotOf = (view, key) => view.slots.find((s) => s.slot === key)
const rowOf = (view, key, id) =>
  slotOf(view, key).rows.find((r) => r.piece.id === id)

function everyDay() {
  const { temps, occasions, bike } = data.inputs
  return occasions.flatMap((occasion) =>
    bike.flatMap((b) =>
      temps.flatMap((low) =>
        temps
          .filter((high) => high >= low)
          .map((high) => ({ low, high, occasion, bike: b })),
      ),
    ),
  )
}

describe('the starting day', () => {
  const view = viewDay(data, START_DAY)

  it('is 40 to 60, office, no bike', () => {
    expect(START_DAY).toEqual({
      low: 40,
      high: 60,
      occasion: 'office',
      bike: false,
    })
  })

  it('has a sentence, three outfits and the five slots in order', () => {
    expect(view.sentence).toBe(data.days[0][8][12].sentence)
    expect(view.outfits).toHaveLength(3)
    expect(view.outfits[0].map((p) => p.category)).toContain('top')
    expect(view.slots.map((s) => s.slot)).toEqual(SLOT_KEYS)
    expect(SLOT_KEYS).toEqual(['outer', 'mid', 'top', 'bottom', 'shoes'])
  })

  it('picks one top and rules the linen shirt out for the season', () => {
    const top = slotOf(view, 'top')
    expect(top.rows.filter((r) => r.status === 'picked')).toHaveLength(1)
    expect(top.rows[0]).toMatchObject({
      status: 'picked',
      rank: 1,
      of: top.passed,
    })
    expect(top.rows[1].status).toBe('ranked')
    expect(rowOf(view, 'top', 'linen')).toMatchObject({
      status: 'out',
      rule: 'season',
      stillOut: null,
      direction: null,
    })
    expect(top.out).toBe(2)
    expect(top.max).toBe(data.constants.coldest_warmth)
  })

  it('says what each slot was matched to', () => {
    expect(slotOf(view, 'top').readFrom).toMatchObject({
      kind: 'afternoon',
      temp: 60,
    })
    expect(slotOf(view, 'bottom').readFrom).toMatchObject({
      kind: 'midday',
      temp: 50,
    })
    expect(slotOf(view, 'shoes').readFrom).toMatchObject({
      kind: 'morning',
      temp: 40,
      underCoat: false,
    })
  })

  it('leaves out a layer the day does not ask for, and says why', () => {
    const mid = slotOf(view, 'mid')
    expect(mid.needed).toBe(false)
    expect(mid.target).toBeNull()
    expect(mid.readFrom).toBeNull()
    expect(mid.range).toBeNull()
    expect(mid.rows.map((r) => r.status)).toEqual([
      'unneeded',
      'unneeded',
      'unneeded',
    ])
    expect(view.layers).toEqual({
      kind: 'coat',
      below: 50,
      swing: 20,
      bike: false,
    })
  })

  it('counts the mid warmer under a coat', () => {
    const cold = viewDay(data, day({ low: 20 }))
    expect(slotOf(cold, 'mid').readFrom).toEqual({
      kind: 'morning',
      underCoat: true,
      temp: 20,
      low: 20,
      chill: 5,
      under: 10,
    })
  })

  it('takes the wind off a ride in', () => {
    const ride = viewDay(data, day({ bike: true }))
    expect(slotOf(ride, 'shoes').readFrom).toMatchObject({
      kind: 'ride_in',
      temp: 35,
      low: 40,
    })
  })
})

describe('why there is or is not a layer', () => {
  it.each([
    [{ low: 30, high: 30 }, 'coat_and_mid', 35],
    [{ low: 45, high: 45 }, 'coat', 50],
    [{ low: 55, high: 60 }, 'mid', 62],
    [{ low: 65, high: 85 }, 'swing', 62],
    [{ low: 65, high: 70 }, 'none', 62],
  ])('%o', (changes, kind, below) => {
    expect(viewDay(data, day(changes)).layers).toEqual({
      kind,
      below,
      swing: 20,
      bike: false,
    })
  })
})

describe('loosened rules', () => {
  it('names the widened range even when only the season step added', () => {
    const view = viewDay(data, day({ low: 0, high: 0, bike: true }))
    const bottom = slotOf(view, 'bottom')
    expect(bottom.range).toEqual({
      strict: [2, 4],
      used: [1, 5],
      target: 3,
      wide: true,
    })
    expect(bottom.loosened).toEqual(['formality', 'season'])
    expect(rowOf(view, 'bottom', 'shorts').letIn).toEqual(['season'])
    expect(rowOf(view, 'bottom', 'trousers')).toMatchObject({
      status: 'out',
      rule: 'bike',
    })
  })

  it('lists every rule a piece was let in past', () => {
    const view = viewDay(
      data,
      day({ low: 0, high: 0, bike: true, occasion: 'event' }),
    )
    expect(rowOf(view, 'bottom', 'shorts').letIn).toEqual([
      'season',
      'formality',
    ])
  })

  it('says a piece would stay out anyway', () => {
    const view = viewDay(
      data,
      day({ low: 0, high: 0, bike: true, occasion: 'wfh' }),
    )
    expect(rowOf(view, 'outer', 'overcoat')).toMatchObject({
      status: 'out',
      rule: 'formality',
      stillOut: 'bike',
      direction: 'dressy',
    })
  })

  it('flags a ranked graphic top on the occasion the file names', () => {
    const flagged = (doc) =>
      viewDay(doc, day({ occasion: 'weekend' }))
        .slots.flatMap((s) => s.rows)
        .filter((r) => r.graphicPenalty)
        .map((r) => r.piece.id)
    expect(flagged(data)).toEqual([])
    const constants = { ...data.constants, graphic_occasion: 'weekend' }
    expect(flagged({ ...data, constants })).toEqual(['graphic-tee'])
  })
})

describe('stepping a temperature', () => {
  it('moves one step', () => {
    expect(stepTemp(data, START_DAY, 'low', 1)).toEqual({
      day: day({ low: 45 }),
      clamp: null,
    })
  })

  it('raises the afternoon with the morning', () => {
    expect(stepTemp(data, day({ low: 60 }), 'low', 1)).toEqual({
      day: day({ low: 65, high: 65 }),
      clamp: 'afternoon_raised',
    })
  })

  it('lowers the morning with the afternoon', () => {
    expect(stepTemp(data, day({ high: 40 }), 'high', -1)).toEqual({
      day: day({ low: 35, high: 35 }),
      clamp: 'morning_lowered',
    })
  })

  it('stops at the ends', () => {
    const bottom = day({ low: 0, high: 100 })
    expect(canStep(data, bottom, 'low', -1)).toBe(false)
    expect(canStep(data, bottom, 'high', 1)).toBe(false)
    expect(canStep(data, bottom, 'low', 1)).toBe(true)
    expect(stepTemp(data, bottom, 'low', -1)).toEqual({
      day: bottom,
      clamp: null,
    })
  })
})

describe('every day the page can set', () => {
  it('draws, with words for every rule and step it shows', () => {
    const seen = { out: new Set(), letIn: new Set(), stillOut: new Set() }
    const steps = new Set()
    for (const d of everyDay()) {
      const view = viewDay(data, d)
      expect(view.outfits.length).toBeGreaterThan(0)
      expect(words.layers[layerKey[view.layers.kind]]).toBeTypeOf('function')
      for (const slot of view.slots) {
        expect(slot.rows.length).toBeGreaterThan(0)
        slot.loosened.forEach((s) => steps.add(s))
        for (const row of slot.rows) {
          if (row.rule) seen.out.add(`${row.rule} ${slot.slot}`)
          row.letIn.forEach((r) => seen.letIn.add(r))
          if (row.stillOut) seen.stillOut.add(row.stillOut)
        }
      }
    }
    expect([...steps].sort()).toEqual(['formality', 'season'])
    for (const entry of seen.out) {
      const [rule] = entry.split(' ')
      expect(words.out[rule]).toBeTypeOf('function')
      expect(words.mark.ruledOut(rule)).not.toContain('undefined')
    }
    for (const rule of seen.letIn) expect(words.letIn[rule]).toBeTruthy()
    for (const rule of seen.stillOut) expect(words.anyway[rule]).toBeTruthy()
    for (const occasion of data.inputs.occasions) {
      expect(words.occasions[occasion]).toBeTruthy()
      expect(words.out.phrase[occasion]).toBeTruthy()
    }
  })
})

const layerKey = {
  coat_and_mid: 'coatAndMid',
  coat: 'coat',
  mid: 'mid',
  swing: 'swing',
  none: 'none',
}

/** A token's value in one theme, following one `var()` hop. */
function token(theme, name) {
  const css = readCss(['styles/tokens.css'])
  const block = (selector) =>
    css.match(
      new RegExp(`^${selector.replace(/[[\]]/g, '\\$&')} \\{([^}]*)\\}`, 'm'),
    )[1]
  const read = (body, n) =>
    body.match(new RegExp(`^\\s*${n}:\\s*([^;]+);`, 'm'))?.[1]
  const value =
    (theme === 'light' && read(block("[data-theme='light']"), name)) ||
    read(block(':root'), name)
  const alias = value.match(/^var\((--[\w-]+)\)$/)
  return alias ? token(theme, alias[1]) : value
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('drawing colours', () => {
  it('lightens the detail of a dark piece and darkens a light one', () => {
    const navy = drawingColors('#26344f')
    expect(luminance(navy.outline)).toBeLessThan(luminance('#26344f'))
    expect(luminance(navy.detail)).toBeGreaterThan(luminance('#26344f'))
    const white = drawingColors('#eeece6')
    expect(luminance(white.outline)).toBeLessThan(luminance(white.detail))
  })

  it.each(['dark', 'light'])(
    'outlines every piece at 3:1 on the tile, %s theme',
    (theme) => {
      const tile = token(theme, '--cutout-chip')
      expect(tile).toMatch(/^#[0-9a-f]{6}$/i)
      for (const piece of data.pieces) {
        const { outline } = drawingColors(piece.primary_hex)
        expect(contrast(outline, tile), piece.id).toBeGreaterThanOrEqual(3)
      }
    },
  )
})

describe('the layer sentence', () => {
  const key = {
    coat_and_mid: 'coatAndMid',
    coat: 'coat',
    mid: 'mid',
    swing: 'swing',
    none: 'none',
  }
  const say = (changes) => {
    const { layers } = viewDay(data, day(changes))
    return words.layers[key[layers.kind]](layers)
  }

  it('speaks of the ride in on a bike day', () => {
    expect(say({ low: 50, bike: true })).toBe(
      'The ride in is under 50°, so the day gets a coat.',
    )
    expect(say({ low: 65, high: 65, bike: true })).toBe(
      'The ride in is under 62°, so the day gets a mid layer and no coat.',
    )
  })

  it('names a temperature that is what it says, on every day', () => {
    const wrong = everyDay().filter((changes) => {
      const found = say(changes).match(
        /^The (morning|ride in) is (under (\d+)°|(\d+)° or warmer)/,
      )
      const chill = changes.bike ? data.constants.bike_chill : 0
      const temp = changes.low - chill
      return !(
        found &&
        found[1] === (changes.bike ? 'ride in' : 'morning') &&
        (found[3] ? temp < Number(found[3]) : temp >= Number(found[4]))
      )
    })
    expect(wrong.slice(0, 3)).toEqual([])
  })
})
