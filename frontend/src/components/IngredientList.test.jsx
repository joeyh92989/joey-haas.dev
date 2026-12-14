import '@testing-library/jest-dom'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { recipeBySlug } from '../content/kitchen.js'
import { axeViolations } from '../lib/axe.test-util.js'
import IngredientList from './IngredientList.jsx'

const cornbread = recipeBySlug('cast-iron-skillet-cornbread')
const harissa = recipeBySlug('sheet-pan-harissa-chickpeas-and-carrots')

const FIXTURE = [
  { group: 'Dry', amount: 1, unit: 'cup', item: 'flour' },
  { group: 'Wet', amount: 2, unit: 'tbsp', item: 'butter', prep: 'melted' },
  { group: 'Dry', amount: 1, unit: 'tsp', item: 'salt' },
]

/** The row for an item: its li. */
const row = (name) =>
  screen.getByText((text) => text.startsWith(name)).closest('li')

describe('IngredientList', () => {
  it('shows the cornbread cups as written at 1x imperial', () => {
    render(
      <IngredientList
        ingredients={cornbread.ingredients}
        factor={1}
        system="imperial"
      />,
    )
    expect(row('all-purpose flour')).toHaveTextContent('1 cup')
    expect(row('yellow cornmeal')).toHaveTextContent('¾ cup')
  })

  it('doubles at 2x', () => {
    render(
      <IngredientList
        ingredients={cornbread.ingredients}
        factor={2}
        system="imperial"
      />,
    )
    expect(row('all-purpose flour')).toHaveTextContent('2 cups')
    expect(row('yellow cornmeal')).toHaveTextContent('1½ cups')
  })

  it('converts to grams in metric', () => {
    render(
      <IngredientList
        ingredients={cornbread.ingredients}
        factor={1}
        system="metric"
      />,
    )
    expect(row('all-purpose flour')).toHaveTextContent('120 g')
  })

  it('writes a range and scales both ends', () => {
    const { unmount } = render(
      <IngredientList
        ingredients={harissa.ingredients}
        factor={1}
        system="imperial"
      />,
    )
    expect(row('carrots')).toHaveTextContent('1–1½ lb')
    unmount()
    render(
      <IngredientList
        ingredients={harissa.ingredients}
        factor={2}
        system="imperial"
      />,
    )
    expect(row('carrots')).toHaveTextContent('2–3 lb')
  })

  it('writes a whole item with no unit word and shows the prep after the item', () => {
    render(
      <IngredientList
        ingredients={harissa.ingredients}
        factor={1}
        system="imperial"
      />,
    )
    const lemon = harissa.ingredients.find((i) => i.unit === 'whole')
    const li = row(lemon.item)
    expect(li.firstElementChild).toHaveTextContent(/^1$/)
    expect(li).toHaveTextContent(`1 ${lemon.item}`)
    expect(row('chickpeas')).toHaveTextContent(
      'chickpeas, 15 oz, drained and patted dry',
    )
  })

  it('leaves the amount cell empty for an ingredient with no amount', () => {
    const noAmount = harissa.ingredients.find((i) => i.amount == null)
    render(
      <IngredientList
        ingredients={harissa.ingredients}
        factor={1}
        system="imperial"
      />,
    )
    const li = row(noAmount.item)
    expect(li.firstElementChild).toBeEmptyDOMElement()
    expect(li).toHaveTextContent(noAmount.item)
  })

  it('renders an h3 per named group, in order, and none for a flat list', () => {
    const { unmount } = render(
      <IngredientList ingredients={FIXTURE} factor={1} system="imperial" />,
    )
    const heads = screen.getAllByRole('heading', { level: 3 })
    expect(heads.map((h) => h.textContent)).toEqual(['Dry', 'Wet'])
    const dry = screen.getAllByRole('list')[0]
    expect(within(dry).getAllByRole('listitem')).toHaveLength(2)
    unmount()
    render(
      <IngredientList
        ingredients={[{ amount: 1, unit: 'cup', item: 'x' }]}
        factor={1}
        system="imperial"
      />,
    )
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('spaces the groups apart in one wrapper', () => {
    const { container } = render(
      <IngredientList ingredients={FIXTURE} factor={1} system="imperial" />,
    )
    const heads = screen.getAllByRole('heading', { level: 3 })
    expect(heads[0].parentElement.parentElement).toBe(
      heads[1].parentElement.parentElement,
    )
    expect(container.querySelector('h3.first\\:mt-0')).toBeNull()
  })

  it('carries the print hook and has no axe violations', async () => {
    const { container } = render(
      <IngredientList ingredients={FIXTURE} factor={1} system="imperial" />,
    )
    expect(container.querySelector('.kitchen-ingredients')).not.toBeNull()
    expect(await axeViolations(container)).toEqual([])
  })
})
