// A drawing's outline keeps 3:1 against the tile in every state (#1299). The
// colour itself is pinned in lib/sandbox.test.js; this pins that no state
// fades it or washes it out. jsdom applies no utilities, so the classes are
// read as text.
import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import data from '../../content/closet-sandbox.json'
import { START_DAY, drawingColors, viewDay } from '../../lib/sandbox.js'
import { readCss } from '../../testing/readCss.js'
import Wardrobe from './Wardrobe.jsx'
import * as classes from './sandboxClasses.js'

const TILE_CLASSES = [
  classes.SANDBOX_TILE,
  classes.SANDBOX_TILE_RING,
  classes.SANDBOX_FIT_TILE,
  classes.SANDBOX_MINI_TILE,
  classes.SANDBOX_PIECE_TILE,
  classes.SANDBOX_IDLE_TILE,
  classes.SANDBOX_STRUCK,
  ...Object.values(classes.SANDBOX_PIECE_STATUS),
]
  .join(' ')
  .split(/\s+/)

const css = readCss(['styles/tokens.css'])
const block = (selector) =>
  css.match(new RegExp(`^${selector} \\{([^}]*)\\}`, 'm'))[1]
function token(theme, name) {
  const read = (body) =>
    body.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm'))?.[1]
  const value =
    (theme === 'light' && read(block("\\[data-theme='light'\\]"))) ||
    read(block(':root'))
  const alias = value.match(/^var\((--[\w-]+)\)$/)
  return alias ? token(theme, alias[1]) : value
}

const channels = (hex) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
function luminance(rgb) {
  const [r, g, b] = rgb
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('a faded drawing', () => {
  it('fades its fill and inner lines, never its outline', () => {
    const fading = TILE_CLASSES.filter(
      (name) => /opacity/.test(name) && !/^(after|before):/.test(name),
    )
    expect(fading).not.toEqual([])
    for (const name of fading)
      expect(name).toMatch(
        /^(\[&_svg\]:\[fill-opacity:[\d.]+\]|\[&_svg_g\]:opacity-\d+)$/,
      )
  })

  it('lays the hatch under the drawing, which clears a ground around itself', () => {
    const idle = classes.SANDBOX_IDLE_TILE.split(' ')
    expect(idle.filter((name) => name.startsWith('after:'))).toEqual([])
    expect(idle).toContain('[&_svg]:relative')
    const day = { ...START_DAY, low: 70, high: 75 }
    const { container } = render(
      <Wardrobe
        view={viewDay(data, day)}
        day={day}
        constants={data.constants}
      />,
    )
    const hatched = [...container.querySelectorAll('svg')].filter((svg) =>
      svg.parentElement.className.includes('before:'),
    )
    expect(hatched).not.toEqual([])
    for (const svg of hatched) {
      const [halo, body] = svg.querySelectorAll(':scope > path')
      expect(halo).toHaveAttribute('stroke', 'var(--cutout-chip)')
      // Its own fill, so the piece's colour is painted once.
      expect(halo).toHaveAttribute('fill', 'var(--cutout-chip)')
      expect(halo).toHaveAttribute('fill-opacity', '1')
      expect(halo.getAttribute('d')).toBe(body.getAttribute('d'))
    }
  })

  it.each(['dark', 'light'])(
    'keeps 3:1 where the strike crosses an outline, %s theme',
    (theme) => {
      const tile = channels(token(theme, '--cutout-chip'))
      const ink = channels(token(theme, '--highlight-ink'))
      const alpha =
        Number(classes.SANDBOX_STRUCK.match(/after:opacity-(\d+)/)[1]) / 100
      for (const piece of data.pieces) {
        const crossed = channels(drawingColors(piece.primary_hex).outline).map(
          (v, i) => v * (1 - alpha) + ink[i] * alpha,
        )
        expect(contrast(crossed, tile), piece.id).toBeGreaterThanOrEqual(3)
      }
    },
  )
})
