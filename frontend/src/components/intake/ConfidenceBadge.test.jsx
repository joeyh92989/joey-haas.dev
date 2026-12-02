import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import ConfidenceBadge from './ConfidenceBadge.jsx'

const WORD = { exact: 'Exact', probable: 'Probable', check: 'Check' }

describe('ConfidenceBadge', () => {
  it.each([
    ['exact', 'Exact'],
    ['probable', 'Probable'],
    ['check', 'Check'],
    ['owned', 'On shelf'],
  ])('says %s as a word, never colour alone', (state, word) => {
    const { container } = render(<ConfidenceBadge state={state} />)
    expect(screen.getByText(word)).toHaveClass('conf', `conf-${state}`)
    expect(container.textContent).toBe(word)
  })

  it('runs green, amber, red from Exact to Probable to Check (#665)', () => {
    const ink = (state) => {
      render(<ConfidenceBadge state={state} />)
      return screen.getByText(WORD[state]).className
    }
    expect(ink('exact')).toContain('text-(--ok-text)')
    expect(ink('probable')).toContain('text-(--badge)')
    expect(ink('check')).toContain('text-(--accent-text)')
  })

  it('draws nothing for a state with no confidence', () => {
    const { container } = render(<ConfidenceBadge state="typed" />)
    expect(container).toBeEmptyDOMElement()
  })
})
