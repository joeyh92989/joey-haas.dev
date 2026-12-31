import '@testing-library/jest-dom'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { btn } from './closetClasses.js'
import ListingDraftSheet from './ListingDraftSheet.jsx'

const SHIRT = {
  id: 'g1',
  name: 'Oxford shirt',
  subtype: null,
  category: 'top',
  brand: 'Northfold',
  color_name: 'Heather Navy',
  primary_color: 'navy',
  primary_hex: '#2c3e63',
  size: 'M',
  material: 'Cotton',
  pattern: 'solid',
  notes: 'Small mark on the left cuff.',
  paid: '40.00',
  product_price: null,
  image: null,
  status: 'listed',
}
const TITLE = 'Northfold Oxford shirt Heather Navy Size M'
const DESCRIPTION =
  'Brand: Northfold\nColor: Heather Navy\nSize: M\nMaterial: Cotton\n\nCondition: Small mark on the left cuff.'

/** `userEvent.setup()` brings its own clipboard, so this goes on after it. */
function setup(writeText = vi.fn(async () => {})) {
  const user = userEvent.setup()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  return { user, writeText }
}

function sheet(props) {
  return (
    <MemoryRouter>
      <ListingDraftSheet onClose={() => {}} {...props} />
    </MemoryRouter>
  )
}

function open(garment = SHIRT, props = {}) {
  return render(sheet({ garment, ...props }))
}

/** A clipboard whose writes land only when the test says. */
function deferred() {
  const writes = []
  const writeText = vi.fn(() => new Promise((resolve) => writes.push(resolve)))
  const land = (i) => act(async () => writes[i]())
  return { ...setup(writeText), land }
}

const dialog = () => screen.getByRole('dialog', { name: 'Draft listing' })
const button = (name) => screen.queryByRole('button', { name })
const press = (user, name) => user.click(screen.getByRole('button', { name }))
const status = () => screen.getByRole('status')
const primary = btn('primary', 'sm').split(' ')
const isPrimary = (el) => primary.every((c) => el.classList.contains(c))
/** A part's text exactly as drawn, newlines and all. */
const shown = (part) =>
  dialog().querySelector(`[data-part="${part}"]`).textContent

// jsdom has no dialog methods; the browser spec covers the real thing.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})
afterEach(() => {
  delete HTMLDialogElement.prototype.showModal
  delete HTMLDialogElement.prototype.close
})

