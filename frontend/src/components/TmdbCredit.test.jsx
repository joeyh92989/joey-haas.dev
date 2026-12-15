import '@testing-library/jest-dom'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import TmdbCredit from './TmdbCredit.jsx'

describe('TmdbCredit', () => {
  it('carries the credit verbatim, as one link to themoviedb.org', () => {
    render(<TmdbCredit />)
    const link = screen.getByRole('link', {
      name: 'This product uses the TMDB API but is not endorsed or certified by TMDB',
    })
    expect(link).toHaveAttribute('href', 'https://www.themoviedb.org')
    expect(link.closest('p').textContent).toBe(link.textContent)
  })

  it('is set in the smallest type', () => {
    render(<TmdbCredit />)
    expect(screen.getByRole('link').closest('p').className).toMatch(
      /(^|\s)text-xs(\s|$)/,
    )
  })
})
