import { describe, expect, it } from 'vitest'
import { listingLines } from './SellChecklistSheet.jsx'

const garment = { name: 'Pant', brand: 'Duer', material: null, notes: null }
const sizeOf = (g, size) => listingLines(g, size).find(([k]) => k === 'Size')[1]

describe('listingLines size', () => {
  it('reads the garment’s own size before the profile’s', () => {
    expect(sizeOf({ ...garment, size: '32 / 30' }, 'M')).toBe('32 / 30')
  })

  it('falls back to the profile’s size, then says it has none', () => {
    expect(sizeOf({ ...garment, size: null }, 'M')).toBe('M')
    expect(sizeOf({ ...garment, size: null }, null)).toBe('Not on the profile')
  })
})

describe('listingLines whole output', () => {
  const full = {
    name: 'Oxford shirt',
    subtype: 'oxford',
    brand: 'Northfold',
    size: 'M',
    material: 'Cotton',
    notes: 'Small mark on the left cuff.',
    status: 'listed',
  }
  const bare = {
    name: null,
    subtype: 'oxford',
    brand: null,
    size: null,
    material: null,
    notes: null,
    status: 'listed',
  }

  it('lists every fact the garment has, its own size first', () => {
    expect(listingLines(full, 'L')).toEqual([
      ['Item', 'Oxford shirt'],
      ['Brand', 'Northfold'],
      ['Size', 'M'],
      ['Condition', 'Small mark on the left cuff.'],
      ['Material', 'Cotton'],
    ])
  })

  it('takes the profile’s size when the garment has none', () => {
    expect(listingLines({ ...full, size: null }, 'L')[2]).toEqual(['Size', 'L'])
  })

  it.each([null, ''])('names each absent fact (%j)', (empty) => {
    const garment = {
      ...bare,
      name: empty,
      brand: empty,
      size: empty,
      material: empty,
      notes: empty,
    }
    expect(listingLines(garment, null)).toEqual([
      ['Item', 'Unnamed'],
      ['Brand', 'Unknown'],
      ['Size', 'Not on the profile'],
      ['Condition', 'No notes: look it over'],
      ['Material', 'Unknown'],
    ])
  })

  it('asks for details on an untagged garment with no name', () => {
    expect(listingLines({ ...bare, status: 'untagged' }, null)[0]).toEqual([
      'Item',
      'Untagged · add details',
    ])
  })
})
