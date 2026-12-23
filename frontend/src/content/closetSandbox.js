/**
 * Every visitor-facing word of the closet sandbox (/shelf/closet), and its
 * route. It imports nothing, so the build scripts can load it in plain Node,
 * and it holds no rule number: each one is passed in from the answers file.
 */

export const CLOSET_SANDBOX_PATH = '/shelf/closet'

const OCCASIONS = {
  office: 'Office',
  wfh: 'WFH',
  date: 'Date',
  weekend: 'Weekend',
  travel: 'Travel',
  event: 'Event',
}

/** A temperature or a score below zero takes a real minus sign. */
const signed = (n) => (n < 0 ? `\u2212${-n}` : `${n}`)
const degrees = (n) => `${signed(n)}°`

const SUFFIXES = { 1: 'st', 2: 'nd', 3: 'rd' }
/** 1st, 2nd, 3rd, 4th, and 11th to 13th. */
const ordinal = (n) =>
  `${n}${(n % 100 > 10 && n % 100 < 14 ? '' : SUFFIXES[n % 10]) || 'th'}`

const steps = (n) => `${Math.abs(n)} ${Math.abs(n) === 1 ? 'step' : 'steps'}`

const morning = ({ t }) => `the morning, ${degrees(t)}`
const rideIn = ({ t, low, chill }) =>
  `the ride in, ${degrees(t)} (${degrees(low)} less ${degrees(chill)} of wind)`
/** What the layer rules read: on a bike, the ride in. */
const first = (bike) => (bike ? 'The ride in' : 'The morning')
const underCoat = (under) => `, counted ${degrees(under)} warmer under a coat`

