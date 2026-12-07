import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { axeViolations } from '../../lib/axe.test-util.js'
import InspectDrawer from './InspectDrawer.jsx'

const item = {
  id: 'abc',
  slug: 'hades',
  title: 'Hades',
  type: 'game',
  status: 'finished',
  rating: 9,
  year: 2020,
  creator: 'Supergiant Games',
  cover_url: null,
}

function setup(props = {}) {
  const handlers = {
    onSelect: vi.fn(),
    onClose: vi.fn(),
    returnFocus: vi.fn(),
  }
  const view = render(
    <MemoryRouter>
      <InspectDrawer
        item={item}
        number={7}
        prevId="p"
        nextId="n"
        {...handlers}
        {...props}
      />
    </MemoryRouter>,
  )
  return { ...handlers, ...view }
}

describe('InspectDrawer', () => {
  it('is a region labelled by the title and shows every field', () => {
    setup()
    const region = screen.getByRole('region', { name: 'Hades' })
    expect(region).toHaveTextContent('No. 007')
    expect(region).toHaveTextContent('Finished')
    expect(region).toHaveTextContent('2020')
    expect(region).toHaveTextContent('Supergiant Games')
    expect(screen.getByRole('img', { name: '9 out of 10' })).toBeInTheDocument()
  })

  it('leaves out rating, year and creator when absent', () => {
    setup({ item: { ...item, rating: null, year: null, creator: null } })
    expect(screen.queryByRole('img', { name: /out of 10/ })).toBeNull()
    expect(screen.getByRole('region')).not.toHaveTextContent('2020')
    expect(screen.getByRole('region')).not.toHaveTextContent('Supergiant')
  })

  it('links to the game page', () => {
    setup()
    expect(
      screen.getByRole('link', { name: 'Open the game page' }),
    ).toHaveAttribute('href', '/shelf/hades/')
  })

  it('selects Previous and Next, disabled at the ends', () => {
    const { onSelect, rerender } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(onSelect).toHaveBeenLastCalledWith('p')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onSelect).toHaveBeenLastCalledWith('n')
    rerender(
      <MemoryRouter>
        <InspectDrawer
          item={item}
          number={7}
          prevId={null}
          nextId={null}
          onSelect={onSelect}
          onClose={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('closes on the button and on Escape, then returns focus', () => {
    const { onClose, returnFocus } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(returnFocus).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByRole('region'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(returnFocus).toHaveBeenCalledTimes(2)
  })

  it('moves focus to the heading on mount, not on a game change', () => {
    const { rerender } = setup()
    expect(screen.getByRole('heading', { name: 'Hades' })).toHaveFocus()
    const next = screen.getByRole('button', { name: 'Next' })
    next.focus()
    rerender(
      <MemoryRouter>
        <InspectDrawer
          item={{ ...item, id: 'z', slug: 'z', title: 'Zed' }}
          number={8}
          prevId="p"
          nextId="n"
          onSelect={() => {}}
          onClose={() => {}}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Zed' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
  })

  it('leaves focus alone when focusOnMount is off', () => {
    setup({ focusOnMount: false })
    expect(screen.getByRole('heading', { name: 'Hades' })).not.toHaveFocus()
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axeViolations(container)).toEqual([])
  })

  it('moves focus to the other nav button when Next becomes disabled', () => {
    const { rerender, onSelect, onClose } = setup()
    screen.getByRole('button', { name: 'Next' }).focus()
    rerender(
      <MemoryRouter>
        <InspectDrawer
          item={item}
          number={7}
          prevId="p"
          nextId={null}
          onSelect={onSelect}
          onClose={onClose}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveFocus()
  })

  it('moves focus to the heading when Previous disables and Next is disabled too', () => {
    const { rerender, onSelect, onClose } = setup({ prevId: 'p', nextId: null })
    screen.getByRole('button', { name: 'Previous' }).focus()
    rerender(
      <MemoryRouter>
        <InspectDrawer
          item={item}
          number={7}
          prevId={null}
          nextId={null}
          onSelect={onSelect}
          onClose={onClose}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Hades' })).toHaveFocus()
  })

  it('moves focus to Next when Previous becomes disabled at the start', () => {
    const { rerender, onSelect, onClose } = setup()
    screen.getByRole('button', { name: 'Previous' }).focus()
    rerender(
      <MemoryRouter>
        <InspectDrawer
          item={item}
          number={7}
          prevId={null}
          nextId="n"
          onSelect={onSelect}
          onClose={onClose}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus()
  })
})
