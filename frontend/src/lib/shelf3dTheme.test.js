import { describe, expect, it } from 'vitest'
import { readTokens } from './shelf3dTheme.js'

const styleFor = (values) => () => ({
  getPropertyValue: (name) => values[name] ?? '',
})

const base = {
  '--bg': ' #111 ',
  '--surface': '#222',
  '--sunken': '#0a0a0a',
  '--line': '#333',
  '--text': '#eee',
  '--text-2': '#bbb',
  '--accent': '#f90',
  '--highlight': '#ff0',
  '--status-active': '#0f0',
  '--status-finished': '#ccc',
  '--status-backlog': '#aaa',
  '--status-abandoned': '#888',
}

describe('readTokens', () => {
  it('reads the tokens, trimmed, with the statuses grouped', () => {
    const t = readTokens({ dataset: { theme: 'dark' } }, styleFor(base))
    expect(t.bg).toBe('#111')
    expect(t.accent).toBe('#f90')
    expect(t.status).toEqual({
      active: '#0f0',
      finished: '#ccc',
      backlog: '#aaa',
      abandoned: '#888',
    })
  })

  it('draws ink in --sunken on dark and --text on light', () => {
    expect(
      readTokens({ dataset: { theme: 'dark' } }, styleFor(base)).outline,
    ).toBe('#0a0a0a')
    expect(
      readTokens({ dataset: { theme: 'light' } }, styleFor(base)).outline,
    ).toBe('#eee')
  })

  it('treats a missing theme as dark', () => {
    expect(readTokens({ dataset: {} }, styleFor(base)).outline).toBe('#0a0a0a')
  })

  it('names the theme and reads the muted colour', () => {
    const dark = readTokens({ dataset: { theme: 'dark' } }, styleFor(base))
    expect(dark.theme).toBe('dark')
    expect(dark.muted).toBe('#bbb')
    expect(
      readTokens({ dataset: { theme: 'light' } }, styleFor(base)).theme,
    ).toBe('light')
    expect(readTokens({ dataset: {} }, styleFor(base)).theme).toBe('dark')
  })
})
