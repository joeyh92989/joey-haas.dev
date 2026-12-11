/** The funnel body for Office, bike on, low 34: the same data as
 *  `backend/tests/fixtures/funnel_literal.json`, which the backend test pins
 *  against the planner (funnelFixture.test.js pins this copy against it). */
export const LITERAL_FUNNEL = {
  outer: {
    total: 3,
    stages: [
      {
        rule: 'turned_down',
        count: 3,
      },
      {
        rule: 'laundry',
        count: 3,
      },
      {
        rule: 'season',
        count: 3,
        low: 34,
        below: 50,
      },
      {
        rule: 'formality',
        count: 3,
        low: 2,
        high: 4,
      },
      {
        rule: 'tagged',
        count: 2,
      },
      {
        rule: 'bike',
        count: 1,
      },
    ],
    relaxed: [
      {
        step: 'untagged',
        count: 2,
      },
    ],
    pool: 2,
    short: true,
    fixed: null,
  },
  mid: {
    total: 2,
    stages: [
      {
        rule: 'turned_down',
        count: 2,
      },
      {
        rule: 'laundry',
        count: 2,
      },
      {
        rule: 'season',
        count: 2,
        low: 34,
        below: 50,
      },
      {
        rule: 'formality',
        count: 1,
        low: 2,
        high: 4,
      },
      {
        rule: 'tagged',
        count: 1,
      },
      {
        rule: 'bike',
        count: 1,
      },
    ],
    relaxed: [
      {
        step: 'formality',
        count: 2,
        low: 1,
        high: 5,
      },
    ],
    pool: 2,
    short: true,
    fixed: null,
  },
  top: {
    total: 13,
    stages: [
      {
        rule: 'turned_down',
        count: 12,
      },
      {
        rule: 'laundry',
        count: 12,
      },
      {
        rule: 'held',
        count: 11,
      },
      {
        rule: 'season',
        count: 10,
        low: 34,
        below: 50,
      },
      {
        rule: 'formality',
        count: 8,
        low: 2,
        high: 4,
      },
      {
        rule: 'tagged',
        count: 7,
      },
      {
        rule: 'bike',
        count: 7,
      },
      {
        rule: 'repeat',
        count: 6,
        days: 5,
      },
    ],
    relaxed: [],
    pool: 6,
    short: false,
    fixed: null,
  },
  bottom: {
    total: 7,
    stages: [
      {
        rule: 'turned_down',
        count: 7,
      },
      {
        rule: 'laundry',
        count: 7,
      },
      {
        rule: 'season',
        count: 6,
        low: 34,
        below: 50,
      },
      {
        rule: 'formality',
        count: 6,
        low: 2,
        high: 4,
      },
      {
        rule: 'tagged',
        count: 5,
      },
      {
        rule: 'bike',
        count: 4,
      },
    ],
    relaxed: [],
    pool: 4,
    short: false,
    fixed: null,
  },
  shoes: {
    total: 3,
    stages: [
      {
        rule: 'turned_down',
        count: 3,
      },
      {
        rule: 'laundry',
        count: 3,
      },
      {
        rule: 'season',
        count: 3,
        low: 34,
        below: 50,
      },
      {
        rule: 'formality',
        count: 3,
        low: 2,
        high: 4,
      },
      {
        rule: 'tagged',
        count: 3,
      },
      {
        rule: 'bike',
        count: 2,
      },
    ],
    relaxed: [],
    pool: 2,
    short: true,
    fixed: null,
  },
}
