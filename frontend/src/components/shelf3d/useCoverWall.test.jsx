import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useCoverWall } from './useCoverWall.js'

const items = Array.from({ length: 70 }, (_, i) => ({
  id: `g${i}`,
  title: `Game ${i}`,
  platform: i < 40 ? 'Nintendo Switch' : 'Nintendo 64',
}))
const sections = [
  {
    id: 'platform-nintendo-switch',
    label: 'Switch',
    ids: items.slice(0, 40).map((g) => g.id),
  },
  {
    id: 'platform-nintendo-64',
    label: 'Nintendo 64',
    ids: items.slice(40).map((g) => g.id),
  },
]
const base = {
  items,
  sections,
  target: 'platform-nintendo-switch',
  matched: null,
  aspect: 16 / 9,
}
const run = (props = {}) =>
  renderHook((p) => useCoverWall({ ...base, ...p }), { initialProps: props })

describe('useCoverWall', () => {
  it('has no wall for no target or a prop target', () => {
    expect(run({ target: null }).result.current.wall).toBeNull()
    expect(run({ target: 'tv' }).result.current.wall).toBeNull()
  })

  it('lays a section out, named and paged', () => {
    const { result } = run()
    expect(result.current.name).toBe('Switch')
    expect(result.current.wall.total).toBe(40)
    expect(result.current.wall.pages).toBe(2)
    expect(result.current.page).toBe(0)
  })

  it('shows every game for All games', () => {
    const { result } = run({ target: 'all' })
    expect(result.current.wall.total).toBe(70)
    expect(result.current.name).toBe('All games')
  })

  it('leaves out what the search does not match', () => {
    const matched = new Set(['g1', 'g2', 'g3'])
    const { result } = run({ matched })
    expect(result.current.wall.ids).toEqual(['g1', 'g2', 'g3'])
  })

  it('turns the page and highlights, and a new target starts over', () => {
    const { result, rerender } = run()
    act(() => result.current.setPage(1))
    expect(result.current.page).toBe(1)
    act(() => result.current.focus('g35', 1))
    expect(result.current.focusId).toBe('g35')
    rerender({ target: 'platform-nintendo-64' })
    expect(result.current.page).toBe(0)
    expect(result.current.focusId).toBeNull()
    // And back again: the old target's page is not remembered.
    rerender({ target: 'platform-nintendo-switch' })
    expect(result.current.page).toBe(0)
  })

  it('keeps the page the highlight moved to, and clamps a page past the end', () => {
    const { result } = run()
    act(() => result.current.setPage(9))
    expect(result.current.page).toBe(1)
  })

  it('does not jump back to the old page when a filter clears', () => {
    const { result, rerender } = run()
    act(() => result.current.setPage(1))
    expect(result.current.page).toBe(1)
    // A filter leaves one page's worth: the wall clamps to the first page.
    rerender({ matched: new Set(items.slice(0, 5).map((g) => g.id)) })
    expect(result.current.page).toBe(0)
    // The filter clears: the page stays where the clamp left it.
    rerender({ matched: null })
    expect(result.current.page).toBe(0)
    expect(result.current.wall.pages).toBe(2)
  })

  it('turns to the page of a game picked from the list', () => {
    const { result } = run()
    act(() => result.current.showPageOf('g38'))
    expect(result.current.page).toBe(1)
    // A game that is not on the wall changes nothing.
    act(() => result.current.showPageOf('g60'))
    expect(result.current.page).toBe(1)
  })

  it('keeps the layout while nothing it reads changes', () => {
    const { result, rerender } = run()
    const first = result.current.wall
    rerender({ items: items.map((item) => ({ ...item })) })
    expect(result.current.wall).toBe(first)
  })
})