export const CLOSET_SANDBOX = {
  title: 'Try the closet',
  metaDescription:
    'Set the temperature and occasion, say if I’m biking, and see the outfit my closet’s real rules pick from an invented wardrobe.',
  lede: (count) =>
    `My closet picks an outfit from the weather, the occasion and whether I’m biking. These are its real rules, run on an invented wardrobe of ${count} pieces. Set the day and see what it picks. No model is called and nothing is saved.`,
  wardrobeNote: (count) =>
    `The wardrobe is invented. I made up its ${count} pieces for this page. The rules are the real ones. The real closet also counts rain, snow and what I wore lately. This page leaves those out.`,
  controls: {
    heading: 'The day',
    morning: 'Morning',
    afternoon: 'Afternoon',
    reading: (value) => `${degrees(value)}F`,
    colder: (label, step) => `${label} ${step} degrees colder`,
    warmer: (label, step) => `${label} ${step} degrees warmer`,
    occasion: 'Occasion',
    gettingThere: 'Getting there',
    byBike: 'By bike',
  },
  occasions: OCCASIONS,
  temperature: degrees,
  dock: {
    change: 'Change the day',
    done: 'Done',
    summary: ({ low, high, occasion, bike }) =>
      `${degrees(low)} to ${degrees(high)} · ${OCCASIONS[occasion]}${bike ? ' · by bike' : ''}`,
  },
  clamp: {
    afternoonRaised: (high) =>
      `Afternoon raised to ${degrees(high)} so it isn’t colder than the morning.`,
    morningLowered: (low) =>
      `Morning lowered to ${degrees(low)} so it isn’t warmer than the afternoon.`,
  },
  result: {
    second: 'Second choice',
    third: 'Third choice',
    footnote: 'Invented wardrobe. Not stored.',
    ariaLabel: 'Picked outfit',
    today: 'Today’s pick',
  },
  announcement: ({ clampNote = '', day, sentence, names }) =>
    `${clampNote ? `${clampNote} ` : ''}${CLOSET_SANDBOX.dock.summary(day)}. ${sentence} Picked: ${names.join(', ')}.`,
  wardrobeHeading: 'Wardrobe',
  slots: {
    outer: { plural: 'Outer layers', singular: 'outer layer' },
    mid: { plural: 'Mid layers', singular: 'mid layer' },
    top: { plural: 'Tops', singular: 'top' },
    bottom: { plural: 'Bottoms', singular: 'bottom' },
    shoes: { plural: 'Shoes', singular: 'shoes' },
  },
  slotSummary: ({ target, max, passed, out }) =>
    `asks warmth ${target} of ${max} · ${passed} passed · ${out} ruled out`,
  slotNotNeeded: 'not needed today',
  matched: {
    line: (source) => `Matched to ${source}.`,
    morning,
    rideIn,
    morningUnderCoat: ({ t, under }) => `${morning({ t })}${underCoat(under)}`,
    rideInUnderCoat: ({ t, low, chill, under }) =>
      `${rideIn({ t, low, chill })}${underCoat(under)}`,
    afternoon: ({ t }) => `the afternoon, ${degrees(t)}`,
    midday: ({ t }) => `the middle of the day, ${degrees(t)}`,
  },
  layers: {
    coatAndMid: ({ below, bike }) =>
      `${first(bike)} is under ${degrees(below)}, so the day gets a coat and a mid layer.`,
    coat: ({ below, bike }) =>
      `${first(bike)} is under ${degrees(below)}, so the day gets a coat.`,
    mid: ({ below, bike }) =>
      `${first(bike)} is under ${degrees(below)}, so the day gets a mid layer and no coat.`,
    swing: ({ below, swing, bike }) =>
      `${first(bike)} is ${degrees(below)} or warmer, but the day swings ${degrees(swing)} or more, so it gets a mid layer to take off.`,
    none: ({ below, swing, bike }) =>
      `${first(bike)} is ${degrees(below)} or warmer and the day swings less than ${degrees(swing)}, so there are no extra layers.`,
  },
  loosened: {
    heading: 'Rule loosened.',
    body: ({ min, plural, steps: done }) =>
      `Fewer than ${min} ${plural.toLowerCase()} passed the rules, so ${done}.`,
    stepFormality: ({ lo, hi, lo2, hi2 }) =>
      `the formality range was widened from ${lo} to ${hi} out to ${lo2} to ${hi2}`,
    stepSeason: 'shorts and linen were allowed on a cold morning',
    joiner: ' and ',
  },
  pieceMeta: ({ color, warmth, formality }) =>
    `${color} · warmth ${warmth} · formality ${formality}`,
  mark: {
    picked: 'Picked',
    rank: (rank, total) => `${ordinal(rank)} of ${total}`,
    ruledOut: (rule) => `Ruled out: ${rule}`,
    loosened: 'Rule loosened',
  },
  // `off` is the piece's value less the target's: above zero is too much.
  fit: {
    warmthOnTarget: 'warmth on target',
    warmthOff: (off) => `${steps(off)} too ${off > 0 ? 'warm' : 'light'}`,
    formalityOnTarget: 'formality on target',
    formalityOff: (off) => `${steps(off)} too ${off > 0 ? 'dressy' : 'casual'}`,
    score: (n) => `score ${n > 0 ? '+' : ''}${signed(n)}`,
    graphicTee: (penalty) => `A graphic tee loses ${penalty} at the office`,
  },
  // The bike rule is never loosened, so it lets nothing in.
  letIn: {
    formality: 'Let in by the wider formality range',
    season: 'Let in when shorts and linen were allowed',
  },
  out: {
    formality: ({ direction, occasion, formality, lo, hi }) =>
      `Too ${direction} for ${CLOSET_SANDBOX.out.phrase[occasion]}. Formality ${formality}, and the range is ${lo} to ${hi}`,
    phrase: {
      office: 'the office',
      wfh: 'working from home',
      date: 'a date',
      weekend: 'the weekend',
      travel: 'travel',
      event: 'an event',
    },
    season: ({ min }) =>
      `No shorts or linen when the morning is under ${degrees(min)}`,
    bike: ({ slot }) =>
      ({
        shoes: 'Too dressy to ride in',
        bottom: 'Too wide for the bike',
        outer: 'Too long for the bike',
      })[slot] ?? 'Doesn’t work on the bike',
  },
  anyway: {
    formality: 'The formality range would keep it out anyway',
    season: 'The shorts and linen rule would keep it out anyway',
    bike: 'The bike rule would keep it out anyway',
  },
}
