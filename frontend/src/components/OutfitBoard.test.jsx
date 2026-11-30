import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import OutfitBoard, { boardLayout } from './OutfitBoard.jsx'

const g = (slot, id) => ({
  slot,
  id,
  name: id,
  primary_hex: '#334455',
  image: null,
})

describe('OutfitBoard', () => {
  it('lays out outer, mid and top, then bottom, then shoes; the rest aside', () => {
    const { rows, aside } = boardLayout([
      g('shoes', 's'),
      g('accessory', 'a'),
      g('top', 't'),
      g('bottom', 'b'),
      g('outer', 'o'),
    ])
    expect(rows.map((r) => r.map((p) => p.id))).toEqual([
      ['o', 't'],
      ['b'],
      ['s'],
    ])
    expect(aside.map((p) => p.id)).toEqual(['a'])
  })

  it('draws only the small, decorative form', () => {
    const { container } = render(
      <OutfitBoard garments={[g('top', 't'), g('bottom', 'b')]} />,
    )
    const board = container.querySelector('.outfit-board')
    expect(board).toHaveAttribute('data-size', 'small')
    expect(board).toHaveAttribute('aria-hidden', 'true')
    expect(board.querySelectorAll('.outfit-piece')).toHaveLength(2)
    expect(board.querySelector('button')).toBeNull()
  })
})
