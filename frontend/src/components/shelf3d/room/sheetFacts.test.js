import { describe, expect, it } from 'vitest'
import { copyLine, sheetFacts, verdictWords } from './sheetFacts.js'

const base = { type: 'game', status: 'finished', platform: 'Nintendo 64' }

describe('copyLine', () => {
  it('names a cartridge console, and a Switch game card', () => {
    expect(copyLine({ platform: 'Nintendo 64' })).toBe('Nintendo 64, cartridge')
    expect(
      copyLine({ platform: 'Nintendo Switch', physical_format: 'game_card' }),
    ).toBe('Nintendo Switch, game card')
  })
  it('gives the platform alone when the format is not one of the two', () => {
    expect(
      copyLine({ platform: 'PlayStation 5', physical_format: 'disc' }),
    ).toBe('PlayStation 5')
  })
  it('says Not recorded with nothing known', () => {
    expect(copyLine({})).toBe('Not recorded')
  })
})

describe('sheetFacts', () => {
  it('My copy, Play style, then Finished with the times', () => {
    const facts = sheetFacts({
      ...base,
      finished_at: '2026-06-12',
      times_completed: 3,
      tags: [
        { group: 'play_style', tag: 'platformer' },
        { group: 'setting', tag: 'fantasy' },
      ],
    })
    expect(facts).toEqual([
      ['My copy', 'Nintendo 64, cartridge'],
      ['Play style', 'Platformer'],
      ['Finished', 'Jun 12, 2026, 3 times'],
    ])
  })
  it('leaves out Play style when none is set, and "times" for one run', () => {
    expect(
      sheetFacts({ ...base, finished_at: '2026-06-12', times_completed: 1 }),
    ).toEqual([
      ['My copy', 'Nintendo 64, cartridge'],
      ['Finished', 'Jun 12, 2026'],
    ])
  })
  it('an active game shows Playing since', () => {
    expect(
      sheetFacts({ ...base, status: 'active', playing_since: '2026-11-02' }),
    ).toEqual([
      ['My copy', 'Nintendo 64, cartridge'],
      ['Playing since', 'Nov 2, 2026'],
    ])
  })
  it('anything else with a last-played day shows Last played', () => {
    expect(
      sheetFacts({ ...base, status: 'paused', last_played_on: '2026-10-01' }),
    ).toEqual([
      ['My copy', 'Nintendo 64, cartridge'],
      ['Last played', 'Oct 1, 2026'],
    ])
    expect(sheetFacts({ ...base, status: 'backlog' })).toHaveLength(1)
  })
  it('is never more than three rows', () => {
    const facts = sheetFacts({
      ...base,
      finished_at: '2026-06-12',
      playing_since: '2026-01-01',
      last_played_on: '2026-02-01',
      tags: [{ group: 'play_style', tag: 'rpg' }],
    })
    expect(facts).toHaveLength(3)
  })
})

describe('verdictWords', () => {
  it('is null with a rating, else says why there is none', () => {
    expect(verdictWords({ rating: 9, status: 'finished' })).toBeNull()
    expect(verdictWords({ rating: null, status: 'backlog' })).toBe(
      'Not played yet',
    )
    expect(verdictWords({ rating: null, status: 'finished' })).toBe(
      'Not rated yet',
    )
  })
})
