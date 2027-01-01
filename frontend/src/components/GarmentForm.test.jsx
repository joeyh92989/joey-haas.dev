import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import GarmentForm, { bodyFrom, formFrom } from './GarmentForm.jsx'

const garment = {
  name: 'Navy oxford',
  category: 'top',
  subtype: null,
  brand: 'Uniqlo',
  primary_color: 'navy',
  primary_hex: '#1f2a44',
  secondary_color: null,
  secondary_hex: null,
  pattern: null,
  material: 'cotton',
  warmth: 2,
  formality: 3,
  seasons: [3, 4, 5],
  notes: null,
  acquired_on: null,
  status: 'untagged',
  back_on: null,
}

describe('GarmentForm state', () => {
  it('keeps an unset graphic flag null through a save', () => {
    expect(formFrom(garment).graphic).toBeNull()
    expect(bodyFrom(formFrom(garment), garment).graphic).toBeNull()
    const plain = { ...garment, graphic: false }
    expect(bodyFrom(formFrom(plain), plain).graphic).toBe(false)
  })

  it('leaves an untouched untagged status to the route, blanks as null', () => {
    const body = bodyFrom({ ...formFrom(garment), notes: '  ' }, garment)
    expect(body).toMatchObject({
      name: 'Navy oxford',
      brand: 'Uniqlo',
      subtype: null,
      notes: null,
      acquired_on: null,
      seasons: [3, 4, 5],
    })
    expect(body).not.toHaveProperty('status')
    expect(body).not.toHaveProperty('back_on')
  })

  it('sends a status chosen on an untagged garment', () => {
    const chosen = { ...formFrom(garment), status: 'listed' }
    expect(bodyFrom(chosen, garment).status).toBe('listed')
  })

  it('leaves out a status and month that did not change', () => {
    for (const saved of [
      { ...garment, status: 'listed' },
      { ...garment, status: 'packed', back_on: '2027-05-01' },
    ]) {
      const body = bodyFrom(formFrom(saved), saved)
      expect(body).not.toHaveProperty('status')
      expect(body).not.toHaveProperty('back_on')
    }
  })

  it('sends back_on as the first of its month, and only while packed', () => {
    const saved = { ...garment, status: 'packed', back_on: '2027-05-01' }
    const packed = formFrom(saved)
    expect(packed.back_on).toBe('2027-05')
    const moved = bodyFrom({ ...packed, back_on: '2027-06' }, saved)
    expect(moved.back_on).toBe('2027-06-01')
    expect(moved).not.toHaveProperty('status')
    expect(bodyFrom({ ...packed, back_on: '' }, saved).back_on).toBeNull()
    expect(bodyFrom({ ...packed, status: 'active' }, saved)).toMatchObject({
      status: 'active',
      back_on: null,
    })
    const active = { ...garment, status: 'active' }
    expect(
      bodyFrom(
        { ...formFrom(active), status: 'packed', back_on: '2027-05' },
        active,
      ),
    ).toMatchObject({ status: 'packed', back_on: '2027-05-01' })
  })

  it('carries brand, store color and size, blanks as null', () => {
    const form = formFrom({ ...garment, color_name: 'Grey Twill', size: 'M' })
    expect(bodyFrom(form, garment)).toMatchObject({
      brand: 'Uniqlo',
      color_name: 'Grey Twill',
      size: 'M',
    })
    expect(
      bodyFrom({ ...form, color_name: ' ', size: '' }, garment),
    ).toMatchObject({
      color_name: null,
      size: null,
    })
  })
})

