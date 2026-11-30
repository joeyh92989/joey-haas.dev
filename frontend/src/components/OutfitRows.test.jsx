import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import OutfitRows from './OutfitRows.jsx'

function tile(slot, id, name, extra = {}) {
  return {
    slot,
    id,
    name,
    primary_hex: '#334455',
    image: null,
    qualifier: 'worn 2× this month',
    transient: false,
    ...extra,
  }
}

const GARMENTS = [
  tile('shoes', 's1', 'white sneakers'),
  tile('accessory', 'a1', 'brown belt'),
  tile('top', 't1', 'navy oxford', { image: '/api/closet/t1/image?v=1' }),
  tile('bottom', 'b1', 'grey chinos'),
  tile('outer', 'o1', 'wool coat'),
]

function setup(props = {}) {
  const handlers = { onLock: vi.fn(), onSwap: vi.fn(), onSave: vi.fn() }
  render(<OutfitRows garments={GARMENTS} {...handlers} {...props} />)
  return handlers
}

describe('OutfitRows', () => {
  it('lists one row per piece, top to bottom, accessories last', () => {
    setup()
    const rows = within(
      screen.getByRole('group', { name: adminCopy.closetToday.outfitBoard }),
    ).getAllByRole('listitem')
    expect(
      rows.map((r) => r.querySelector('.outfit-row-name').textContent),
    ).toEqual([
      'wool coat',
      'navy oxford',
      'grey chinos',
      'white sneakers',
      'brown belt',
    ])
    expect(rows.map((r) => r.dataset.slot)).toEqual([
      'outer',
      'top',
      'bottom',
      'shoes',
      'accessory',
    ])
  })

  it('has an empty answers slot and status slot per row', () => {
    setup()
    for (const row of document.querySelectorAll('.outfit-row')) {
      expect(row.querySelector('.outfit-row-fb')).toBeEmptyDOMElement()
      expect(row.querySelector('.outfit-row-status')).toBeEmptyDOMElement()
    }
  })

  it('renders answers and status into the slots when given', () => {
    setup({
      answers: (t) => <button type="button">Turn down {t.name}</button>,
      status: (t) => <p>Status {t.id}</p>,
    })
    const row = document.querySelector('.outfit-row[data-slot="top"]')
    expect(
      within(row.querySelector('.outfit-row-fb')).getByRole('button', {
        name: 'Turn down navy oxford',
      }),
    ).toBeInTheDocument()
    expect(
      within(row.querySelector('.outfit-row-status')).getByText('Status t1'),
    ).toBeInTheDocument()
  })

  it("Swap passes the row's slot", async () => {
    const { onSwap } = setup()
    await userEvent.click(
      screen.getByRole('button', { name: 'Swap the white sneakers' }),
    )
    expect(onSwap).toHaveBeenCalledWith('shoes')
  })

  it('Build around toggles with aria-pressed and passes the tile', async () => {
    const { onLock } = setup({ lockId: 't1' })
    expect(
      screen.getByRole('button', { name: /Built around the navy oxford/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    const other = screen.getByRole('button', {
      name: 'Build around the wool coat',
    })
    expect(other).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(other)
    expect(onLock).toHaveBeenCalledWith(GARMENTS[4])
  })

  it('offers Save as owned for a transient piece', async () => {
    const garments = [tile('top', 't9', 'trial shirt', { transient: true })]
    const { onSave } = setup({ garments })
    expect(screen.queryByRole('button', { name: /Build around/ })).toBeNull()
    await userEvent.click(
      screen.getByRole('button', { name: adminCopy.closetToday.saveAsOwned }),
    )
    expect(onSave).toHaveBeenCalled()
  })

  it('disables the controls while busy', () => {
    setup({ busy: true })
    expect(
      screen.getByRole('button', { name: 'Swap the wool coat' }),
    ).toBeDisabled()
  })

  it('draws the colour name for a photoless piece only', () => {
    setup({
      garments: [
        tile('top', 't1', 'plain tee', { color_name: 'Deep Sea' }),
        tile('bottom', 'b1', 'photo jeans', {
          color_name: 'Indigo',
          image: '/api/closet/b1/image',
        }),
      ],
    })
    expect(screen.getByText('Deep Sea')).toBeInTheDocument()
    expect(screen.queryByText('Indigo')).toBeNull()
  })

  it('readOnly hides Swap, Build around and Save as owned, and keeps the slots empty', () => {
    const garments = [
      ...GARMENTS,
      tile('top', 't9', 'trial shirt', { transient: true }),
    ]
    render(<OutfitRows garments={garments} readOnly />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(document.querySelector('.outfit-row-acts')).toBeNull()
    expect(screen.getByText('wool coat')).toBeInTheDocument()
    for (const row of document.querySelectorAll('.outfit-row')) {
      expect(row.querySelector('.outfit-row-fb')).toBeEmptyDOMElement()
      expect(row.querySelector('.outfit-row-status')).toBeEmptyDOMElement()
    }
  })

  it('leaves out Build around and Save as owned with canLock false', () => {
    setup({ canLock: false })
    expect(screen.queryByText(adminCopy.closetToday.buildAround)).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Swap the/ })).toHaveLength(5)
  })
})
