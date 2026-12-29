import { describe, expect, it } from 'vitest'
import { CLOSET_SANDBOX_PATH } from './closetSandbox.js'
import { intake } from './intake.js'
import { projects } from './projects.js'

describe('projects', () => {
  it('links the intake demo from the My Shelf card, after How it works', () => {
    const labels = projects[0].links.map((link) => link.label)
    expect(projects[0].links).toContainEqual({
      to: '/shelf/intake',
      label: intake.title,
    })
    expect(labels.indexOf(intake.title)).toBe(labels.indexOf('Tour') + 1)
  })

  it('links the closet page from the My Shelf card', () => {
    expect(projects[0].closet).toEqual({
      text: 'The closet is my own tool that picks what I wear, based on the weather, the occasion and whether I’m biking. The demo’s clothes are invented.',
      to: CLOSET_SANDBOX_PATH,
      label: 'Try the closet',
    })
    expect(projects[1].closet).toBeUndefined()
  })

  it('gives every card a strip descriptor and a dated, noted screenshot', () => {
    for (const project of projects) {
      expect(project.tagline).toBeTruthy()
      expect(project.hero.captured).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(project.hero.note).toBeTruthy()
    }
    expect(projects[1].tagline).toBe('A portfolio that ships by pull request')
  })
})
