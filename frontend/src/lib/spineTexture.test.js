import { describe, expect, it } from 'vitest'
import { drawSpine, SPINE_HEIGHT, SPINE_WIDTH } from './spineTexture.js'

const tokens = {
  surface: '#111111',
  line: '#222222',
  text: '#eeeeee',
  muted: '#999999',
  statusActive: '#2a8556',
}
const fonts = { mono: 'JetBrains Mono', display: 'Source Serif 4' }

/** A recording 2D context: every call and property write lands in `log`. */
function fakeCtx() {
  const log = []
  const state = {}
  const ctx = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === 'log') return log
        if (prop === 'measureText')
          return (text) => ({
            width:
              text.length * Number(/(\d+)px/.exec(state.font)?.[1] ?? 10) * 0.5,
          })
        if (prop in state) return state[prop]
        return (...args) => log.push({ op: prop, args, ...snapshot() })
      },
      set(_, prop, value) {
        state[prop] = value
        return true
      },
    },
  )
  const snapshot = () => ({
    fill: state.fillStyle,
    stroke: state.strokeStyle,
    font: state.font,
  })
  return ctx
}

const ops = (ctx, op) => ctx.log.filter((e) => e.op === op)
const item = { id: 1, title: 'Hades', status: 'active', year: 2020 }

describe('drawSpine', () => {
  it('exports the canvas size, portrait', () => {
    expect(SPINE_WIDTH).toBe(128)
    expect(SPINE_HEIGHT).toBe(512)
  })

  it('fills the background with the surface colour', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, { item, number: 7, tokens, fonts })
    const first = ops(ctx, 'fillRect')[0]
    expect(first.fill).toBe('#111111')
    expect(first.args).toEqual([0, 0, SPINE_WIDTH, SPINE_HEIGHT])
  })

  it('strokes a border in the line colour', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, { item, number: 7, tokens, fonts })
    expect(ops(ctx, 'strokeRect').some((e) => e.stroke === '#222222')).toBe(
      true,
    )
  })

  it('draws the padded number in the mono font and text colour', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, { item, number: 7, tokens, fonts })
    const t = ops(ctx, 'fillText').find((e) => e.args[0] === '007')
    expect(t).toBeDefined()
    expect(t.font).toContain('JetBrains Mono')
    expect(t.fill).toBe('#eeeeee')
  })

  it('draws the title rotated, in the display font', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, { item, number: 7, tokens, fonts })
    const rot = ops(ctx, 'rotate')
    expect(rot).toHaveLength(1)
    expect(rot[0].args[0]).toBeCloseTo(-Math.PI / 2)
    const t = ops(ctx, 'fillText').find((e) => e.args[0] === 'Hades')
    expect(t.font).toContain('Source Serif 4')
    // rotation is scoped
    expect(ops(ctx, 'save').length).toBe(ops(ctx, 'restore').length)
  })

  it('draws every line of a wrapped title', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, {
      item: { ...item, title: 'The Legend of Zelda Tears of the Kingdom' },
      number: 7,
      tokens,
      fonts,
    })
    const texts = ops(ctx, 'fillText').map((e) => e.args[0])
    expect(texts.filter((t) => /Zelda|Legend|Kingdom/.test(t)).length).toBe(2)
  })

  it('fills the status square for active in the status colour', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, { item, number: 1, tokens, fonts })
    const sq = ops(ctx, 'fillRect').slice(1)
    expect(sq).toHaveLength(1)
    expect(sq[0].fill).toBe('#2a8556')
    expect(ops(ctx, 'strokeRect')).toHaveLength(1) // border only
  })

  it('fills the square with the text colour for finished', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, {
      item: { ...item, status: 'finished' },
      number: 1,
      tokens,
      fonts,
    })
    const sq = ops(ctx, 'fillRect').slice(1)
    expect(sq[0].fill).toBe('#eeeeee')
  })

  it.each(['backlog', 'paused', 'abandoned'])(
    'outlines the square for %s',
    (status) => {
      const ctx = fakeCtx()
      drawSpine(ctx, { item: { ...item, status }, number: 1, tokens, fonts })
      expect(ops(ctx, 'fillRect')).toHaveLength(1) // background only
      const strokes = ops(ctx, 'strokeRect')
      expect(strokes).toHaveLength(2) // border + square
      expect(strokes[1].stroke).toBe('#222222')
    },
  )

  it('draws the year, in muted when present', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, { item, number: 1, tokens, fonts })
    const y = ops(ctx, 'fillText').find((e) => e.args[0] === '2020')
    expect(y.fill).toBe('#999999')
  })

  it('falls back to the text colour when there is no muted token', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, {
      item,
      number: 1,
      tokens: { ...tokens, muted: undefined },
      fonts,
    })
    const y = ops(ctx, 'fillText').find((e) => e.args[0] === '2020')
    expect(y.fill).toBe('#eeeeee')
  })

  it('skips the year when null', () => {
    const ctx = fakeCtx()
    drawSpine(ctx, { item: { ...item, year: null }, number: 1, tokens, fonts })
    expect(ops(ctx, 'fillText').some((e) => /^\d{4}$/.test(e.args[0]))).toBe(
      false,
    )
  })
})
