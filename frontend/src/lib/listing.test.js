import { describe, expect, it } from 'vitest'
import {
  FLOOR_DOLLARS,
  RATE_PERCENT,
  listingDraft,
  listingFacts,
  suggestedPrice,
} from './listing.js'

// Invented garments only: the repository is public.
const shirt = {
  name: 'Oxford shirt',
  subtype: 'oxford',
  brand: 'Northfold',
  color_name: 'Heather Navy',
  primary_color: 'navy',
  category: 'top',
  size: 'M',
  material: 'Cotton',
  pattern: 'solid',
  notes: 'Small mark on the left cuff.',
}
const empty = {
  name: null,
  subtype: null,
  brand: null,
  color_name: null,
  primary_color: null,
  size: null,
  material: null,
  pattern: null,
  notes: null,
}

describe('listingFacts', () => {
  it('reads each fact, the store’s colour first', () => {
    expect(listingFacts(shirt, 'L')).toEqual({
      name: 'Oxford shirt',
      brand: 'Northfold',
      color: 'Heather Navy',
      size: 'M',
      material: 'Cotton',
      pattern: 'solid',
      notes: 'Small mark on the left cuff.',
    })
  })

  it('gives null for an absent or empty fact', () => {
    const none = {
      name: null,
      brand: null,
      color: null,
      size: null,
      material: null,
      pattern: null,
      notes: null,
    }
    expect(listingFacts(empty, null)).toEqual(none)
    expect(listingFacts({ ...empty, brand: '', notes: '' }, '')).toEqual(none)
  })

  it('falls back to the plain colour and the profile’s size', () => {
    const facts = listingFacts({ ...shirt, color_name: null, size: null }, 'L')
    expect(facts.color).toBe('navy')
    expect(facts.size).toBe('L')
  })
})

