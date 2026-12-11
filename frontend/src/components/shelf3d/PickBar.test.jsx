import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import PickBar from './PickBar.jsx'

describe('PickBar', () => {
  it('draws the catalogue number with CatalogueNumber at 12px or more (#791)', () => {
    const { container } = render(
      <PickBar
        title="Dune"
        number={7}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onShow={vi.fn()}
      />,
    )
    const no = container.querySelector('[aria-hidden="true"].font-mono')
    expect(no).toHaveTextContent('No. 007')
    expect(no).toHaveClass('text-xs')
    expect(no.className).not.toMatch(/0\.6875rem/)
  })

  it('draws no number when there is none', () => {
    const { container } = render(
      <PickBar
        title="Dune"
        number={null}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onShow={vi.fn()}
      />,
    )
    expect(container).not.toHaveTextContent('No.')
  })
})
