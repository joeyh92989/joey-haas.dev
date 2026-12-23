// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import {
  CLOSET_SANDBOX as words,
  CLOSET_SANDBOX_PATH,
} from './closetSandbox.js'

const url = new URL('./closetSandbox.js', import.meta.url)

describe('closet sandbox words', () => {
  it('has the route', () => {
    expect(CLOSET_SANDBOX_PATH).toBe('/shelf/closet')
  })

  it('imports nothing and loads in plain Node', () => {
    expect(readFileSync(url, 'utf8')).not.toMatch(/^\s*import\b|\bimport\(/m)
    const out = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(url.href)}); console.log('ok')`,
      ],
      { encoding: 'utf8', timeout: 20000 },
    )
    expect(out.trim()).toBe('ok')
  })

  it('fills in the values passed to it', () => {
    expect(words.lede(19)).toContain('invented wardrobe of 19 pieces')
    expect(words.controls.colder('Morning', 5)).toBe('Morning 5 degrees colder')
    expect(words.slotSummary({ target: 3, max: 5, passed: 4, out: 2 })).toBe(
      'asks warmth 3 of 5 · 4 passed · 2 ruled out',
    )
    expect(
      words.dock.summary({
        low: 40,
        high: 60,
        occasion: 'office',
        bike: true,
      }),
    ).toBe('40° to 60° · Office · by bike')
    expect(
      words.dock.summary({ low: 40, high: 60, occasion: 'wfh', bike: false }),
    ).toBe('40° to 60° · WFH')
    expect(
      words.announcement({
        clampNote: words.clamp.afternoonRaised(65),
        day: { low: 65, high: 65, occasion: 'office', bike: false },
        sentence: 'Mild.',
        names: ['Plain tee', 'Straight jeans'],
      }),
    ).toBe(
      'Afternoon raised to 65° so it isn’t colder than the morning. 65° to 65° · Office. Mild. Picked: Plain tee, Straight jeans.',
    )
    expect(
      words.announcement({
        day: { low: 45, high: 60, occasion: 'wfh', bike: true },
        sentence: 'Mild.',
        names: ['Plain tee'],
      }),
    ).toBe('45° to 60° · WFH · by bike. Mild. Picked: Plain tee.')
  })

  it('writes steps, scores and temperatures below zero', () => {
    expect(words.fit.warmthOff(1)).toBe('1 step too warm')
    expect(words.fit.warmthOff(-2)).toBe('2 steps too light')
    expect(words.fit.formalityOff(2)).toBe('2 steps too dressy')
    expect(words.fit.formalityOff(-1)).toBe('1 step too casual')
    expect(words.fit.score(2)).toBe('score +2')
    expect(words.fit.score(-3)).toBe('score −3')
    expect(words.fit.score(0)).toBe('score 0')
    expect(words.matched.rideIn({ t: -5, low: 0, chill: 5 })).toBe(
      'the ride in, −5° (0° less 5° of wind)',
    )
  })

  it('has no words for a bike let-in, which no step can cause', () => {
    expect(words.letIn.bike).toBeUndefined()
  })
})
