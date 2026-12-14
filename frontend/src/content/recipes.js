/**
 * The recipe list for the /kitchen pages: every JSON file in ./recipes,
 * sorted by title. Vite-only (import.meta.glob); the prerender reads the same
 * files with fs (scripts/prerender.mjs).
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
