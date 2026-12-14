/**
 * Words for the /kitchen pages. The recipe list is in ./recipes.js: it uses
 * Vite's import.meta.glob, and this module is also read in plain Node by the
 * prerender (through pages.js), where that does not exist.
 */
export const kitchen = {
  path: '/kitchen',
  title: 'Kitchen',
  lede: 'Recipes I cook at home, scaled and converted on the page.',
  headTitle: 'Kitchen · Joey Haas',
  description:
    'Recipes Joey Haas cooks at home, scaled and converted on the page, with a cook mode that ticks off the steps.',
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
