import '@testing-library/jest-dom'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import RoomStageUi, { BrowseContext } from './RoomStageUi.jsx'
import { SelectionProvider, useShelfSelection } from './SelectionContext.jsx'
import { createStage } from './useStage.js'

const items = [1, 2, 3, 4].map((id) => ({ id, title: `Game ${id}` }))
const numbers = new Map(items.map((i) => [i.id, i.id + 100]))

function Probe() {
  const { hoveredId, selectedId, hover, unhover } = useShelfSelection()
  return (
    <>
      <p data-testid="s">{`${hoveredId}/${selectedId}`}</p>
      <button onClick={() => hover(1)}>pull1</button>
      <button onClick={() => unhover(hoveredId)}>unpull</button>
    </>
  )
}

function setup({
  view = 'room',
  staged = true,
  touch = true,
  matched = null,
  onWant = undefined,
  wantOpen = false,
  sidePanel = false,
}) {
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
        sidePanel={sidePanel}
        touch={touch}
        items={items}
        numbers={numbers}
        matched={matched}
        onWant={onWant}
        wantOpen={wantOpen}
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
    expect(screen.queryAllByRole('button').map((b) => b.textContent)).toEqual([
      'pull1',
      'unpull',
    ])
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

  it('a mouse in the shelf view keeps a bar after the pull ends, and steps from it', () => {
    const a = setup({ touch: false, view: 'shelf' })
    fireEvent.click(screen.getByText('pull1'))
    expect(screen.getByRole('region')).toHaveTextContent('Game 1')
    // The mouse moved onto the bar: the case is no longer hovered.
    fireEvent.click(screen.getByText('unpull'))
    expect(a.state()).toBe('null/null')
    expect(screen.getByRole('region')).toHaveTextContent('Game 1')
    fireEvent.click(screen.getByRole('button', { name: 'Next case' }))
    expect(a.state()).toBe('2/null')
    expect(a.follow).toHaveBeenCalledWith(2)
    expect(screen.getByRole('region')).toHaveTextContent('Game 2')
  })

  it('a mouse bar goes with the shelf view', () => {
    setup({ touch: false, view: 'shelf' })
    fireEvent.click(screen.getByText('pull1'))
    fireEvent.click(screen.getByText('unpull'))
    fireEvent.click(screen.getByRole('button', { name: 'Back to the room' }))
    cleanup()
    setup({ touch: false, view: 'room' })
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

  it('does not widen on a staged canvas that has the side panel (an iPad in landscape)', () => {
    const a = setup({ sidePanel: true })
    fireEvent.click(screen.getByText('pull1'))
    act(() => screen.getByRole('button', { name: 'Show' }).click())
    expect(a.state()).toBe('1/1')
    expect(a.stage.sheetRef.current).toBe(false)
  })
})

describe("the phone's Want list button", () => {
  it('is a 44 px button in the room view that opens the list and moves no camera', () => {
    const onWant = vi.fn()
    const a = setup({ onWant })
    const button = screen.getByRole('button', { name: 'Want list' })
    expect(button.className).toMatch(/min-h-11/)
    expect(button).toHaveAttribute('data-want-tap')
    fireEvent.click(button)
    expect(onWant).toHaveBeenCalledTimes(1)
    expect(a.setView).not.toHaveBeenCalled()
    expect(a.stage.targetRef.current).toBeNull()
    expect(a.stage.sheetRef.current).toBe(false)
  })

  it('is centred once, by the inline transform alone, and keeps that after a placement', () => {
    const a = setup({ onWant: vi.fn() })
    const button = screen.getByRole('button', { name: 'Want list' })
    expect(button.className).not.toMatch(/translate/)
    expect(button.style.transform).toBe('translate(-50%, -100%)')
    a.stage.placeWantTap({ x: 200, y: 300 }, { width: 390, height: 600 })
    expect(button.style.transform).toBe('translate(-50%, -100%)')
    expect(button.style.left).toBe('200px')
  })

  it('goes with no handler, on a desktop, in the shelf view, with a case shown or the list open', () => {
    setup({ staged: false, onWant: vi.fn() })
    expect(screen.queryByRole('button', { name: 'Want list' })).toBeNull()
    cleanup()
    setup({})
    expect(screen.queryByRole('button', { name: 'Want list' })).toBeNull()
    cleanup()
    setup({ view: 'shelf', onWant: vi.fn() })
    expect(screen.queryByRole('button', { name: 'Want list' })).toBeNull()
    cleanup()
    setup({ onWant: vi.fn(), wantOpen: true })
    expect(screen.queryByRole('button', { name: 'Want list' })).toBeNull()
    cleanup()
    setup({ onWant: vi.fn() })
    fireEvent.click(screen.getByText('pull1'))
    act(() => screen.getByRole('button', { name: 'Show' }).click())
    expect(screen.queryByRole('button', { name: 'Want list' })).toBeNull()
  })

  it('sits where the stage last placed it, also when it mounts after the frame', () => {
    const stage = createStage()
    stage.placeWantTap({ x: 150, y: 220 }, { width: 390, height: 520 })
    stage.setStaged(true)
    render(
      <SelectionProvider>
        <RoomStageUi
          stage={stage}
          view="room"
          staged
          touch
          items={items}
          numbers={numbers}
          matched={null}
          onWant={() => {}}
        />
      </SelectionProvider>,
    )
    const button = screen.getByRole('button', { name: 'Want list' })
    expect(button.style.left).toBe('150px')
    expect(button.style.top).toBe('214px')
    stage.placeWantTap({ x: 200, y: 300 }, { width: 390, height: 520 })
    expect(button.style.left).toBe('200px')
  })
})

describe('entering the shelf view tells the page', () => {
  it('calls the page hook when the view becomes shelf, by any route, once', () => {
    const onBrowse = vi.fn()
    const stage = createStage()
    stage.setStaged(true)
    const ui = (view) => (
      <BrowseContext.Provider value={onBrowse}>
        <SelectionProvider>
          <RoomStageUi
            stage={stage}
            view={view}
            staged
            touch
            items={items}
            numbers={numbers}
            matched={null}
          />
        </SelectionProvider>
      </BrowseContext.Provider>
    )
    const { rerender } = render(ui('room'))
    expect(onBrowse).not.toHaveBeenCalled()
    // A tap on the bookcase changes the view with no press on the button.
    rerender(ui('shelf'))
    expect(onBrowse).toHaveBeenCalledTimes(1)
    rerender(ui('shelf'))
    expect(onBrowse).toHaveBeenCalledTimes(1)
    rerender(ui('room'))
    expect(onBrowse).toHaveBeenCalledTimes(1)
  })
})
