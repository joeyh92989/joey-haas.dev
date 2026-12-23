/**
 * Words for the /kitchen pages. The recipe list is in ./recipes.js: it uses
 * Vite's import.meta.glob, and this module is also read in plain Node by the
 * prerender (through pages.js), where that does not exist.
 */
/**
 * Kitchen is hidden until it has real recipes (#1262): `enabled` gates the
 * `/kitchen` routes, the STATIC_PAGES row (prerender, sitemap, search), the
 * More menu and footer links, and the prerendered recipe heads. While false,
 * `/kitchen` and `/kitchen/<slug>/` render the NotFound page. Nothing else
 * was deleted.
 *
 * To re-enable:
 * 1. Set `enabled: true` below, and `KITCHEN_ENABLED = True` in
 *    `backend/analytics/domain.py` (a backend test compares the two). A new
 *    recipe also adds its slug to `KITCHEN_RECIPES` there.
 * 2. Add the `/kitchen` rewrite back in `render.yaml` (source `/kitchen`,
 *    destination `/kitchen/index.html`); the `render.yaml rewrites` test
 *    fails until you do.
 * 3. Restore the changelog bullet (dated the day it returns): "[Kitchen]
 *    (/kitchen): a small recipe box. Each recipe scales to half or double,
 *    switches between imperial and metric, and has a cook mode that keeps
 *    the screen awake and lets you tick off the steps as you go. It prints
 *    cleanly too. Find it under More and in the footer."
 *    (docs/planning/2026-12-19-hide-kitchen-design.md has the text.)
 */
export const kitchen = {
  enabled: false,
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
