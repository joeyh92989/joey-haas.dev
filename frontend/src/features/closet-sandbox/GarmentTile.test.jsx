import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import data from '../../content/closet-sandbox.json'
import { drawingColors } from '../../lib/sandbox.js'
import GarmentTile from './GarmentTile.jsx'

describe('GarmentTile', () => {
  it('draws every piece in the file, hidden from a screen reader', () => {
    for (const piece of data.pieces) {
      const { container, unmount } = render(<GarmentTile piece={piece} />)
      const svg = container.querySelector('svg')
      expect(svg, piece.id).toHaveAttribute('aria-hidden', 'true')
      expect(svg.querySelector('path'), piece.id).not.toBeNull()
      expect(svg).toHaveAttribute('fill', piece.primary_hex)
      expect(svg).toHaveAttribute(
        'stroke',
        drawingColors(piece.primary_hex).outline,
      )
      unmount()
    }
  })
})
