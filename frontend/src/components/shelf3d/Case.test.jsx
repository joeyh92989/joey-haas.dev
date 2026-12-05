import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const cover = vi.hoisted(() => vi.fn(() => null))
vi.mock('@react-three/fiber', () => ({ useFrame: () => {} }))
vi.mock('./Outlined.jsx', () => ({ default: () => null }))
vi.mock('./useCoverTexture.js', () => ({ useCoverTexture: cover }))
// Stable, like the real context's actions.
const actions = vi.hoisted(() => ({
  hover: () => {},
  unhover: () => {},
  select: () => {},
}))
vi.mock('./SelectionContext.jsx', () => ({
  useShelfSelectionActions: () => actions,
}))

import Case from './Case.jsx'

const slot = {
  id: 'a',
  position: [0, 0, 0],
  size: [1, 1.7, 1.35],
  shape: 'box',
}
const tokens = {
  surface: '#445566',
  bg: '#000000',
  line: '#111111',
  outline: '#222222',
  accent: '#333333',
  highlight: '#444444',
}

afterEach(() => {
  document.body.style.cursor = ''
  cover.mockClear()
})

describe('Case', () => {
  it('leaves the cursor alone when an unhovered case stops matching', () => {
    const { rerender } = render(<Case slot={slot} tokens={tokens} matched />)
    document.body.style.cursor = 'pointer' // another case owns it
    rerender(<Case slot={slot} tokens={tokens} matched={false} />)
    expect(document.body.style.cursor).toBe('pointer')
  })

  it('resets the cursor when the hovered case stops matching', () => {
    const { rerender } = render(
      <Case slot={slot} tokens={tokens} matched hovered />,
    )
    document.body.style.cursor = 'pointer'
    rerender(<Case slot={slot} tokens={tokens} matched={false} hovered />)
    expect(document.body.style.cursor).toBe('')
  })

  it('never asks for a cover on an unmatched case', () => {
    render(
      <Case slot={slot} tokens={tokens} matched={false} hovered selected />,
    )
    expect(cover.mock.calls.every(([, opts]) => opts.active === false)).toBe(
      true,
    )
  })
})
