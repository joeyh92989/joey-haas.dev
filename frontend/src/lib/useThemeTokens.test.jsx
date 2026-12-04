import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useThemeTokens } from './useThemeTokens.js'

afterEach(() => {
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.style.cssText = ''
})

describe('useThemeTokens', () => {
  it('re-reads the tokens after data-theme flips', async () => {
    const root = document.documentElement
    root.dataset.theme = 'dark'
    root.style.setProperty('--text', '#eee')
    root.style.setProperty('--sunken', '#000')
    const { result } = renderHook(() => useThemeTokens())
    expect(result.current.outline).toBe('#000')

    await act(async () => {
      root.dataset.theme = 'light'
    })
    expect(result.current.outline).toBe('#eee')
  })
})
