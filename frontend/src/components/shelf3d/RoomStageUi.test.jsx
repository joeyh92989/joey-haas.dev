import '@testing-library/jest-dom'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import RoomStageUi from './RoomStageUi.jsx'
import { SelectionProvider, useShelfSelection } from './SelectionContext.jsx'
import { createStage } from './useStage.js'

const items = [1, 2, 3, 4].map((id) => ({ id, title: `Game ${id}` }))
const numbers = new Map(items.map((i) => [i.id, i.id + 100]))

function Probe() {
  const { hoveredId, selectedId, hover } = useShelfSelection()
  return (
    <>
      <p data-testid="s">{`${hoveredId}/${selectedId}`}</p>
      <button onClick={() => hover(1)}>pull1</button>
    </>
  )
}

function setup({ view = 'room', staged = true, touch = true, matched = null }) {
  const stage = createStage()
  stage.setStaged(staged)
  const setView = vi.spyOn(stage, 'setView')
  const follow = vi.spyOn(stage, 'follow')
  render(
    <SelectionProvider>
      <Probe />
      <RoomStageUi
        stage={stage}
        view={view}
        staged={staged}
        touch={touch}
        items={items}
        numbers={numbers}
        matched={matched}
      />
    </SelectionProvider>,
  )
  return {
    stage,
    setView,
    follow,
    state: () => screen.getByTestId('s').textContent,
  }
}

describe('RoomStageUi', () => {
  it('the stage button is a real button that browses, then goes back', () => {
    const a = setup({})
    expect(
      screen.getByRole('button', { name: 'Browse the shelf' }),
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Back to the room' }),
    ).toBeNull()
    a.stage.boundsRef.current = { z0: 0, z1: 20, frontX: 1 }
    fireEvent.click(screen.getByRole('button', { name: 'Browse the shelf' }))
    expect(a.setView).toHaveBeenCalledWith('shelf')
  })

  it('shows Back to the room in the shelf view and leaves it', () => {
    const a = setup({ view: 'shelf' })
    fireEvent.click(screen.getByRole('button', { name: 'Back to the room' }))
    expect(a.setView).toHaveBeenCalledWith('room')
  })

  it('draws nothing on a desktop', () => {
    setup({ staged: false })
    expect(screen.queryByRole('button')).toBe(screen.getByText('pull1'))
  })

  it('names the pulled case in a labelled region', () => {
    setup({})
    expect(screen.queryByRole('region')).toBeNull()
    fireEvent.click(screen.getByText('pull1'))
    const bar = screen.getByRole('region', { name: 'Case you picked' })
    expect(bar).toHaveTextContent('No. 101')
    expect(bar).toHaveTextContent('Game 1')
  })

  it('has no bar for a mouse hover', () => {
    setup({ touch: false })
    fireEvent.click(screen.getByText('pull1'))
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('Next and Previous step the pull, skipping unmatched games', () => {
    const a = setup({ matched: new Set([1, 4]) })
    fireEvent.click(screen.getByText('pull1'))
    fireEvent.click(screen.getByRole('button', { name: 'Next case' }))
    expect(a.state()).toBe('4/null')
    expect(a.follow).toHaveBeenCalledWith(4)
    expect(screen.getByRole('region')).toHaveTextContent('Game 4')
    fireEvent.click(screen.getByRole('button', { name: 'Previous case' }))
    expect(a.state()).toBe('1/null')
  })

  it('puts back a pulled case a search dims, and the bar never names it', () => {
    const a = setup({ matched: new Set([2, 3]) })
    fireEvent.click(screen.getByText('pull1'))
    expect(screen.queryByRole('region')).toBeNull()
    expect(a.state()).toBe('null/null')
  })

  it('Show selects the pulled case and the bar goes', () => {
    const a = setup({})
    fireEvent.click(screen.getByText('pull1'))
    act(() => screen.getByRole('button', { name: 'Show' }).click())
    expect(a.state()).toBe('1/1')
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('every control is at least 44px by class', () => {
    setup({})
    fireEvent.click(screen.getByText('pull1'))
    for (const name of [
      'Browse the shelf',
      'Previous case',
      'Next case',
      'Show',
    ]) {
      expect(screen.getByRole('button', { name }).className).toMatch(
        /min-h-11|h-11/,
      )
    }
  })

  it('widens the camera while the bottom sheet is open, and only when staged', () => {
    const a = setup({})
    expect(a.stage.sheetRef.current).toBe(false)
    fireEvent.click(screen.getByText('pull1'))
    act(() => screen.getByRole('button', { name: 'Show' }).click())
    expect(a.stage.sheetRef.current).toBe(true)
    cleanup()
    expect(a.stage.sheetRef.current).toBe(false)
    const b = setup({ staged: false })
    fireEvent.click(screen.getByText('pull1'))
    expect(b.stage.sheetRef.current).toBe(false)
  })
})
