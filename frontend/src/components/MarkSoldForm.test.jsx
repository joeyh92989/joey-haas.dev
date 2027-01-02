import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import MarkSoldForm from './MarkSoldForm.jsx'

const words = adminCopy.closetSold

function setup({ onSubmit = vi.fn(async () => null), busy = false } = {}) {
  const onCancel = vi.fn()
  render(
    <MarkSoldForm
      name="Wool coat"
      busy={busy}
      onSubmit={onSubmit}
      onCancel={onCancel}
    />,
  )
  return {
    user: userEvent.setup(),
    onSubmit,
    onCancel,
    input: screen.getByRole('spinbutton', { name: 'Sold for (optional)' }),
    confirm: () =>
      screen.getByRole('button', { name: /^(Mark sold|Saving…)$/ }),
  }
}

describe('MarkSoldForm', () => {
  it('opens empty, with no placeholder, and takes focus', () => {
    const { input } = setup()
    expect(
      screen.getByRole('form', { name: 'Mark sold: Wool coat' }),
    ).toBeInTheDocument()
    expect(input).toHaveValue(null)
    expect(input).not.toHaveAttribute('placeholder')
    expect(input).toHaveAttribute('inputmode', 'decimal')
    expect(input).toHaveFocus()
  })

  it('sends no price from an empty field', async () => {
    const { user, onSubmit } = setup()
    await user.keyboard('{Enter}')
    expect(onSubmit).toHaveBeenCalledWith(null)
  })

  it('sends a typed price with two decimals', async () => {
    const { user, onSubmit, confirm } = setup()
    await user.keyboard('12.5')
    await user.click(confirm())
    expect(onSubmit).toHaveBeenCalledWith('12.50')
  })

  it('refuses 0 beside the field and clears the words on typing', async () => {
    const { user, onSubmit, input, confirm } = setup()
    await user.keyboard('0')
    await user.click(confirm())
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Enter more than 0, or leave it empty.',
    )
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(words.zero)
    expect(input).toHaveValue(0)
    expect(input).toHaveFocus()
    await user.keyboard('5')
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('refuses text the browser could not read', async () => {
    const { user, onSubmit, input, confirm } = setup()
    // jsdom never sets badInput itself.
    Object.defineProperty(input, 'validity', { value: { badInput: true } })
    await user.click(confirm())
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent(words.notNumber)
  })

  it('keeps the price and shows the words of a failed save', async () => {
    const { user, input } = setup({
      onSubmit: vi.fn(async () => 'Couldn’t reach the server.'),
    })
    await user.keyboard('45{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t reach the server.',
    )
    expect(input).toHaveValue(45)
    expect(input).toHaveFocus()
    // The amount was fine; only the save failed.
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('sends one request for a double press, and holds still', async () => {
    let finish
    const onSubmit = vi.fn(() => new Promise((resolve) => (finish = resolve)))
    const { user, onCancel, input, confirm } = setup({ onSubmit })
    await user.keyboard('45{Enter}')
    fireEvent.submit(screen.getByRole('form'))
    await user.keyboard('{Enter}{Escape}')
    expect(onSubmit).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
    expect(confirm()).toBeDisabled()
    expect(confirm()).toHaveTextContent('Saving…')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(input).toHaveAttribute('readonly')
    finish(null)
    expect(
      await screen.findByRole('button', { name: 'Mark sold' }),
    ).toBeEnabled()
  })

  it('cancels from Cancel and from Escape', async () => {
    const { user, onCancel } = setup()
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('does not cancel while the page is busy, and keeps focus', async () => {
    const { user, onCancel, input } = setup({ busy: true })
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(onCancel).not.toHaveBeenCalled()
    expect(input).toHaveFocus()
  })

  it('does not confirm while the page is busy', () => {
    const { confirm, onSubmit } = setup({ busy: true })
    expect(confirm()).toBeDisabled()
    fireEvent.submit(screen.getByRole('form'))
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
