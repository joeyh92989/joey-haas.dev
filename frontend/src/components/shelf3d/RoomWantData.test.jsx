import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const read = vi.hoisted(() => ({ value: null, enabled: null }))
vi.mock('../../lib/useSnapshotThenLive.js', () => ({
  useSnapshotThenLive: (name, options) => {
    read.enabled = options?.enabled
    return read.value
  },
}))

import { RoomWantProvider, useRoomWant } from './RoomWantData.jsx'

function Probe() {
  const want = useRoomWant()
  return <p data-testid="v">{want ? JSON.stringify(want.counts) : 'none'}</p>
}

const row = (title) => ({ title, platform: 'Switch' })

describe('RoomWantProvider', () => {
  it('counts each bay from the groups the panel lists, so the box and the panel agree', () => {
    read.value = {
      data: {
        buy_now: [row('A'), row('B')],
        preorders: [],
        later: [row('C')],
        not_on_cartridge: [row('D')],
      },
      failed: false,
      retry: vi.fn(),
    }
    render(
      <RoomWantProvider>
        <Probe />
      </RoomWantProvider>,
    )
    expect(JSON.parse(screen.getByTestId('v').textContent)).toEqual({
      buy_now: 2,
      preorders: 0,
      later: 1,
    })
  })

  it('stays mounted when disabled, reads nothing and gives null', () => {
    read.value = { data: null, failed: false, retry: vi.fn() }
    const { rerender } = render(
      <RoomWantProvider enabled={false}>
        <Probe />
      </RoomWantProvider>,
    )
    expect(read.enabled).toBe(false)
    expect(screen.getByTestId('v').textContent).toBe('none')
    rerender(
      <RoomWantProvider enabled>
        <Probe />
      </RoomWantProvider>,
    )
    expect(read.enabled).toBe(true)
  })
})
