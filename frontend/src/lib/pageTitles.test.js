import { describe, expect, it } from 'vitest'
import { pageName, titleLookup } from './pageTitles.js'

const ID = '0b7c6f3e-1111-4c1c-9a50-000000000001'
const titles = titleLookup([
  { g: 'shelf', title: 'Hades', href: `/shelf/${ID}/` },
  {
    g: 'comics',
    title: 'Saga',
    href: '/shelf/0b7c6f3e-2222-4c1c-9a50-000000000002/',
  },
  {
    g: 'shelf',
    title: 'Celeste',
    href: '/shelf/celeste/',
    id: '0b7c6f3e-3333-4c1c-9a50-000000000003',
  },
  {
    g: 'comics',
    title: 'Saga',
    href: '/shelf/saga/',
    id: '0b7c6f3e-2222-4c1c-9a50-000000000002',
  },
])

describe('pageName', () => {
  it('names /kitchen and a recipe page by the recipe title', () => {
    expect(pageName(null, '/kitchen')).toBe('Kitchen')
    expect(pageName(null, '/kitchen/cast-iron-skillet-cornbread')).toBe(
      'Cast-Iron Skillet Cornbread · Kitchen',
    )
    expect(pageName(null, '/kitchen/gone')).toBe('/kitchen/gone')
  })

  it('names an item by its title, matching the slash-less server path', () => {
    expect(pageName(titles, `/shelf/${ID}`)).toBe('Hades')
  })

  it('names the site’s fixed pages so no row is a bare path', () => {
    expect(pageName(null, '/')).toBe('Home')
    expect(pageName(null, '/shelf')).toBe('My Shelf')
    expect(pageName(null, '/projects')).toBe('Projects')
  })

  it('names year and month pages like the pages themselves', () => {
    expect(pageName(null, '/shelf/year/2026')).toBe('2026 in review')
    expect(pageName(null, '/shelf/journal/2026-10')).toBe(
      'October 2026 · My Shelf',
    )
  })

  it('names a comic issue and edition after the series', () => {
    const saga = '0b7c6f3e-2222-4c1c-9a50-000000000002'
    expect(pageName(titles, `/shelf/${saga}/12`)).toBe('Saga · issue 12')
    expect(pageName(titles, `/shelf/${saga}/ed-1-6`)).toBe(
      'Saga · collected edition',
    )
  })

  it('names slug item, issue and book paths (#479)', () => {
    expect(pageName(titles, '/shelf/celeste')).toBe('Celeste')
    expect(pageName(titles, '/shelf/saga/12')).toBe('Saga · issue 12')
    expect(pageName(titles, '/shelf/saga/vol-1')).toBe(
      'Saga · collected edition',
    )
    expect(pageName(titles, '/shelf/saga/ed-1-6')).toBe(
      'Saga · collected edition',
    )
    expect(pageName(titles, '/shelf/saga/nonsense')).toBe(
      '/shelf/saga/nonsense',
    )
  })

  it('names historical uuid rows through the index id', () => {
    expect(
      pageName(titles, '/shelf/0b7c6f3e-3333-4c1c-9a50-000000000003'),
    ).toBe('Celeste')
    expect(
      pageName(titles, '/spine/0b7c6f3e-3333-4c1c-9a50-000000000003'),
    ).toBe('Celeste')
    expect(
      pageName(titles, '/spine/0b7c6f3e-2222-4c1c-9a50-000000000002/vol-1'),
    ).toBe('Saga · collected edition')
  })

  it('reads an old /spine path as its /shelf page', () => {
    expect(pageName(titles, `/spine/${ID}`)).toBe('Hades')
    expect(pageName(null, '/spine/year/2025')).toBe('2025 in review')
    expect(pageName(titles, '/spine/old-page')).toBe('/spine/old-page')
    expect(pageName(titles, '/spine/next')).toBe('My Shelf · What’s next')
  })

  it('falls back to the path: no index, unknown item, other groups', () => {
    expect(pageName(null, `/shelf/${ID}`)).toBe(`/shelf/${ID}`)
    expect(
      pageName(titles, '/shelf/0b7c6f3e-9999-4c1c-9a50-000000000009'),
    ).toBe('/shelf/0b7c6f3e-9999-4c1c-9a50-000000000009')
    expect(pageName(titles, '/old-page')).toBe('/old-page')
  })
})
