import '@testing-library/jest-dom'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ConfirmDelete from './ConfirmDelete.jsx'

describe('ConfirmDelete', () => {
  // #1029: the default armed buttons carry the 44px phone tap target
  // (jsdom cannot compute the media query; the class is what is pinned).
  it('gives the default armed buttons the phone tap target', async () => {
    render(<ConfirmDelete onConfirm={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    for (const name of ['Delete for good', 'Keep it']) {
      const button = screen.getByRole('button', { name })
      expect(button, name).toHaveClass('tap-phone')
      expect(button, name).not.toHaveClass('btn')
    }
  })

  it('asks in place and does not delete on the first press', async () => {
    const onConfirm = vi.fn()
    render(<ConfirmDelete onConfirm={onConfirm} />)

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(
      screen.getByRole('button', { name: 'Delete for good' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep it' })).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('calls onConfirm only from Delete for good', async () => {
    const onConfirm = vi.fn()
    render(<ConfirmDelete onConfirm={onConfirm} />)

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete for good' }),
    )

    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('goes back to Delete and returns focus to it on Keep it', async () => {
    const onConfirm = vi.fn()
    render(<ConfirmDelete onConfirm={onConfirm} />)

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }))

    const button = screen.getByRole('button', { name: 'Delete' })
    expect(button).toHaveFocus()
    expect(
      screen.queryByRole('button', { name: 'Delete for good' }),
    ).not.toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('names the subject on the Delete button when given one', () => {
    render(<ConfirmDelete onConfirm={() => {}} subject="Star Fox" />)

    expect(
      screen.getByRole('button', { name: 'Delete Star Fox' }),
    ).toBeInTheDocument()
  })

  it('moves focus to Keep it when the question opens', async () => {
    render(<ConfirmDelete onConfirm={() => {}} />)

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus()
  })

  it('ignores a second click while the delete is in flight', async () => {
    let finish
    const onConfirm = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    render(<ConfirmDelete onConfirm={onConfirm} />)

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const sure = screen.getByRole('button', { name: 'Delete for good' })
    await userEvent.click(sure)
    await userEvent.click(sure)

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(sure).toBeDisabled()
    expect(sure).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('button', { name: 'Keep it' })).toBeDisabled()
    await act(async () => finish())
  })

  it('brings Delete back focused when onConfirm fails', async () => {
    const onConfirm = vi.fn(() => Promise.reject(new Error('nope')))
    render(<ConfirmDelete onConfirm={onConfirm} />)

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete for good' }),
    )

    const button = await screen.findByRole('button', { name: 'Delete' })
    expect(button).toHaveFocus()
  })

  it('names the subject on both confirm buttons, text unchanged', async () => {
    render(<ConfirmDelete onConfirm={() => {}} subject="Star Fox" />)

    await userEvent.click(
      screen.getByRole('button', { name: 'Delete Star Fox' }),
    )

    const sure = screen.getByRole('button', {
      name: 'Delete Star Fox for good',
    })
    const keep = screen.getByRole('button', { name: 'Keep Star Fox' })
    expect(sure).toHaveTextContent('Delete for good')
    expect(keep).toHaveTextContent('Keep it')
  })

  it('logs an error from onConfirm instead of swallowing it', async () => {
    const error = new Error('nope')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<ConfirmDelete onConfirm={() => Promise.reject(error)} />)

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete for good' }),
    )

    await screen.findByRole('button', { name: 'Delete' })
    expect(log).toHaveBeenCalledWith(error)
    log.mockRestore()
  })
})

describe('ConfirmDelete, naming what goes', () => {
  it('shows the detail line once armed, and calls onArm', async () => {
    const onArm = vi.fn()
    render(
      <ConfirmDelete
        onConfirm={() => {}}
        onArm={onArm}
        detail="“Hades” goes with 2 playthroughs."
      />,
    )
    expect(screen.queryByText(/goes with/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))

    expect(onArm).toHaveBeenCalledTimes(1)
    expect(
      screen.getByText('“Hades” goes with 2 playthroughs.'),
    ).toBeInTheDocument()
  })

  it('holds Delete for good off until the detail is ready', async () => {
    const onConfirm = vi.fn()
    const { rerender } = render(
      <ConfirmDelete onConfirm={onConfirm} detail="Checking." ready={false} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(
      screen.getByRole('button', { name: 'Delete for good' }),
    ).toBeDisabled()

    rerender(<ConfirmDelete onConfirm={onConfirm} detail="Words." ready />)
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete for good' }),
    )
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('takes its own words for Redo', async () => {
    render(
      <ConfirmDelete
        onConfirm={() => {}}
        subject="Hades"
        label="Redo"
        confirmLabel="Yes, redo"
        intro="Redo “Hades”?"
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Redo Hades' }))
    expect(screen.getByText(/Redo “Hades”\?/)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Yes, redo, Hades' }),
    ).toBeInTheDocument()
  })

  it('keeps and returns focus to the first button on Escape', async () => {
    const onConfirm = vi.fn()
    render(<ConfirmDelete onConfirm={onConfirm} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveFocus()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('ignores Escape while the delete is in flight', async () => {
    let finish
    const onConfirm = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    render(<ConfirmDelete onConfirm={onConfirm} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete for good' }),
    )
    const confirming = screen.getByRole('button', { name: 'Delete for good' })
    confirming.focus()
    await userEvent.keyboard('{Escape}')
    expect(
      screen.getByRole('button', { name: 'Delete for good' }),
    ).toBeInTheDocument()
    await act(async () => finish())
  })

  it('says Keep it unless given another word', async () => {
    const { unmount } = render(<ConfirmDelete onConfirm={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('button', { name: 'Keep it' })).toBeInTheDocument()
    unmount()
    render(<ConfirmDelete onConfirm={() => {}} keepLabel="Keep this plan" />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(
      screen.getByRole('button', { name: 'Keep this plan' }),
    ).toBeInTheDocument()
  })

  it('draws the armed buttons into another element, leaving the first button in place', async () => {
    const slot = document.createElement('div')
    document.body.append(slot)
    const onConfirm = vi.fn()
    render(
      <ConfirmDelete
        onConfirm={onConfirm}
        into={slot}
        detail="Sure?"
        armedLabel="Delete box"
      />,
    )
    const first = screen.getByRole('button', { name: 'Delete' })
    await userEvent.click(first)
    expect(first).toBeDisabled()
    expect(first).toHaveAttribute('aria-expanded', 'true')
    expect(slot).toContainElement(
      screen.getByRole('button', { name: 'Keep it' }),
    )
    expect(slot).toHaveTextContent('Sure?')
    expect(screen.getByRole('group', { name: 'Delete box' })).toContainElement(
      screen.getByRole('button', { name: 'Keep it' }),
    )
    await userEvent.keyboard('{Escape}')
    expect(slot).toBeEmptyDOMElement()
    expect(first).toBeEnabled()
    expect(first).toHaveFocus()
    slot.remove()
  })
})
