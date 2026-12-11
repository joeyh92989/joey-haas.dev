/**
 * The words of the "Save card" button (#863): its four labels, what the
 * live region says, and the card's file names.
 */
export const libraryCard = {
  labels: {
    idle: 'Save card',
    working: 'Drawing…',
    done: 'Saved',
    failed: 'Failed. Retry',
  },
  /** Polite live-region text; an empty string says nothing. */
  announce: {
    idle: '',
    working: '',
    done: 'Card saved.',
    failed: 'The card could not be drawn.',
  },
  gameFile: (key) => `${key}-library-card.png`,
  yearFile: (year) => `${year}-in-review-library-card.png`,
}
