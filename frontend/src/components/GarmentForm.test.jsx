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
    expect(bodyFrom(formFrom(garment)).graphic).toBeNull()
    expect(bodyFrom(formFrom({ ...garment, graphic: false })).graphic).toBe(
      false,
    )
  })

  it('saves an untagged garment as active, blanks as null', () => {
    const body = bodyFrom({ ...formFrom(garment), notes: '  ' })
    expect(body).toMatchObject({
      name: 'Navy oxford',
      brand: 'Uniqlo',
      subtype: null,
      notes: null,
      acquired_on: null,
      status: 'active',
      back_on: null,
      seasons: [3, 4, 5],
    })
  })

  it('sends back_on as the first of its month, and only while packed', () => {
    const packed = formFrom({
      ...garment,
      status: 'packed',
      back_on: '2027-05-01',
    })
    expect(packed.back_on).toBe('2027-05')
    expect(bodyFrom(packed).back_on).toBe('2027-05-01')
    expect(bodyFrom({ ...packed, status: 'active' }).back_on).toBeNull()
  })

  it('carries brand, store color and size, blanks as null', () => {
    const form = formFrom({ ...garment, color_name: 'Grey Twill', size: 'M' })
    expect(bodyFrom(form)).toMatchObject({
      brand: 'Uniqlo',
      color_name: 'Grey Twill',
      size: 'M',
    })
    expect(bodyFrom({ ...form, color_name: ' ', size: '' })).toMatchObject({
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
    expect(bodyFrom(formFrom(garment)).paid).toBeNull()
    expect(bodyFrom({ ...formFrom(garment), paid: ' ' }).paid).toBeNull()
    expect(bodyFrom(formFrom({ ...garment, paid: '30.00' })).paid).toBe('30.00')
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

  it('saves the new status', async () => {
    const { rerender, save } = renderForm()
    rerender({ ...listed, status: 'gone' })
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('gone')
    expect((await save()).status).toBe('gone')
  })

  it('keeps an unsaved name through a status change', async () => {
    const { rerender, save } = renderForm()
    const name = screen.getByRole('textbox', { name: 'Name' })
    await userEvent.clear(name)
    await userEvent.type(name, 'Blue oxford')
    rerender({ ...listed, status: 'gone' })
    expect(await save()).toMatchObject({ name: 'Blue oxford', status: 'gone' })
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
    expect((await save()).status).toBe('gone')
    rerender({ ...listed })
    expect((await save()).status).toBe('listed')
  })

  it('takes back_on from the garment along with the status', async () => {
    const { rerender, save } = renderForm()
    rerender({ ...listed, status: 'packed', back_on: '2027-05-01' })
    expect(await save()).toMatchObject({
      status: 'packed',
      back_on: '2027-05-01',
    })
  })
})
