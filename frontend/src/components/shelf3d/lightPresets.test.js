import { describe, expect, it } from 'vitest'
import {
  LIGHT_CHOICES,
  PRESET_NAMES,
  lampDefault,
  presetAt,
} from './lightPresets.js'

describe('presetAt (#856)', () => {
  it.each([
    [0, 'night'],
    [5, 'night'],
    [6, 'morning'],
    [14, 'morning'],
    [15, 'golden'],
    [17, 'golden'],
    [18, 'dusk'],
    [20, 'dusk'],
    [21, 'night'],
    [23, 'night'],
  ])('hour %i is %s', (hour, name) => {
    expect(presetAt(hour)).toBe(name)
  })

  it('names Auto then the four presets', () => {
    expect(PRESET_NAMES).toEqual(['morning', 'golden', 'dusk', 'night'])
    expect(LIGHT_CHOICES).toEqual(['auto', ...PRESET_NAMES])
  })
})

describe('lampDefault (#1257)', () => {
  it.each([
    ['morning', false],
    ['golden', true],
    ['dusk', true],
    ['night', true],
  ])('the lamp is %s -> %s until switched', (preset, on) => {
    expect(lampDefault(preset)).toBe(on)
  })
})
