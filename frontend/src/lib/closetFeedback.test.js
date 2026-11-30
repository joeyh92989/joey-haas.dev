import { describe, expect, it } from 'vitest'
import {
  answerKinds,
  changedSlots,
  describeChange,
  feedbackBody,
  undoText,
} from './closetFeedback.js'

const g = (slot, id, name) => ({ slot, id, name })
const planOf = (garments, relaxed) => ({ lead: { garments }, relaxed })
const BEFORE = planOf([
  g('top', 't1', 'navy oxford'),
  g('bottom', 'b1', 'grey chinos'),
  g('shoes', 's1', 'white sneakers'),
])

describe('answerKinds', () => {
  it('lists the four answers with the occasion named on never', () => {
    expect(answerKinds('wfh')).toEqual([
      { kind: 'not_today', label: 'Not today' },
      { kind: 'never_for_occasion', label: 'Never for WFH' },
      { kind: 'too_cold', label: 'Too cold' },
      { kind: 'too_warm', label: 'Too warm' },
    ])
  })
})

describe('feedbackBody', () => {
  it('carries a day for the day-bound answers, never for never-for', () => {
    expect(feedbackBody('t1', 'not_today', undefined, '2026-12-02')).toEqual({
      garment_id: 't1',
      kind: 'not_today',
      day: '2026-12-02',
    })
    expect(
      feedbackBody('t1', 'never_for_occasion', 'office', '2026-12-02'),
    ).toEqual({
      garment_id: 't1',
      kind: 'never_for_occasion',
      occasion: 'office',
    })
  })

  it('sends an occasion only for never, and no day', () => {
    expect(feedbackBody('t1', 'never_for_occasion', 'office')).toEqual({
      garment_id: 't1',
      kind: 'never_for_occasion',
      occasion: 'office',
    })
    expect(feedbackBody('t1', 'too_warm', 'office')).toEqual({
      garment_id: 't1',
      kind: 'too_warm',
    })
  })
})

describe('describeChange', () => {
  const info = { kind: 'not_today', slot: 'top', oldName: 'navy oxford' }

  it('says a piece was swapped', () => {
    const after = planOf([
      g('top', 't2', 'grey tee'),
      g('bottom', 'b1', 'grey chinos'),
      g('shoes', 's1', 'white sneakers'),
    ])
    const out = describeChange(BEFORE, after, info)
    expect(out.text).toBe('Swapped the top: you said not today.')
    expect(out.slots).toEqual(['top'])
  })

  it('says no other piece fits when the slot empties', () => {
    const after = planOf([
      g('bottom', 'b1', 'grey chinos'),
      g('shoes', 's1', 'white sneakers'),
    ])
    const out = describeChange(BEFORE, after, info)
    expect(out.text).toBe('No other top fits today: you said not today.')
  })

  it('adds the steps the re-plan relaxed, not the ones already relaxed', () => {
    const before = planOf(BEFORE.lead.garments, { top: ['season'] })
    const after = planOf(
      [
        g('top', 't2', 'grey tee'),
        g('bottom', 'b1', 'grey chinos'),
        g('shoes', 's1', 'white sneakers'),
      ],
      { top: ['season', 'formality'], shoes: ['untagged'] },
    )
    expect(describeChange(before, after, info).text).toBe(
      'Swapped the top: you said not today. Few tops fit, so formality was widened. Few shoes fit, so pieces missing details were used.',
    )
  })

  it('suggests checking the warmth on too cold and too warm', () => {
    const after = planOf([
      g('top', 't2', 'grey tee'),
      g('bottom', 'b1', 'grey chinos'),
      g('shoes', 's1', 'white sneakers'),
    ])
    expect(
      describeChange(BEFORE, after, { ...info, kind: 'too_cold' }).text,
    ).toBe(
      "Swapped the top: you said too cold. Closet now suggests checking the navy oxford's warmth.",
    )
    expect(
      describeChange(BEFORE, after, { ...info, kind: 'too_warm' }).text,
    ).toContain('you said too warm')
  })

  it('names the occasion on never', () => {
    const after = planOf([
      g('top', 't2', 'grey tee'),
      g('bottom', 'b1', 'grey chinos'),
      g('shoes', 's1', 'white sneakers'),
    ])
    expect(
      describeChange(BEFORE, after, {
        ...info,
        kind: 'never_for_occasion',
        occasion: 'office',
      }).text,
    ).toBe('Swapped the top: you said never for Office.')
  })

  it('names any other slot that changed', () => {
    const after = planOf([
      g('top', 't2', 'grey tee'),
      g('bottom', 'b2', 'jeans'),
      g('shoes', 's2', 'loafers'),
    ])
    const out = describeChange(BEFORE, after, info)
    expect(out.text).toBe(
      'Swapped the top: you said not today. Also new: bottom, shoes.',
    )
    expect(out.slots).toEqual(['top', 'bottom', 'shoes'])
  })

  it('on a 200 says it was already turned down, with no warmth hint', () => {
    const after = planOf([
      g('top', 't2', 'grey tee'),
      g('bottom', 'b1', 'grey chinos'),
      g('shoes', 's1', 'white sneakers'),
    ])
    expect(
      describeChange(BEFORE, after, {
        ...info,
        kind: 'too_cold',
        existed: true,
      }).text,
    ).toBe('The navy oxford was already turned down.')
  })
})

describe('changedSlots', () => {
  it('is empty for the same lead', () => {
    expect(changedSlots(BEFORE, BEFORE)).toEqual([])
  })
})

describe('undoText', () => {
  it('says the piece is back', () => {
    expect(
      undoText(
        planOf([g('top', 't2', 'grey tee')]),
        BEFORE,
        'top',
        't1',
        'navy oxford',
      ),
    ).toBe('Undone. The navy oxford is back. Also new: bottom, shoes.')
  })

  it('says only Undone when the piece did not return', () => {
    const now = planOf([g('top', 't2', 'grey tee')])
    expect(undoText(now, now, 'top', 't1', 'navy oxford')).toBe('Undone.')
  })
})
