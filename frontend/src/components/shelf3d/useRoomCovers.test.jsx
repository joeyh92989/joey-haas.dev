import { readFileSync } from 'node:fs'
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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
