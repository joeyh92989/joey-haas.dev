import '@testing-library/jest-dom'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithAdminClient } from '../testing/renderWithAdminClient.jsx'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminCopy } from '../content/adminCopy.js'
import { WEEK_READ } from '../testing/weekFixture.js'
import WeekDayDetails from './WeekDayDetails.jsx'

const copy = adminCopy.closetWeek
const TODAY = '2026-11-10'
const [, WORN, PINNED, WAITING, , NONE] = WEEK_READ.days
// Today with a plan that is current, so Wore this is offered.
const TODAY_ROW = { ...PINNED, stale: null }

function show(entry, props = {}) {
  return renderWithAdminClient(
    <MemoryRouter>
      <WeekDayDetails entry={entry} today={TODAY} {...props} />
    </MemoryRouter>,
  )
}

afterEach(() => vi.unstubAllGlobals())

describe('WeekDayDetails read mode', () => {
  it('shows the weather, the rows, the reason and the alternatives, with no edits', () => {
    show(WAITING)
    const plan = WAITING.plan
    expect(
      screen.getByRole('region', { name: adminCopy.closetToday.weather }),
    ).toHaveTextContent(`${plan.weather.low}°`)
    const rows = within(
      screen.getByRole('group', { name: adminCopy.closetToday.outfitBoard }),
    ).getAllByRole('listitem')
    expect(rows).toHaveLength(plan.lead.garments.length)
    expect(screen.getByText(/picked without the model/i)).toBeInTheDocument()
    const alts = screen.getByRole('list', { name: copy.alternatives })
    expect(within(alts).getAllByRole('listitem')).toHaveLength(
      plan.alternatives.length,
    )
    expect(alts).toHaveTextContent(
      plan.alternatives[0].garments.map((g) => g.name).join(' · '),
    )
    for (const word of ['Swap', 'Build around', 'Wore this', 'Not this']) {
      expect(
        screen.queryByRole('button', { name: new RegExp(word) }),
      ).toBeNull()
    }
    expect(
      screen.queryByRole('button', { name: /Wear this instead/ }),
    ).toBeNull()
  })

  it('opens How these were picked as an h3 disclosure with the funnel', async () => {
    show(WAITING)
    const heading = screen.getByRole('heading', {
      level: 3,
      name: new RegExp(copy.howPicked),
    })
    const button = within(heading).getByRole('button')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('table')).toBeNull()
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getByText(copy.rulePicksLine)).toBeInTheDocument()
    expect(
      screen.getByText(adminCopy.closetToday.funnel.stepsNote),
    ).toBeInTheDocument()
  })

  it('says how a model day was ranked from its photos', async () => {
    const lead = { ...WAITING.plan.lead, ranked_by: 'model' }
    const plan = { ...WAITING.plan, lead, photos: { sent: 5, without: 0 } }
    show({ ...WAITING, plan })
    await userEvent.click(screen.getByRole('button', { name: /How these/ }))
    expect(screen.getByText('Ranked from photos: 5 pieces.')).toBeVisible()
  })

  it('hides the disclosure when the plan has no funnel', () => {
    const plan = { ...WAITING.plan, funnel: null }
    show({ ...WAITING, plan })
    expect(screen.queryByText(copy.howPicked)).toBeNull()
  })

  it('lists what was worn on a worn day, not the plan lead', () => {
    show(WORN)
    for (const tile of WORN.worn) {
      expect(screen.getByText(tile.name)).toBeInTheDocument()
    }
    const lead = WORN.plan.lead.garments.find(
      (g) => !WORN.worn.some((w) => w.name === g.name),
    )
    if (lead) expect(screen.queryByText(lead.name)).toBeNull()
    // The state box says it; the body repeats nothing.
    expect(screen.queryByText('Worn')).toBeNull()
    expect(screen.queryByRole('list', { name: copy.alternatives })).toBeNull()
  })

  it('says how many worn pieces are no longer in the closet', () => {
    show(WORN)
    const gone = WORN.plan.worn_garments.length - WORN.worn.length
    expect(gone).toBeGreaterThan(0)
    expect(screen.getByText(copy.wornMissing(gone))).toBeInTheDocument()
  })

  it('says a day with no plan is filled by the weekly plan', () => {
    show(NONE)
    expect(screen.getByText(copy.notPlannedOpen)).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('points a day with no plan on today to Today', () => {
    show({ ...NONE, day: TODAY })
    expect(
      screen.getByRole('link', { name: copy.planOnToday }),
    ).toHaveAttribute('href', '/admin/closet/today')
    expect(screen.queryByText(copy.notPlannedOpen)).toBeNull()
  })
})