describe('GarmentForm price paid', () => {
  const renderForm = (extra = {}) => {
    const onSave = vi.fn().mockResolvedValue()
    render(
      <GarmentForm
        garment={{ ...garment, status: 'active', ...extra }}
        onSave={onSave}
        onDelete={vi.fn()}
        busy={false}
      />,
    )
    return onSave
  }

  it('reads paid as a string and sends a blank as null', () => {
    expect(formFrom(garment).paid).toBe('')
    expect(formFrom({ ...garment, paid: '30.00' }).paid).toBe('30.00')
    expect(bodyFrom(formFrom(garment), garment).paid).toBeNull()
    const blank = { ...formFrom(garment), paid: ' ' }
    expect(bodyFrom(blank, garment).paid).toBeNull()
    const paid = { ...garment, paid: '30.00' }
    expect(bodyFrom(formFrom(paid), paid).paid).toBe('30.00')
  })

  it('shows the product price as the placeholder, and says what blank means', () => {
    renderForm({ paid: null, product_price: '40.00' })
    const input = screen.getByRole('spinbutton', { name: 'Price paid' })
    expect(input).toHaveAttribute('placeholder', '40.00')
    expect(input).toHaveValue(null)
    expect(input).toHaveAccessibleDescription(
      'The product price is used when this is blank.',
    )
  })

  it('has no placeholder without a product', () => {
    renderForm({ paid: null, product_price: null })
    expect(
      screen.getByRole('spinbutton', { name: 'Price paid' }),
    ).toHaveAttribute('placeholder', '')
  })

  it('saves a blank as null and a typed value as the string', async () => {
    const onSave = renderForm({ paid: null, product_price: '40.00' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave.mock.calls[0][0].paid).toBeNull()
    await userEvent.type(
      screen.getByRole('spinbutton', { name: 'Price paid' }),
      '25.5',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave.mock.calls[1][0].paid).toBe('25.5')
  })
})

describe('GarmentForm status changed from outside', () => {
  const listed = { ...garment, status: 'listed' }
  const renderForm = (start = listed) => {
    const onSave = vi.fn().mockResolvedValue()
    const form = (next) => (
      <GarmentForm
        garment={next}
        onSave={onSave}
        onDelete={vi.fn()}
        busy={false}
      />
    )
    const { rerender } = render(form(start))
    const save = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Save' }))
      return onSave.mock.lastCall[0]
    }
    return { rerender: (next) => rerender(form(next)), save }
  }

  const status = () => screen.getByRole('combobox', { name: 'Status' })

  it('shows the new status and does not send it back', async () => {
    const { rerender, save } = renderForm()
    rerender({ ...listed, status: 'gone' })
    expect(status()).toHaveValue('gone')
    expect(await save()).not.toHaveProperty('status')
  })

  it('keeps an unsaved name through a status change', async () => {
    const { rerender, save } = renderForm()
    const name = screen.getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Blue oxford')
    rerender({ ...listed, status: 'gone' })
    const body = await save()
    expect(body.name).toBe('Blue oxford')
    expect(body).not.toHaveProperty('status')
  })

  it('keeps an unsaved status choice when another field changes', async () => {
    const { rerender, save } = renderForm()
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Status' }),
      'active',
    )
    rerender({ ...listed, in_hamper: true })
    expect((await save()).status).toBe('active')
  })

  it('follows a sale and then its undo back to listed', async () => {
    const { rerender, save } = renderForm()
    rerender({ ...listed, status: 'gone' })
    expect(status()).toHaveValue('gone')
    rerender({ ...listed })
    expect(status()).toHaveValue('listed')
    expect(await save()).not.toHaveProperty('status')
  })

  it('takes back_on from the garment along with the status', async () => {
    const { rerender, save } = renderForm()
    rerender({ ...listed, status: 'packed', back_on: '2027-05-01' })
    expect(screen.getByLabelText('Back in')).toHaveValue('2027-05')
    const body = await save()
    expect(body).not.toHaveProperty('status')
    expect(body).not.toHaveProperty('back_on')
  })

  it('takes a month changed outside, and does not send the old one', async () => {
    const packed = { ...listed, status: 'packed', back_on: '2027-05-01' }
    const { rerender, save } = renderForm(packed)
    rerender({ ...packed, back_on: '2027-09-01' })
    expect(screen.getByLabelText('Back in')).toHaveValue('2027-09')
    expect(await save()).not.toHaveProperty('back_on')
  })
})
