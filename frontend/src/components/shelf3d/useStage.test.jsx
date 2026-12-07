import { renderHook, act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { planBookcase } from './room/buildBookcase.js'
import { shelfBounds } from './room/stages.js'
import { createStage, useStage } from './useStage.js'

const items = Array.from({ length: 60 }, (_, i) => ({
  id: i + 1,
  title: `Game ${i + 1}`,
  platform: 'PlayStation 2',
}))
const plan = planBookcase(items)

function ready() {
  const stage = createStage()
  stage.setPlan(plan, shelfBounds(plan))
  stage.setStaged(true)
  return stage
}

describe('the stage controller', () => {
  it('goes room, shelf, room, and asks for a frame each time', () => {
    const { result } = renderHook(() => useStage())
    const draw = vi.fn()
    act(() => {
      result.current.stage.setInvalidate(draw)
      result.current.stage.setPlan(plan, shelfBounds(plan))
      result.current.stage.setStaged(true)
    })
    expect(result.current.view).toBe('room')
    act(() => result.current.stage.browse(null))
    expect(result.current.view).toBe('shelf')
    expect(result.current.stage.inShelf()).toBe(true)
    act(() => result.current.stage.setView('room'))
    expect(result.current.view).toBe('room')
    expect(result.current.stage.inShelf()).toBe(false)
    expect(draw).toHaveBeenCalled()
  })

  it('browse pans to the case, clamped to the bookcase', () => {
    const stage = ready()
    stage.browse(plan.entries[20].id)
    const z = plan.shelfZ + plan.entries[20].home[0]
    expect(stage.panRef.current).toBeCloseTo(z, 5)
    stage.browse(null)
    expect(stage.panRef.current).toBeCloseTo(shelfBounds(plan).z0 + 2.2)
  })

  it('has no shelf view on a desktop (not staged)', () => {
    const stage = ready()
    stage.setStaged(false)
    stage.setView('shelf')
    expect(stage.inShelf()).toBe(false)
  })

  it('widening to the rail ends the shelf view, so narrowing back starts in the room', () => {
    const stage = ready()
    stage.browse(null)
    expect(stage.viewRef.current).toBe('shelf')
    stage.setStaged(false)
    expect(stage.viewRef.current).toBe('room')
    stage.setStaged(true)
    expect(stage.inShelf()).toBe(false)
  })

  it('follow slides only a far case, and only in the shelf view', () => {
    const stage = ready()
    const far = plan.entries.reduce((a, b) =>
      b.home[0] > a.home[0] ? b : a,
    ).id
    stage.follow(far)
    expect(stage.panRef.current).toBe(0)
    stage.browse(null)
    const pan0 = stage.panRef.current
    stage.follow(far)
    expect(stage.panRef.current).toBeGreaterThan(pan0)
  })

  it('a touch is remembered once, and a mouse clears it', () => {
    const { result } = renderHook(() => useStage())
    act(() => result.current.stage.setTouch(true))
    expect(result.current.touch).toBe(true)
    act(() => result.current.stage.setTouch(false))
    expect(result.current.touch).toBe(false)
  })
})

describe('the zoom target', () => {
  it('is held for the camera, and asks for a frame when it changes', () => {
    const stage = createStage()
    const draw = vi.fn()
    stage.setInvalidate(draw)
    stage.setTarget('n64')
    expect(stage.targetRef.current).toBe('n64')
    expect(stage.activeTarget()).toBe('n64')
    expect(draw).toHaveBeenCalledTimes(1)
    stage.setTarget('n64')
    expect(draw).toHaveBeenCalledTimes(1)
    stage.setTarget(null)
    expect(stage.activeTarget()).toBeNull()
    expect(draw).toHaveBeenCalledTimes(2)
  })

  it('is inert on a staged canvas, where the phone stages apply', () => {
    const stage = createStage()
    stage.setStaged(true)
    stage.setTarget('tv')
    expect(stage.activeTarget()).toBeNull()
    stage.setStaged(false)
    expect(stage.activeTarget()).toBe('tv')
  })

  it('knows the bookcase sections once it has the plan', () => {
    const stage = createStage()
    stage.setPlan(plan, shelfBounds(plan))
    expect(stage.sectionsRef.current.length).toBeGreaterThan(0)
    stage.setPlan(null, null)
    expect(stage.sectionsRef.current).toEqual([])
  })
})
