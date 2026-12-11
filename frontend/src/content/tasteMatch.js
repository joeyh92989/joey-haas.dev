/**
 * Words for /shelf/taste, the Taste Match page (#861, D2 in
 * docs/planning/2026-12-10-shelf-playful-design.md). The page only compares
 * tags; it says so, and never claims more than the tags show.
 */
export const tasteMatch = {
  path: '/shelf/taste',
  title: 'Taste Match',
  headTitle: 'Taste Match · My Shelf',
  lede: 'Pick 3 to 5 games from my shelf. You get an overlap score for your picks, and three more games from the shelf that share their tags.',
  description:
    'Pick 3 to 5 games from my shelf and see how many tags they share, with three more games from the shelf that fit.',
  /** Fewest and most picks: a score needs 3; the page holds 5. */
  min: 3,
  max: 5,

  picks: {
    heading: 'Your picks',
    count: (n, max) => `${n} of ${max}`,
    none: 'Nothing picked yet.',
    empty: 'Empty.',
    noTags: 'No tags',
    remove: 'Remove',
    status: (n, min, max) => {
      if (n === 0) return `Pick ${min} to ${max} games to see a score.`
      if (n < min) return `${n} picked. Pick ${min - n} more to see a score.`
      if (n < max) return `${n} picked. You can add ${max - n} more.`
      return `${max} picked. That’s the most: remove one to swap.`
    },
  },

  picker: {
    label: 'Add a game from my shelf',
    placeholder: 'Title or tag',
    resultsLabel: 'Games to add',
    add: 'Add',
    none: 'No game on the shelf matches that.',
    count: (n) => `${n} ${n === 1 ? 'game' : 'games'}`,
    showing: (shown, total) =>
      `Showing ${shown} of ${total}. Keep typing to narrow it.`,
    browse: (n) => `Browse all ${n} games`,
    hideBrowse: 'Hide the full list',
  },

  result: {
    heading: 'What they share',
    // One line for an empty page, one for a first pick.
    waitNone: 'Nothing to compare yet.',
    waitNoneMore: 'Add a game and its tags show here.',
    waitMore: (n) =>
      n === 1
        ? 'Add 2 more games to get a score.'
        : 'Add 1 more game to get a score.',
    headline: (band, score) => `${band}: ${score}% overlap`,
    live: (n, score, band) => `${n} picked. Overlap ${score} percent. ${band}.`,
  },

  /** The score's words: 45 and up, 20 to 44, under 20 (measured on the shelf). */
  bands: {
    close: {
      title: 'Close picks',
      line: 'Your picks have a lot of tags in common.',
    },
    some: {
      title: 'Some common ground',
      line: 'Your picks share some tags and differ on the rest.',
    },
    eclectic: {
      title: 'Eclectic picks',
      line: 'Your picks share few tags, so they cover a lot of the shelf.',
    },
    none: {
      title: 'Eclectic picks',
      line: 'Your picks share no tags, so they cover a lot of the shelf.',
    },
  },

  grid: {
    caption: 'Which of your picks carries each tag',
    tagHeader: 'Tag',
    countHeader: 'Picks with the tag',
    yes: 'Yes',
    no: 'No',
    weight: (w) => `counts ${w}`,
    all: (n) => `All ${n}`,
    some: (k, n) => `${k} of ${n}`,
    key: 'A square means the game has the tag.',
    keyAll: 'A highlighted row is a tag every pick has.',
    noTagsAtAll:
      'None of your picks has a tag yet, so there is nothing to compare.',
  },

  matches: {
    heading: 'Three more from my shelf',
    headingFew: 'More from my shelf',
    intro: 'Rated games I own that share the most tags with your picks.',
    none: 'No rated game on my shelf shares a tag with these picks.',
    shares: 'Shares',
  },

  arrival: {
    shown: 'Showing the picks from this link.',
    dropped: (n) =>
      n === 1
        ? 'One game in the link isn’t on the shelf now.'
        : `${n} games in the link aren’t on the shelf now.`,
    extra: (max) => `Only the first ${max} are shown.`,
    restart: 'Start with my own picks',
  },

  actions: {
    copy: 'Copy link to these picks',
    copied: 'Link copied.',
    clear: 'Clear picks',
    fallbackLabel: 'Copy this link',
    fallbackHelp: 'Copying didn’t work here. Select the link and copy it.',
  },

  method: {
    summary: 'How the score works',
    paragraphs: [
      'Each game on my shelf carries a few tags I chose: play style, setting and tone. The score compares your picks two at a time and averages how many tags each pair shares. Play style counts most and tone least.',
      'It compares tags and nothing else, so two games can feel alike and still score low. Random picks usually land under 25%.',
    ],
  },

  /** The snapshot is the page's only data: there is no live read to fall back on. */
  loading: 'Loading the shelf…',
  missing:
    'The shelf is not available right now, so there is nothing to pick from. Try again in a minute.',
}
