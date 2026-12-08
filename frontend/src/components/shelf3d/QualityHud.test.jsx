import '@testing-library/jest-dom'
import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import QualityHud from './QualityHud.jsx'
import { createStatsBus } from './useQuality.js'

afterEach(() => vi.useRealTimers())

describe('QualityHud', () => {
  it('sits bottom-left, clear of the stage buttons at the top', () => {
    vi.useFakeTimers()
    render(<QualityHud show stats={createStatsBus()} tier="high" />)
    const cls = screen.getByTestId('quality-hud').className
    expect(cls).toContain('bottom-2')
    expect(cls).not.toContain('top-2')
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
