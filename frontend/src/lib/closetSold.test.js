import { describe, expect, it } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { readPrice, soldWords } from './closetSold.js'

const words = adminCopy.closetSold

describe('readPrice', () => {
  it('reads an empty field as no price', () => {
    expect(readPrice('', false)).toEqual({ price: null })
    expect(readPrice('  ', false)).toEqual({ price: null })
  })

  it('refuses what the browser could not read, never as no price', () => {
    expect(readPrice('', true)).toEqual({ error: words.notNumber })
    expect(readPrice('1e3', false)).toEqual({ error: words.notNumber })
  })

  it.each(['0', '0.00', '.0', '0.000', '-5', '-0.5'])(
    'refuses %s as not above 0',
    (text) => {
      expect(readPrice(text, false)).toEqual({ error: words.zero })
    },
  )

  it.each(['1.005', '12.500', '999999.999'])(
    'refuses %s for its decimals',
    (text) => {
      expect(readPrice(text, false)).toEqual({ error: words.cents })
    },
  )

  it.each(['1000000', '1000000.00', '12345678'])(
    'refuses %s as too large',
    (text) => {
      expect(readPrice(text, false)).toEqual({ error: words.tooBig })
    },
  )

  it.each([
    ['45', '45.00'],
    ['12.5', '12.50'],
    ['.5', '0.50'],
    ['12.', '12.00'],
    ['0007.10', '7.10'],
    ['0.01', '0.01'],
    ['999999.99', '999999.99'],
  ])('sends %s as %s', (text, price) => {
    expect(readPrice(text, false)).toEqual({ price })
  })
})

describe('soldWords', () => {
  it('shows the cents the API answered with', () => {
    expect(soldWords('Wool coat', '45.00', { sold_price: '45.00' })).toBe(
      'Sold: Wool coat, $45.00',
    )
    expect(soldWords('Wool coat', '1.00', { sold_price: '1234567.80' })).toBe(
      'Sold: Wool coat, $1,234,567.80',
    )
  })

  it('names the piece alone when no price was sent', () => {
    expect(soldWords('Wool coat', null, { sold_price: null })).toBe(
      'Sold: Wool coat',
    )
    expect(soldWords('Wool coat', null, {})).toBe('Sold: Wool coat')
  })

  it.each([{}, { sold_price: null }])(
    'says the price was not saved when the answer is %o',
    (answer) => {
      expect(soldWords('Wool coat', '45.00', answer)).toBe(
        'Marked sold, but the price wasn’t saved. Undo to try again later.',
      )
    },
  )
})
