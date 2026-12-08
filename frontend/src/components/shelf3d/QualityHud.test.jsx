import '@testing-library/jest-dom'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import QualityHud from './QualityHud.jsx'
import { createStatsBus } from './useQuality.js'

afterEach(() => vi.useRealTimers())

describe('QualityHud', () => {
  it('sits left, below the top buttons row and clear of the pick bar at the bottom', () => {
    vi.useFakeTimers()
    render(<QualityHud show stats={createStatsBus()} tier="high" />)
    const cls = screen.getByTestId('quality-hud').className
    // "Back to the room" is `left-3 top-3` (44 px tall: to 56 px) and "Browse
    // the shelf" `right-2 top-2`; the pick bar is `inset-x-2 bottom-2`.
    expect(cls).toContain('top-[4.25rem]')
    expect(cls).toContain('left-2')
    expect(cls).not.toMatch(/\bbottom-/)
    expect(cls).not.toMatch(/\bright-/)
    expect(cls).toContain('pointer-events-none')
  })

  it('renders nothing, and runs no timer, without ?hud=1', () => {
    vi.useFakeTimers()
    const { container } = render(
      <QualityHud show={false} stats={createStatsBus()} tier="high" />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shows fps, draw calls, triangles, tier and pixel ratio', () => {
    vi.useFakeTimers()
    const stats = createStatsBus()
    stats.publish({
      fps: 58,
      calls: 187,
      triangles: 98400,
      targets: 14,
      pixelRatio: 2,
    })
    render(<QualityHud show stats={stats} tier="high" pinned />)
    const hud = screen.getByTestId('quality-hud')
    expect(hud).toHaveTextContent('fps58')
    expect(hud).toHaveTextContent('draw calls187')
    expect(hud).toHaveTextContent('triangles98k')
    expect(hud).toHaveTextContent('render targets14')
    expect(hud).toHaveTextContent('tierhigh (pinned)')
    expect(hud).toHaveTextContent('pixel ratio2')
  })

  it('says idle before any frame rate is measured, and follows new readings', () => {
    vi.useFakeTimers()
    const stats = createStatsBus()
    render(<QualityHud show stats={stats} tier="medium" />)
    expect(screen.getByTestId('quality-hud')).toHaveTextContent('fpsidle')
    stats.publish({
      fps: 44,
      calls: 1,
      triangles: 2000,
      targets: 3,
      pixelRatio: 1,
    })
    act(() => vi.advanceTimersByTime(600))
    expect(screen.getByTestId('quality-hud')).toHaveTextContent('fps44')
  })

  it('stops its poll on unmount', () => {
    vi.useFakeTimers()
    const { unmount } = render(
      <QualityHud show stats={createStatsBus()} tier="low" />,
    )
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('says idle when no frame has rendered for over a second', () => {
    vi.useFakeTimers()
    const stats = createStatsBus()
    stats.publish({
      fps: 58,
      calls: 1,
      triangles: 1,
      targets: 3,
      pixelRatio: 1,
    })
    render(<QualityHud show stats={stats} tier="high" />)
    expect(screen.getByTestId('quality-hud')).toHaveTextContent('fps58')
    act(() => vi.advanceTimersByTime(1600))
    expect(screen.getByTestId('quality-hud')).toHaveTextContent('fpsidle')
  })
})
