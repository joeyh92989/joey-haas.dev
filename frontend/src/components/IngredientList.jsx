import { scaleIngredient } from '../lib/recipeScale.js'
import { ingredientGroups, unitWord } from '../lib/kitchen.js'
import {
  KITCHEN_AMOUNT,
  KITCHEN_GROUP_HEAD,
  KITCHEN_GROUPS,
  KITCHEN_ING_ROW,
  KITCHEN_ITEM,
  KITCHEN_LIST,
} from './kitchenClasses.js'

/**
 * A recipe's ingredients as a ledger: amount and unit in a fixed mono
 * column, the item and its prep beside it. Groups sit under an `h3`. The
 * page renders the section's `h2`.
 *
 * @param {object} props
 * @param {{ group?: string, amount?: number | null, amountMax?: number | null, unit?: string | null, item: string, prep?: string }[]} props.ingredients
 * @param {0.5 | 1 | 2} props.factor
 * @param {'imperial' | 'metric'} props.system
 */
export default function IngredientList({ ingredients, factor, system }) {
  return (
    <div className={KITCHEN_GROUPS}>
      {ingredientGroups(ingredients).map(({ group, items }) => (
        <div key={group ?? ''}>
          {group && <h3 className={KITCHEN_GROUP_HEAD}>{group}</h3>}
          <ul role="list" className={`kitchen-ingredients ${KITCHEN_LIST}`}>
            {items.map((ing, i) => {
              const { amount, unit } = scaleIngredient(ing, factor, system)
              const word = unitWord(unit, amount)
              return (
                <li key={i} className={KITCHEN_ING_ROW}>
                  <span className={KITCHEN_AMOUNT}>
                    {amount === null ? '' : word ? `${amount} ${word}` : amount}
                  </span>{' '}
                  <span className={KITCHEN_ITEM}>
                    {ing.prep ? `${ing.item}, ${ing.prep}` : ing.item}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </div>
  )
}
