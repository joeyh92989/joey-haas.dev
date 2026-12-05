import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  carriedSearch,
  switchView,
  toolbarTop,
  viewLinkClick,
} from './viewSwitch.js'

afterEach(() => {
  document.body.innerHTML = ''
  delete document.startViewTransition
  vi.unstubAllGlobals()
})

function toolbarAt(top) {
  document.body.innerHTML = '<section data-shelf-toolbar></section>'
  const node = document.querySelector('[data-shelf-toolbar]')
  node.getBoundingClientRect = () => ({ top })
}

describe('carriedSearch', () => {
  it('is empty with nothing to carry', () => {
    expect(carriedSearch('')).toBe('')
  })

  it('keeps every param and drops view', () => {
    expect(carriedSearch('?q=a&view=spines&status=active&game=x')).toBe(
      '?q=a&status=active&game=x',
    )
  })

  it('sets view for the spines layout', () => {
    expect(carriedSearch('?q=a', { spines: true })).toBe('?q=a&view=spines')
    expect(carriedSearch('', { spines: true })).toBe('?view=spines')
  })
})

describe('toolbarTop', () => {
  it('reads the toolbar offset in the viewport, or null without one', () => {
    expect(toolbarTop()).toBeNull()
    toolbarAt(123)
    expect(toolbarTop()).toBe(123)
  })
})

describe('switchView', () => {
  it('navigates at once with the toolbar offset in the state when there is no transition API', async () => {
    toolbarAt(88)
    const navigate = vi.fn()
    await switchView(navigate, '/shelf/3d?q=a', { view: '3d' })
    expect(navigate).toHaveBeenCalledWith('/shelf/3d?q=a', {
      state: { viewSwitch: { toolbarTop: 88, view: '3d' } },
    })
  })

  it('navigates inside a view transition when the browser has one', async () => {
    toolbarAt(40)
    const navigate = vi.fn()
    const load = vi.fn().mockResolvedValue(null)
    document.startViewTransition = vi.fn((update) => update())
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    await switchView(navigate, '/shelf/games', { view: 'cards', load })
    expect(load).toHaveBeenCalled()
    expect(document.startViewTransition).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith('/shelf/games', {
      state: { viewSwitch: { toolbarTop: 40, view: 'cards' } },
    })
  })

  it('cuts under reduced motion', async () => {
    toolbarAt(40)
    const navigate = vi.fn()
    document.startViewTransition = vi.fn()
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await switchView(navigate, '/shelf/games')
    expect(document.startViewTransition).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledTimes(1)
  })
})

describe('viewLinkClick', () => {
  const click = (over = {}) => ({
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    preventDefault: vi.fn(),
    ...over,
  })

  it('takes a plain left click', () => {
    toolbarAt(1)
    const navigate = vi.fn()
    const event = click()
    viewLinkClick(navigate, '/x')(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(navigate).toHaveBeenCalled()
  })

  it.each([
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { button: 1 },
  ])('leaves a modified click %o to the browser', (over) => {
    const navigate = vi.fn()
    const event = click(over)
    viewLinkClick(navigate, '/x')(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
  })
})
