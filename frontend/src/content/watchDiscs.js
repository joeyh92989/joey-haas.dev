// The words of the disc shelf views page (pages/WatchDiscs.jsx). The tab
// order is the order here.

/** The three views: tab label, the line over the list, the empty sentence. */
export const DISC_VIEWS = [
  {
    key: 'unwatched',
    label: 'Unwatched',
    about: 'Discs with no finished watch and no seen-before rating.',
    empty: {
      title: 'No unwatched discs.',
      line: 'Every disc has a finished watch or a seen-before rating.',
    },
  },
  {
    key: 'upgrade',
    label: 'Worth upgrading',
    about:
      'DVDs. A Blu-ray or 4K copy would be a step up. Only the format is known, so no price is shown.',
    empty: {
      title: 'No DVDs on the shelf.',
      line: 'Every disc is a Blu-ray or a 4K UHD.',
    },
  },
  {
    key: 'on_service',
    label: 'Also on a service',
    about: 'Discs you could stream on Prime, HBO Max or Disney+ instead.',
    empty: {
      title: 'None of your discs are on a service right now.',
      line: 'The pool covers Prime, HBO Max and Disney+ and is rebuilt weekly.',
    },
  },
]

/** The service tab before the weekly pool build has run. */
export const POOL_EMPTY = {
  title: 'The streaming pool is empty.',
  line: 'The weekly build has not run yet, so no disc can be checked against a service.',
  action: { label: 'Open Jobs', to: '/admin/jobs' },
}

/** The page header's line. */
export const PAGE_LINE = 'Three ways to look at the movie discs you own.'

/** The load failure's own words. */
export const LOAD_FAILED = 'Could not load the discs.'

/** The list is cut at the API's cap: how many of how many it shows. */
export const cutOff = (shown, total) =>
  `Showing the first ${shown} of ${total} discs.`

/** The line over the service list: when the pool was last built. */
export const poolBuilt = (day) => `Streaming pool last built ${day}.`

/** The disclosure over the discs that cannot be checked. */
export const skippedSummary = (count) =>
  `${count} ${count === 1 ? 'disc is' : 'discs are'} skipped: no TMDB link`

/** Under that list. */
export const SKIPPED_HELP =
  'Link a disc to TMDB on its page and it joins the next weekly build.'

/** The credit for the availability data, after the TMDB one. */
export const JUSTWATCH_CREDIT = 'Streaming availability from JustWatch'
