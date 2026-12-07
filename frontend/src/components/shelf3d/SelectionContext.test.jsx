import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Profiler } from 'react'
import {
  SelectionProvider,
  useShelfSelection,
  useShelfSelectionActions,
} from './SelectionContext.jsx'

function Probe() {
  const { hoveredId, selectedId, hover, unhover, select, deselect } =
    useShelfSelection()
  return (
    <div>
      <p data-testid="state">{`${hoveredId}/${selectedId}`}</p>
      <button onClick={() => hover(1)}>hover</button>
      <button onClick={() => unhover(1)}>unhover</button>
      <button onClick={() => select(2)}>select</button>
      <button onClick={() => deselect()}>deselect</button>
      <input aria-label="search" />
    </div>
  )
}

function setup(props = {}) {
  render(
    <SelectionProvider {...props}>
      <Probe />
    </SelectionProvider>,
  )
  const state = () => screen.getByTestId('state').textContent
  const click = (name) => fireEvent.click(screen.getByText(name))
  return { state, click }
}

describe('SelectionProvider', () => {
  it('starts empty and follows hover, select and deselect', () => {
    const { state, click } = setup()
    expect(state()).toBe('null/null')
    click('hover')
    expect(state()).toBe('1/null')
    click('select')
    expect(state()).toBe('1/2')
    click('unhover')
    expect(state()).toBe('null/2')
    click('deselect')
    expect(state()).toBe('null/null')
  })

  it('calls onSelect with the id for each select, and for nothing else', () => {
    const onSelect = vi.fn()
    const { click } = setup({ onSelect })
    click('hover')
    click('deselect')
    expect(onSelect).not.toHaveBeenCalled()
    click('select')
    expect(onSelect).toHaveBeenCalledWith(2)
  })

  it('Escape deselects', () => {
    const { state, click } = setup()
    click('select')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(state()).toBe('null/null')
  })

  it('Escape steps back in order: the shown case, then the zoom, then nothing', () => {
    const onZoomOut = vi.fn()
    const { state, click } = setup({ zoomed: true, onZoomOut })
    click('select')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(state()).toBe('null/null')
    expect(onZoomOut).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onZoomOut).toHaveBeenCalledTimes(1)
  })

  it('Escape zooms out even with a case hovered, and never when not zoomed', () => {
    const onZoomOut = vi.fn()
    const zoomed = setup({ zoomed: true, onZoomOut })
    zoomed.click('hover')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onZoomOut).toHaveBeenCalledTimes(1)
    expect(zoomed.state()).toBe('1/null')
  })

  it('does not zoom out from a text field', () => {
    const onZoomOut = vi.fn()
    setup({ zoomed: true, onZoomOut })
    fireEvent.keyDown(screen.getByLabelText('search'), { key: 'Escape' })
    expect(onZoomOut).not.toHaveBeenCalled()
  })

  it('ignores Escape that was already handled', () => {
    const { state, click } = setup()
    click('select')
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    })
    event.preventDefault()
    act(() => {
      window.dispatchEvent(event)
    })
    expect(state()).toBe('null/2')
  })

  it('ignores Escape typed in a text field', () => {
    const { state, click } = setup()
    click('select')
    fireEvent.keyDown(screen.getByLabelText('search'), { key: 'Escape' })
    expect(state()).toBe('null/2')
  })

  it('ignores other keys', () => {
    const { state, click } = setup()
    click('select')
    fireEvent.keyDown(window, { key: 'a' })
    expect(state()).toBe('null/2')
  })

  it('removes its listener on unmount', () => {
    const remove = vi.spyOn(window, 'removeEventListener')
    const { unmount } = render(
      <SelectionProvider>
        <Probe />
      </SelectionProvider>,
    )
    unmount()
    expect(remove).toHaveBeenCalledWith('keydown', expect.any(Function))
    remove.mockRestore()
  })
})

describe('useShelfSelection', () => {
  it('throws outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Probe />)).toThrow(/SelectionProvider/)
    spy.mockRestore()
  })
})

describe('useShelfSelectionActions', () => {
  it('is stable: an actions-only consumer does not re-render on hover', () => {
    function Actor() {
      const { hover } = useShelfSelectionActions()
      return <button onClick={() => hover(1)}>go</button>
    }
    const onRender = vi.fn()
    render(
      <SelectionProvider>
        <Profiler id="actor" onRender={onRender}>
          <Actor />
        </Profiler>
        <Probe />
      </SelectionProvider>,
    )
    const before = onRender.mock.calls.length
    fireEvent.click(screen.getByText('hover'))
    fireEvent.click(screen.getByText('select'))
    expect(screen.getByTestId('state').textContent).toBe('1/2')
    expect(onRender.mock.calls.length).toBe(before)
  })
})
