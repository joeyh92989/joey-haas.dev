import '@testing-library/jest-dom'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SaveCardButton from './SaveCardButton.jsx'

const renderGame = vi.fn()
vi.mock('../lib/libraryCard.js', () => ({
  renderLibraryCard: (...args) => renderGame(...args),
}))

const BLOB = new Blob(['png'], { type: 'image/png' })
let click

beforeEach(() => {
  renderGame.mockReset()
  renderGame.mockResolvedValue({ blob: BLOB, mode: 'cover' })
  URL.createObjectURL = vi.fn(() => 'blob:card')
  URL.revokeObjectURL = vi.fn()
  click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function () {
      click.lastDownload = this.download
    })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function mount() {
  return render(
    <SaveCardButton
      fileName="dredge-library-card.png"
      draw={(mod) => mod.renderLibraryCard({ title: 'Dredge' })}
    />,
  )
}

const button = () => screen.getByRole('button')
const live = () => document.querySelector('[aria-live="polite"]')
// The one label that is not hidden: the state the button shows.
const visible = () =>
  [...button().querySelectorAll('[data-label]')].find(
    (l) => !/\binvisible\b/.test(l.className),
  )?.dataset.label

describe('SaveCardButton', () => {
  it('starts as "Save card" and does not load the drawing module', () => {
    mount()
    expect(button()).toHaveAccessibleName('Save card')
    expect(renderGame).not.toHaveBeenCalled()
  })

  it('draws on click, downloads the file and says Saved', async () => {
    const user = userEvent.setup()
    mount()
    await user.click(button())
    await waitFor(() => expect(live()).toHaveTextContent('Card saved.'))
    expect(visible()).toBe('done')
    expect(renderGame).toHaveBeenCalledTimes(1)
    expect(URL.createObjectURL).toHaveBeenCalledWith(BLOB)
    expect(click.lastDownload).toBe('dredge-library-card.png')
    expect(button()).toHaveAccessibleName('Save card')
  })

  it('goes back to idle 2.5 seconds after Saved', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mount()
    await user.click(button())
    await waitFor(() => expect(visible()).toBe('done'))
    act(() => vi.advanceTimersByTime(2600))
    expect(visible()).toBe('idle')
  })

  it('is aria-disabled while drawing, keeps focus and ignores a second press', async () => {
    let finish
    renderGame.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const user = userEvent.setup()
    mount()
    await user.click(button())
    await waitFor(() => expect(visible()).toBe('working'))
    expect(button()).toHaveAccessibleName('Save card')
    expect(button()).toHaveAttribute('aria-disabled', 'true')
    expect(button()).not.toBeDisabled()
    expect(button()).toHaveFocus()
    await user.click(button())
    expect(renderGame).toHaveBeenCalledTimes(1)
    await act(async () => finish({ blob: BLOB, mode: 'cover' }))
    await waitFor(() => expect(visible()).toBe('done'))
  })

  it('says "Failed. Retry" when drawing fails and stays until pressed again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderGame.mockRejectedValueOnce(new Error('boom'))
    const user = userEvent.setup()
    mount()
    await user.click(button())
    await waitFor(() => expect(visible()).toBe('failed'))
    expect(button()).toHaveAccessibleName('Save card')
    expect(live()).toHaveTextContent('The card could not be drawn.')
    expect(warn).toHaveBeenCalledWith('Save card failed', expect.any(Error))
    expect(click).not.toHaveBeenCalled()
    await user.click(button())
    await waitFor(() => expect(visible()).toBe('done'))
    expect(renderGame).toHaveBeenCalledTimes(2)
  })

  it('skips the download and the Saved timer when unmounted while drawing', async () => {
    let finish
    renderGame.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const user = userEvent.setup()
    const { unmount } = mount()
    await user.click(button())
    await waitFor(() => expect(renderGame).toHaveBeenCalled())
    unmount()
    const timeout = vi.spyOn(globalThis, 'setTimeout')
    await act(async () => finish({ blob: BLOB, mode: 'cover' }))
    expect(click).not.toHaveBeenCalled()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(timeout).not.toHaveBeenCalled()
  })

  it('stacks every label in one grid cell so the width never changes', () => {
    mount()
    const labels = button().querySelectorAll('[data-label]')
    expect(labels).toHaveLength(4)
    expect(labels[0].parentElement.className).toMatch(/\bgrid\b/)
    for (const label of labels) {
      expect(label.className).toMatch(/col-start-1/)
      expect(label.className).toMatch(/row-start-1/)
    }
    const shown = [...labels].filter((l) => !/\binvisible\b/.test(l.className))
    expect(shown.map((l) => l.dataset.label)).toEqual(['idle'])
  })
})
