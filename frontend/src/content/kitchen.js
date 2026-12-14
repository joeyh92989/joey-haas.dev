/**
 * Words and data for the /kitchen pages: the recipe list (every JSON file
 * in ./recipes, sorted by title) and the page copy.
 */
const modules = import.meta.glob('./recipes/*.json', {
  eager: true,
  import: 'default',
})

export const recipes = Object.values(modules).sort((a, b) =>
  a.title.localeCompare(b.title),
)

/** @param {string} slug */
export function recipeBySlug(slug) {
  return recipes.find((r) => r.slug === slug)
}

export const kitchen = {
  title: 'Kitchen',
  lede: 'Recipes I cook at home, scaled and converted on the page.',
  headTitle: 'Kitchen · Joey Haas',
  recipeHeadTitle: (/** @type {string} */ title) =>
    `${title} · Kitchen · Joey Haas`,
  breadcrumbRoot: 'Kitchen',
  count: (/** @type {number} */ shown, /** @type {number} */ total) =>
    shown === total
      ? `${total} ${total === 1 ? 'recipe' : 'recipes'}`
      : `${shown} of ${total} recipes`,
  tagLabel: 'Tag',
  scaleLabel: 'Scale',
  unitsLabel: 'Units',
  cookModeLabel: 'Cook mode',
  scales: [
    { factor: 0.5, label: '0.5×' },
    { factor: 1, label: '1×' },
    { factor: 2, label: '2×' },
  ],
  imperial: 'Imperial',
  metric: 'Metric',
  wakeLockNote: 'Your browser couldn’t keep the screen awake.',
  progress: (/** @type {number} */ done, /** @type {number} */ total) =>
    `${done} of ${total} steps done`,
  startOver: 'Start over',
  step: (/** @type {number} */ n) => `Step ${n}`,
  ingredients: 'Ingredients',
  steps: 'Steps',
  notes: 'Notes',
  prep: 'Prep',
  cook: 'Cook',
  makes: 'Makes',
}
