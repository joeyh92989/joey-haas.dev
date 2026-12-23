import { describe, expect, it } from 'vitest'
import { undoMarks } from './volumeEdits.js'

const ID = '11111111-1111-1111-1111-111111111111'
const ref = (number) => ({ item_id: ID, number })

describe('undoMarks (#1301)', () => {
  it('names the marks the press moved, and hands back what it cleared', () => {
    const issues = [{ ...ref(1), read_on: '2025-07-04' }]
    expect(
      undoMarks('owned', true, {
        cleared: { read_on: '2026-01-02', issues },
        newly_read: [ref(2)],
        newly_unread: [ref(1)],
      }),
    ).toEqual({
      owned: true,
      read_on: null,
      restore: {
        read_on: '2026-01-02',
        issues,
        unread: [ref(2)],
        reread: [ref(1)],
      },
    })
  })

  it('sends no book date when the press cleared none', () => {
    expect(
      undoMarks('read', false, {
        cleared: { read_on: null, issues: [] },
        newly_read: [ref(1), ref(2)],
        newly_unread: [],
      }),
    ).toEqual({
      read: false,
      read_on: null,
      restore: { issues: [], unread: [ref(1), ref(2)], reread: [] },
    })
  })
})