describe('Wore this', () => {
  it('is only on today, and not when worn, stale or with a transient piece', () => {
    const { unmount } = show(TODAY_ROW)
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeEnabled()
    unmount()
    for (const entry of [
      WAITING,
      PINNED,
      { ...TODAY_ROW, state: 'worn' },
      { ...TODAY_ROW, plan: null, state: null },
    ]) {
      const { unmount: close } = show(entry)
      expect(screen.queryByRole('button', { name: copy.woreThis })).toBeNull()
      close()
    }
  })

  it('posts the lead as planned, then reports and asks for a re-read', async () => {
    let finish
    const fetchMock = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true, status: 201 })
        }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const onWored = vi.fn()
    show(TODAY_ROW, { onWored })
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()
    await userEvent.click(screen.getByRole('button', { name: copy.woreThis }))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/api\/closet\/wore$/)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      occasion: TODAY_ROW.occasion,
      bike: TODAY_ROW.bike,
      source: 'planned',
      garments: TODAY_ROW.plan.lead.garments.map((g) => ({
        slot: g.slot,
        id: g.id,
      })),
    })
    expect(status).toHaveTextContent(copy.recording)
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeDisabled()
    finish()
    await waitFor(() => expect(status).toHaveTextContent(copy.wore))
    expect(onWored).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull()
  })

  it('stays off when the page says the wear was recorded', () => {
    show(TODAY_ROW, { done: true })
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeDisabled()
  })

  it('comes before How these were picked', () => {
    show({
      ...TODAY_ROW,
      plan: { ...TODAY_ROW.plan, funnel: WAITING.plan.funnel },
    })
    const wore = screen.getByRole('button', { name: copy.woreThis })
    const how = screen.getByRole('button', { name: new RegExp(copy.howPicked) })
    expect(
      wore.compareDocumentPosition(how) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('sends a failure to the page alert and leaves the row as it was', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 500 })),
    )
    const onFail = vi.fn()
    const onWored = vi.fn()
    show(TODAY_ROW, { onFail, onWored })
    await userEvent.click(screen.getByRole('button', { name: copy.woreThis }))
    await waitFor(() => expect(onFail).toHaveBeenCalledWith(copy.woreFailed))
    expect(onWored).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    expect(screen.getByRole('button', { name: copy.woreThis })).toBeEnabled()
  })

  it('treats a network error as a failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network')
      }),
    )
    const onFail = vi.fn()
    show(TODAY_ROW, { onFail })
    await userEvent.click(screen.getByRole('button', { name: copy.woreThis }))
    await waitFor(() => expect(onFail).toHaveBeenCalledWith(copy.woreFailed))
  })
})

describe('WeekDayDetails edit mode', () => {
  const week = { ...WEEK_READ, edit_until: '2026-11-24' }
  const editing = (extra = {}) => ({
    busy: false,
    last: null,
    changes: {},
    onOccasion: vi.fn(),
    onBike: vi.fn(),
    onBackToUsual: vi.fn(),
    onPin: vi.fn(),
    onRedo: vi.fn(),
    onSwap: vi.fn(),
    onAnswer: vi.fn(),
    onUndo: vi.fn(),
    ...extra,
  })

  it('gives an editable day its controls, Swap and answers, without Build around', () => {
    show(WAITING, { week, edit: editing() })
    expect(
      screen.getByRole('group', { name: 'Occasion for Wednesday' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Swap the top 1 on Wednesday' }),
    ).toBeInTheDocument()
    expect(screen.queryByText(adminCopy.closetToday.buildAround)).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Not this day, top 1' }),
    ).toBeInTheDocument()
  })

  it('keeps worn, past and far-off days read only', () => {
    show(WORN, { week, edit: editing() })
    expect(screen.queryByRole('button', { name: /^Swap/ })).toBeNull()
    expect(screen.queryByRole('group', { name: /^Occasion for/ })).toBeNull()
  })

  it('keeps a day past edit_until read only', () => {
    show(WAITING, {
      week: { ...week, edit_until: '2026-11-10' },
      edit: editing(),
    })
    expect(screen.queryByRole('button', { name: /^Swap/ })).toBeNull()
  })

  it('shows what the last write did to this day, with Undo, and "in for the"', async () => {
    const edit = editing({
      last: {
        day: WAITING.day,
        text: 'Pinned Wednesday. A redo keeps it.',
        undo: { kind: 'pin' },
      },
      changes: { [WAITING.day]: { top: 'old shirt' } },
    })
    show(WAITING, { week, edit })
    expect(
      screen.getByText('Pinned Wednesday. A redo keeps it.'),
    ).toBeInTheDocument()
    expect(screen.getByText('in for the old shirt')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(edit.onUndo).toHaveBeenCalled()
  })

  it('says a not-planned day is not planned', () => {
    show(NONE, { week, edit: editing() })
    expect(screen.getByText('Not planned yet.')).toBeInTheDocument()
  })
})
