import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Swatch } from './OutfitSwatches.jsx'

describe('Swatch', () => {
  it('loads the thumbnail rendition, not the 800px photo (#938)', () => {
    const { container } = render(
      <Swatch garment={{ id: 'g1', slot: 'top', image: '/api/x/image?v=1' }} />,
    )
    const src = container.querySelector('img').getAttribute('src')
    expect(src).toContain('/api/x/image?v=1&size=thumb')
  })

  it('falls back to the recorded colour with no photo', () => {
    const { container } = render(
      <Swatch garment={{ id: 'g1', slot: 'top', primary_hex: '#112233' }} />,
    )
    expect(container.querySelector('img')).toBeNull()
  })
})
