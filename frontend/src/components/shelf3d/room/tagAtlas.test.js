import { describe, expect, it } from 'vitest'
import {
  STATUS_SHAPES,
  buildStickerAtlas,
  buildTagAtlas,
  cardLines,
  drawStatusMark,
  numberText,
  spokenLine,
  statusShape,
  tagFields,
  tagTileSize,
} from './tagAtlas.js'

/** A game with every feature of a card set. */
const FULL = {
  id: 'g45',
  title: 'The Legend of Zelda: Breath of the Wild',
  status: 'finished',
  rating: 10,
  times_completed: 3,
  physical_format: 'game_key_card',
  favorite: true,
  release_date: '2999-03-04',
  year: 2017,
  creator: 'Nintendo EPD Production Group No. 3',
  platform: 'Nintendo Switch 2',
}

describe('tagFields: every field of the cards view has a place on the wall', () => {
  it('a game with every feature set has every field present', () => {
    const f = tagFields(FULL, 45)
    expect(f).toMatchObject({
      number: 45,
      numberText: 'No. 045',
      title: 'The Legend of Zelda: Breath of the Wild',
      status: 'finished',
      statusWord: 'Finished',
      shape: 'solid',
      rating: 10,
      format: 'Key',
      formatWords: 'Game-Key Card',
      favourite: true,
      upcoming: expect.stringMatching(/^Coming /),
      year: 2017,
      creator: 'Nintendo EPD Production Group No. 3',
      meta: '2017 · Nintendo EPD Production Group No. 3',
    })
    // Upcoming holds the replay corner, as on the cards.
    expect(f.replays).toBeNull()
    expect(tagFields({ ...FULL, release_date: '2001-01-01' }, 45).replays).toBe(
      3,
    )
  })

  it('the hover card says the number, status word, title, year and creator, rating', () => {
    const lines = cardLines(tagFields({ ...FULL, release_date: null }, 45))
    expect(lines).toMatchObject({
      number: 'No. 045',
      status: 'Finished',
      title: 'The Legend of Zelda: Breath of the Wild',
      meta: '2017 · Nintendo EPD Production Group No. 3',
      rating: 'Rated 10 / 10',
      format: 'Game-Key Card',
      replays: 'Finished 3 times',
      favourite: true,
      prompt: 'Click to open',
    })
  })

  it('leaves out what a game does not have', () => {
    const f = tagFields({
      id: 'a',
      title: 'Plain',
      status: 'backlog',
      platform: 'PC',
    })
    expect(f).toMatchObject({
      number: null,
      numberText: null,
      rating: null,
      replays: null,
      format: null,
      formatWords: null,
      favourite: false,
      upcoming: null,
      meta: '',
    })
    const lines = cardLines(f)
    expect(lines.rating).toBeNull()
    expect(lines.format).toBeNull()
    expect(lines.replays).toBeNull()
  })

  it('reads Code in a box as Code, and an unrecorded Switch 2 copy as the cards view question mark', () => {
    expect(tagFields({ ...FULL, physical_format: 'code_in_box' }).format).toBe(
      'Code',
    )
    const unrecorded = tagFields({ ...FULL, physical_format: null })
    expect(unrecorded.format).toBe('?')
    expect(unrecorded.formatWords).toBe('Format not recorded')
  })

  it('one spoken line holds the number, title, status, rating, favourite, replays and format', () => {
    const line = spokenLine(tagFields({ ...FULL, release_date: null }, 45))
    for (const part of [
      'No. 045',
      'The Legend of Zelda',
      'Finished',
      'rated 10 out of 10',
      'favourite',
      'finished 3 times',
      'Game-Key Card',
    ]) {
      expect(line).toContain(part)
    }
  })
})

describe('the five status marks differ by shape, not colour alone', () => {
  const statuses = ['active', 'finished', 'backlog', 'paused', 'abandoned']

  it('gives each of the five statuses its own shape', () => {
    const shapes = statuses.map(statusShape)
    expect(new Set(shapes).size).toBe(5)
    expect(shapes).toEqual(['filled', 'solid', 'outline', 'half', 'struck'])
    expect(Object.keys(STATUS_SHAPES).sort()).toEqual([...statuses].sort())
    expect(statusShape('nonsense')).toBe('outline')
  })

  it('draws a different set of strokes for each shape', () => {
    const calls = (shape) => {
      const log = []
      const ctx = new Proxy(
        {},
        {
          get: (_, name) =>
            name === 'save' || name === 'restore'
              ? () => {}
              : (...args) =>
                  log.push([
                    String(name),
                    ...args.map((a) =>
                      typeof a === 'number' ? Math.round(a) : a,
                    ),
                  ]),
          set: () => true,
        },
      )
      drawStatusMark(ctx, shape, 0, 0, 26)
      return JSON.stringify(log)
    }
    const drawn = ['filled', 'solid', 'outline', 'half', 'struck'].map(calls)
    expect(new Set(drawn).size).toBe(5)
  })
})

describe('numbers and tiles', () => {
  it('pads the catalogue number to three digits', () => {
    expect(numberText(7)).toBe('No. 007')
    expect(numberText(null)).toBeNull()
  })

  it('sizes a tile to its cover', () => {
    expect(tagTileSize(1.85).width).toBeGreaterThan(tagTileSize(1.05).width)
    expect(tagTileSize(1.05).height).toBe(tagTileSize(1.85).height)
  })

  it('packs a page of 33 tiles into the atlas, none outside it', () => {
    const tiles = Array.from({ length: 33 }, (_, i) => ({
      fields: tagFields({ ...FULL, id: `g${i}` }, i + 1),
      w: i % 5 === 0 ? 1.85 : 1.05,
    }))
    const { packed, uvs } = buildTagAtlas(tiles, {
      wide: tiles.map((t) => t.w > 1.5),
    })
    expect(packed.rects).toHaveLength(33)
    expect(uvs).toHaveLength(33 * 4)
    for (const r of packed.rects) {
      expect(r.x + r.width).toBeLessThanOrEqual(packed.width)
      expect(r.y + r.height).toBeLessThanOrEqual(packed.height)
    }
    expect(packed.height).toBeLessThanOrEqual(1024)
  })

  it('draws the stickers into one small atlas: a heart and a ribbon', () => {
    const { packed } = buildStickerAtlas()
    expect(packed.rects).toHaveLength(2)
  })
})
