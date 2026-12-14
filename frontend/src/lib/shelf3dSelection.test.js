import { describe, expect, it } from 'vitest'
import { SHAPES } from './shelf3dLayout.js'
import {
  INITIAL_SELECTION,
  SELECT_Z,
  SELECT_ROT_Y,
  caseTarget,
  escapeStep,
  selectionReducer,
} from './shelf3dSelection.js'

/** The outline hull's growth per side, in scene units (1 unit = 10 cm). */
const OUTLINE_OFFSET = 0.028

const run = (state, ...actions) => actions.reduce(selectionReducer, state)

describe('selectionReducer', () => {
  it('starts idle', () => {
    expect(INITIAL_SELECTION).toEqual({ hoveredId: null, selectedId: null })
  })

  it('idle -> hovered -> idle', () => {
    const hovered = run(INITIAL_SELECTION, { type: 'hover', id: 1 })
    expect(hovered.hoveredId).toBe(1)
    expect(run(hovered, { type: 'unhover', id: 1 })).toEqual(INITIAL_SELECTION)
  })

  it('unhover of a different case leaves the hover alone', () => {
    const s = run(INITIAL_SELECTION, { type: 'hover', id: 1 })
    expect(selectionReducer(s, { type: 'unhover', id: 2 })).toBe(s)
  })

  it('hovered -> selected and idle -> selected (touch)', () => {
    const viaHover = run(
      INITIAL_SELECTION,
      { type: 'hover', id: 1 },
      { type: 'select', id: 1 },
    )
    expect(viaHover.selectedId).toBe(1)
    const viaTap = run(INITIAL_SELECTION, { type: 'select', id: 2 })
    expect(viaTap.selectedId).toBe(2)
  })

  it('selecting another case moves the selection', () => {
    const s = run(
      INITIAL_SELECTION,
      { type: 'select', id: 1 },
      { type: 'select', id: 2 },
    )
    expect(s.selectedId).toBe(2)
  })

  it('deselect (empty space) and escape clear the selection', () => {
    const selected = run(INITIAL_SELECTION, { type: 'select', id: 1 })
    expect(selectionReducer(selected, { type: 'deselect' }).selectedId).toBe(
      null,
    )
    expect(selectionReducer(selected, { type: 'escape' }).selectedId).toBe(null)
  })

  it('escape also puts back a pulled case', () => {
    const s = run(
      INITIAL_SELECTION,
      { type: 'hover', id: 2 },
      { type: 'select', id: 1 },
      { type: 'escape' },
    )
    expect(s).toEqual({ hoveredId: null, selectedId: null })
    const pulled = run(INITIAL_SELECTION, { type: 'hover', id: 2 })
    expect(selectionReducer(pulled, { type: 'escape' }).hoveredId).toBe(null)
  })

  it('deselect keeps the hover', () => {
    const s = run(
      INITIAL_SELECTION,
      { type: 'hover', id: 2 },
      { type: 'select', id: 1 },
      { type: 'deselect' },
    )
    expect(s).toEqual({ hoveredId: 2, selectedId: null })
  })

  it('returns the same object when nothing changes', () => {
    expect(selectionReducer(INITIAL_SELECTION, { type: 'deselect' })).toBe(
      INITIAL_SELECTION,
    )
    expect(selectionReducer(INITIAL_SELECTION, { type: 'escape' })).toBe(
      INITIAL_SELECTION,
    )
  })

  it('ignores unknown actions', () => {
    expect(selectionReducer(INITIAL_SELECTION, { type: 'nope' })).toBe(
      INITIAL_SELECTION,
    )
  })
})

describe('caseTarget', () => {
  const state = { hoveredId: 2, selectedId: 3 }

  it('rests at zero with ink', () => {
    expect(caseTarget(state, 1)).toEqual({ z: 0, rotY: 0, outline: 'ink' })
  })

  it('hover pulls forward with accent', () => {
    expect(caseTarget({ hoveredId: 2, selectedId: null }, 2)).toEqual({
      z: 0.35,
      rotY: 0,
      outline: 'accent',
    })
  })

  it('hover pulls nothing while another case is selected', () => {
    expect(caseTarget({ hoveredId: 2, selectedId: 3 }, 2)).toEqual({
      z: 0,
      rotY: 0,
      outline: 'ink',
    })
  })

  it('selected pulls further, turns 35 degrees, highlights', () => {
    const t = caseTarget(state, 3)
    expect(t.z).toBe(1.85)
    expect(t.rotY).toBeCloseTo(0.61)
    expect(t.outline).toBe('highlight')
  })

  it('hovered and selected shows selected', () => {
    expect(caseTarget({ hoveredId: 3, selectedId: 3 }, 3).outline).toBe(
      'highlight',
    )
    expect(caseTarget({ hoveredId: 3, selectedId: 3 }, 3).z).toBe(1.85)
  })

  it('null ids never match', () => {
    expect(caseTarget(INITIAL_SELECTION, null)).toEqual({
      z: 0,
      rotY: 0,
      outline: 'ink',
    })
  })
})

describe('selected case clearance', () => {
  // Case backs share one plane. Selected, a case moves SELECT_Z forward and
  // turns so its +x face shows; its back corner swings toward the camera. It
  // must still clear the deepest resting front plus both outline hulls.
  const deepest = Math.max(...Object.values(SHAPES).map((s) => s.size[2]))
  it.each(Object.entries(SHAPES))(
    'the %s case turned back corner clears the neighbours',
    (_name, { size: [w, , d] }) => {
      const backCorner =
        d / 2 +
        SELECT_Z -
        (d / 2) * Math.cos(SELECT_ROT_Y) -
        (w / 2) * Math.sin(SELECT_ROT_Y)
      expect(backCorner).toBeGreaterThanOrEqual(deepest + 2 * OUTLINE_OFFSET)
    },
  )
})

describe('escapeStep', () => {
  const idle = INITIAL_SELECTION
  it('undoes a shown case before the zoom, and the zoom before a hover', () => {
    expect(escapeStep({ hoveredId: null, selectedId: 1 }, true)).toBe(
      'selection',
    )
    expect(escapeStep({ hoveredId: 2, selectedId: null }, true)).toBe('zoom')
    expect(escapeStep(idle, true)).toBe('zoom')
  })

  it('puts back a pulled case when there is no zoom, and does nothing when idle', () => {
    expect(escapeStep({ hoveredId: 2, selectedId: null }, false)).toBe(
      'selection',
    )
    expect(escapeStep(idle, false)).toBe('none')
  })
})
