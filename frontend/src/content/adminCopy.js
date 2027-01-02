/**
 * Words on admin pages that were written inline. Kept here so the voice
 * rules (docs/voice.md) can be checked in one place. Only the strings moved
 * so far live here; the rest of the admin pages still hold theirs (#300).
 */
export const adminCopy = {
  itemMissing: 'No item with that id.',
  closetNoPieces: 'No active pieces to build around yet.',
  item: {
    acquired: 'Acquired',
    cartId: 'Cart ID',
    cartIdPlaceholder: 'LP-AAC4B-USA-0',
    completeness: 'Completeness',
    copyFormat: 'Copy format',
    excludedFromPlayNext: 'Excluded from Play next.',
    favorite: 'Favorite',
    format: 'Format',
    goToAdmin: 'Go to admin',
    isPublic: 'Public',
    notRecorded: 'not recorded',
    notSignedIn: 'Not signed in.',
    notes: 'Notes',
    take: 'Take',
    pinAsUpNext: 'Pin as Up next',
    platform: 'Platform',
    rating: 'Rating',
    region: 'Region',
    regionPlaceholder: 'USA',
    relink: 'Re-link',
    relinkHelp:
      'Wrong match? Search for the right record — the cover, creator and metadata are re-fetched from the source.',
    relinking: 'Re-linking…',
    releaseDate: 'Release date',
    restore: 'Restore',
    saved: 'Saved.',
    status: 'Status',
    title: 'Title',
    type: 'Type',
    unpin: 'Unpin',
    unspecified: 'unspecified',
    useRegistryValue: 'Use registry value',
    year: 'Year',
  },
  pullList: {
    description: 'New issues of the series you follow, from Comic Vine.',
    findSeries: 'Find a series',
    gotIt: 'Got it',
    noSeries: 'Comic Vine has no series by that name.',
    nothingOut: 'Nothing out.',
    refresh: 'Refresh',
    refreshing: 'Refreshing…',
    search: 'Search',
    searching: 'Searching…',
    seriesName: 'Series name',
    signIn: 'Sign in',
    skip: 'Skip',
    thisWeek: 'this week',
    title: 'Pull list',
    toSeeList: 'to see the pull list.',
    want: 'Want',
    wanted: 'Wanted',
  },
  dashboard: {
    change: 'Change',
    closet: 'Closet',
    home: 'Home',
    jobs: 'All jobs',
    loading: 'Loading…',
    logError: 'Couldn’t log tonight.',
    nightlyUnread: 'The nightly status couldn’t be read.',
    shelf: 'Shelf',
    site: 'Site & jobs',
    swap: 'Swap',
    woreThis: 'Wore this',
    wrapUp: 'Wrap up',
  },
  analytics: {
    devices: 'Devices',
    pages: 'Pages',
    referrers: 'Referrers',
    title: 'Analytics',
    utcDays: 'UTC days',
    views: 'views',
    viewsPerDay: 'Views per day',
    visitors: 'visitors',
  },
  submissions: {
    title: 'Submissions',
    description: 'Games visitors suggested. Nothing here is public.',
    list: 'Submissions',
    approve: 'Approve',
    reject: 'Reject',
    undo: 'Undo',
    dismiss: 'Dismiss',
    from: (name) => `from ${name}`,
    decided: { approved: 'Approved', rejected: 'Rejected' },
    toast: (status, title) =>
      `${status === 'approved' ? 'Approved' : 'Rejected'} ${title}`,
    undone: (title) => `Back to pending: ${title}`,
    readFailed: 'The suggestions couldn’t be read.',
    decideFailed: 'That change couldn’t be saved. Try again.',
  },
  jobs: {
    caption: 'Nightly jobs: what each does, when it last ran and runs next',
    change: 'Change',
    columns: [
      'Job',
      'What it does',
      'Last run',
      'Next run',
      'Status',
      'Actions',
    ],
    nightly: 'Nightly jobs',
    note: 'Next run is when the nightly workflow starts, at 5:17 PM Denver time in winter and 6:17 PM in summer. Its steps run in order, so a late one starts later. Sunday-evening jobs run once a week.',
    item: 'Item',
    recentChanges: 'Recent changes',
    shelf: 'Shelf',
    title: 'Jobs',
    when: 'When',
  },
  jobRun: {
    conflict: 'Already running',
    done: 'Done',
    failed: 'Failed',
    run: 'Run now',
    running: 'Running…',
  },
  shell: {
    account: 'Account',
    areas: 'Areas',
    mark: 'jh',
    signedInAs: 'Signed in as',
    signOut: 'Sign out',
    signOutFailed: 'Couldn’t sign out. Try again in a minute.',
    signingOut: 'Signing out…',
    viewSite: 'View site',
  },
  comic: {
    notSignedIn: 'Not signed in.',
    goToAdmin: 'Go to admin',
    title: 'Title',
    status: 'Status',
    rating: 'Rating',
    favorite: 'Favorite',
    following: 'Following',
    isPublic: 'Public',
    notes: 'Notes',
    relinking: 'Re-linking…',
  },
  comics: {
    addComics: 'Add comics',
    edit: 'Edit',
    follow: 'Follow',
    goToAdmin: 'Go to admin',
    hideAll: 'Hide all',
    bulkActions: 'Bulk actions',
    isPublic: 'Public',
    notSignedIn: 'Not signed in.',
    refreshMetadata: 'Refresh comic metadata',
    refreshing: 'Refreshing…',
  },
  add: {
    loading: 'Loading…',
    startSitting: 'Start a batch',
    title: 'Add',
  },
  /** The new-batch page: the card's step before anything is saved (#493). */
  newBatch: {
    title: (kind) => `New batch · ${kind}`,
    description: 'Nothing is saved until you add a photo.',
    heading: 'Add the first photos',
    dropShelf: 'Photograph the shelf, spines or covers facing you',
    dropCloset: 'Photograph each piece on its own',
    nothingSaved:
      'The batch starts when you pick a photo. Going back before that leaves nothing behind.',
    starting: 'Starting…',
    takePhotos: 'Take photos',
    chooseFiles: 'Choose files',
    back: 'Back to Add',
    unknown: 'That kind is not on the Add page.',
    noPhotos:
      'This kind has no photo way in; add it one at a time from the Shelf.',
  },
  sitting: {
    details: 'Details',
    loading: 'Loading…',
    /** The Done step's page title: what happened, not the batch's label. */
    added: (area) =>
      area === 'closet' ? 'Added to the closet' : 'Added to the shelf',
  },
  /** What a new, private row means and when publishing shows (#490). */
  publish: {
    privateNote:
      'These are private: only you see them until you publish. Publishing puts them on the public shelf.',
    delay:
      'They show on the public shelf within a minute; a tab that already had the page open may need a reload.',
    addedPrivate: (name) =>
      `${name} added, private. It is not on the public site until you publish it.`,
    openIt: 'Open it to publish',
    viewPublic: 'View public page',
  },
  gate: {
    home: 'Back to the public site',
    signedOut: 'You are signed out.',
  },
  collection: {
    addGames: 'Add games',
    chooseFormat: 'Choose a format.',
    openItem: 'Open it',
    required: 'Required',
    titleRequired: 'Enter a title.',
    savedItem: (title) => `Saved “${title}”.`,
    addWithFullForm: 'Add with the full form',
    apply: 'Apply',
    comicsPage: 'the Comics page',
    cover: 'Cover',
    dismiss: 'Dismiss',
    gamesTitle: 'Games',
    goToAdmin: 'Go to admin',
    hideAll: 'Hide all',
    bulkActions: 'Bulk actions',
    isPublic: 'Public',
    notHere: ', not here.',
    notSignedIn: 'Not signed in.',
    platform: 'Platform',
    rating: 'Rating',
    selectAll: 'Select all',
    selectedItems: 'Selected items',
    setFormat: 'Set format',
    setPlatform: 'Set platform',
    showThem: 'Show them',
    status: 'Status',
    title: 'Title',
    type: 'Type',
    unchanged: 'unchanged',
    view: 'View',
  },
  catalogue: {
    actions: 'Actions',
    choose: 'Choose…',
    disagreements: 'Registry disagreements',
    ignore: 'Ignore',
    lastRefreshed: 'Last refreshed',
    needsMatch: 'Needs match',
    noDisagreements: 'No copy disagrees with the registry.',
    nothingNeedsMatch: 'Nothing needs a match.',
    refresh: 'Refresh',
    refreshN64: 'Refresh N64',
    refreshRegistry: 'Refresh registry',
    refreshStores: 'Refresh stores',
    refreshSwitch1: 'Refresh Switch 1',
    resolve: 'Resolve',
    rows: 'Rows',
    setPlatform: 'Set platform',
    signIn: 'Sign in',
    source: 'Source',
    sources: 'Sources',
    state: 'State',
    toSeeSources: 'to see the sources.',
  },
  discover: {
    needsMatch: 'Needs match →',
    noPlatforms:
      'No platforms chosen. Candidates come from every platform in your collection.',
    notPersonalised:
      'Ranked by the community alone: rate, finish or favorite a few games to personalize.',
    picks: 'Picks',
    platforms: 'Platforms',
    signIn: 'Sign in',
    title: 'Discover',
    toSeeDiscover: 'to see Discover.',
  },
  radar: {
    datedLater: 'Dated later',
    digitalNote:
      'Upcoming on your platforms with no physical edition announced yet.',
    notPersonalised:
      'Ranked by anticipation: rate, finish or favorite a few games to personalize.',
    nothingDatedLater: 'Nothing dated only by year or quarter.',
    nothingWanted: 'Nothing wanted is still to come.',
    nothingYet: 'Nothing yet. Generate to read the sources.',
    signIn: 'Sign in',
    suggested: 'Suggested',
    title: 'Radar',
    toSeeRadar: 'to see the radar.',
    wantedStillToCome: 'Wanted, still to come',
  },
  storeList: {
    discover: 'Discover',
    radar: 'Radar',
    signInLink: 'Sign in',
  },
  closetToday: {
    queueWaiting: 'Waiting for the model. It tries again tonight.',
    tryNow: 'Try now',
    tryNowRunning: 'Asking the model…',
    tryRanked: 'Ranked by the model.',
    tryStillWaiting: (note) => `Still waiting: ${note}`,
    tryStillWaitingBare: 'Still waiting.',
    tryBusy: 'Planning is already running.',
    queueFailed: 'The model could not rank this after three tries.',
    queueFailedWhy: (note) =>
      `The model could not rank this after three tries: ${note}`,
    // Turning a piece down from its row (#552, #553).
    answers: {
      groupLabel: (name) => `Turn down the ${name}`,
      // Shown instead of the answers while the outfit holds a photographed piece.
      photoFirst: 'Save the photographed piece to answer here.',
      notToday: 'Not today',
      neverFor: (occasion) => `Never for ${occasion}`,
      tooCold: 'Too cold',
      tooWarm: 'Too warm',
      // The reason, as the status line says it: "you said ...".
      said: {
        not_today: 'not today',
        too_cold: 'too cold',
        too_warm: 'too warm',
        never_for_occasion: (occasion) => `never for ${occasion}`,
      },
      swappedLine: (word, why) => `Swapped the ${word}: you said ${why}.`,
      noOtherLine: (word, why) =>
        `No other ${word} fits today: you said ${why}.`,
      alsoNew: (slots) => `Also new: ${slots}.`,
      checkWarmth: (name) =>
        `Closet now suggests checking the ${name}'s warmth.`,
      already: (name) => `The ${name} was already turned down.`,
      replanFailed: 'Saved, but today could not be planned again.',
      undoneReplanFailed: 'Undone, but today could not be planned again.',
      undone: 'Undone.',
      isBack: (name) => `The ${name} is back.`,
      inFor: (name) => `in for the ${name}`,
      undo: 'Undo',
      saving: 'Saving…',
      undoing: 'Undoing…',
      // Slot words for "Swapped the coat".
      slotWords: {
        top: 'top',
        bottom: 'bottom',
        shoes: 'shoes',
        outer: 'coat',
        mid: 'mid layer',
        accessory: 'accessory',
      },
    },
    // The never-for-an-occasion rules under the outfit (#552).
    rules: {
      title: 'Never rules',
      summary: (chip, all) => `${chip.count} for ${chip.label} · ${all} in all`,
      loading: 'Loading…',
      loadFailed: 'The rules could not be read.',
      tryAgain: 'Try again',
      removeFailed: 'The rule could not be removed.',
      empty: 'No rules. Never for an occasion on a piece adds one.',
      group: (occasion) => `Never for ${occasion}`,
      added: (when) => `added ${when}`,
      remove: 'Remove',
      removeName: (name, occasion) =>
        `Remove the rule, ${name} never for ${occasion}`,
      removeThe: 'Remove the rule',
      detail: (name, occasion) =>
        `The ${name} can be picked for ${occasion} again.`,
      removed: (name, occasion) =>
        `Removed. The ${name} can be picked for ${occasion} again.`,
      notReplanned: 'Today stays as planned until you plan again.',
    },
    // The funnel table: how each slot's pool was picked (#552, #553).
    funnel: {
      title: 'How the pieces were picked',
      summary: (slots, relaxed) =>
        `${slots} slots · ${relaxed.length ? `${relaxed.join(', ')} relaxed` : 'nothing relaxed'}`,
      caption: 'Pieces left in each slot after each rule',
      region: 'How the pieces were picked, a table that scrolls sideways',
      ruleHeading: 'Rule',
      total: 'in the closet',
      pool: 'in the pool',
      doesNotApply: 'does not apply',
      relaxedBadge: 'relaxed',
      short: 'short',
      underMinimum: 'under the minimum',
      cutBy: (n) => `, ${n} removed`,
      builtAround: 'built around',
      fromPhoto: 'from the photo',
      rules: {
        turned_down: { label: () => 'not turned down' },
        laundry: { label: () => 'not in the wash' },
        held: { label: () => 'not kept for a pinned day' },
        season: {
          label: () => 'not shorts or linen',
          note: ({ low, below }) => `low ${low}° is under ${below}°`,
        },
        formality: {
          label: (occasion) => `fits ${occasion}`,
          note: ({ low, high }) => `formality ${low} to ${high}`,
        },
        tagged: { label: () => 'has its details' },
        bike: { label: () => 'fits the bike' },
        repeat: { label: ({ days }) => `not worn in ${days} days` },
      },
      relaxedSteps: {
        formality: {
          label: 'formality widened',
          note: ({ low, high }) => `formality ${low} to ${high}`,
        },
        season: { label: 'shorts and linen allowed' },
        untagged: { label: 'pieces missing details used' },
      },
      stepsNote:
        'A slot with too few pieces relaxes formality, then shorts and linen, then missing details. Turned-down pieces, the bike rule and the repeat rule are never relaxed.',
    },
    alternatives: 'Alternatives',
    buildAround: 'Build around',
    builtAround: 'Built around',
    cancel: 'Cancel',
    change: 'Change',
    fromCloset: 'From the closet',
    // Fit check: "From a link" in the Match this sheet (#844). Server
    // messages (refused, no_photo, busy) are shown as sent.
    fromLink: 'From a link',
    linkLabel: 'Product link',
    check: 'Check it',
    checking: 'Checking the link…',
    checkingHint: 'This can take up to about half a minute.',
    recheck: 'Checking {color}…',
    colorLabel: 'Color',
    judgedOn: 'Judged on a typical day for its warmth, {low}° to {high}°',
    judgedOnOne: 'Judged on a typical {temp}° day for its warmth',
    meta: 'warmth {w} of 5 · formality {f} of 5',
    metaWarmth: 'warmth {w} of 5',
    metaFormality: 'formality {f} of 5',
    noPhotoThumb: 'No photo',
    question: 'Should I buy this?',
    fitsTitle: 'Fits {n} occasion',
    fitsTitlePlural: 'Fits {n} occasions',
    fitsNoOutfits: 'Suits {n} occasion, but nothing to wear it with yet',
    fitsNoOutfitsPlural: 'Suits {n} occasions, but nothing to wear it with yet',
    fitsNone: 'No occasion this week suits its formality.',
    pairsLine: 'Pairs with {list}',
    pairsNone: 'no {name}',
    pairsRelaxed: 'Relaxed: {steps}.',
    fitSlotNames: {
      top: ['top', 'tops'],
      bottom: ['bottom', 'bottoms'],
      shoes: ['pair of shoes', 'pairs of shoes'],
      outer: ['coat', 'coats'],
      mid: ['mid layer', 'mid layers'],
      accessory: ['accessory', 'accessories'],
    },
    overlapNone: 'Nothing like it owned',
    overlapSome: 'You own 1 like it',
    overlapWarn: 'You own {n} like it',
    overlapNoKey: 'Color not read',
    overlapNoKeyBody:
      'Its color could not be read, so there is nothing to compare.',
    overlapSummary: '{color} {category}, formality {f}',
    gapFills: 'Fills a gap',
    gapFillsBody: 'It fills a gap the planner keeps running short on.',
    gapNoFill: 'A gap it would not fill',
    gapNoFillBody: 'The planner runs short here, but this would not fill it.',
    gapNone: 'No recurring gap',
    gapNoneBody: 'The planner has not run short on the same slot twice.',
    gapMatch: '{occasion}, mornings {band}: short on {n} days',
    gapRead: 'From {n} plans in the last 90 days',
    gapReadOne: 'From 1 plan in the last 90 days',
    gapReadNone: 'No plans in the last 90 days yet',
    gapFillsTag: 'Fills it',
    gapNoFillTag: 'Would not fill it',
    readSummary: '{title}: {answers}',
    tryAgain: 'Try again',
    fromPhoto: 'From a photo',
    loading: 'Loading…',
    matchThis: 'Match this…',
    notThis: 'Not this…',
    outfitBoard: 'The outfit',
    // "Ranked from photos: 14 pieces, 2 without one." (the tail only when some
    // shortlisted piece had no photo)
    photosLine: 'Ranked from photos: {n} {pieces}{without}.',
    photosPiece: 'piece',
    photosPieces: 'pieces',
    photosWithout: ', {n} without one',
    // "Few {slot} fit, so {steps}." One phrase per relaxation step, joined
    // in the order the planner tried them.
    relaxedLine: 'Few {slot} fit, so {steps}.',
    // Plural names for the "Few … fit" line, every slot.
    slotNames: {
      top: 'tops',
      bottom: 'bottoms',
      shoes: 'shoes',
      outer: 'coats',
      mid: 'mid layers',
      accessory: 'accessories',
    },
    relaxedSteps: {
      season: 'shorts and linen were allowed',
      formality: 'formality was widened',
      untagged: 'pieces missing details were used',
    },
    // The still-short line, core slots only: [singular, plural].
    shortNames: {
      top: ['top', 'tops'],
      bottom: ['bottom', 'bottoms'],
      shoes: ['pair of shoes', 'pairs of shoes'],
    },
    // The still-short line for the layers, What-if only (the funnel marks them).
    shortLayerNames: {
      outer: ['outer piece', 'outer pieces'],
      mid: ['mid layer', 'mid layers'],
    },
    sharedTop: 'Only {n} tops fit today, so the outfits share one.',
    sharedTopNoCount: 'The outfits share a top today.',
    sharedTopOne: 'Only 1 top fits today, so the outfits share it.',
    retry: 'Retry',
    saveAsOwned: 'Save as owned',
    saving: 'Saving…',
    swap: 'Swap',
    swapPiece: 'Swap a piece',
    title: 'Today',
    to: 'to',
    wearThis: 'Wear this',
    wearThisInstead: 'Wear this instead',
    weather: 'Weather',
    whyNotThis: 'Why not this',
    woreThis: 'Wore this',
  },
  closetProfile: {
    planDay: 'Plan the week on',
    planDayHelp: 'The week is planned the night before this day.',
    washAfter: 'Wears before a wash',
    washAfterHelp:
      'A piece goes in the wash by itself once it has this many wears since it was last washed. Blank: never by itself. A piece with no recorded wash counts every wear it has ever had, so after setting the first numbers, tap Did laundry on the Closet page.',
    washNow: (n) =>
      `${n} ${n === 1 ? 'piece now counts' : 'pieces now count'} as in the wash.`,
    washNowLink: 'Open the Closet to tap Did laundry',
    planBudget: 'Model calls a night for plans',
    planBudgetHelp:
      'Plans the model could not rank wait for the next night. 0 stops the retries.',
    buildFit: 'Build and fit',
    coloring: 'Coloring',
    commaSeparated: 'Comma-separated, up to twelve.',
    dislikes: 'Dislikes',
    fitStyle: 'Fit and style',
    dislikesPlaceholder: 'logos, skinny fits',
    rankImages: 'Rank outfits from photos',
    rankImagesHelp:
      'Slower: about 25 to 40 seconds a plan instead of under 10.',
    repeatsTagging: 'Repeats and tagging',
    saved: 'Saved.',
    seasonsTurn: 'Seasons turn',
    sizes: 'Sizes',
    styleWords: 'Style words',
    styleWordsPlaceholder: 'minimal, workwear, navy',
    title: 'Profile',
    usualWeek: 'The usual week',
  },
  closetReview: {
    seeInsights: 'See insights',
    dismiss: 'Dismiss',
    dueBack: 'Due back',
    listedForSale: 'Listed for sale',
    markSold: 'Mark sold',
    title: 'Review',
    tryAgain: 'Try again',
    undo: 'Undo',
    unpackAll: 'Unpack all',
  },
  // Mark sold's price field and its toast (#1343), on Review and on a listed
  // piece's page.
  closetSold: {
    form: (name) => `Mark sold: ${name}`,
    label: 'Sold for',
    optional: '(optional)',
    cancel: 'Cancel',
    saving: 'Saving…',
    zero: 'Enter more than 0, or leave it empty.',
    tooBig: 'Enter 999,999.99 or less.',
    cents: 'Use two decimal places at most.',
    notNumber: 'Enter a number, or leave it empty.',
    sold: (name, price) =>
      price ? `Sold: ${name}, ${price}` : `Sold: ${name}`,
    priceLost:
      'Marked sold, but the price wasn’t saved. Undo to try again later.',
    notUndone: 'Couldn’t undo the sale: this piece changed since.',
  },
  // A gone piece's Sale card (#1345). The field, its label and its refusals
  // are Mark sold's, above.
  closetSale: {
    title: 'Sale',
    soldOn: 'Sold on',
    paid: 'Price paid',
    storePrice: (price) => `${price} (store price)`,
    notSet: 'Not set',
    form: (name) => `Sale price: ${name}`,
    save: 'Save price',
    clear: 'Clear price',
    clearing: (price) => `Saving now clears the price (${price}).`,
    none: 'No price recorded.',
    saved: 'Price saved.',
    cleared: 'Price cleared.',
  },
  // The Draft listing sheet (#1341), from Review and a listed piece's page.
  closetListing: {
    heading: 'Draft listing',
    open: 'Draft listing',
    close: 'Close',
    title: 'Title',
    description: 'Description',
    price: 'Price',
    edit: 'Edit',
    editPart: (part) => `Edit ${part.toLowerCase()}`,
    done: 'Done',
    priceRate: (percent, source) =>
      `${percent}% of ${source === 'paid' ? 'what you paid' : 'the store price'}`,
    priceFrom: (source) =>
      `From ${source === 'paid' ? 'what you paid' : 'the store price'}`,
    addPaid: 'Add what you paid',
    check: 'Check before you post',
    noName: 'No name: add one to get a title',
    noTitle: 'No title',
    noDescription: 'No description',
    missing: {
      brand: 'No brand',
      color: 'No color',
      size: 'No size',
      material: 'No material',
      notes: 'No notes: look it over',
    },
    sizesFailed: 'Your sizes couldn’t be read',
    loadingSizes: 'Loading your sizes…',
    ownNote: 'Condition is your own note: read it first',
    copyGroup: 'Copy',
    copy: (part) => `Copy ${part.toLowerCase()}`,
    copiedName: (part) => `Copy ${part.toLowerCase()}, copied`,
    copied: (part) => `${part} copied.`,
    next: (part) => `Next: ${part.toLowerCase()}.`,
    allCopied: 'All copied.',
    refused: 'Couldn’t copy. Select the text instead.',
  },
  // The laundry: Needs wash on a piece, Did laundry on the Closet (#831).
  closetLaundry: {
    needsWash: 'Needs wash',
    // The garment page's toggle, its two lines and its error.
    inHamperSince: (day) => `In the hamper since ${day}.`,
    inHamper: 'In the hamper.',
    lastWashed: (day) => `Last washed ${day}.`,
    // The garment page's hint from the profile's threshold (#832).
    washAfter: (n) =>
      `Goes in the wash after ${n} ${n === 1 ? 'wear' : 'wears'}.`,
    notInHamper: 'Not in the hamper.',
    // Taking a derived piece out of the wash marks it washed today.
    markWashed: 'Mark washed today',
    markWashedDetail: (n) =>
      n == null
        ? 'Mark it washed today?'
        : `Mark it washed today? It has ${n} ${n === 1 ? 'wear' : 'wears'} since its last wash.`,
    keepInWash: 'Keep it in the wash',
    toggleFailed: 'The change did not reach the server. Check your connection.',
    // The tile and list view.
    badge: 'In the wash',
    inTheWash: 'in the wash',
    // The Closet page.
    hamperChip: (n) => `In the hamper: ${n}`,
    didLaundry: (n) => `Did laundry (${n})`,
    washing: 'Washing…',
    washed: (n) => `Washed ${n} ${n === 1 ? 'piece' : 'pieces'}`,
    nothingToWash: 'Nothing was in the hamper.',
    undo: 'Undo',
    dismiss: 'Dismiss',
    putBack: (n) => `Put back ${n} ${n === 1 ? 'piece' : 'pieces'}`,
    putBackSkipped: (n) =>
      `${n} ${n === 1 ? 'piece was' : 'pieces were'} changed since and left alone`,
    changedElsewhere: 'That changed elsewhere. Reload the page.',
    failed: 'The laundry did not reach the server. Check your connection.',
    // Today's row: what Needs wash did.
    swappedLine: (word) => `Swapped the ${word}: it needs a wash.`,
    noOtherLine: (word) => `No other ${word} fits today: it needs a wash.`,
    // Week.
    staleLaundry:
      'Out of date: a piece in it is in the wash. Wash it in time or swap it.',
    lockedInWash: 'The piece you built this around is in the wash.',
  },
  closet: {
    checkWarmth: 'Check warmth: {n}',
    needsDetailsMany: '{n} pieces need details',
    needsDetailsOne: '1 piece needs details',
    nothingMatches: 'Nothing matches these chips.',
    nothingYet: 'Nothing here yet. ▤ Photos adds pieces, one per photo.',
    showThem: 'Show them',
    tagNow: 'Tag now',
    title: 'Closet',
    view: 'View',
  },
  closetTrips: {
    title: 'Trips',
    description: 'What to pack, and what to wear each day away.',
    plan: 'Plan a trip',
    // Page titles of the form and the detail page.
    formTitle: 'Plan a trip',
    tripTitle: 'Trip',
    upcoming: 'Upcoming',
    past: 'Past',
    emptyTitle: 'No trips yet.',
    emptyLine:
      'Plan one to get an outfit for each day and a packing list to check off.',
    // The words for tripStatus() keys.
    status: {
      notPlanned: 'Not planned',
      planned: 'Planned',
      stale: 'Needs re-plan',
    },
    range: (from, to) => `${from} to ${to}`,
    checked: (done, total) => `${done} of ${total} checked`,
    noList: 'No packing list yet',
    loadFailed: 'Could not load your trips. Try again.',
    // The detail page (/admin/closet/trips/:id).
    detail: {
      edit: 'Edit trip',
      planAction: 'Plan',
      replanAction: 'Re-plan',
      planning: 'Planning…',
      replanNote: 'Re-planning keeps the swaps and ticks that still fit.',
      staleNotice:
        'The trip changed since it was planned. Re-plan to bring the list up to date.',
      unplannedTitle: 'Not planned yet.',
      unplannedLine:
        'Plan it to get an outfit for each day and a packing list to check off.',
      tabsLabel: 'Trip',
      packingTab: 'Packing list',
      daysTab: 'Days',
      progressLabel: 'Packing progress',
      daysWorn: 'Worn',
      aPiece: 'A piece',
      notInCloset: 'Not in the closet now',
      notInClosetStatus: (status) => `Not in the closet now (${status})`,
      untick: (name) => `Uncheck ${name}`,
      tick: (name) => `Check ${name}`,
      temps: (low, high) => `${low} to ${high} F`,
      swap: 'Swap',
      swapSlot: (slot, day) => `Swap ${slot} on ${day}`,
      swapped: 'Swapped',
      rain: 'Rain',
      snow: 'Snow',
      needsWashing: 'Needs washing',
      // Too-cold lines, by the slots a day or the list warns about.
      notWarm: 'Not warm enough',
      coldSubject: {
        outer: 'The outer layer is',
        shoes: 'The shoes are',
        both: 'The outer layer and shoes are',
      },
      coldDay: (subject, temps) => `${subject} not warm enough for ${temps}.`,
      coldOn: (subject, days) => `${subject} not warm enough on ${days}.`,
      gap: (slot) => `Nothing for ${slot} this day`,
      gapCount: (n) => `${n} ${n === 1 ? 'gap' : 'gaps'}`,
      noPieces: 'Nothing packed for this trip.',
      loadFailed: 'Could not load this trip. Try again.',
      planFailed: 'Could not plan this trip. Try again.',
      tickFailed: 'Could not save that check. It was put back.',
      // A wear limit the trip goes over, by slot.
      missed: {
        mid: (limit) => `A mid layer is worn on more than ${limit} days.`,
        top: (limit) =>
          `A top is worn more than ${limit} times without a wash.`,
        bottom: (limit) => `A bottom is worn on more than ${limit} days.`,
      },
      swapFailed: 'Could not save the swap. Try again.',
      noSuchTrip: 'No such trip',
      noSuchLine: 'It may have been deleted.',
      backToTrips: 'Back to trips',
      sheet: {
        title: (slot, day) => `${slot}, ${day}`,
        current: (name) => `Now: ${name}`,
        loading: 'Loading…',
        loadFailed: 'Could not load the choices. Close this and try again.',
        empty: 'Nothing else fits this slot on this day.',
        useDefault: 'Use the planned piece',
        close: 'Close',
        saving: 'Saving…',
      },
    },
    // The trip form (new and edit).
    form: {
      editTitle: 'Edit trip',
      name: 'Name',
      starts: 'Starts',
      ends: 'Ends',
      laundry: 'Laundry every (days)',
      laundryNote: 'Leave empty if you will not wash on the trip.',
      packLight: 'Pack light',
      packLightNote:
        'Packs the fewest pieces. The same bottoms and mid layers can repeat every day.',
      daysHeading: 'Days',
      dayOneNote:
        'Set the first day. Every day you have not changed follows it.',
      dayLabel: (day) => day,
      dayFields: {
        occasion: 'Occasion',
        low: 'Low',
        high: 'High',
        weather: 'Weather',
      },
      wet: (day) => `Rain on ${day}`,
      snow: (day) => `Snow on ${day}`,
      weatherWords: { wet: 'Rain', snow: 'Snow' },
      occasion: (day) => `Occasion for ${day}`,
      low: (day) => `Low for ${day} (F)`,
      high: (day) => `High for ${day} (F)`,
      save: 'Save trip',
      create: 'Create trip',
      saving: 'Saving…',
      cancel: 'Cancel',
      delete: 'Delete trip',
      deleteDetail: (name) =>
        `${name} and its packing list and plan go for good.`,
      loadFailed: 'Could not load this trip. Try again.',
      noSuchTrip: 'No such trip',
      noSuchLine: 'It may have been deleted.',
      backToTrips: 'Back to trips',
      saveFailed: 'Could not save. Your changes are kept. Try again.',
      deleteFailed: 'Could not delete this trip. Try again.',
      errors: {
        name: 'Give the trip a name.',
        nameLong: 'The name is at most 80 characters.',
        start: 'Choose a start date.',
        end: 'Choose an end date.',
        endBefore: 'The trip cannot end before it starts.',
        tooLong: 'A trip is at most 31 days.',
        laundry: 'Laundry every is empty or a whole number from 1 to 31.',
        degrees: 'Temperatures are whole degrees, -60 to 130.',
        lowHigh: 'The low cannot be above the high.',
      },
    },
  },
  closetHistory: {
    title: 'History',
    description: 'What was worn, newest first.',
    add: 'Add a missed day',
    edit: 'Edit',
    editDay: (day) => `Edit ${day}`,
    emptyTitle: 'No worn days yet.',
    emptyLine: 'A day shows here once it is marked Wore this on Today or Week.',
    // The line between the days that can still change and the older ones.
    cutoff: 'Older than 14 days. These days can’t be changed.',
    pieces: (n) => `${n} ${n === 1 ? 'piece' : 'pieces'}`,
    unknownPiece: 'A piece no longer in the closet',
    loadMore: 'Load more',
    loadingMore: 'Loading…',
    loadMoreFailed: 'Could not load more days. The ones above are still here.',
    rereadFailed:
      'Could not refresh the list after that change. The days shown may be out of date.',
    shown: (shown, total) => `Showing ${shown} of ${total} worn days`,
    allShown: (total) => `All ${total} worn days shown.`,
    // The editor sheet (#834): Add a missed day and Edit.
    editor: {
      addTitle: 'Add a missed day',
      editTitle: (day) => `Edit ${day}`,
      addLine: 'Choose the day, then a piece for each slot.',
      editLine: 'Saving replaces what was recorded for this day.',
      day: 'Day',
      dayNote:
        'Only the last 14 days can be added. A recorded day is changed with its Edit.',
      noDays: 'Every one of the last 14 days is recorded.',
      daysFailed: 'Could not read which days are recorded. Try again.',
      occasion: 'Occasion',
      bike: 'By bike',
      piece: 'Piece',
      loading: 'Loading…',
      loadFailed: 'Could not load your closet. Close this and try again.',
      noneChosen: (slot) => `${slot}: none chosen`,
      chosen: (slot) => `${slot}:`,
      none: (slot) => `No ${slot}`,
      noneNote: (name) => `Take the ${name} out of this day`,
      nothingInSlot: 'Nothing in the closet for this slot.',
      atLeastOne: 'Choose at least one piece.',
      save: 'Record as worn',
      saveEdit: 'Save day',
      saving: 'Saving…',
      retry: 'Try again',
      cancel: 'Cancel',
      busy: 'The planner is busy, so nothing was saved. Try again in a moment.',
      rejected:
        'The day was not accepted, so nothing was saved. Check the pieces and the day, then try again.',
      failed: 'Could not save. Your choices are kept. Try again.',
      undoFailed: 'Could not undo this wear. Try again.',
      undo: 'Undo this wear',
      undoConfirm: (day, n) =>
        `Undo what was worn on ${day}? Its ${n} ${n === 1 ? 'piece loses' : 'pieces lose'} that day’s wear and the day’s plan goes back to Projected.`,
      keep: 'Keep it',
      saved: (day) => `Saved ${day}.`,
      recorded: (day) => `Recorded ${day} as worn.`,
      moved: (n) =>
        ` Also moved ${n} later ${n === 1 ? 'day' : 'days'} so ${n === 1 ? 'it does' : 'they do'} not repeat it.`,
      undone: (day) => `Undid what was worn on ${day}.`,
    },
  },
  // Saved looks (#836): the Looks page, the Save, Edit and Apply sheets, and the
  // Save this look buttons on Today and Week.
  closetLooks: {
    title: 'Looks',
    description:
      'Outfits saved to wear again. A saved look does not count as a wear.',
    emptyTitle: 'No saved looks yet.',
    emptyLine: 'Save an outfit from Today or a Week day with Save this look.',
    emptyAction: 'Go to Today',
    pieces: (n) => `${n} ${n === 1 ? 'piece' : 'pieces'}`,
    appliedOn: (day) => `applied ${day}`,
    notApplied: 'not applied yet',
    anyOccasion: 'Any occasion',
    bikeSuffix: ', by bike',
    count: (n) => `${n} ${n === 1 ? 'look' : 'looks'} · last applied first`,
    loadFailed: 'Could not load your looks. Try again.',
    apply: 'Apply',
    applyLook: (name) => `Apply ${name}`,
    edit: 'Edit',
    editLook: (name) => `Edit ${name}`,
    // The status words of a piece that is not available.
    status: {
      packed: 'Packed',
      listed: 'Listed',
      gone: 'Gone',
      untagged: 'Not tagged yet',
      moved: 'In another slot now',
    },
    // Why a look cannot be applied: each piece with its state in brackets.
    why: {
      packed: 'packed',
      listed: 'listed for sale',
      gone: 'gone',
      untagged: 'not tagged yet',
      moved: 'in another slot now',
    },
    cannotApply: (list) => `Can’t be applied: ${list}.`,
    inWash: 'In the wash',
    unavailableCount: (n) =>
      n === 1 ? '1 piece unavailable' : `${n} pieces unavailable`,
    applied: (name, when) => `Applied “${name}” to ${when} and pinned it.`,
    appliedMoved: (n) =>
      ` Also moved ${n} later ${n === 1 ? 'day' : 'days'} so ${n === 1 ? 'it does' : 'they do'} not repeat it.`,
    seeToday: 'See Today',
    seeWeek: 'See the week',
    saved: (name) => `Saved “${name}” to Looks.`,
    renamed: (was, now) => `Renamed “${was}” to “${now}”.`,
    updated: (name) => `Saved “${name}”.`,
    deleted: (name) => `Deleted “${name}”.`,
    seeLooks: 'See Looks',
    // The Save this look button and its states.
    save: 'Save this look',
    savedTo: 'Saved to Looks',
    saveNeeds: (words) => `A look needs ${words}.`,
    savePhoto: 'Save the photographed piece to your closet first.',
    saveFor: (day) => `Save this look from ${day}`,
    // The sheets.
    sheet: {
      saveTitle: 'Save this look',
      editTitle: 'Edit look',
      applyTitle: (name) => `Apply “${name}”`,
      name: 'Name',
      occasion: 'Occasion',
      optional: 'optional',
      any: 'Any',
      bike: 'By bike',
      keeps: (n) =>
        `The look keeps these ${n} ${n === 1 ? 'piece' : 'pieces'}. Saving does not count as a wear.`,
      saveAction: 'Save look',
      saveEditAction: 'Save',
      saving: 'Saving…',
      retry: 'Try again',
      cancel: 'Cancel',
      nameNeeded: 'Give the look a name.',
      nameLong: (n) => `A look’s name is at most ${n} characters.`,
      saveFailed: 'Could not save. Your choices are kept. Try again.',
      saveRejected: (detail) =>
        detail
          ? `The look was not accepted: ${detail}.`
          : 'The look was not accepted, so nothing was saved.',
      gone: 'That look is gone. Close this and reload the page.',
      deleteLook: 'Delete look',
      deleteDetail: (name) =>
        `Delete “${name}”? It leaves Looks. Days it was applied to keep their outfits.`,
      deleteFailed: 'Could not delete. Try again.',
      applyLine:
        'Choose a day. Its outfit is replaced and the day is pinned, so a redo keeps it.',
      today: 'Today',
      loadingDays: 'Loading days…',
      daysFailed: 'Could not read the days. Close this and try again.',
      noDays: 'No days to choose from.',
      worn: 'Already worn. A worn day can’t take a look.',
      notPlanned: 'Not planned. Plan it on Week first.',
      pinned: 'Pinned. Applying replaces its outfit.',
      projected: 'Projected',
      applyTo: (when) => `Apply to ${when}`,
      applyIt: 'Apply',
      applying: 'Applying…',
      busy: 'The planner is busy, so nothing was applied. Try again in a moment.',
      wornNow: 'That day was worn in the meantime. Choose another day.',
      noPlan: 'That day has no plan any more. Choose another day.',
      applyRejected: (detail) =>
        detail
          ? `The look was not applied. ${detail}${/[.!?]$/.test(detail) ? '' : '.'}`
          : 'The look was not applied.',
      washNote:
        'A piece in the wash can only go on a day where it is the Build-around piece.',
      wornMissing: (n) =>
        `${n} ${n === 1 ? 'piece' : 'pieces'} worn on this day ${n === 1 ? 'is' : 'are'} no longer in the closet, so the look keeps only the rest.`,
      applyFailed: 'Could not apply. Try again.',
      stateGlyph: {
        projected: '◇ ',
        pinned: '◆ ',
        worn: '✓ ',
        none: '○ ',
      },
      stateWord: {
        projected: 'Projected',
        pinned: 'Pinned',
        worn: 'Worn',
        none: 'Not planned',
      },
    },
  },
  closetGarment: {
    backToCloset: '← Closet',
    title: 'Garment',
  },
  // The garment page's cutout switch (#852): one line per state the server
  // reports. `none` is a disabled switch; `rejected` can still be turned on.
  closetCutout: {
    label: 'Cutout',
    none: 'No cutout yet. The nightly job makes one.',
    ready: 'Tiles and boards show this piece with the background removed.',
    off: 'Tiles and boards show the photo.',
    rejected:
      'The cutout did not pass the quality check. Turn it on to use it anyway.',
    rejectedPreview:
      'The cutout did not pass the quality check. The preview shows it; turn it on to use it anyway.',
    rejectedNoPreview:
      'The cutout did not pass the quality check. No preview was kept.',
    previewAlt: 'Preview of the cutout',
    failed: 'The change did not reach the server. Check your connection.',
    rereadFailed:
      'The switch changed, but the closet did not reload. Refresh the page.',
  },
  closetWeek: {
    title: 'This week',
    // The title of a week that is not the server's current one.
    titleNext: 'Next week',
    titleLast: 'Last week',
    titleOf: (day) => `Week of ${day}`,
    range: (from, to) => `${from} to ${to}`,
    tomorrow: 'Tomorrow',
    backToWeek: 'Back to this week',
    todayMark: 'Today',
    tomorrowMark: 'Tomorrow',
    // A ?day= past the server's window goes back to this week.
    outOfRange: 'That day is outside the weeks shown. Showing this week.',
    // Moving to another week failed; the week on screen stays.
    moveFailed: 'Could not load that week. This one is still showing.',
    emptyTitle: 'This week is not planned yet.',
    emptyLine:
      'Today plans its own day, and the nightly job plans tomorrow. Plan the week arrives with the week editor.',
    emptyAction: 'Open Today',
    // The state word on a day's row. The glyph beside it only repeats it.
    state: {
      projected: 'Projected',
      pinned: 'Pinned',
      worn: 'Worn',
      notMarkedWorn: 'Not marked worn',
      nothingRecorded: 'Nothing recorded',
      notPlanned: 'Not planned yet',
    },
    // The queue line. The note stores the cause only; the prefix is here.
    queueWaitingTonight: (time) =>
      `Waiting for the model. It tries again tonight at about ${time}.`,
    queueWaitingToday: 'Waiting for the model. Try now is on Today.',
    // A model-ranked plan waiting to be ranked again (a redo the model could
    // not answer): the stored plan stays. The note stores the cause only.
    queueWaitingAgain: (cause) =>
      `Waiting to be planned again${cause ? `: ${cause}` : ''}. This plan stays until the model answers.`,
    queueWaitingAgainTonight: (time) =>
      `It tries again tonight at about ${time}.`,
    queueWaitingAgainToday:
      'Tonight’s run starts from tomorrow. Redo this day later, or use Try now on Today.',
    queueRunning: 'Being planned now…',
    queueFailed: 'The model could not rank this after three tries.',
    queueFailedWhy: (note) =>
      `The model could not rank this after three tries: ${note}`,
    staleInactive: 'Out of date: a piece in it is no longer in the closet.',
    staleTurnedDown:
      'Out of date: a piece in it was turned down for this day or this occasion.',
    // Editing a day, and redoing the week (#563). The lib's lines are built
    // from these in lib/closetWeekEdit.js; the controls' words are the
    // components'.
    edit: {
      // The controls inside an open day.
      occasionUsual: 'Occasion and getting there, from your usual week',
      occasionChanged: (usual) =>
        `Occasion and getting there, changed for this day (usually ${usual})`,
      occasionGroup: (day) => `Occasion for ${day}`,
      bike: 'Bike',
      backToUsual: (day) => `Back to the usual ${day}`,
      pin: 'Pin this day',
      unpin: 'Unpin',
      redoDay: 'Redo this day',
      redoPinned: 'Pinned days are kept by a redo.',
      planDay: 'Plan this day',
      notPlanned: 'Not planned yet.',
      notThisDay: 'Not this day',
      swapDay: (name, day) => `Swap the ${name} on ${day}`,
      undo: 'Undo',
      answerName: (label, piece) => `${label}, ${piece}`,
      inPlaceOf: (name) => `In place of the ${name}.`,
      noModelCall: 'No model call.',
      nothingElseFits: (day) =>
        `Nothing else fits this slot ${day ? 'that day' : 'today'}.`,
      asking: 'Asking the model…',
      beingPlanned: 'Being planned again…',
      movedNote: (from) => `Moved so it does not repeat ${from}.`,
      notEditableWorn: 'Worn. A worn day is not changed.',
      notEditableFar: 'Too far ahead to change yet.',
      // A failed write, or a read that failed after one.
      writeFailed: 'Could not save that. The day is unchanged.',
      savedReadFailed: 'Saved. The week could not be read again.',
      reload: 'Reload',
      // Status lines.
      pinned: (day) => `Pinned ${day}. A redo keeps it.`,
      unpinned: (day) => `Unpinned ${day}. A redo can change it.`,
      unpinnedSwapped: (day) =>
        `Unpinned ${day}. A redo or the model can change it, swap included.`,
      nowOccasion: (day, words) => `${day} is now ${words}.`,
      backOnUsual: (day, words) =>
        `${day} is back on the usual week: ${words}.`,
      piecesChanged: (n) => `${n} ${n === 1 ? 'piece' : 'pieces'} changed.`,
      piecesChangedOn: (n, day) =>
        `${n} ${n === 1 ? 'piece' : 'pieces'} changed on ${day}.`,
      samePieces: 'The same pieces still fit.',
      wasUnpinned: (day) => `${day} was unpinned.`,
      // A swap pins the day (the spec's ruling): the line says "and pinned".
      swapped: (word, day, now, was, pinned = false) =>
        `Swapped${pinned ? ' and pinned' : ''} the ${word} on ${day}: ${now} in for the ${was}.`,
      stillPinned: (day) => `${day} stays pinned.`,
      answerSwapped: (word, day, why) =>
        `Swapped the ${word} on ${day}: you said ${why}.`,
      answerNoOther: (word, day, why) =>
        `No other ${word} fits ${day}: you said ${why}.`,
      notThisDayWhy: 'not this day',
      alreadyDone: (name) => `The ${name} was already turned down.`,
      staleToo: (days, occasion, many) =>
        `${days} also ${many ? 'have' : 'has'} it for ${occasion}: marked out of date. Plan my week changes it.`,
      savedNotPlanned: (day, why) =>
        `Saved. ${day} could not be planned again${why ? `: ${why}` : ''}.`,
      movedToo: (days, from, many) =>
        ` ${days} moved too, so ${many ? 'they do' : 'it does'} not repeat ${from}.`,
      undone: 'Undone.',
      lockCleared: 'The Build-around lock was cleared.',
      undoneNoPin: 'Undone, but the pin could not be set back.',
      undoneStays: (days, many) =>
        ` ${days} ${many ? 'stay' : 'stays'} as re-planned.`,
      undoneAnswer: (day) => `Undone. ${day} is planned again by rules.`,
      pinAgain: 'Pin it again if you like it.',
      undoneNotPlanned: (day) =>
        `Undone, but ${day} could not be planned again.`,
      // Redo and Plan.
      redoRunning: (day) =>
        `Planning ${day} again. Its current plan stays on screen until the new one is ready.`,
      planning: (day) => `Planning ${day}…`,
      redone: (n, day) =>
        n > 0
          ? `Redone. ${n} ${n === 1 ? 'piece' : 'pieces'} changed on ${day}.`
          : `Redone. The model kept ${day} as it was.`,
      planned: (day) => `Planned ${day}. The model ranked it.`,
      plannedRules: (day) => `Planned ${day} by rules.`,
      refused: (cause) => `Not redone: ${cause}.`,
      notPlannedAgain: (cause) => `Not planned by the model: ${cause}.`,
      notWaiting: (day) =>
        `${day} is not waiting for the model, so nothing was asked.`,
      refusedStays: 'The plan stays on screen, marked waiting.',
      refusedStaysMany: 'The plans stay on screen, marked waiting.',
      nextRun: (time) => `The queue next runs tonight at about ${time}.`,
      nextRunToday:
        'Tonight’s run starts from tomorrow. Redo this day later, or use Try now on Today.',
      noCause: 'the model could not answer',
      struck: (day, tries, of) =>
        tries && of
          ? tries >= of
            ? `${day}’s answer could not be used (${tries} of ${of} tries). It is marked failed until you redo it.`
            : `${day}’s answer could not be used (${tries} of ${of} tries). It stays waiting.`
          : `${day}’s answer could not be used. It stays waiting.`,
      budgetZero:
        'The plan budget is 0 in Profile, so the model was not asked.',
      // The week loop.
      weekRunning: (total, done) =>
        `Planning ${total} ${total === 1 ? 'day' : 'days'} again: ${done} done. The current plan stays on screen until each is ready.`,
      weekDone: (changed, total, pieces) =>
        `Redone. ${changed} of ${total} ${total === 1 ? 'day' : 'days'} changed, ${pieces} ${pieces === 1 ? 'piece' : 'pieces'} in all.`,
      weekKept: (days, many) =>
        ` ${days} ${many ? 'are' : 'is'} pinned and ${many ? 'were' : 'was'} kept.`,
      weekWaits: (days, many, time) =>
        ` ${days} ${many ? 'wait' : 'waits'} for the queue, which next runs tonight at about ${time}.`,
      weekWaitsToday: (day) =>
        ` ${day} waits too, but tonight’s run starts from tomorrow. Use Try now on Today.`,
      weekUnread: (n) =>
        n > 0
          ? `The week could not be read again; ${n} ${n === 1 ? 'day is' : 'days are'} still waiting.`
          : 'The week could not be read again.',
      weekStopped: (cause) => ` Stopped: ${cause}.`,
      // Plan my week.
      planWeek: 'Plan my week',
      planHelp: (n) =>
        n > 0
          ? `Rule picks now. The model ranks up to ${n} ${n === 1 ? 'day' : 'days'} now and the rest tonight.`
          : 'Rule picks now. The plan budget is 0 in Profile, so the model ranks none.',
      missingDays: (n) =>
        `${n} ${n === 1 ? 'day is' : 'days are'} not planned yet.`,
      staleDay: (day) => `${day}’s plan is out of date.`,
      staleDays: (days) => `${days} have plans that are out of date.`,
      plannedWeek: (n, ranked, waits) =>
        `Planned ${n} ${n === 1 ? 'day' : 'days'}. ${ranked} ranked by the model; ${waits} ${waits === 1 ? 'waits' : 'wait'} for tonight.`,
      plannedWeekRules: (n) =>
        `Planned ${n} ${n === 1 ? 'day' : 'days'} by rules.`,
      // The Redo the week confirm.
      redoWeek: 'Redo the week',
      redoGroup: 'Redo the week',
      redoConfirm: (n) => `Redo ${n} ${n === 1 ? 'day' : 'days'}`,
      keepPlan: 'Keep this plan',
      redoCount: (n, ranked) =>
        `${n} ${n === 1 ? 'day' : 'days'} will be planned again by the model, ${ranked} of them already ranked by it.`,
      redoPinnedKept: (days, many) =>
        ` ${days} ${many ? 'are' : 'is'} pinned and kept.`,
      redoStays:
        ' The current plan stays on screen until the new one is ready. This cannot be undone.',
      redoNone: 'No projected day is left to redo.',
      // Empty week.
      emptyLine:
        'Plan my week fills it with rule picks now, and the model ranks them.',
    },
    // The footnote's honesty lines.
    rulePicks: 'Rule picks, not ranked by the model',
    rankedByModel: 'Ranked by the model',
    rankedMixed: (model, rule) =>
      `${model} ${model === 1 ? 'day' : 'days'} ranked by the model, ${rule} rule ${rule === 1 ? 'pick' : 'picks'}`,
    pinnedDays: (n) => `${n} ${n === 1 ? 'day' : 'days'} pinned`,
    wornDays: (n) => `${n} ${n === 1 ? 'day' : 'days'} worn`,
    textRanked: (n) =>
      `${n} ${n === 1 ? 'piece' : 'pieces'} ranked from text for lack of a photo.`,
    allRankedFromPhotos: 'Every model-ranked piece was ranked from its photo.',
    fromNormals: (days, months) =>
      `${days} planned from ${months} normals, not a forecast.`,
    allForecast: 'Every day is planned from a forecast.',
    waitingDays: (days, time) =>
      `${days} waiting for the model. The queue next runs tonight at about ${time}.`,
    timezone: 'Days follow America/Denver.',
    // A day's row (#562).
    bikeSuffix: ', by bike',
    sourceUsual: 'usual week',
    sourceChanged: 'changed for this day',
    weatherForecast: (low, high) => `${low}° to ${high}°, forecast`,
    weatherNormals: (low, high, month) =>
      `${low}° to ${high}°, ${month} normals: no forecast this far out`,
    // The glyph beside the state word only repeats it.
    glyph: { projected: '◇', pinned: '◆', worn: '✓', none: '○' },
    openToday: 'Open Today',
    // An open day.
    notPlannedOpen:
      'Nothing is planned for this day. Today plans its own day, and the nightly job plans tomorrow.',
    planOnToday: 'Plan it on Today',
    howPicked: 'How these were picked',
    rankedFromText: 'Ranked by the model from text, with no photos.',
    rulePicksLine: 'Rule picks, not ranked by the model.',
    woreThis: 'Wore this',
    recording: 'Recording…',
    wore: 'Recorded as worn.',
    // Wore this was recorded but the week could not be read again.
    woreReadFailed: 'Recorded as worn. The week could not be read again.',
    woreFailed: 'Could not record that. The day is unchanged.',
    wornMissing: (n) =>
      `${n} ${n === 1 ? 'piece' : 'pieces'} worn that ${n === 1 ? 'is' : 'are'} no longer in the closet`,
    alternatives: 'Alternatives',
    // This week's pieces.
    piecesTitle: 'This week’s pieces',
    piecesSummary: (n) =>
      `${n} ${n === 1 ? 'piece' : 'pieces'} · for laundry and bags`,
    piecesNone: 'Nothing planned from today on.',
    firstNeededToday: 'First needed today',
    firstNeeded: (day) => `First needed ${day}`,
    once: 'once',
    // "Friday and Saturday", "Mon, Wed and Fri".
    listAnd: (items) =>
      items.length < 3
        ? items.join(' and ')
        : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`,
    // The what-if view (#564): the rule picks for any date, occasion and
    // temperature. Nothing it shows is stored.
    whatIf: {
      // The ledger's header button, and the view's own header.
      button: 'What-if',
      description: 'What-if',
      back: 'Back to the week',
      // The form card.
      title: 'What-if',
      lede: 'Try a day. Rule picks only: no model call, and nothing is stored.',
      dateLabel: 'Date',
      lowLabel: 'Low, °F',
      highLabel: 'High, °F',
      occasionLabel: 'Occasion',
      bikeLabel: 'Bike',
      // "Use the forecast" / "Use December normals": only while typed.
      useForecast: 'Use the forecast',
      useNormals: (month) => `Use ${month} normals`,
      // The line under the fields: where the temperatures came from.
      sourceForecast: 'Temperatures from the forecast for that day.',
      sourceNormals: (month) =>
        `Temperatures from ${month} normals; no forecast yet.`,
      sourceTyped: 'Temperatures you typed. A typed day is dry.',
      typedRain: 'The forecast says rain.',
      typedSnow: 'The forecast says snow.',
      // After the chips, when they differ from the date's own: "Usually
      // Office on Wednesdays."
      usual: (what, weekday) => `Usually ${what} on ${weekday}s.`,
      useUsual: 'Use the usual',
      bikeSuffix: ' by bike',
      // Client checks, before anything is sent.
      needBoth: 'Give both a low and a high.',
      needOrder: 'The low must not be above the high.',
      needRange: 'Use whole degrees from -20 to 110.',
      dayRange: (first, last) => `Pick a day from ${first} to ${last}.`,
      // The last result stays on screen after a check or a 422.
      staleResult: 'These picks are for the last valid inputs.',
      // The result card.
      resultLabel: 'The picks',
      headline: (day, what, low, high) =>
        `${day}: ${what}, ${low}° to ${high}°`,
      alternatives: 'Or',
      updating: 'Updating…',
      nothingFits: 'Nothing in the closet fits these inputs.',
      emptyTitle: 'Nothing in the closet yet',
      emptyAction: 'Add a piece',
      loadFailed: 'The picks could not be worked out.',
      // The mono, dashed line that ends every result.
      notStored: (weekday) =>
        `Not stored. These are the rule picks for ${weekday}; its plan is unchanged. This week’s planned days are not counted.`,
      notStoredNothing: (weekday) =>
        `Not stored. Nothing was picked for ${weekday}; its plan is unchanged. This week’s planned days are not counted.`,
      // The funnel under the picks.
      howTitle: 'How these were picked',
      counts: (fit, recent) =>
        `${fit} ${fit === 1 ? 'piece fits' : 'pieces fit'}; ${recent} worn too recently`,
      // The one polite announcement: "Picks for Wednesday, Office, 28° to
      // 45°: 4 pieces."
      status: (weekday, what, low, high, pieces) =>
        `Picks for ${weekday}, ${what}, ${low}° to ${high}°: ${pieces}.`,
      statusPieces: (n) => `${n} ${n === 1 ? 'piece' : 'pieces'}`,
      statusNothing: 'nothing fits',
    },
  } /** /admin/lists and /admin/lists/:id (shelf cards parity, wave C). */,
  lists: {
    title: 'Lists',
    description: 'Games grouped and put in order by hand.',
    newTitle: 'New list',
    pageTitle: 'List',
    titleLabel: 'Title',
    create: 'Create list',
    creating: 'Creating…',
    empty: 'No lists yet. Name one above to start.',
    countOf: (n) => `${n} ${n === 1 ? 'game' : 'games'}`,
    isPublic: 'Public',
    isPrivate: 'Private',
    backToLists: '← Back to Lists',
    view: 'View on the site',
    details: 'Details',
    slugLabel: 'Slug',
    slugHelp: 'The list’s address: /shelf/lists/<slug>. Lowercase words.',
    descriptionLabel: 'Description',
    publicLabel: 'Public',
    publicHelp: 'A private list is not on the site.',
    addHeading: 'Add games',
    searchLabel: 'Search my games',
    searchNone: 'No game matches.',
    searchHint: 'Owned games, and games I no longer own.',
    add: 'Add',
    entriesHeading: 'Games, in order',
    entriesEmpty: 'Nothing on this list yet. Search above to add a game.',
    noteLabel: (title) => `Note for ${title}`,
    noteCount: (n, max) => `${n} / ${max}`,
    up: 'Up',
    down: 'Down',
    remove: 'Remove',
    moveUp: (title) => `Move ${title} up`,
    moveDown: (title) => `Move ${title} down`,
    removeName: (title) => `Remove ${title} from this list`,
    moved: (title, at, of) => `${title} is now ${at} of ${of}.`,
    removed: (title) => `${title} removed. Save to keep it.`,
    added: (title) => `${title} added at the end. Save to keep it.`,
    notPublic: 'Not public: hidden on the site',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved.',
    unsaved: 'Unsaved changes.',
    saveFailed: 'Couldn’t save the list.',
    detailsNotSaved: 'The details were not saved either. Try Save again.',
    entriesSavedDetailsNot:
      'The games and notes are saved, but the details were not.',
    deleteSubject: 'this list',
    deleteDetail: (title) =>
      `${title}: its order and notes go. The games stay on the shelf.`,
    deleteFailed: 'Couldn’t delete that list.',
    notFound: 'That list doesn’t exist.',
  },
}
