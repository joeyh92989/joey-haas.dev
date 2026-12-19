// @ts-check
import { daily } from '../content/daily.js'
import { kitchen } from '../content/kitchen.js'

/**
 * The pages under the masthead's More: one list that feeds the desktop panel
 * (MoreMenu) and the phone sheet's More group, so they cannot drift apart.
 *
 * Each item: `to`, `label`, `desc` (the second line in the panel),
 * `sheetLabel` (the phone sheet's row, when it reads differently) and
 * `underlinesMore: false` for a page More should not take the underline for.
 * Daily game is a My Shelf tab (My Shelf owns /daily), so on it My Shelf
 * keeps the underline and More does not.
 *
 * @returns {{to: string, label: string, desc: string, sheetLabel?: string,
 *   underlinesMore?: boolean}[]}
 */
export function moreItems() {
  return [
    {
      to: '/now',
      label: 'Now',
      desc: 'What I am playing and what is next',
    },
    {
      to: '/stats',
      label: 'Stats',
      desc: 'Views and visitors, counted by the site',
    },
    {
      to: daily.path,
      label: 'Daily game',
      desc: 'One small game a day',
      underlinesMore: false,
    },
    ...(kitchen.enabled
      ? [
          {
            to: kitchen.path,
            label: kitchen.title,
            desc: 'Recipes I cook at home',
          },
        ]
      : []),
    {
      to: '/colophon',
      label: 'Colophon',
      desc: 'How this site is built',
    },
  ]
}

/**
 * Whether a pathname is a nav item's page or nested under it.
 *
 * @param {string} pathname
 * @param {string} to
 */
export function isUnder(pathname, to) {
  const path = pathname.replace(/\/+$/, '') || '/'
  return path === to || path.startsWith(`${to}/`)
}
