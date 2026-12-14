import { readFileSync } from 'node:fs'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createCoverCache } from '../../lib/coverCache.js'
import { useRoomCovers } from './useRoomCovers.js'

const load = vi.fn((url) => Promise.resolve({ url }))
const dispose = vi.fn()

describe('useRoomCovers', () => {
  it('is one cache for the scene, however often it renders', () => {
    const { result, rerender } = renderHook(() =>
      useRoomCovers({ load, dispose }),
    )
    const first = result.current
    rerender()
    expect(result.current).toBe(first)
  })

  it('fetches a cover once for every part of the room that asks (#979)', async () => {
    load.mockClear()
    const { result } = renderHook(() => useRoomCovers({ load, dispose }))
    const asks = [1, 2, 3].map(() => result.current.get('g1', 'https://i/1'))
    const [a, b, c] = await Promise.all(asks)
    expect(load).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
    expect(b).toBe(c)
  })

  it('disposes what it loaded when the scene unmounts', async () => {
    dispose.mockClear()
    const { result, unmount } = renderHook(() =>
      useRoomCovers({ load, dispose }),
    )
    await result.current.get('g1', 'https://i/1')
    unmount()
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})

describe('the room cache is sized to the room (#979 follow-up)', () => {
  const ids = Array.from({ length: 60 }, (_, i) => `g${i}`)

  it('keeps the focused cover while every Switch 2 / N64 spine cover loads', async () => {
    const { result } = renderHook(() =>
      useRoomCovers({ count: ids.length, load, dispose }),
    )
    // The Playing game's cover is asked for first, then the spine queue.
    await result.current.get('g0', 'u0')
    for (const id of ids.slice(1)) await result.current.get(id, `u${id}`)
    expect(result.current.peek('g0')).toEqual({ url: 'u0' })
    expect(result.current.peek('g59')).toBeDefined()
  })

  it('would lose it under the default cap of 24 (the failure this prevents)', async () => {
    const small = createCoverCache({ load, dispose })
    await small.get('g0', 'u0')
    for (const id of ids.slice(1)) await small.get(id, `u${id}`)
    expect(small.peek('g0')).toBeUndefined()
  })

  it('follows a count that grows after mount', async () => {
    const { result, rerender } = renderHook(
      ({ count }) => useRoomCovers({ count, load, dispose }),
      { initialProps: { count: 0 } },
    )
    rerender({ count: 60 })
    for (const id of ids) await result.current.get(id, `u${id}`)
    expect(result.current.peek('g0')).toBeDefined()
  })
})

describe('the room shares one cover cache (#979)', () => {
  const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')

  it('keeps RoomCases and RoomProps from making their own', () => {
    for (const file of ['./RoomCases.jsx', './RoomProps.jsx']) {
      const text = read(file)
      expect(text, file).not.toContain('createCoverCache')
      expect(text, file).not.toContain('new Image(')
    }
  })

  it('hands the scene its one cache, and RoomProps passes it to the CRT', () => {
    const scene = read('./RoomScene.jsx')
    expect(scene.match(/useRoomCovers\(/g)).toHaveLength(1)
    expect(scene.match(/covers=\{covers\}/g)).toHaveLength(2)
    expect(read('./RoomProps.jsx')).toContain('covers={covers}')
  })
})
