import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import AddBar from './AddBar.jsx'

function renderBar(props = {}) {
  return render(
    <AddBar
      searchable
      value=""
      onChange={() => {}}
      onSubmit={() => {}}
      onPhotos={() => {}}
      onFile={() => {}}
      onLinks={() => {}}
      onScan={() => {}}
      inputRef={{ current: null }}
      {...props}
    />,
  )
}

// The bar's ways in are told apart by a word and a glyph of their own (#674).
describe('AddBar glyphs', () => {
  it('gives every way in its own glyph', () => {
    renderBar()
    const glyphs = ['Add from photos', /file/i, /link/i, /scan/i].map(
      (name) =>
        screen
          .getByRole('button', { name })
          .querySelector('[aria-hidden="true"]').textContent,
    )
    expect(new Set(glyphs).size).toBe(glyphs.length)
    expect(glyphs).not.toContain('▦')
  })

  it('keeps glyphs out of the placeholder', () => {
    const { unmount } = renderBar()
    expect(screen.getByRole('searchbox')).toHaveAttribute(
      'placeholder',
      'Search to add',
    )
    unmount()
    renderBar({ searchable: false, onChange: vi.fn() })
    expect(screen.getByRole('textbox', { name: 'Add' })).toHaveAttribute(
      'placeholder',
      'Add a piece',
    )
  })
})
