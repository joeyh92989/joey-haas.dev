import { profile } from './profile.js'
import { LOAD_ERROR, WAKING } from './status.js'

/**
 * Spine's public copy: the tracker's name and the lines that say what it is.
 *
 * One home for the wording, so a change touches one file. `tagline` is the
 * canonical line and appears only as the /spine lede; `projectsTagline` is
 * a deliberate shorter variant for the Projects card (Spine brief, "The
 * name"). Link labels carry no arrow: pages append it.
 *
 * Voice, for every public string on the site: contractions ("I'm",
 * "what's") and American spelling (favorites, catalog, normalized, colors).
 * Only words a visitor reads move; routes such as /admin/catalogue, module
 * names and API fields such as `catalogue` keep their spelling, since
 * renaming them would break links and the API contract.
 */
/** The tour, and the post it shortens: the post is the long version. */
const links = {
  post: { to: '/shelf/how', label: 'Tour' },
  longVersion: { to: '/blog/how-my-shelf-works', label: 'The long version' },
  source: { href: profile.repo, label: 'Source' },
}

export const spine = {
  name: 'My Shelf',
  path: '/shelf',
  tagline:
    'A tracker for my physical game and comic collection: what I own, what I’ve finished, and what to play or read next.',
  projectsTagline: 'A tracker for my physical games and comics',
  /** The owner's name on every shelf page, and the way back to the portfolio. */
  byline: {
    owner: 'Joey Haas’s shelf',
    site: 'Part of joey-haas.dev',
    to: '/',
  },
  homeLine:
    'A tracker for my physical games and comics: it reads the shelf from a photo, knows which boxes hold a real cartridge, follows each comic run, and picks what to play next.',
  projectLine:
    'I built this myself: React and FastAPI on free tiers, Postgres on Neon, and a camera pointed at the shelf.',
  links,
  tabs: {
    games: { to: '/shelf/games', label: 'Games' },
    comics: { to: '/shelf/comics', label: 'Comics' },
    lists: { to: '/shelf/lists', label: 'Lists' },
    next: { to: '/shelf/next', label: 'What’s next' },
    year: { to: '/shelf/year', label: 'Year in review' },
    how: { to: '/shelf/how', label: 'Tour' },
    daily: { to: '/daily', label: 'Daily game' },
  },
  /**
   * /spine/how, the field guide (Spine tour spec). Each stop's `code` paths
   * are repo-relative and spine.test.js checks they exist. Capture rows are
   * drawn and illustrative: the real figures behind them (scores, stores,
   * prices) never reach the public API, so they can't be shown live.
   */
  how: {
    // A stop whose live read failed (the empty copy is only for a real empty).
    liveFailed: 'Couldn’t load this stop’s live example.',
    // A stop that shares its read with an earlier stop, which carries Try again.
    liveFailedSame: 'Same read as the stop above; Try again is there.',
    path: '/shelf/how',
    tryPickForMe: 'Try Pick for me with a length and a vibe',
    title: 'A tour of My Shelf, in nine stops',
    description:
      'A tour of My Shelf: intake, the physical catalog, Play next, Radar, Discover, and the nightly job, with each public result beside the signed-in tool that made it.',
    lede: 'Everything on My Shelf comes out of a pipeline I run for myself. Each stop pairs the public result with a drawing of the signed-in tool that made it and links to the code it runs.',
    tocLabel: 'Stops',
    live: 'Live, from the public API',
    behind: 'Behind the sign-in',
    stopLabel: 'Stop',
    redacted: 'store withheld',
    // Stop 2's facts once /api/public/status answers: the catalog line is
    // added and the stores line gains its listings.
    counts: {
      catalog: 'Catalog',
      titles: (titles, platforms) =>
        `${titles} matched titles on ${platforms} platforms`,
      stores: 'Stores',
      listings: (watched, listings) =>
        `${watched} watched, ${listings} listings`,
    },
    stops: [
      {
        n: 1,
        where: '/admin/collection/add',
        title: 'Takes everything in the same way',
        claim:
          'Games, comics and clothes all come in through one pipeline: photograph a shelf or search for a title, let the source match each title, check the doubtful ones, add. A vision model reads the titles off each photo while I keep shooting, and is never asked how confident it is: the server compares each title with the source by string similarity and marks the match exact, probable or uncertain.',
        why: {
          lead: 'Why one pipeline:',
          text: 'each kind of thing declares only what is its own: how it’s recognized, what it’s matched against, which fields it asks for. A new kind is one module, not a new page. And a similarity score can be tested where a model’s confidence can’t, so the whole matching path runs in tests without calling the model.',
        },
        code: [
          'backend/intake/kinds.py',
          'backend/intake/reader.py',
          'backend/matching.py',
        ],
        live: {
          caption:
            'The newest games on the shelf. The intake itself is signed-in only. A shelf photo is kept until it is read, then only as a small thumbnail until its sitting is added or discarded, then deleted.',
          empty: 'Nothing on the shelf yet.',
        },
        capture: {
          url: '/admin/collection/add',
          tag: 'signed in',
          note: 'The signed-in tool, drawn, with illustrative rows. The model returns titles; the server does the matching.',
          columns: ['Title', 'Match', 'Confidence'],
          rows: [
            ['DREDGE', 'Dredge', { pill: 'exact', tone: 'ok' }],
            [
              'DAEMON X MACHINA',
              'Daemon X Machina',
              { pill: 'exact', tone: 'ok' },
            ],
            [
              'OBRA DINN',
              'Return of the Obra Dinn',
              { pill: 'probable', tone: 'warn' },
            ],
            [
              'NIGHT TRAP',
              'Night Trap: 25th Anniversary Edition',
              { pill: 'check', tone: 'warn' },
            ],
          ],
        },
      },
      {
        n: 2,
        where: '/admin/catalogue',
        title: 'Knows cartridge from Game-Key Card',
        claim:
          'A Switch 2 box can hold the full game or only a key to download it. My Shelf reads the r/NSCollectors registry, the Switch 1 release sheet, and the boutique stores on its watch list, and collapses them to one honest format per game.',
        why: {
          lead: 'The collapse rule:',
          text: 'any full cartridge in the home region makes a game a cartridge, because a registry row and a store listing usually describe different editions of the same title. Switch 1 is region-free, so any region counts there. A format I recorded from my own copy is never overwritten.',
        },
        code: ['backend/physical_sources/collapse.py', 'backend/formats.py'],
        live: {
          caption:
            'From What’s next: a full cartridge, and a row I skip because the box holds a key, not the game.',
          empty: 'No rows on What’s next yet.',
        },
        capture: {
          url: '/admin/catalogue',
          tag: 'signed in',
          note: 'Store names and prices never leave the signed-in page. Rows are illustrative.',
          facts: [
            ['Switch 2 registry', 'refreshed nightly'],
            ['Switch 1 sheet', 'about 4,500 titles, about 10,000 editions'],
            ['Stores', '11 watched'],
          ],
          columns: ['Game', 'Registry', 'Store', 'Collapsed to'],
          rows: [
            [
              'Game A',
              'Game-Key Card (EU)',
              { redacted: 'cartridge (US)' },
              { pill: 'cartridge', tone: 'ok' },
            ],
            [
              'Game B',
              'Game-Key Card (US)',
              { redacted: 'Game-Key Card' },
              { pill: 'Game-Key Card', tone: 'warn' },
            ],
            [
              'Game C',
              '—',
              { redacted: 'cartridge (US)' },
              { pill: 'cartridge', tone: 'ok' },
            ],
          ],
        },
      },
      {
        n: 3,
        where: '/admin/play-next',
        title: 'Picks tonight’s game',
        claim:
          'While I’m playing something, Tonight leads with it: the game in hand, how long I’ve been at it and when I last played, with the picks underneath as the fallback. Six weighted terms score the backlog and anything I’ve paused: how much I’ve liked games like it, read through shared facets (genre, setting, vibe) and how much I actually played them, how close it is to my favorites, how well it’s rated, how big a game it is, how long it’s been waiting, and a little random jitter. The same engine picks what to read and watch next. Each pick comes with a reason, and a paused game can come back as “Pick it back up”. Rolling credits is one gesture, Wrap up: Finished, Paused or Abandoned, with a rating and a line while they’re fresh. A replay is a new playthrough, so finishing a game twice counts twice.',
        why: {
          lead: 'No model here.',
          text: 'The scoring is pure Python, tested without a database, and the public reasons are always rebuilt from public games only.',
        },
        code: ['backend/picker.py'],
        live: {
          caption:
            'The game I’m playing, if there is one; Up next, which I pin by hand; and the picks, which change the moment I finish something.',
          empty: 'Nothing lined up for tonight.',
        },
        capture: {
          url: '/admin/play-next',
          tag: 'signed in',
          note: 'Each term is 0–100; the score is their weighted mean, less 15 for each day in the last two weeks the game was already shown. Values are illustrative.',
          pick: 'Dredge',
          terms: [
            { label: 'Affinity', weight: 35, value: 82 },
            { label: 'Similarity', weight: 20, value: 74 },
            { label: 'Quality', weight: 15, value: 68 },
            { label: 'Size fit', weight: 15, value: 60 },
            { label: 'Waiting', weight: 10, value: 91 },
            { label: 'Jitter', weight: 5, value: 12 },
          ],
        },
      },
      {
        n: 4,
        where: '/admin/radar',
        title: 'Watches for the next cartridge',
        claim:
          'Radar ranks upcoming physical releases and open pre-orders using the same taste profile, with a small bonus when a pre-order closes within 30 days.',
        why: {
          lead: 'Public rows carry public facts only:',
          text: 'title, platform, format, a registry date, a cover, and an IGDB link. Never a store, a price, stock, or a score.',
        },
        code: ['backend/radar.py'],
        live: {
          caption:
            'Coming soon and Further out. A date only appears when the community registry has one. A store’s date never counts.',
          empty: 'Nothing coming up yet.',
        },
        capture: {
          url: '/admin/radar',
          tag: 'signed in',
          note: 'score = 0.55 affinity + 0.35 similarity + 10 × hype, plus 15 when a pre-order closes within 30 days. Rows are illustrative.',
          columns: ['Lane', 'Game', 'Score', 'Pre-order', 'Answer'],
          rows: [
            [
              'pre-order',
              'Game D',
              '78 +15',
              { redacted: 'closes in 9 days' },
              { pill: 'Want', tone: 'acc' },
            ],
            ['dated', 'Game E', '71', '—', '—'],
            ['digital so far', 'Game F', '64', '—', 'Skip'],
          ],
        },
      },
      {
        n: 5,
        where: '/admin/discover',
        title: 'Suggests what to buy',
        claim:
          'Discover pre-scores released physical games on my platforms, then one Gemini call picks eight from the top twenty and writes the reasons. When the model can’t answer, the top eight by score fill in.',
        why: {
          lead: 'Why positions:',
          text: 'the model answers with positions in a list I built, never with titles. A model that returns titles can invent one; a model that returns positions can’t.',
        },
        code: ['backend/discover.py'],
        capture: {
          url: '/admin/discover',
          tag: 'signed in',
          note: 'Twenty pre-scored candidates, shuffled so their order doesn’t bias the model. Rows are illustrative.',
          columns: ['#', 'Candidate', 'Pre-score', 'Picked', 'Answer'],
          rows: [
            ['3', 'Game G', '81', { pill: 'yes', tone: 'acc' }, 'Want'],
            ['7', 'Game H', '77', { pill: 'yes', tone: 'acc' }, '—'],
            ['12', 'Game I', '69', 'no', '—'],
            ['15', 'Game J', '66', { pill: 'yes', tone: 'acc' }, 'Already own'],
          ],
        },
      },
      {
        n: 6,
        where: '/admin/store-list',
        title: 'Comes along to the store',
        claim:
          'The signed-in store list uses the same sections as What’s next, built by the same server function, with Got it, Want, and Not interested on every row so I can answer from the shop floor.',
        code: ['backend/next_list.py'],
      },
      {
        n: 7,
        where: 'nightly.yml',
        title: 'Rebuilds itself every night',
        claim:
          'At 00:17 UTC, a GitHub Actions job refreshes the registry and the stores, regenerates Radar (and Discover once a week), and redeploys the static site only when the snapshot has changed.',
        why: {
          lead: 'Why a job token:',
          text: 'it works only on a pinned list of routes, and a test fails if that list grows unnoticed.',
        },
        code: ['.github/workflows/nightly.yml'],
        capture: {
          url: 'nightly.yml',
          tag: 'GitHub Actions',
          note: 'Part of one run, in the job’s order. Timings are illustrative.',
          columns: ['Step', 'Result', 'Took'],
          rows: [
            ['registry', { pill: 'ok', tone: 'ok' }, '41 s'],
            ['stores', { pill: 'ok', tone: 'ok' }, '3 m 10 s'],
            ['resolve', { pill: 'ok', tone: 'ok' }, '12 s'],
            ['radar', { pill: 'ok', tone: 'ok' }, '6 s'],
            ['discover (weekly)', { pill: 'skipped' }, '—'],
            [
              'snapshot changed: deploy',
              { pill: 'ok', tone: 'ok' },
              '1 m 48 s',
            ],
          ],
        },
      },
      {
        n: 8,
        where: 'tests',
        title: 'Keeps the private parts private',
        claim:
          'A test pins exactly which keys a public row may carry and walks every response body for forbidden ones. Reasons are rebuilt from public games only, and a model’s sentence is published only when every game it cites is public.',
        code: ['backend/tests/test_public_outputs.py'],
        capture: {
          url: 'test_public_outputs.py',
          tag: 'pytest',
          note: 'A new key fails the test until it’s added to the allowlist on purpose.',
          code: [
            '# a public row is exactly these keys',
            'NEXT_ROW_FIELDS = {',
            '    "title", "platform", "physical_format", "release_date", "release_precision",',
            '    "cover_url", "igdb_url", "reasons", "top_pick", "new", "item_id",',
            '}',
            '# and no key anywhere in the body is one of these',
            'FORBIDDEN = {',
            '    "id", "score", "rank", "hypes", "lane", "store_lines", "format_note",',
            '    "model_note", "ranked_by", "based_on", "based_on_titles", "listing_ids",',
            '    "preorder_closes_at", "price", "store", "url", "status", "batch_id",',
            '}',
          ].join('\n'),
        },
      },
      {
        n: 9,
        where: '/daily',
        title: 'Turns the shelf into a puzzle',
        claim:
          'The daily game picks one game a day from the public shelf: owned games with a platform, a year, a genre and a size. The day is Denver’s calendar day, so it turns over at midnight here, and the browser does all of it from the build’s snapshot, so it plays while the server sleeps.',
        why: {
          lead: 'Why a salt:',
          text: 'it keeps tomorrow’s answer from being worked out from the snapshot alone. Anyone who reads the bundle can still find it. That’s fine: it’s a game, and every answer it can pick is already public.',
        },
        code: ['frontend/src/lib/daily.js'],
      },
    ],
    closing: {
      longVersion: links.longVersion,
      source: { href: profile.repo, label: 'Source on GitHub' },
      shelf: { to: '/shelf', label: 'Back to the shelf' },
    },
  },
  nowPlaying: {
    heading: 'Now playing',
    since: 'Playing since',
    wrapUp: 'Wrap up',
  },
  next: {
    path: '/shelf/next',
    title: 'What’s next',
    lede: 'What I could play, read or watch tonight, and what I’m watching for in stores. Picked live from what I’ve liked; full cartridges only in stores.',
    fresh: {
      picksLive: 'Picks live',
      catalogue: 'Releases checked',
      discover: 'Suggestions',
    },
    sections: {
      tonight: 'Tonight',
      comics: 'Comics this week',
      wanted: 'On my list',
      buy_now: 'In stores now',
      preorders: 'Coming soon',
      later: 'Further out',
      not_on_cartridge: 'Not on cartridge',
    },
    empty: {
      upNext: 'Nothing lined up for tonight.',
      /** The dashed box when the game pool is empty; the lanes still stand. */
      games: {
        before:
          'Nothing on the game shelf to pick from tonight. Picks come from games I own that are still in the backlog or paused, so this clears as soon as one is added — or',
        link: 'try Pick for me',
        after: '.',
      },
    },
    notOnCartridge: 'Digital only, or a Game-Key Card in a box. I skip these.',
    upNext: 'Up next',
    /** Tonight's lead pick, the other picks, and the owner's buttons. */
    pickForMe: {
      heading: 'Pick for me',
      lede: 'Choose a length and up to two vibes (either one will do), and the same scoring Play next uses picks three games from my backlog.',
      sizeLegend: 'How long',
      moodLegend: 'Vibe',
      sizes: {
        any: 'Any length',
        short: 'Short',
        medium: 'Medium',
        long: 'Long',
      },
      sizeHints: {
        short: 'up to 6 h',
        medium: 'over 6, up to 15 h',
        long: 'over 15 h',
      },
      moods: {
        cozy: 'Cozy',
        story: 'Story',
        action: 'Action',
        creepy: 'Creepy',
        brainy: 'Brainy',
        chaotic: 'Chaotic',
      },
      moodLimit: 'Two vibes at most. Unpress one first.',
      score: 'Score',
      outOf: 'out of 100',
      terms: {
        affinity: 'Taste',
        similarity: 'Like my favorites',
        quality: 'Quality',
        length_fit: 'Fits the length',
      },
      weight: 'weight',
      howScored:
        'Deterministic, no model call: the weighted average of the four terms.',
      empty: 'Nothing on my backlog fits that. Try another vibe.',
      choose: 'Choose a length or a vibe to see three picks.',
      leftOut: (title) => `Tonight’s pick, ${title}, is left out.`,
      announce: (count, words) =>
        count === 0
          ? `No picks for ${words}`
          : `${['', 'One pick', 'Two picks', 'Three picks'][count]} for ${words}`,
    },
    tonight: {
      justFinished: 'Just finished',
      hours: 'h',
      orInstead: 'Or instead',
      otherPicks: 'The other picks',
      ownerNote: 'Only you see these buttons.',
      play: 'Play this tonight',
      playInstead: 'Play this instead',
      skip: 'Not tonight',
      unpin: 'Unpin',
      undo: 'Undo',
      skipped: 'is off tonight’s list.',
      /** The Continue card: the game in hand leads while one is Playing. */
      continue: 'Continue',
      playingSince: 'Playing since',
      over: 'over',
      sessions: (count) => (count === 1 ? '1 session' : `${count} sessions`),
      lastPlayed: 'last played',
      sittingDown: 'Sitting down?',
      stillPlaying: 'Three weeks quiet. Still playing it?',
      wrapUp: 'Wrap up',
      logTonight: 'Log tonight',
      logged: 'Logged tonight',
      finishedIt: 'Finished it',
      pause: 'Pause',
      pickedLive: 'picked live · changes when I finish something',
      /** The lanes under the game picks, one per other medium. */
      readNext: 'Read next',
      readNextCaption: 'from my comics',
      readTonight: 'Read this tonight',
      watchNext: 'Watch next',
      watchNextCaption: 'from my movies',
      watchTonight: 'Watch this tonight',
      progress: (read, of) => `${read} of ${of} read`,
      progressLabel: (read, of) => `${read} of ${of} issues read`,
      sessionLogged: 'Session logged for today.',
      /** The Wrap up sheet: outcome first, the extras on the same screen. */
      sheet: {
        title: (title) => `Wrap up ${title}`,
        since: 'since',
        close: 'Close',
        outcomeGroup: 'How did it end',
        outcomes: {
          finished: { label: 'Finished', hint: 'dated today' },
          paused: { label: 'Paused', hint: 'keeps the date, I’ll be back' },
          abandoned: { label: 'Abandoned', hint: 'closes the run' },
        },
        fresh: 'While it’s fresh (optional)',
        rating: 'Rating',
        line: 'One line',
        placeholder: 'What stuck with you',
        dateLabel: {
          finished: 'Finished on',
          paused: 'Paused on',
          abandoned: 'Abandoned on',
        },
        dateHint: 'Change it if you finished earlier in the week.',
        twoTaps: 'Two taps if you skip the extras.',
        skipExtras: 'Skip extras',
        primary: {
          finished: 'Mark finished',
          paused: 'Mark paused',
          abandoned: 'Mark abandoned',
        },
        done: (title, status) => `${title} marked ${status}`,
        ratingFailed: 'It’s marked, but the rating didn’t save.',
      },
    },
    badges: { new: 'New', topPick: 'Top pick' },
    jump: { label: 'On this page' },
    capped: {
      more: (count) => `Show all ${count}`,
      less: 'Show fewer',
    },
    sorts: [
      { value: 'best', label: 'Best fit' },
      { value: 'newest', label: 'Newest' },
    ],
    sortLabel: 'Sort what’s in stores now',
    outOn: 'Out',
    /** As a meta line starts; mirrors FORMAT_WORDS in physical_sources/limits.py. */
    formats: {
      game_card: 'Full game on cartridge',
      game_key_card: 'Game-Key Card',
      code_in_box: 'Code in a box',
      disc: 'Disc',
    },
    digitalOnly: 'Digital only',
    formatUnknown: 'Format unknown',
    otherPlatform: 'Other',
    attribution: { before: 'Game data from', label: 'IGDB', after: '.' },
    /** Comic rows: Comics this week and comic wants in On my list. */
    comics: {
      kind: 'Comic',
      owned: (ranges, released) => `I own #${ranges} of ${released}`,
      attribution: {
        before: 'Comic data from',
        label: 'Comic Vine',
        after: '.',
      },
    },
    band: {
      lead: 'What’s next',
      /** Tonight's pick, the engine's suggestion: not the game in hand (Now playing). */
      tonight: 'Tonight’s pick:',
    },
    loading: 'Loading…',
    waking: WAKING,
    error: LOAD_ERROR,
  },
  /** The Games page's labelled controls, result count, key and paging. */
  shelf: {
    /** A played game that left the shelf: the card says so in words. */
    noLongerOwn: 'No longer own',
    groupShow: 'Show',
    groupStatus: 'Status',
    sort: 'Sort',
    view: 'View',
    /** The filters disclosure's button and the group of display toggles. */
    filters: 'Filters',
    filtersActive: (count) => `${count} on`,
    display: 'Display',
    layout: 'Layout',
    layouts: { cards: 'Cards', spines: 'Spines', threeD: '3D' },
    spineKey: {
      label: 'Key',
      aria: 'Key to the marks on spines',
      playing: 'Playing or reading',
      finished: 'Finished',
      outlined: 'Any other status',
    },
    key: {
      label: 'Key',
      aria: 'Key to the marks on covers',
      finishedTwice: 'Finished twice',
      backlog: 'Backlog (no mark)',
      favorite: 'Favorite',
      noLongerOwn: 'No longer own: sold or given away',
    },
    titles: (count, noun = 'title', plural = `${noun}s`) =>
      `${count} ${count === 1 ? noun : plural}`,
    titlesOf: (shown, total, noun = 'title', plural = `${noun}s`) =>
      `${shown} of ${total} ${total === 1 ? noun : plural}`,
    clear: 'Clear filters',
    noMatch: 'No titles match these filters.',
    // [descending, ascending]
    directions: {
      added: ['Newest first', 'Oldest first'],
      finished: ['Newest first', 'Oldest first'],
      rating: ['Highest first', 'Lowest first'],
      year: ['Newest first', 'Oldest first'],
      ttb: ['Longest first', 'Shortest first'],
      title: ['Z to A', 'A to Z'],
    },
    shuffle: 'Shuffle',
    showing: (shown, total) => `Showing ${shown} of ${total}`,
    showMore: (count) => `Show ${count} more`,
    showAll: 'Show all',
    overview: 'Overview',
    overviewCharts: 'Status, ratings and finishes',
    /** The Overview's "Finished, by" card. */
    finishedBy: {
      title: 'Finished, by',
      tabs: 'Group the finished games by',
      of: (finished, total) => `${finished} of ${total}`,
      note: 'The bar is the games on the shelf; the fill is how many I have finished. A name opens that list.',
    },
    behind: 'Behind the shelf:',
    behindLine: (titles, stores, refreshed, stale) =>
      `Catalog of ${titles} titles · ${stores} stores watched${refreshed ? ` · refreshed ${refreshed}` : ''}${stale ? ` · ${spine.shelf.behindStale}` : ''}.`,
    /** The old status strip's words; the hours are `STALE_HOURS` (36). */
    behindStale: 'not refreshed in over 36 hours',
  },
  /** /shelf/games: the Games list (shelf split, item 3). */
  games: {
    path: '/shelf/games',
    title: 'Games',
    lede: 'Games I own on cartridge and disc, and how far I’ve got with each.',
    noun: 'game',
    search: 'Search games',
    figures: {
      owned: 'Owned',
      finished: 'Finished',
      finishedIn: (year) => `Finished in ${year}`,
      finishedShare: (percent) => `${percent}% of what I own`,
      /** "58 of the 109 I own (53%)", then "· 6 I no longer own" when any. */
      finishedOf: (finishedOwned, owned, percent, noLonger) =>
        `${finishedOwned} of the ${owned} I own (${percent}%)${noLonger > 0 ? ` · ${noLonger} I no longer own` : ''}`,
    },
    tabs: { owned: 'Owned', want: 'Want list', label: 'Shelf view' },
    want: {
      lede: 'Games I want and do not own yet.',
      onTheList: 'On the list',
      /** Read after an IGDB card's title, beside the outside-link mark. */
      opensIgdb: ', opens IGDB',
      onTheListNote: 'Not owned. Not counted in Owned or Finished.',
      coming: (when) => `Coming ${when}`,
      groups: {
        buy_now: 'Out now',
        preorders: 'Preorders',
        later: 'Later',
        not_on_cartridge: 'Not on cartridge yet',
        marked: 'Marked on the shelf',
      },
      empty: 'Nothing on the want list.',
    },
    empty: 'No games on the shelf yet.',
    noMatch: 'No games match these filters.',
    noMatchSearch: (query) => `No games match “${query}”.`,
    overviewCharts: 'Status, ratings and finishes',
  },
  /** The month journal: the index's screen-reader strings and the empty month. */
  journal: {
    /** An empty month; the diary-failed line claims only the finishes. */
    empty: (name) => `Nothing finished or played in ${name}.`,
    emptyFinished: (name) => `Nothing finished in ${name}.`,
    finished: (count) => `${count} finished`,
    played: 'played',
    nothing: 'nothing',
    previous: 'Previous month:',
    next: 'Next month:',
  },
  /** The item page's labels. */
  item: {
    outOfTen: 'out of 10',
    mainStory: 'Main story',
    toComplete: 'To complete',
  },
  /** /shelf/lists and /shelf/lists/<slug>: games grouped and ordered by hand. */
  lists: {
    path: '/shelf/lists',
    title: 'Lists',
    lede: 'Games grouped and put in order by hand.',
    empty: 'No lists yet.',
    listEmpty: 'Nothing on this list yet.',
    notFoundTitle: 'List not found',
    others: 'Other lists',
    games: (count) => `${count} ${count === 1 ? 'game' : 'games'}`,
    inOrder: (count) => `${count} ${count === 1 ? 'game' : 'games'}, in order`,
    coversLabel: 'Covers',
    take: 'My take',
    /** The list a game page's walk is in: "In: Best of 2026". */
    walkLabel: (title) => title,
  },
  /** /shelf/comics and the comic parts of the series page and What's next. */
  comics: {
    path: '/shelf/comics',
    title: 'Comics',
    lede: 'Comics I own, each as what it is: a run of issues, a line of books or a single book. Runs show the issues I have, the gaps and how far I’ve read; books show which volumes I own.',
    noun: 'title',
    nounPlural: 'titles',
    groupShow: 'Show',
    figures: {
      series: 'Series',
      runs: (complete, gaps) =>
        `${complete} complete ${complete === 1 ? 'run' : 'runs'}, ${gaps} with gaps`,
      issues: 'Issues owned',
      missing: 'Missing',
      // The percentage keeps its own tile; "Issues read" is the count (#333).
      read: 'Share read',
      readOf: 'of what I own',
      booksOwned: 'Books owned',
      booksOwnedNote: 'trades, hardcovers and other books',
      volumesMissing: 'Volumes missing',
      volumesMissingNote: 'gaps in the lines I’ve started',
      issuesRead: 'Issues read',
      issuesReadNote: 'each counted once',
    },
    /** Comic wording for the statuses; the shelf's own labels are game words. */
    status: {
      active: 'Reading',
      paused: 'Paused',
      backlog: 'To read',
      finished: 'Read',
      abandoned: 'Dropped',
    },
    /** Every owned issue read, but the run is not complete (#277). */
    caughtUp: 'Caught up',
    /** Mirrors the comic_shelf_format enum. */
    formats: { singles: 'Singles', trades: 'Trades', omnibus: 'Omnibus' },
    runStates: {
      complete: 'Complete',
      up_to_date: 'Up to date',
      gaps: 'Gaps',
    },
    run: {
      owned: 'Owned',
      missing: 'Missing',
      upcoming: 'Not out yet',
      read: 'Read',
      complete: 'Complete run',
      missingCount: (n) => `${n} missing`,
      next: (number, date) => `Next #${number} · ${date}`,
      readTo: (n) => `read to #${n}`,
      /** The lanes' row names and the box's key. */
      lanes: { run: 'Run', read: 'Read', skipped: 'Skipped' },
      private: 'private',
      skippedKey: 'Skipped (private)',
      readCell: 'Read',
      ownedCell: 'Owned, unread',
      edition: 'Collected edition',
      key: 'Key',
      /** The box: books, cells and bundles. */
      box: {
        label: 'Issues',
        cellState: {
          read: 'Read',
          owned: 'Owned, unread',
          missing: 'Missing',
          skip: 'Skipped',
        },
        bundleWord: {
          read: 'read',
          owned: 'unread',
          missing: 'missing',
          skip: 'skipped',
        },
        bundleName: (from, to, words) =>
          `Issues ${from} to ${to}, ${words}. Show each issue`,
        foldName: (from, to) => `Fold issues ${from} to ${to}`,
        readTo: (n) => `read to ${n}`,
        cellName: (n, state) => `Issue ${n}, ${state}`,
      },
    },
    /** The cover wall on the series page, and the tiles the issue and edition pages share. */
    wall: {
      title: 'Every book in the run',
      /** The pills, word for word. */
      states: {
        read: 'Read ✓',
        owned: 'Owned',
        missing: 'Missing',
        'not-out': 'Not out yet',
        skipped: 'Skipped · private',
      },
      /** The state words inside a tile's name ("Saga #58, Missing"). */
      names: {
        read: 'Read',
        owned: 'Owned',
        missing: 'Missing',
        'not-out': 'Not out yet',
        skipped: 'Skipped',
      },
      /** The tile's link name: "Saga #58, Missing". */
      tileName: (series, n, state) => `${series} #${n}, ${state}`,
      bookName: (label, from, to, readTo) =>
        `${label}, collects #${from}–${to}${readTo != null ? `, read to #${readTo}` : ''}`,
      /** The stack's visible text, which is also its name. */
      stack: (from, to, count) =>
        `#${from}–${to} · ${count} missing · Show covers`,
      fold: 'Fold these back up',
      readTo: (n) => `read to ${n}`,
      edition: 'Collected edition',
      /** The Show chips over the wall. */
      show: { label: 'Show', all: 'All', missing: 'Missing' },
      nothingMissing: 'Nothing missing from this run.',
      /** Signed in: a cover is a button that moves the book one step. */
      owner: {
        how: 'Tap a cover to mark it: owned, then read, then missing again. Only you can do this.',
        howLinked:
          'Tap a cover to mark it: owned, then read, then missing again. The number opens the issue. Only you can do this.',
        do: { owned: 'Mark owned', read: 'Mark read', missing: 'Mark missing' },
        /** The button's name: where the book is now, then what a tap does. */
        tapName: (series, n, now, doWord) =>
          `${series} #${n}, ${now}. ${doWord}`,
        openName: (series, n) => `Open ${series} #${n}`,
        marked: (series, n, state) => `${series} #${n} marked ${state}.`,
        undo: 'Undo',
        failed: 'Could not save that. Try again.',
        /** Lower-case state words for the status line. */
        words: { read: 'read', owned: 'owned', missing: 'missing' },
        skippedTag: 'Skipped',
      },
    },
    /** The admin comic page, /admin/shelf/comics/:id. */
    admin: {
      shelf: 'Shelf',
      comics: 'Comics',
      fallbackTitle: 'Comic',
      kicker: 'Comic',
      public: 'Public',
      private: 'Private',
      viewOnSite: 'View on the site',
      series: 'Series',
      privateTag: 'private',
      save: 'Save changes',
      saved: 'Saved.',
      issues: 'Issues',
      issuesLine: (owned, released, read, missing) =>
        `${owned} of ${released} owned, ${read} read, ${missing} missing.`,
      addLabel: 'Add issue #',
      add: 'Add',
      addHint:
        'A whole number from 1 to 9999. It is marked owned, whether or not Comic Vine lists it.',
      addRange: 'Issue numbers are whole numbers from 1 to 9999.',
      issuesHint:
        'Tap a cover to mark it owned, read or missing. Skips are set on the issue page. Issue numbers are whole numbers; #0, #½ and annuals can’t be recorded yet.',
      match: 'Comic Vine match',
      refresh: 'Refresh from Comic Vine',
      unlinked: 'Not linked to Comic Vine.',
      relinkLine: 'Wrong series? Search Comic Vine and link another.',
      delete: 'Delete',
      deleteLine:
        'Removes the series, its issue records and its books for good.',
    },
    pills: { following: 'Following', want: 'Want' },
    chips: {
      all: 'All',
      following: 'Following',
      gaps: 'Gaps',
      unread: 'Unread on the shelf',
      want: 'Want',
      books: 'Books',
      issues: 'Single issues',
      private: 'Private',
      publisher: 'Publisher',
      more: 'More…',
    },
    sorts: [
      { value: 'next', label: 'Next issue' },
      { value: 'title', label: 'Title' },
      { value: 'publisher', label: 'Publisher' },
      { value: 'missing', label: 'Missing issues' },
    ],
    search: 'Search titles',
    cards: {
      runs: 'Runs',
      runsMissing: (n) => `${n} missing`,
      reading: 'Reading',
      publishers: 'Publishers',
      added: 'Added',
    },
    /** The comic parts of /shelf/:id. */
    series: {
      kicker: 'Comic',
      ongoing: 'ongoing',
      asOf: (month) => `as of ${month}`,
      /** Comic Vine's count of the volume's issues, in the summary line. */
      issueCount: (n) => `${n} ${n === 1 ? 'issue' : 'issues'} in Comic Vine`,
      editions: 'Editions',
      collects: (from, to) =>
        from === to ? `collects #${from}` : `collects #${from}–${to}`,
      about: 'About',
      from: 'From',
      saveError: 'Could not save that issue. Try again.',
      /** The hero's count, "58 of 72+", and its pill. */
      count: (held, released, ongoing) =>
        `${held} of ${released}${ongoing ? '+' : ''}`,
      pill: {
        complete: 'Complete run',
        up_to_date: 'Up to date',
        gaps: (n) => `${n} missing`,
      },
      /** The What's next tiles, in the order a reader asks: read, buy, wait. */
      next: {
        label: 'What’s next',
        toRead: 'Next to read',
        inEdition: (label) => `in ${label}`,
        unread: (n) => `${n} unread`,
        reading: 'Reading',
        allRead: 'All read',
        through: (n) => `through #${n}`,
        gap: 'First gap',
        missing: (n) => `${n} missing`,
        run: 'Run',
        out: 'Next out',
      },
      runCard: 'The run',
      inTheBox: 'In the box',
      empty: {
        want: (released, ongoing) =>
          `Nothing owned yet. ${released} ${released === 1 ? 'issue is' : 'issues are'} out${ongoing ? ' so far' : ''}.`,
        unrecorded: 'On the shelf, but which issues isn’t recorded yet.',
      },
    },
    /**
     * What a title is, in words (the shelf's kind, #330): the public page's
     * lead and the admin page's header word.
     */
    kinds: {
      run: 'Run of issues',
      book_line: 'Line of books',
      single_book: 'Single book',
      both: 'Books and issues',
    },
    /** A line under a kind word that needs one (cards and the kind legend). */
    kindNotes: {
      single_book: 'One collected book, not a run of issues',
    },
    /** The Books section of a title that holds books (/shelf/:id). */
    books: {
      title: 'Books',
      /** The Issues heading, when a title also holds books. */
      issues: 'Issues',
      issuesWall: 'Every issue in the run',
      /** What is owned, in words; says nothing of the line's size. */
      have: (numbers, extra) => {
        const more = (n) => `${n} ${n === 1 ? 'book' : 'books'}`
        if (numbers.length === 0) return `I have ${more(extra)}.`
        const list =
          numbers.length === 1
            ? `${numbers[0]}`
            : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`
        return `I have Vol. ${list}${extra > 0 ? `, and ${more(extra)} with no number` : ''}.`
      },
      /** The wall's tile names ("Saga, Book Two, Owned"). */
      tileName: (label, state) => `${label}, ${state}`,
      gapName: (n) => `Vol. ${n}, not owned`,
      states: { owned: 'Owned', read: 'Read ✓', gap: 'not owned' },
      names: { owned: 'Owned', read: 'Read' },
      /** The link preview's phrase after the title, by kind (no run phrase). */
      preview: {
        book_line: (books) => `a line of ${books} books`,
        single_book: () => 'a single book',
        both: (books, issues) =>
          `${books} ${books === 1 ? 'book' : 'books'} and ${issues} ${issues === 1 ? 'issue' : 'issues'}`,
      },
      /** The single book's lead card. */
      single: {
        title: 'The book',
        link: 'Read about this book',
      },
    },
    /** The public issue page, /shelf/:id/:n/. */
    issue: {
      comics: 'Comics',
      series: 'Series',
      fallbackTitle: (n) => `Issue #${n}`,
      breadcrumb: 'Breadcrumb',
      neighbours: 'Neighboring issues',
      edit: 'Edit',
      coverAlt: (series, n) => `Cover of ${series} #${n}`,
      notOwned: 'Not owned',
      noCover: 'No cover',
      facts: {
        issue: 'Issue',
        inStores: 'In stores',
        read: 'Read',
      },
      of: (n, released, ongoing) => `#${n} of ${released}${ongoing ? '+' : ''}`,
      read: { yes: 'Yes', notYet: 'Not yet', none: '—' },
      /** Under the state: how the issue is held (#332). */
      alsoIn: {
        single: 'I have this as a single issue.',
        volumes: 'Also in:',
        both: 'I have this as a single issue, and it is also in:',
        /** Between books; a label may hold a comma. */
        separator: '; ',
        other: (label, title) => `${label} (${title})`,
      },
      noDescription: 'Comic Vine has no description for this issue.',
      more: 'More',
      less: 'Less',
      attribution: {
        before: 'Cover and description from',
        label: 'Comic Vine',
        after: '.',
      },
      owner: {
        note: 'Only you see these buttons.',
        own: 'I own this',
        owned: 'Owned ✓',
        read: 'I’ve read this',
        readDone: 'Read ✓',
        skip: 'Skip · private',
        skipped: 'Skipped · private ✓',
        failed: 'Could not save that change. Try again.',
        /** The status line under the buttons, and the word Undo. */
        marked: {
          missing: 'Marked missing.',
          owned: 'Marked owned.',
          read: 'Marked read.',
        },
        undo: 'Undo',
        /** The server's words for a book held only in an edition. */
        inEdition: (label) => `In ${label}. Change that on the book’s page.`,
      },
    },
    /** The public book page, /shelf/:id/<slug>/ (`vol-<n>` and `ed-<from>-<to>`). */
    volume: {
      fallbackTitle: 'Book',
      title: (series, label) => `${series}, ${label}`,
      coverAlt: (series, label) => `Cover of ${series}, ${label}`,
      facts: {
        format: 'Format',
        number: 'Number',
        pages: 'Pages',
        isbn: 'ISBN',
      },
      /** The `kind` column, in words. An unknown kind shows as written. */
      kinds: {
        trade: 'Trade paperback',
        hardcover: 'Hardcover',
        omnibus: 'Omnibus',
        compendium: 'Compendium',
        ogn: 'Original graphic novel',
      },
      number: (n) => `Vol. ${n}`,
      noDescription: 'Comic Vine has no description for this book.',
      collects: 'Collects',
      collectsEmpty: 'What’s inside hasn’t been added yet.',
      metron: {
        before: 'Contents from',
        label: 'Metron (metron.cloud)',
        licence: 'CC BY-SA 4.0',
        after: ', reformatted into issue ranges.',
      },
      previous: 'Previous',
      next: 'Next',
      first: 'This is the first book.',
      last: 'This is the last book.',
      neighbours: 'Neighboring books',
      owner: {
        readToEnd: 'Read to the end',
        readDone: 'Read to the end ✓',
        edit: 'Edit book',
      },
    },
    empty: 'No comics on the shelf yet.',
    noMatch: 'No titles match those filters.',
    attribution: { before: 'Comic data from', label: 'Comic Vine', after: '.' },
  },
  /** /admin/store-list: What's next's sections with my answers on them. */
  storeList: {
    title: 'Store list',
    signIn: 'to see the store list.',
    note: 'On a Switch 2 box, look for the Game-Key Card label and put those back.',
    loading: 'Loading the list…',
    empty: {
      before: 'Nothing to look for yet. Generate',
      and: 'and',
      after: 'first.',
    },
    answers: {
      own: 'Got it',
      want: 'Want',
      dismiss: 'Not interested',
    },
    answered: {
      own: (title) => `Added ${title} to the collection`,
      want: (title) => `Added ${title} to my list`,
      dismiss: (title) => `Dropped ${title}`,
    },
  },
}
