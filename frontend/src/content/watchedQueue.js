/**
 * Words for /shelf/queue, the public "This week" page (#1071): the films and
 * shows queued for this week. Title, year, poster, film or show, and a state
 * are all the page shows.
 */
export const watchedQueue = {
  path: '/shelf/queue',
  title: 'This week',
  headTitle: 'This week · My Shelf',
  lede: 'The films and shows I’ve queued for this week, three at most. The queue is rebuilt every Monday night.',
  description:
    'The films and shows I’ve queued for this week, three at most, rebuilt every Monday night.',
  /** The empty state: one sentence, no action. */
  empty: 'Nothing queued yet. The queue builds on Monday nights.',
  /** What an entry is, by the API's `media_type`. */
  kinds: { film: 'Film', show: 'Show' },
  /** A state in words, by the API's `state`. */
  states: {
    up_next: 'Up next',
    watched: 'Watched this week',
    paused: 'Paused',
  },
}
