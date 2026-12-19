import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { kitchen } from '../content/kitchen.js'
import SiteFooter from './SiteFooter.jsx'

function renderFooter(signedIn, extra = {}) {
  render(
    <MemoryRouter>
      <SiteFooter signedIn={signedIn} {...extra} />
    </MemoryRouter>,
  )
  return within(screen.getByRole('contentinfo'))
}

describe('SiteFooter', () => {
  it('credits the year and keeps the site links', () => {
    const footer = renderFooter(false)
    expect(screen.getByRole('contentinfo')).toHaveTextContent(
      `© ${new Date().getFullYear()} Joey Haas`,
    )
    expect(footer.getByRole('link', { name: 'Now' })).toHaveAttribute(
      'href',
      '/now',
    )
    if (kitchen.enabled) {
      expect(footer.getByRole('link', { name: 'Kitchen' })).toHaveAttribute(
        'href',
        '/kitchen',
      )
    } else {
      // Hidden since #1262.
      expect(footer.queryByRole('link', { name: 'Kitchen' })).toBeNull()
    }
    expect(footer.getByRole('link', { name: 'Colophon' })).toHaveAttribute(
      'href',
      '/colophon',
    )
    expect(footer.getByRole('link', { name: 'Stats' })).toHaveAttribute(
      'href',
      '/stats',
    )
    expect(footer.getByRole('link', { name: 'GitHub' })).toBeInTheDocument()
  })

  it('marks GitHub and LinkedIn as rel=me', () => {
    const footer = renderFooter(false)
    for (const name of ['GitHub', 'LinkedIn']) {
      const rel = footer.getByRole('link', { name }).getAttribute('rel')
      expect(rel.split(' ')).toContain('me')
    }
  })

  it('offers sign-in when signed out', () => {
    const footer = renderFooter(false)
    expect(footer.getByRole('link', { name: 'Sign in' })).toBeInTheDocument()
    expect(footer.queryByRole('link', { name: 'Admin' })).toBeNull()
  })

  it('links the admin when signed in', () => {
    const footer = renderFooter(true)
    expect(footer.getByRole('link', { name: 'Admin' })).toHaveAttribute(
      'href',
      '/admin',
    )
    expect(footer.queryByRole('link', { name: 'Sign in' })).toBeNull()
  })

  it('does not link Denver, which is gone', () => {
    renderFooter(false)
    const credit = screen
      .getByRole('contentinfo')
      .querySelector('.footer-credit')
    expect(within(credit).queryByRole('link', { name: 'Denver' })).toBeNull()
    expect(credit.textContent).toMatch(
      kitchen.enabled
        ? /Daily game · Kitchen · Colophon · Stats$/
        : /Daily game · Colophon · Stats$/,
    )
  })
})
