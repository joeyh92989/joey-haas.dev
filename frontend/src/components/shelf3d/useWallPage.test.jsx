import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useWallPage } from './useWallPage.js'

const rigOf = () => ({ beginWallPage: vi.fn() })
const wallOf = (ids) => ({ ids, slots: ids.map((id) => ({ id })) })
const SIZE = [1024, 512]

describe('useWallPage', () => {
  it('begins a page once and alternates the buffer per page', () => {
    const rig = rigOf()
    const { rerender } = renderHook(
      ({ wall }) => useWallPage(rig, wall, SIZE),
      {
        initialProps: { wall: wallOf(['a', 'b']) },
      },
    )
    expect(rig.beginWallPage).toHaveBeenCalledTimes(1)
    expect(rig.beginWallPage.mock.calls[0][0]).toBe(1)
    // The same games in a new layout object: not a new page.
    rerender({ wall: wallOf(['a', 'b']) })
    expect(rig.beginWallPage).toHaveBeenCalledTimes(1)
    rerender({ wall: wallOf(['c']) })
    expect(rig.beginWallPage.mock.calls[1][0]).toBe(0)
  })

  it('assigns the page again when the rig is rebuilt mid-wall', () => {
    const first = rigOf()
    const second = rigOf()
    const wall = wallOf(['a', 'b'])
    const { rerender } = renderHook(({ rig }) => useWallPage(rig, wall, SIZE), {
      initialProps: { rig: first },
    })
    expect(first.beginWallPage).toHaveBeenCalledTimes(1)
    // An art change tears the rig down (null) and builds a new one.
    rerender({ rig: null })
    rerender({ rig: second })
    expect(second.beginWallPage).toHaveBeenCalledTimes(1)
    expect(second.beginWallPage.mock.calls[0][1]).toBe(wall.slots)
  })

  it('does nothing without a wall and starts a page when one arrives', () => {
    const rig = rigOf()
    const { rerender } = renderHook(
      ({ wall }) => useWallPage(rig, wall, SIZE),
      {
        initialProps: { wall: null },
      },
    )
    expect(rig.beginWallPage).not.toHaveBeenCalled()
    rerender({ wall: wallOf(['a']) })
    expect(rig.beginWallPage).toHaveBeenCalledTimes(1)
    rerender({ wall: null })
    rerender({ wall: wallOf(['a']) })
    expect(rig.beginWallPage).toHaveBeenCalledTimes(2)
  })
})
