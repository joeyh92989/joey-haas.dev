import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import data from '../../content/closet-sandbox.json'
import { CLOSET_SANDBOX as copy } from '../../content/closetSandbox.js'
import PieceCard from './PieceCard.jsx'

const piece = data.pieces.find((p) => p.id === 'graphic-tee')
const slot = {
  slot: 'top',
  range: { strict: [2, 4], used: [1, 5], target: 3, wide: true },
}
const base = {
  piece,
  status: 'ranked',
  rank: 2,
  of: 4,
  score: -7,
  warmthOff: -1,
  formalityOff: 0,
  letIn: [],
  rule: null,
  stillOut: null,
  direction: null,
  graphicPenalty: false,
}
const draw = (row) =>
  render(
    <ul>
      <PieceCard
        row={{ ...base, ...row }}
        slot={slot}
        day={{ occasion: 'office' }}
        constants={data.constants}
      />
    </ul>,
  )

describe('PieceCard', () => {
  it('gives a ranked piece its place, fit, penalty, let in and score', () => {
    draw({ graphicPenalty: true, letIn: ['formality'] })
    const li = screen.getByRole('listitem')
    for (const words of [
      piece.name,
      copy.mark.rank(2, 4),
      copy.fit.warmthOff(-1),
      copy.fit.formalityOnTarget,
      copy.fit.graphicTee(data.constants.graphic_penalty),
      copy.letIn.formality,
      copy.mark.loosened,
      copy.fit.score(-7),
    ])
      expect(li).toHaveTextContent(words)
  })

  it('marks a pick with the word', () => {
    draw({ status: 'picked' })
    expect(screen.getByText(copy.mark.picked)).toBeInTheDocument()
  })

  it('gives a ruled-out piece the rule, the range, and what else holds it', () => {
    draw({
      status: 'out',
      rank: null,
      rule: 'formality',
      direction: 'casual',
      stillOut: 'bike',
    })
    const li = screen.getByRole('listitem')
    expect(li).toHaveTextContent(copy.mark.ruledOut('formality'))
    expect(li).toHaveTextContent(
      copy.out.formality({
        direction: 'casual',
        occasion: 'office',
        formality: piece.formality,
        lo: 1,
        hi: 5,
      }),
    )
    expect(li).toHaveTextContent(copy.anyway.bike)
  })
})
