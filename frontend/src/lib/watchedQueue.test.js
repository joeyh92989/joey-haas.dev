import { describe, expect, it } from 'vitest'
import { queueRows } from './watchedQueue.js'

describe('queueRows', () => {
  it('keeps the five shown fields, in order', () => {
    const rows = queueRows([
      {
        title: 'Slow Horses',
        year: 2022,
        poster_url: 'https://img.example/sh.jpg',
        media_type: 'show',
        state: 'up_next',
      },
      {
        title: 'Paper Moon',
        year: 1973,
        poster_url: null,
        media_type: 'film',
        state: 'watched',
      },
    ])
    expect(rows.map((r) => r.title)).toEqual(['Slow Horses', 'Paper Moon'])
    expect(rows[0]).toMatchObject({
      year: 2022,
      poster: 'https://img.example/sh.jpg',
      kind: 'Show',
      state: 'up_next',
      stateLabel: 'Up next',
    })
    expect(rows[1]).toMatchObject({
      poster: null,
      kind: 'Film',
      stateLabel: 'Watched this week',
    })
  })

  it('carries nothing beyond those fields', () => {
    const [row] = queueRows([
      {
        title: 'Detectorists',
        year: 2014,
        poster_url: null,
        media_type: 'show',
        state: 'paused',
        services: ['Hidden'],
        reason: 'Hidden reason',
        tmdb_id: 4242,
      },
    ])
    expect(Object.keys(row).sort()).toEqual(
      ['key', 'kind', 'poster', 'state', 'stateLabel', 'title', 'year'].sort(),
    )
    expect(JSON.stringify(row)).not.toMatch(/Hidden|4242/)
  })

  it('skips an entry with no title and leaves out an unknown word', () => {
    const rows = queueRows([
      null,
      { year: 2000 },
      {
        title: 'Odd',
        media_type: 'game',
        state: 'skipped',
        poster_url: 'javascript:x',
      },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: null,
      state: null,
      stateLabel: null,
      poster: null,
      year: null,
    })
  })
})
