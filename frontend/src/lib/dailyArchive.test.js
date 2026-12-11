import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ARCHIVE_KEY,
  archiveRecord,
  emptyArchive,
  readArchive,
  recordArchiveGuess,
  recordArchiveOutcome,
  writeArchive,
} from './dailyArchive.js'
import {
  STORAGE_KEY,
  emptyState,
  readDaily,
  recordGuess,
  recordOutcome,
  writeDaily,
} from './dailyStorage.js'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

function play(archive, day, ids, won, answerId) {
  const guessed = ids.reduce((s, id) => recordArchiveGuess(s, day, id), archive)
  return recordArchiveOutcome(guessed, day, won, answerId)
}

describe('archive records', () => {
  it('starts empty and keys days by ISO date', () => {
    expect(emptyArchive()).toEqual({ days: {} })
    expect(archiveRecord(emptyArchive(), '2026-11-12')).toEqual({
      guesses: [],
      won: null,
      answer_id: null,
    })
  })

  it('keeps the guesses, the outcome and the answer id as shown', () => {
    const state = play(emptyArchive(), '2026-11-12', ['a', 'b'], true, 'b')
    expect(archiveRecord(state, '2026-11-12')).toEqual({
      guesses: ['a', 'b'],
      won: true,
      answer_id: 'b',
    })
  })

  it('records an outcome once', () => {
    const state = play(emptyArchive(), '2026-11-12', ['a'], false, 'z')
    expect(recordArchiveOutcome(state, '2026-11-12', true, 'a')).toBe(state)
  })

  it('does not mutate the state it is given', () => {
    const before = emptyArchive()
    recordArchiveGuess(before, '2026-11-12', 'a')
    expect(before).toEqual({ days: {} })
  })
})

describe('readArchive and writeArchive', () => {
  it('round-trips through localStorage under its own key', () => {
    const state = play(emptyArchive(), '2026-11-12', ['a'], true, 'a')
    writeArchive(state)
    expect(ARCHIVE_KEY).toBe('daily:archive:v1')
    expect(readArchive()).toEqual(state)
  })

  it('falls back to empty on missing, corrupt or foreign data', () => {
    expect(readArchive()).toEqual(emptyArchive())
    localStorage.setItem(ARCHIVE_KEY, '{nope')
    expect(readArchive()).toEqual(emptyArchive())
    localStorage.setItem(ARCHIVE_KEY, '[1]')
    expect(readArchive()).toEqual(emptyArchive())
    localStorage.setItem(ARCHIVE_KEY, JSON.stringify({ days: null }))
    expect(readArchive()).toEqual(emptyArchive())
  })

  it('survives a throwing localStorage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readArchive()).toEqual(emptyArchive())
    expect(() => writeArchive(emptyArchive())).not.toThrow()
  })
})

describe('daily:v1 stays untouched', () => {
  it.each([true, false])(
    'a full practice game (won: %s) leaves the streak store byte-identical',
    (won) => {
      let today = recordOutcome(recordGuess(emptyState(), 40, 'x'), 40, true)
      today = { ...today }
      writeDaily(today)
      const before = localStorage.getItem(STORAGE_KEY)

      let archive = readArchive()
      const ids = won ? ['a', 'b'] : ['a', 'b', 'c', 'd', 'e', 'f']
      archive = play(archive, '2026-11-12', ids, won, won ? 'b' : 'z')
      writeArchive(archive)

      expect(localStorage.getItem(STORAGE_KEY)).toBe(before)
      expect(readDaily().streak).toBe(1)
      expect(readArchive()).toEqual(archive)
    },
  )
})
