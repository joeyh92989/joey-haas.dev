import '@testing-library/jest-dom'
import { screen, waitFor } from '@testing-library/react'
import { renderWithAdminClient } from '../../testing/renderWithAdminClient.jsx'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { entry, fakeIntakeApi, KINDS } from '../../lib/intake.test-util.js'
import CheckStep from './CheckStep.jsx'

const seedPiece = (id, state = 'typed') =>
  entry(id, state, {
    kind: 'garment',
    photo_id: `p-${id}`,
    payload: {
      name: `Tee ${id}`,
      category: 'top',
      primary_color: 'red',
      image: 'held',
      seed: { source: 'duer', order_id: 'O1' },
    },
  })

function step(entries, options = {}) {
  const api = fakeIntakeApi({
    ...options,
    garments: [],
    sittings: [{ id: 's1', area: 'closet', kind: 'garment', entries }],
  })
  renderWithAdminClient(
    <CheckStep
      sitting={{
        id: 's1',
        area: 'closet',
        kind: 'garment',
        photos: [],
        entries,
      }}
      kinds={KINDS}
      onEntry={vi.fn()}
      onBack={vi.fn()}
      onNext={vi.fn()}
      next="Add 2 to the closet"
      headingRef={{ current: null }}
    />,
  )
  return api
}

afterEach(() => vi.unstubAllGlobals())

describe('Check for a closet sitting from a file', () => {
  it('shows a card for each piece and says what happens to them next', async () => {
    step([seedPiece('e1'), seedPiece('e2')])
    expect(await screen.findByText('From the file · 2')).toBeVisible()
    expect(screen.getAllByRole('img')).toHaveLength(2)
    expect(screen.getByText(/wait in the tag queue/)).toBeVisible()
  })

  it('does not show a piece that was removed or marked not owned', async () => {
    step([seedPiece('e1'), seedPiece('e2', 'ignored')])
    expect(await screen.findByText('From the file · 1')).toBeVisible()
    expect(screen.queryByRole('img', { name: 'Tee e2' })).toBeNull()
  })

  it('keeps the photographed pieces’ check for a sitting with none from a file', async () => {
    step([])
    expect(
      await screen.findByText(/Nothing left to check one at a time/),
    ).toBeVisible()
    expect(screen.queryByText(/From the file/)).toBeNull()
  })

  it('shows pasted links as link cards, with the link hint', async () => {
    const linkPiece = entry('l1', 'typed', {
      kind: 'garment',
      photo_id: 'p-l1',
      candidates: [],
      payload: {
        name: 'Linked Tee',
        image: 'held',
        link: { url: 'https://shop.test/products/t', state: 'resolved' },
        seed: { source: 'link' },
      },
    })
    step([linkPiece])
    expect(await screen.findByText('From links · 1')).toBeVisible()
    expect(screen.queryByText(/From the file/)).toBeNull()
    expect(
      screen.getByText(/Pieces from links wait in the tag queue/),
    ).toBeVisible()
  })

  it('runs one photo loop for a sitting with file and link pieces', async () => {
    const pending = (id, extra) =>
      entry(id, 'typed', {
        kind: 'garment',
        photo_id: null,
        candidates: [],
        payload: {
          name: id,
          image: 'pending',
          seed: { source: 'duer', image_url: `https://cdn.test/${id}.jpg` },
          ...extra,
        },
      })
    const api = step(
      [
        pending('f1'),
        pending('l1', {
          link: { url: 'https://shop.test/p', state: 'resolved' },
        }),
      ],
      { seedImages: () => ({ entries: [], pending: 0 }) },
    )
    expect(await screen.findByText('From the file · 1')).toBeVisible()
    expect(screen.getByText('From links · 1')).toBeVisible()
    await waitFor(() =>
      expect(api.calls('POST', /seed-images$/)).toHaveLength(1),
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(api.calls('POST', /seed-images$/)).toHaveLength(1)
  })
})

// #664: a refusal answers to the owner's edit, not to a photo arriving.
describe('Check refusals on a closet sitting', () => {
  it('keeps a refusal when a fetched photo lands, and clears it on an edit', async () => {
    const user = userEvent.setup()
    const piece = entry('e1', 'typed', {
      kind: 'garment',
      photo_id: null,
      payload: {
        name: 'Crew',
        category: 'top',
        primary_color: 'red',
        image: 'pending',
        link: { url: 'https://shop.test/p', state: 'resolved', via: 'shopify' },
        seed: { source: 'link', row: { chosen: '11' } },
      },
    })
    const fetched = {
      ...piece,
      photo_id: 'p-e1',
      payload: { ...piece.payload, image: 'held' },
    }
    fakeIntakeApi({
      garments: [],
      sittings: [
        { id: 's1', area: 'closet', kind: 'garment', entries: [piece] },
      ],
      seedImages: () => ({ entries: [fetched], pending: 0 }),
    })
    const onEntry = vi.fn()
    const onEntryEdited = vi.fn()
    renderWithAdminClient(
      <CheckStep
        sitting={{
          id: 's1',
          area: 'closet',
          kind: 'garment',
          photos: [],
          entries: [piece],
        }}
        kinds={KINDS}
        refusals={{ e1: { color_name: 'Choose this piece’s colour first' } }}
        onEntry={onEntry}
        onEntryEdited={onEntryEdited}
        onBack={vi.fn()}
        onNext={vi.fn()}
        next="Add 1 to the closet"
        headingRef={{ current: null }}
      />,
    )
    expect(
      await screen.findByText('Choose this piece’s colour first'),
    ).toHaveAttribute('role', 'alert')
    await waitFor(() => expect(onEntry).toHaveBeenCalled())
    expect(onEntry.mock.calls[0][0]).toEqual(fetched)
    expect(onEntryEdited).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: /^Remove/ }))
    await user.click(
      await screen.findByRole('button', { name: 'Yes, remove it' }),
    )
    await waitFor(() => expect(onEntryEdited).toHaveBeenCalled())
  })
})