describe('listingDraft', () => {
  it('writes the invented example word for word', () => {
    expect(listingDraft(shirt, null)).toEqual({
      title: 'Northfold Oxford shirt Heather Navy Size M',
      description: [
        'Brand: Northfold',
        'Color: Heather Navy',
        'Size: M',
        'Material: Cotton',
        '',
        'Condition: Small mark on the left cuff.',
      ].join('\n'),
      missing: [],
    })
  })

  it.each([
    ["Wren's", 'Wren’s 501 jeans'],
    ['Wren’s', "Wren's 501 jeans"],
  ])('takes either apostrophe as the same (%s)', (brand, name) => {
    expect(listingDraft({ ...shirt, brand, name }, null).title).toBe(
      `${name} Heather Navy Size M`,
    )
  })

  it('never writes the store price', () => {
    const garment = { ...shirt, paid: null, product_price: '180.00' }
    const { title, description } = listingDraft(garment, null)
    expect(`${title}\n${description}`).not.toContain('180')
  })

  it('leaves out brand and colour the name already contains', () => {
    const garment = {
      ...shirt,
      name: 'NORTHFOLD heather navy shirt',
    }
    expect(listingDraft(garment, null).title).toBe(
      'NORTHFOLD heather navy shirt Size M',
    )
  })

  it('does not take part of a word for the whole phrase', () => {
    const garment = {
      ...shirt,
      name: 'Tailored shirt',
      color_name: 'Red',
    }
    expect(listingDraft(garment, null).title).toBe(
      'Northfold Tailored shirt Red Size M',
    )
  })

  it('matches a brand with punctuation', () => {
    const garment = { ...shirt, brand: 'A.B. (Co.)', name: 'a.b. (co.) tee' }
    expect(listingDraft(garment, null).title).toBe(
      'a.b. (co.) tee Heather Navy Size M',
    )
  })

  it.each(['Chinos Size 32', 'Chinos size 32'])(
    'does not repeat a size the name states (%s)',
    (name) => {
      const garment = { ...shirt, brand: null, color_name: null, name }
      const { title } = listingDraft(
        { ...garment, primary_color: null, size: '32' },
        null,
      )
      expect(title).toBe(name)
    },
  )

  it.each(['Chinos 32', 'Chinos Size 320'])(
    'keeps the size when the name only holds part of it (%s)',
    (name) => {
      const garment = { ...shirt, brand: null, color_name: null, name }
      const { title } = listingDraft(
        { ...garment, primary_color: null, size: '32' },
        null,
      )
      expect(title).toBe(`${name} Size 32`)
    },
  )

  it('names the garment by its subtype when it has no name', () => {
    expect(listingDraft({ ...shirt, name: null }, null).title).toBe(
      'Northfold oxford Heather Navy Size M',
    )
  })

  it('has no title with neither name nor subtype', () => {
    const garment = { ...shirt, name: null, subtype: null }
    expect(listingDraft(garment, null).title).toBeNull()
  })

  it.each(['mid', 'outer'])('never writes the category %s', (category) => {
    const { title, description } = listingDraft({ ...shirt, category }, null)
    expect(`${title}\n${description}`).not.toContain(category)
  })

  it('adds a pattern line unless it is solid', () => {
    const { description } = listingDraft({ ...shirt, pattern: 'striped' }, null)
    expect(description).toContain('Material: Cotton\nPattern: striped\n\n')
    expect(
      listingDraft({ ...shirt, pattern: 'Solid' }, null).description,
    ).not.toContain('Pattern')
  })

  it('writes no condition line without notes', () => {
    expect(listingDraft({ ...shirt, notes: null }, null).description).toBe(
      'Brand: Northfold\nColor: Heather Navy\nSize: M\nMaterial: Cotton',
    )
  })

  it('writes the condition alone when there is no other fact', () => {
    const garment = { ...empty, notes: 'No marks.' }
    expect(listingDraft(garment, null).description).toBe('Condition: No marks.')
  })

  it('lists what is missing in a fixed order, never the pattern', () => {
    expect(listingDraft(empty, null)).toEqual({
      title: null,
      description: '',
      missing: ['brand', 'color', 'size', 'material', 'notes'],
    })
  })

  it('does not miss a size the profile gives', () => {
    const { missing } = listingDraft({ ...shirt, size: null }, 'L')
    expect(missing).toEqual([])
  })
})

describe('suggestedPrice', () => {
  const price = (amount, source, basis) => ({
    kind: 'price',
    amount,
    source,
    basis,
  })

  it('keeps the rate and the floor as named numbers', () => {
    expect([RATE_PERCENT, FLOOR_DOLLARS]).toEqual([35, 5])
  })

  it.each([
    ['40.00', '999.00', price(14, 'paid', 'rate')],
    [null, '180.00', price(63, 'store', 'rate')],
    ['10.00', null, price(5, 'paid', 'from')],
    ['4.00', null, price(4, 'paid', 'from')],
    ['50.00', null, price(18, 'paid', 'rate')],
    ['0.00', '180.00', null],
    [null, null, { kind: 'ask' }],
  ])('paid %s, store %s', (paid, product_price, expected) => {
    expect(suggestedPrice({ paid, product_price })).toEqual(expected)
  })

  it.each([
    ['15.00', price(5, 'paid', 'rate')],
    ['14.99', price(5, 'paid', 'from')],
    ['4.99', price(4, 'paid', 'from')],
    ['1.00', price(1, 'paid', 'from')],
    ['0.99', null],
    // 35% is 31.50 exactly; in binary floating point 90 * 0.35 falls short.
    ['90.00', price(32, 'paid', 'rate')],
  ])('paid %s', (paid, expected) => {
    expect(suggestedPrice({ paid, product_price: null })).toEqual(expected)
  })

  it('labels a low store price as the store’s', () => {
    expect(suggestedPrice({ paid: null, product_price: '8.00' })).toEqual(
      price(5, 'store', 'from'),
    )
  })
})
