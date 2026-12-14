import { useId, useState } from 'react'
import { useParams } from 'react-router'
import PageHeader from '../components/PageHeader.jsx'
import IngredientList from '../components/IngredientList.jsx'
import RecipeSteps from '../components/RecipeSteps.jsx'
import StatTile, { StatTiles } from '../components/StatTile.jsx'
import { Button } from '../components/ui/button.jsx'
import { Card } from '../components/ui/card.jsx'
import {
  KITCHEN_CHIPS,
  KITCHEN_CONTROLS,
  KITCHEN_NOTES,
  KITCHEN_PROGRESS_BAR,
  KITCHEN_STATUS,
} from '../components/kitchenClasses.js'
import {
  CTL_LABEL,
  CTL_ROW_WIDE,
  PRESSED_FILL,
} from '../components/shelfClasses.js'
import { kitchen, recipeBySlug } from '../content/kitchen.js'
import { doneCount, minutes, servingsAt, yieldWord } from '../lib/kitchen.js'
import { useStepChecklist } from '../lib/useStepChecklist.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { useWakeLock } from '../lib/useWakeLock.js'
import NotFound from './NotFound.jsx'

const FACTORS = [0.5, 1, 2]
const SYSTEMS = [
  { value: 'imperial', label: kitchen.imperial },
  { value: 'metric', label: kitchen.metric },
]

/**
 * One row of chips in the controls card: a visible label that names the
 * `role="group"` beside it.
 *
 * @param {object} props
 * @param {string} props.label
 * @param {import('react').ReactNode} props.children
 */
function ChipRow({ label, children }) {
  const id = useId()
  return (
    <div className={CTL_ROW_WIDE}>
      <span id={id} className={CTL_LABEL}>
        {label}
      </span>
      <div role="group" aria-labelledby={id} className={KITCHEN_CHIPS}>
        {children}
      </div>
    </div>
  )
}

/**
 * @param {object} props
 * @param {boolean} props.pressed
 * @param {() => void} props.onClick
 * @param {string} [props.className]
 * @param {import('react').ReactNode} props.children
 */
function Chip({ pressed, onClick, className = '', children }) {
  return (
    <Button
      variant="chip"
      size="chip"
      className={`chip tap-phone ${className}`.trim()}
      aria-pressed={pressed}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

/**
 * @param {object} props
 * @param {NonNullable<ReturnType<typeof recipeBySlug>>} props.recipe
 */
function RecipeView({ recipe }) {
  const { slug, title, steps } = recipe
  usePageTitle(kitchen.recipeHeadTitle(title))
  const [factor, setFactor] = useState(1)
  const [system, setSystem] = useState('imperial')
  const { checked, toggle, reset } = useStepChecklist(slug)
  const done = doneCount(steps, checked)
  // Starts on when this recipe already has ticks; the key resets it per recipe.
  const [cook, setCook] = useState(() => done > 0)
  const { supported, error } = useWakeLock(cook)

  const makes = servingsAt(recipe.servings, factor)

  return (
    <section className="kitchen">
      <PageHeader
        trail={[
          { label: kitchen.breadcrumbRoot, to: '/kitchen' },
          { label: title },
        ]}
        title={title}
        lede={recipe.summary}
      />
      <StatTiles balanced>
        <StatTile label={kitchen.prep} value={minutes(recipe.prepMin)} />
        <StatTile label={kitchen.cook} value={minutes(recipe.cookMin)} />
        <StatTile
          label={kitchen.makes}
          value={makes}
          detail={yieldWord(recipe.yieldLabel, makes)}
        />
      </StatTiles>
      <Card className={KITCHEN_CONTROLS} data-print="hide">
        <ChipRow label={kitchen.scaleLabel}>
          {FACTORS.map((f, i) => (
            <Chip key={f} pressed={factor === f} onClick={() => setFactor(f)}>
              {kitchen.scales[i]}
            </Chip>
          ))}
        </ChipRow>
        <ChipRow label={kitchen.unitsLabel}>
          {SYSTEMS.map((s) => (
            <Chip
              key={s.value}
              pressed={system === s.value}
              onClick={() => setSystem(s.value)}
            >
              {s.label}
            </Chip>
          ))}
        </ChipRow>
        <ChipRow label={kitchen.cookModeLabel}>
          <Chip
            pressed={cook}
            onClick={() => setCook((on) => !on)}
            className={PRESSED_FILL}
          >
            {kitchen.cookModeLabel}
          </Chip>
        </ChipRow>
      </Card>
      <p role="status" className={KITCHEN_STATUS} data-print="hide">
        {cook && (!supported || error) ? kitchen.wakeLockNote : ''}
      </p>

      <h2>{kitchen.ingredients}</h2>
      <IngredientList
        ingredients={recipe.ingredients}
        factor={/** @type {0.5 | 1 | 2} */ (factor)}
        system={/** @type {'imperial' | 'metric'} */ (system)}
      />

      <h2>{kitchen.steps}</h2>
      {cook && (
        <div className={KITCHEN_PROGRESS_BAR} data-print="hide">
          <p role="status" className="m-0">
            {kitchen.progress(done, steps.length)}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="tap-phone"
            disabled={done === 0}
            onClick={reset}
          >
            {kitchen.startOver}
          </Button>
        </div>
      )}
      <RecipeSteps
        steps={steps}
        cook={cook}
        checked={checked}
        onToggle={toggle}
      />

      {recipe.notes?.length > 0 && (
        <>
          <h2>{kitchen.notes}</h2>
          <ul className={KITCHEN_NOTES}>
            {recipe.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/**
 * The /kitchen/:slug recipe page. A thin guard: an unknown slug is Not found
 * before any page hook runs; otherwise `RecipeView` is keyed by slug so
 * moving between recipes resets scale, units and Cook mode.
 */
export default function KitchenRecipe() {
  const { slug } = useParams()
  const recipe = recipeBySlug(slug ?? '')
  if (!recipe) return <NotFound />
  return <RecipeView key={slug} recipe={recipe} />
}