describe('ListingDraftSheet', () => {
  it('draws nothing while no garment is given', () => {
    open(null)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows the listing: title, price with its label, description and checks', () => {
    open()
    expect(within(dialog()).getByText(TITLE)).toBeInTheDocument()
    expect(shown('price')).toBe('14')
    expect(screen.getByText('35% of what you paid')).toBeInTheDocument()
    expect(shown('description')).toBe(DESCRIPTION)
    expect(
      screen.getByRole('heading', { name: 'Check before you post' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Condition is your own note: read it first'),
    ).toBeInTheDocument()
    expect(button('Copy title')).toHaveFocus()
  })

  it.each([
    [{ paid: null, product_price: '180.00' }, '63', '35% of the store price'],
    [{ paid: '10.00' }, '5', 'From what you paid'],
    [{ paid: null, product_price: '4.00' }, '4', 'From the store price'],
  ])('labels the price for %j', (prices, amount, label) => {
    open({ ...SHIRT, ...prices })
    expect(shown('price')).toBe(amount)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('copies title, description and price in turn, ticking each', async () => {
    const { user, writeText } = setup()
    open()
    expect(isPrimary(button('Copy title'))).toBe(true)
    expect(isPrimary(button('Copy description'))).toBe(false)

    await press(user, 'Copy title')
    expect(writeText).toHaveBeenLastCalledWith(TITLE)
    expect(status()).toHaveTextContent('Title copied. Next: description.')
    expect(button('Copy title, copied')).toHaveTextContent('✓')
    expect(button('Copy description')).toHaveFocus()
    expect(isPrimary(button('Copy description'))).toBe(true)
    expect(isPrimary(button('Copy title, copied'))).toBe(false)

    await press(user, 'Copy description')
    expect(writeText).toHaveBeenLastCalledWith(shown('description'))
    expect(status()).toHaveTextContent('Description copied. Next: price.')
    expect(button('Copy price')).toHaveFocus()

    await press(user, 'Copy price')
    expect(writeText).toHaveBeenLastCalledWith('14')
    expect(status()).toHaveTextContent('Price copied. All copied.')
    expect(button('Copy price, copied')).toHaveFocus()
    expect(
      within(screen.getByRole('group', { name: 'Copy' }))
        .getAllByRole('button')
        .filter(isPrimary),
    ).toEqual([])
  })

  it('edits a part in place, clearing only its tick, and copies what is shown', async () => {
    const { user, writeText } = setup()
    open()
    await press(user, 'Copy title')
    await press(user, 'Copy description')

    await press(user, 'Edit title')
    const field = screen.getByLabelText('Title')
    expect(field).toHaveFocus()
    expect(field).toHaveValue(TITLE)
    await user.type(field, ' navy')
    await press(user, 'Done')

    expect(button('Edit title')).toHaveFocus()
    expect(shown('title')).toBe(`${TITLE} navy`)
    expect(button('Copy title')).toBeInTheDocument()
    expect(isPrimary(button('Copy title'))).toBe(true)
    expect(button('Copy description, copied')).toBeInTheDocument()

    await press(user, 'Copy title')
    expect(writeText).toHaveBeenLastCalledWith(shown('title'))
    expect(status()).toHaveTextContent('Title copied. Next: price.')
  })

  it('commits an edit in progress when a part is copied', async () => {
    const { user, writeText } = setup()
    open()
    await press(user, 'Edit description')
    const field = screen.getByLabelText('Description')
    await user.clear(field)
    await user.type(field, 'Line one{Enter}Line two')
    await press(user, 'Copy description')
    expect(screen.queryByLabelText('Description')).toBeNull()
    expect(writeText).toHaveBeenLastCalledWith('Line one\nLine two')
    expect(shown('description')).toBe('Line one\nLine two')
  })

  it('selects the text and says so when the clipboard is refused', async () => {
    const { user } = setup(
      vi.fn(async () => {
        throw new Error('refused')
      }),
    )
    open()
    await press(user, 'Copy description')
    expect(status()).toHaveTextContent(
      'Couldn’t copy. Select the text instead.',
    )
    expect(window.getSelection().toString()).toBe(DESCRIPTION)
    expect(button('Copy description')).toBeInTheDocument()
    await press(user, 'Copy price')
    expect(window.getSelection().toString()).toBe('14')
  })

  it('has no title and no Copy title without a name or a subtype', () => {
    open({ ...SHIRT, name: null })
    expect(button('Edit title')).toBeNull()
    expect(button('Copy title')).toBeNull()
    expect(
      screen.getByText('No name: add one to get a title'),
    ).toBeInTheDocument()
    expect(button('Copy description')).toHaveFocus()
  })

  it('names each missing fact', () => {
    open({
      ...SHIRT,
      brand: null,
      color_name: null,
      primary_color: null,
      size: null,
      material: null,
      notes: null,
    })
    const items = within(dialog())
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(items).toEqual([
      'No brand',
      'No color',
      'No size',
      'No material',
      'No notes: look it over',
    ])
    // Nothing to describe: the part stays editable, with nothing to copy.
    expect(button('Edit description')).toBeInTheDocument()
    expect(button('Copy description')).toBeNull()
  })

  it('says nothing about a note that is not there', () => {
    open({ ...SHIRT, notes: null }, { size: null })
    expect(screen.getByText('No notes: look it over')).toBeInTheDocument()
    expect(
      screen.queryByText('Condition is your own note: read it first'),
    ).toBeNull()
  })

  it('asks what was paid when no price is known', async () => {
    const user = userEvent.setup()
    const onAddPaid = vi.fn()
    open({ ...SHIRT, paid: null }, { onAddPaid })
    expect(button('Copy price')).toBeNull()
    await press(user, 'Add what you paid')
    expect(onAddPaid).toHaveBeenCalled()
  })

  it('links to the price field where the page gives an address', () => {
    open({ ...SHIRT, paid: null }, { paidHref: '/admin/closet/g1#price-paid' })
    expect(
      screen.getByRole('link', { name: 'Add what you paid' }),
    ).toHaveAttribute('href', '/admin/closet/g1#price-paid')
  })

  it('has no price line when the price is under $1', () => {
    open({ ...SHIRT, paid: '0.00', product_price: '180.00' })
    expect(button('Copy price')).toBeNull()
    expect(button('Add what you paid')).toBeNull()
    expect(dialog().querySelector('[data-part="price"]')).toBeNull()
  })

  it('takes the profile’s size when the garment has none', () => {
    open({ ...SHIRT, size: null }, { size: 'L' })
    expect(shown('title')).toBe(TITLE.replace('Size M', 'Size L'))
  })

  it('waits for the sizes only when the garment has no size of its own', () => {
    const { rerender } = open({ ...SHIRT, size: null }, { sizes: 'loading' })
    expect(screen.getByText('Loading your sizes…')).toBeInTheDocument()
    expect(button('Copy title')).toBeNull()
    expect(button('Close')).toHaveFocus()
    rerender(sheet({ garment: SHIRT, sizes: 'loading' }))
    expect(screen.queryByText('Loading your sizes…')).toBeNull()
    expect(button('Copy title')).toBeInTheDocument()
  })

  it('drafts without a size when the sizes could not be read', () => {
    open({ ...SHIRT, size: null }, { sizes: 'failed' })
    expect(shown('title')).toBe('Northfold Oxford shirt Heather Navy')
    expect(screen.getByText('Your sizes couldn’t be read')).toBeInTheDocument()
    expect(screen.queryByText('No size')).toBeNull()
  })

  it('says nothing about sizes that failed when the garment has its own', () => {
    open(SHIRT, { sizes: 'failed' })
    expect(screen.queryByText('Your sizes couldn’t be read')).toBeNull()
  })

  it('drops edits and ticks when it closes', async () => {
    const { user } = setup()
    const { rerender } = open()
    await press(user, 'Edit title')
    await user.type(screen.getByLabelText('Title'), ' navy')
    await press(user, 'Copy title')
    rerender(sheet({ garment: null }))
    rerender(sheet({ garment: SHIRT }))
    expect(shown('title')).toBe(TITLE)
    expect(button('Copy title')).toBeInTheDocument()
    expect(status()).toHaveTextContent('')
  })

  it('closes from its Close button', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    open(SHIRT, { onClose })
    await press(user, 'Close')
    expect(onClose).toHaveBeenCalled()
  })

  it.each([
    ['in the order they were tapped', [0, 1]],
    ['the newer one first', [1, 0]],
  ])('keeps both ticks when two writes land %s', async (_, order) => {
    const { user, land } = deferred()
    open()
    await press(user, 'Copy title')
    await press(user, 'Copy description')
    for (const i of order) await land(i)
    expect(button('Copy title, copied')).toBeInTheDocument()
    expect(button('Copy description, copied')).toBeInTheDocument()
    expect(status()).toHaveTextContent('Description copied. Next: price.')
    expect(isPrimary(button('Copy price'))).toBe(true)
  })

  it('gives no tick and keeps focus when a part is edited during its copy', async () => {
    const { user, land } = deferred()
    open()
    await press(user, 'Copy title')
    await press(user, 'Edit title')
    const field = screen.getByLabelText('Title')
    await user.type(field, ' navy')
    await land(0)
    expect(field).toHaveFocus()
    expect(status()).toHaveTextContent('')
    await press(user, 'Done')
    expect(button('Copy title')).toBeInTheDocument()
  })

  it('leaves focus and the status alone when another part is edited during a copy', async () => {
    const { user, land } = deferred()
    open()
    await press(user, 'Copy title')
    await press(user, 'Edit description')
    await land(0)
    expect(screen.getByLabelText('Description')).toHaveFocus()
    expect(status()).toHaveTextContent('')
    expect(button('Copy title, copied')).toBeInTheDocument()
  })

  it('drops a tick when the garment’s text changes under it', async () => {
    const { user } = setup()
    const { rerender } = open()
    await press(user, 'Copy title')
    rerender(sheet({ garment: { ...SHIRT, name: 'Flannel shirt' } }))
    expect(button('Copy title')).toBeInTheDocument()
    expect(button('Copy title, copied')).toBeNull()
  })

  it.each([
    ['Title', 'title', 'No title'],
    ['Description', 'description', 'No description'],
  ])('counts a %s edited to blank as empty', async (label, part, line) => {
    const user = userEvent.setup()
    open()
    await press(user, `Edit ${part}`)
    const field = screen.getByLabelText(label)
    await user.clear(field)
    await user.type(field, '  {Enter} ')
    await press(user, 'Done')
    expect(button(`Copy ${part}`)).toBeNull()
    expect(screen.getByText(line)).toBeInTheDocument()
    expect(button(`Edit ${part}`)).toBeInTheDocument()
    expect(
      screen.queryByText('Condition is your own note: read it first') === null,
    ).toBe(part === 'description')
  })

  it('does not say No title on top of No name', () => {
    open({ ...SHIRT, name: null })
    expect(screen.queryByText('No title')).toBeNull()
    expect(screen.queryByText('No description')).toBeNull()
  })

  it('moves focus from Close to the first Copy button once the sizes are in', () => {
    const bare = { ...SHIRT, size: null }
    const { rerender } = open(bare, { sizes: 'loading' })
    expect(button('Close')).toHaveFocus()
    rerender(sheet({ garment: bare, size: 'L', sizes: 'ready' }))
    expect(button('Copy title')).toHaveFocus()
  })

  it('leaves focus where it is when the sizes arrive and it is not on Close', () => {
    const bare = { ...SHIRT, size: null }
    const { rerender } = open(bare, { sizes: 'loading' })
    button('Close').blur()
    rerender(sheet({ garment: bare, size: 'L', sizes: 'ready' }))
    expect(document.body).toHaveFocus()
  })

  it('selects the number alone by hand', () => {
    open()
    const figure = dialog().querySelector('[data-part="price"]')
    expect(figure).toHaveClass('select-all')
    expect(figure.parentElement).not.toHaveClass('select-all')
  })

  it.each([
    ['navy', 'bg-(--gc-navy)'],
    ['teal', 'bg-muted'],
  ])(
    'grounds a garment with no photo or hex by its family (%s)',
    (color, ground) => {
      open({ ...SHIRT, primary_hex: null, primary_color: color })
      const photo = dialog().querySelector('.listing-photo')
      expect(photo).toHaveClass(ground)
      expect(photo.getAttribute('style')).toBeNull()
    },
  )
})
