import { isCutout, isDarkGarment } from '../lib/closetCutoutImage.js'
import { btn, chipBtn } from './ui/button-looks.js'
import { FIELD_LOOK } from './ui/fieldClasses.js'
import { GARMENT_NAME_TEXT, GARMENT_STAT } from './ui/garment-text.js'

export { btn, chipBtn } from './ui/button-looks.js'
export { GARMENT_NAME_TEXT, GARMENT_STAT } from './ui/garment-text.js'

// The Closet pages' controls, drawn from the Button, Card and Input looks
// (#535). The pages and what they hold are lazy, but these are plain strings
// with no Base UI or `cn`, so any of them can take one without a runtime.
// The legacy `.btn`, `.chip` and `.panel` classes stay for the areas not yet
// migrated (#536).

/** A button that can be pressed (aria-pressed): the pressed one is marked by
 *  its border, a heavier word and an underline as well as its ink, so colour
 *  never carries it alone. Ink is --accent-text and the border --accent, both
 *  measured on the card in contrast.test.js. */
export const PRESSED =
  'aria-pressed:border-primary aria-pressed:font-semibold aria-pressed:text-accent-text aria-pressed:underline aria-pressed:underline-offset-4'

/**
 * A box of content: Card's surface (1px outline, 6px radius, the card
 * colour), without its flex layout, padding or overflow. The page's own CSS
 * says the layout and the padding, since a utility sits above it and
 * `flex-col` would overrule a grid, and `overflow-hidden` would clip a ring.
 */
export const closetCard =
  'rounded-md border border-border bg-card text-card-foreground'

/** A native select or textarea, in the text field's look. */
export const field = FIELD_LOOK

/** A text field: the look, with the height a textarea does not take. */
export const textarea = FIELD_LOOK.replace('h-10 ', 'min-h-16 resize ')

/** A chip that wraps a visually hidden radio: it shows the choice as the
 *  pressed chip does (a darker outline, the heavier word, the accent bar) and
 *  draws the ring when the radio is focused by keyboard. */
export const CHECKED_CHIP =
  'has-checked:border-foreground has-checked:bg-card has-checked:font-medium has-checked:text-foreground has-checked:after:block has-focus-visible:outline-2 has-focus-visible:outline-solid has-focus-visible:outline-offset-2 has-focus-visible:outline-ring'

/** Swap and Build around under a piece of an outfit: small, and marked when
 *  pressed (the locked piece). */
export const pieceBtn = `${btn('plain', 'xs')} ${PRESSED}`

/** A label that opens a visually hidden file input: it draws the ring when
 *  the input is focused by keyboard. */
export const FILE_PICK =
  'cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-solid has-focus-visible:outline-offset-2 has-focus-visible:outline-ring'

/** A button in the intake row ("Show them", "Tag now"): 44px up to 900px, as
 *  `.intake-waiting .btn` said (the shell's phone layout). */
export const PHONE_ROW = 'tap-tablet'

// ---- Cutouts in tiles and boards (#852) ------------------------------------
// A cutout is a transparent picture of the garment, so it sits inside its
// frame (object-contain, 6% round it) on the frame's own ground. Only a dark
// garment gets the light chip, and only in the dark theme: the chip is the
// `--cutout-chip` token, which is the tile ground in the light theme, so no
// script reads the theme. The parent frames set `object-cover` on every img
// with a selector that outranks a utility, hence the `!`.

/** The cutout's own box: contained, with the padding round the garment. */
const CUTOUT_FIT = 'object-contain! p-[6%]'
/** The chip: a rounded light ground, inset by the step (8px in a tile, 4px in
 *  a row, 2px in the small board and the thumbs). In the light theme the chip
 *  is the tile ground, so the inset is dropped and the picture fills the
 *  frame. */
const CHIP_LOOK = 'rounded-[4px] bg-(--cutout-chip)'
const CHIP_LIGHT =
  '[[data-theme=light]_&]:m-0 [[data-theme=light]_&]:h-full! [[data-theme=light]_&]:w-full!'
const CHIP_INSET = {
  tile: 'm-2 h-[calc(100%-1rem)]! w-[calc(100%-1rem)]!',
  row: 'm-1 h-[calc(100%-0.5rem)]! w-[calc(100%-0.5rem)]!',
  small: 'm-0.5 h-[calc(100%-0.25rem)]! w-[calc(100%-0.25rem)]!',
}
/** The small board shrinks the board's chip to 2px whatever the frame. */
const CHIP_SMALL_BOARD =
  'group-data-[size=small]/board:m-0.5 group-data-[size=small]/board:h-[calc(100%-0.25rem)]! group-data-[size=small]/board:w-[calc(100%-0.25rem)]!'
/** The small board's 2px inset would tie with the light reset above, so the
 *  light theme restates the reset with both selectors: it wins on specificity,
 *  not on source order. */
const CHIP_SMALL_BOARD_LIGHT =
  '[[data-theme=light]_&]:group-data-[size=small]/board:m-0! [[data-theme=light]_&]:group-data-[size=small]/board:h-full! [[data-theme=light]_&]:group-data-[size=small]/board:w-full!'

/**
 * Classes for a piece's `<img>`: '' for a photo (unchanged), the contained
 * cutout for a cutout, and the chip as well for a dark garment's. `inset` is
 * the chip's step: 'tile' (8px), 'row' (4px) or 'small' (2px).
 */
export function cutoutImg(piece, inset = 'tile') {
  if (!isCutout(piece)) return ''
  if (!isDarkGarment(piece)) return CUTOUT_FIT
  return `${CUTOUT_FIT} ${CHIP_LOOK} ${CHIP_INSET[inset]} ${CHIP_LIGHT}${inset === 'tile' ? ` ${CHIP_SMALL_BOARD} ${CHIP_SMALL_BOARD_LIGHT}` : ''}`
}

// ---- Garment tiles, Today and the outfit board (#536, slice D5) -----------
// The look the `.garment-*`, `.today-*`, `.outfit-*` rules used to draw. The
// class names stay on the elements as hooks (tests read them). The base
// layer zeroes margin and padding on every element, so a rule that said
// `margin: 0` or `padding: 0` is not repeated here.

/** The Closet grid: as many 140px columns as fit, two on a small phone. */
export const GARMENT_GRID =
  'grid list-none grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-(--grid-gap) max-[400px]:grid-cols-[repeat(2,minmax(0,1fr))] max-[400px]:gap-2 [&>li]:min-w-0'

/** One tile (a link, or the picker's button): photo, name, stat. A named
 *  group, so the photo and the name answer to the tile's state. */
export const GARMENT_TILE = 'group/tile grid gap-1 text-foreground'

/** The photo at 4:5. Untagged: a dashed --warn outline inside the edge (a
 *  non-text mark, the stat line says it too). Packed: the picture dimmed. */
export const GARMENT_PHOTO =
  'relative block aspect-[4/5] overflow-hidden rounded-md border border-border bg-muted group-data-[status=packed]/tile:[&_img]:opacity-45 group-data-[status=untagged]/tile:outline-2 group-data-[status=untagged]/tile:-outline-offset-2 group-data-[status=untagged]/tile:outline-dashed group-data-[status=untagged]/tile:outline-chart-4 [&_img]:block [&_img]:h-full [&_img]:w-full [&_img]:object-cover'

/** The slot, in a pill of its own so it reads over any photo: --text-2 on
 *  --surface is the site's body pair (dark 8.53:1, light 8.24:1). */
export const GARMENT_SLOT =
  'absolute top-[0.4rem] left-[0.4rem] rounded-[999px] bg-card px-2 py-[0.05rem] font-mono text-[0.75rem] leading-[normal] font-normal text-muted-foreground'

/** The "In the wash" badge, bottom-left of the photo: a words-first pill on
 *  the card colour, so no photo or theme loses it. */
export const GARMENT_HAMPER =
  'absolute bottom-[0.4rem] left-[0.4rem] rounded-[999px] border border-border bg-card px-2 py-[0.05rem] font-mono text-[0.75rem] leading-[normal] font-normal text-foreground'

/** The tile's name: it underlines when the tile is hovered or focused. */
export const GARMENT_NAME = `${GARMENT_NAME_TEXT} group-[:hover]/tile:underline group-focus-visible/tile:underline`

/** Today's page: one column that may shrink (a bare grid track is as wide as
 *  its widest child's min-content, and the nowrap chip rows pushed the page
 *  sideways). */
export const TODAY = 'grid grid-cols-[minmax(0,1fr)] gap-4'
export const TODAY_WEATHER =
  'flex flex-wrap items-baseline gap-x-4 gap-y-2 px-4 py-3'
export const TODAY_TEMPS = 'whitespace-nowrap tabular-nums'
export const TODAY_LOW = 'text-[1.75rem] font-semibold'
export const TODAY_HIGH = 'text-[1.125rem] text-muted-foreground'
export const TODAY_SENTENCE =
  'flex-[1_1_14rem] text-[0.875rem] text-muted-foreground'
/** The hours wrap under the read on a phone: flex-wrap does it. */
export const TODAY_HOURS = `flex list-none flex-wrap gap-x-3 gap-y-1 ${GARMENT_STAT} [&_span]:text-muted-foreground`
export const TODAY_CARD = 'grid gap-3 p-4'
export const TODAY_KICKER = `${GARMENT_STAT} tracking-[0.04em] uppercase`
export const TODAY_REASON = 'text-[1rem] text-muted-foreground'
export const TODAY_ACTS = 'flex flex-wrap gap-2'
export const TODAY_WORN = 'text-muted-foreground'
/** The status line stays mounted so a screen reader hears each change; it
 *  takes no room while nothing is running. */
export const TODAY_STATUS = 'empty:m-0'
/** The alternatives: two across, one under 640px and in the phone shell. */
export const TODAY_ALTS =
  'grid list-none grid-cols-[repeat(2,minmax(0,1fr))] gap-4 max-[640px]:grid-cols-[minmax(0,1fr)] [.admin-app-phone_&]:grid-cols-[minmax(0,1fr)]'
/** The small board sits at the start, the names, reason and button beside it
 *  (#672): the card is no longer a tall column with an empty right half. */
export const TODAY_ALT =
  'grid grid-cols-[7.5rem_minmax(0,1fr)] content-start items-start justify-items-start gap-x-4 gap-y-2 px-4 py-3 [&>:first-child]:row-span-4 [&>:not(:first-child)]:col-start-2 [&>:not(:first-child)]:min-w-0'
export const TODAY_ALT_NAMES =
  'max-w-full overflow-hidden text-[0.875rem] text-ellipsis whitespace-nowrap'
export const TODAY_ALT_REASON = 'text-[0.8125rem] text-muted-foreground'
export const TODAY_FOOTNOTE = `${GARMENT_STAT} [&_p]:m-0`
/** The sheet's body. The single column is `minmax(0, 1fr)` so a long product
 *  title or link wraps instead of widening the sheet past the phone (#844). */
export const TODAY_SHEET_BODY =
  'grid grid-cols-[minmax(0,1fr)] gap-3 p-4 [&_h2]:text-[1.125rem]'
/** A garment in the Match sheet's closet list: a button that looks like its
 *  tile, with the ring when focused. */
export const TODAY_PICK =
  'w-full cursor-pointer bg-transparent p-0 text-left [border:0] [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-primary'

/** An outfit as small squares: Today's alternatives and the Home card. */
export const OUTFIT_SWATCHES = 'inline-flex gap-1'
export const OUTFIT_SWATCH =
  'block aspect-[4/5] w-[1.6rem] overflow-hidden rounded-[3px] border border-border bg-muted [&_img]:block [&_img]:h-full [&_img]:w-full [&_img]:object-cover'

/** The outfit board: outer and top over bottom over shoes, accessories
 *  beside. `small` is an alternative's version, as decoration. */
export const BOARD =
  'group/board grid max-w-[34rem] grid-cols-[minmax(0,1fr)] gap-3 data-[aside=true]:grid-cols-[minmax(0,1fr)_minmax(0,0.45fr)] data-[size=small]:w-[7.5rem] data-[size=small]:gap-1'
export const BOARD_COLUMN =
  'grid content-start gap-3 group-data-[size=small]/board:gap-1'
export const BOARD_ROW =
  'grid list-none grid-cols-[repeat(var(--pieces,1),minmax(0,1fr))] gap-3 group-data-[size=small]/board:gap-1'
export const BOARD_ROW_ASIDE =
  'grid list-none grid-cols-[minmax(0,1fr)] gap-3 group-data-[size=small]/board:gap-1'
export const PIECE = 'group/piece relative grid min-w-0 content-start gap-1'
/** A piece's picture. The locked piece takes an --accent outline (3.49 dark
 *  on --surface, 5.71 light at worst) next to its "Built around" pill; a
 *  piece not yet saved has a dashed edge. */
export const PIECE_PIC =
  'flex aspect-square items-center justify-center overflow-hidden rounded-md border border-border group-data-[locked=true]/piece:outline-2 group-data-[locked=true]/piece:outline-offset-2 group-data-[locked=true]/piece:outline-solid group-data-[locked=true]/piece:outline-primary group-data-[size=small]/board:rounded-[3px] group-data-[slot=bottom]/piece:aspect-[4/3] group-data-[slot=shoes]/piece:aspect-[3/1] group-data-[transient=true]/piece:border-dashed'
/** The ground of a piece with no photo: its colour family's token, else the
 *  neutral one. */
export const PIECE_GROUND = {
  none: 'bg-muted',
  black: 'bg-(--gc-black)',
  white: 'bg-(--gc-white)',
  grey: 'bg-(--gc-grey)',
  navy: 'bg-(--gc-navy)',
  blue: 'bg-(--gc-blue)',
  green: 'bg-(--gc-green)',
  red: 'bg-(--gc-red)',
  orange: 'bg-(--gc-orange)',
  yellow: 'bg-(--gc-yellow)',
  pink: 'bg-(--gc-pink)',
  purple: 'bg-(--gc-purple)',
  brown: 'bg-(--gc-brown)',
  beige: 'bg-(--gc-beige)',
  tan: 'bg-(--gc-tan)',
}
export const PIECE_IMG = 'block h-full w-full object-contain'
export const PIECE_COLOR = 'text-[0.8125rem] text-muted-foreground'

/** Today's rows (#552): one list item per piece. Picture, text and the
 *  answers sit side by side, the status line under them. The phone drops the
 *  answers under the text, still inside the row. */
export const ROWS = 'grid list-none'
export const ROW =
  "group/row grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-[0.9rem] gap-y-2 border-t border-t-border py-3 [grid-template-areas:'pic_text_fb'_'more_more_more'] first:border-t-0 first:pt-0 max-[700px]:grid-cols-[3.5rem_minmax(0,1fr)] max-[700px]:gap-x-3 max-[700px]:[grid-template-areas:'pic_text'_'fb_fb'_'more_more'] @max-[700px]:grid-cols-[3.5rem_minmax(0,1fr)] @max-[700px]:gap-x-3 @max-[700px]:[grid-template-areas:'pic_text'_'fb_fb'_'more_more'] [.admin-app-phone_&]:grid-cols-[3.5rem_minmax(0,1fr)] [.admin-app-phone_&]:gap-x-3 [.admin-app-phone_&]:[grid-template-areas:'pic_text'_'fb_fb'_'more_more']"
/** The picture: square, the locked piece outlined in --accent. */
export const ROW_PIC =
  '[grid-area:pic] flex aspect-square w-[4.5rem] items-center justify-center overflow-hidden rounded-md border border-border group-data-[locked=true]/row:outline-2 group-data-[locked=true]/row:outline-offset-2 group-data-[locked=true]/row:outline-solid group-data-[locked=true]/row:outline-primary group-data-[transient=true]/row:border-dashed max-[700px]:w-14 max-[700px]:self-start @max-[700px]:w-14 @max-[700px]:self-start [.admin-app-phone_&]:w-14 [.admin-app-phone_&]:self-start'
export const ROW_TEXT = '[grid-area:text] grid min-w-0 gap-[0.1rem]'
export const ROW_TOP = 'flex flex-wrap items-baseline gap-x-2 gap-y-[0.1rem]'
export const ROW_SLOT = `${GARMENT_STAT}`
export const ROW_NAME =
  'text-[0.875rem] text-foreground [overflow-wrap:anywhere]'
/** Swap and Build around: 44px tall on a phone. */
export const ROW_ACTS = 'mt-1 flex flex-wrap gap-1'
export const ROW_BTN =
  'tap-phone @max-[700px]:min-h-11 [.admin-app-phone_&]:min-h-11'
/**
 * The Week page's rows (`data-acts="beside"`): Swap is its own grid item, under
 * the text on a wide ledger and beside the name once the ledger (or the
 * phone) is narrow, as the mockup draws it. A data attribute outranks the
 * base row's classes, so the order of the two strings does not matter.
 */
export const ROW_BESIDE =
  "data-[acts=beside]:[grid-template-areas:'pic_text_fb'_'pic_acts_fb'_'more_more_more'] data-[acts=beside]:max-[700px]:grid-cols-[3.5rem_minmax(0,1fr)_auto] data-[acts=beside]:max-[700px]:[grid-template-areas:'pic_text_acts'_'fb_fb_fb'_'more_more_more'] data-[acts=beside]:@max-[700px]:grid-cols-[3.5rem_minmax(0,1fr)_auto] data-[acts=beside]:@max-[700px]:[grid-template-areas:'pic_text_acts'_'fb_fb_fb'_'more_more_more'] [.admin-app-phone_&]:data-[acts=beside]:grid-cols-[3.5rem_minmax(0,1fr)_auto] [.admin-app-phone_&]:data-[acts=beside]:[grid-template-areas:'pic_text_acts'_'fb_fb_fb'_'more_more_more']"
/** Swap, beside the name: a grid item of its own, not inside the text. */
export const ROW_ACTS_BESIDE =
  '[grid-area:acts] -mt-1 flex flex-wrap gap-1 self-start max-[700px]:mt-0 @max-[700px]:mt-0 [.admin-app-phone_&]:mt-0'
/** The answers' box: it takes no room when a row has none. */
export const ROW_FB =
  '[grid-area:fb] grid grid-cols-[minmax(0,1fr)] empty:hidden'
/** The four answers inside it: two across, four on a phone, two by two again
 *  under 360px. */
export const ROW_ANSWER =
  'grid grid-cols-[repeat(2,minmax(0,1fr))] gap-[0.35rem] max-[700px]:grid-cols-[repeat(4,minmax(0,1fr))] @max-[700px]:grid-cols-[repeat(4,minmax(0,1fr))] [.admin-app-phone_&]:grid-cols-[repeat(4,minmax(0,1fr))] max-[359px]:grid-cols-[repeat(2,minmax(0,1fr))] @max-[359px]:grid-cols-[repeat(2,minmax(0,1fr))] [.admin-app-phone_&]:max-[359px]:grid-cols-[repeat(2,minmax(0,1fr))]'
/** One answer: the label wraps to two lines inside the button (12px on a
 *  phone, as the mockup has it) and the button stays 44px tall. */
export const ROW_ANSWER_BTN =
  'whitespace-normal! max-[700px]:px-1 max-[700px]:text-[0.75rem] max-[700px]:leading-[1.25] @max-[700px]:min-h-11 @max-[700px]:px-1 @max-[700px]:text-[0.75rem] @max-[700px]:leading-[1.25] [.admin-app-phone_&]:min-h-11 [.admin-app-phone_&]:px-1 [.admin-app-phone_&]:text-[0.75rem] [.admin-app-phone_&]:leading-[1.25]'
/** Undo, in the status line: a 44px target on a phone. */
export const ROW_UNDO =
  'tap-phone [@media(max-width:700px)]:min-w-11 @max-[700px]:min-h-11 @max-[700px]:min-w-11 [.admin-app-phone_&]:min-h-11 [.admin-app-phone_&]:min-w-11'
/** The qualifier under a row's usage line ("in for the ..."): mono, muted. */
export const ROW_IN_FOR = `${GARMENT_STAT}`
/** The status line under a row: marked by the highlighter bar. */
export const ROW_STATUS_LINE =
  'm-0 border-l-[3px] border-l-[var(--highlight)] py-[0.15rem] pl-[0.6rem] text-[0.875rem] text-foreground'
/** The row's status line (what the last answer did, with Undo). */
export const ROW_STATUS = '[grid-area:more] grid gap-[0.6rem] empty:hidden'

// ---- The never rules panel (#552) -----------------------------------------

/** The base layer gives a section after a section 1.5rem on top; the page's grid gap spaces these cards. */
export const RULES_PANEL = 'mt-0 p-0'
/** The title at the start, the summary at the end; on a narrow screen the
 *  summary drops under the title. */
export const RULES_HEAD =
  'flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-[0.7rem] text-left'
/** The caret and the title, kept together so the summary wraps under them. */
export const RULES_TITLE = 'flex min-w-0 items-baseline gap-3'
export const RULES_SUMMARY =
  'ml-auto font-mono text-[0.75rem] font-normal text-(--text-2) max-[400px]:ml-0 max-[400px]:basis-full max-[400px]:pl-[1.65rem]'
export const RULES_BODY = 'grid gap-3 border-t border-t-border px-4 pt-3 pb-4'
export const RULES_GROUP_TITLE =
  'm-0 pt-[0.6rem] pb-[0.2rem] font-mono text-[0.75rem] font-normal text-(--text-2)'
export const RULES_ROW =
  'flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-t-border py-2 first:border-t-0'
export const RULES_SWATCH =
  'block w-8 flex-none aspect-[4/5] overflow-hidden rounded-[3px] border border-border'
export const RULES_TEXT = 'grid min-w-0 flex-[1_1_10rem]'

// ---- The funnel table (#552, #553) ----------------------------------------

/** The table inside `TABLE_WRAP`: five slots fit a phone; more scroll in the
 *  wrap. Colours are tokens: --badge (relaxed rows, 4.5:1 on the card, in
 *  contrast.test.js) and --warn-text (short, same). */
export const FUNNEL_TABLE =
  'w-full border-collapse text-[0.8125rem] [font-variant-numeric:tabular-nums] [&_tbody>tr:last-child>*]:border-b-0'
export const FUNNEL_TH_COL =
  'border-b border-b-border px-2 py-[0.4rem] text-right align-bottom font-mono text-[0.75rem] font-normal text-(--text-2) max-[700px]:px-1'
export const FUNNEL_TH_ROW =
  'sticky left-0 z-[1] border-b border-b-border bg-card px-2 py-[0.4rem] text-left align-top font-normal max-[700px]:min-w-28 max-[700px]:px-1'
/** Regular and muted on every row, whatever the row's own colour. */
export const FUNNEL_NOTE =
  'block font-mono text-[0.75rem] font-normal text-(--text-2)'
export const FUNNEL_TD =
  'border-b border-b-border px-2 py-[0.4rem] text-right align-top font-mono max-[700px]:px-1'
/** One colour per cell, never two (they would fight in the cascade): muted
 *  by default, ink where the rule cut pieces and in the pool row, --badge on
 *  the relaxed rows (the word "relaxed" carries it, the colour backs it). */
export const FUNNEL_MUTED = 'text-(--text-2)'
export const FUNNEL_CUT = 'font-semibold text-foreground'
export const FUNNEL_RELAXED = 'font-semibold text-(--badge)'
export const FUNNEL_BADGE =
  'ml-1 inline-block rounded-[4px] border border-current px-[0.35rem] font-mono text-[0.75rem] leading-normal font-normal'
export const FUNNEL_POOL = 'font-semibold text-foreground'
export const FUNNEL_SHORT =
  'block text-[0.75rem] font-normal text-(--warn-text)'
/** Lines up with the table's row labels: the wrap pads 0.5rem, the label 0.5rem (0.25rem on a phone). */
export const FUNNEL_FOOT =
  'm-0 px-2 pt-2 pb-3 text-[0.8125rem] text-(--text-2) max-[700px]:px-1'

// ---- The list view and the toolbar (#536, slice D5) -----------------------

/** The Closet's toolbar: filters at the start, view and add at the end. */
export const CLOSET_TOOLBAR =
  'mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-3 [&>*]:max-w-full [&>*]:min-w-0'
export const CLOSET_TOOLBAR_END = 'flex flex-wrap items-center gap-x-3 gap-y-2'

/** The list view's table, scrolling inside its own box. */
export const GARMENT_TABLE_WRAP =
  'overflow-x-auto rounded-md border border-border bg-card px-3 py-1'
export const GARMENT_TABLE =
  'w-full border-collapse text-[0.875rem] [&_tbody>tr:last-child>td]:[border-bottom:0]'
export const GARMENT_TH =
  'border-b border-b-border p-2 text-left text-[0.75rem] font-medium text-muted-foreground'
export const GARMENT_TD = 'border-b border-b-border p-2 align-middle'
/** Type, Last worn and Season drop out on a phone. */
export const HIDE_PHONE = 'max-[640px]:hidden'
export const GARMENT_ROW_NAME =
  'inline-flex items-center gap-2 text-foreground [overflow-wrap:anywhere]'
export const GARMENT_THUMB =
  'aspect-[4/5] w-8 flex-none overflow-hidden rounded-[3px] bg-muted [&_img]:block [&_img]:h-full [&_img]:w-full [&_img]:object-cover'
export const GARMENT_WEARS = 'inline-flex items-center gap-2'
/** The wear meter: --accent on a --sunken track, 4.77:1 dark and 5.23:1
 *  light (a non-text mark; the number beside it carries the value). */
export const GARMENT_METER =
  'block h-1 w-16 overflow-hidden rounded-[2px] bg-muted [&_i]:block [&_i]:h-full [&_i]:bg-primary'
export const GARMENT_TRAIL_CELL = 'text-right whitespace-nowrap'

// ---- The Week page (#562) ----

/** The ledger: one card per day, with no list marks. It is the container the
 *  rows' phone layout asks the width of (860px, as the shell's phone is). */
export const WEEK_LEDGER = '@container m-0 grid list-none gap-2 p-0'
/** A day's card: a projected day has a dashed edge, today an inset bar (both
 *  repeat the state word and the Today mark, never carry them alone). */
export const WEEK_DAY =
  'group/week data-[dashed=true]:border-dashed data-[today=true]:shadow-[inset_3px_0_0_var(--highlight)]'
/** A day's header button: the whole row, date, what, look and state. Stacks
 *  under 860px (date and state, then what, then look). */
export const WEEK_DAY_BUTTON =
  "group/day grid min-h-14 w-full grid-cols-[5.5rem_16.5rem_minmax(8rem,1fr)_auto] items-center gap-x-4 gap-y-[0.35rem] px-4 py-[0.7rem] text-left [grid-template-areas:'date_what_look_st'] focus-ring @max-[860px]:min-h-11 @max-[860px]:grid-cols-[minmax(0,1fr)_minmax(0,auto)] @max-[860px]:px-3 @max-[860px]:[grid-template-areas:'date_st'_'what_what'_'look_look']"
export const WEEK_DATE =
  '[grid-area:date] grid min-w-0 leading-[1.2] @max-[860px]:flex @max-[860px]:items-baseline @max-[860px]:gap-x-2 @max-[860px]:pe-2'
export const WEEK_DATE_TEXT =
  'font-display text-[1.125rem] leading-[1.2] font-medium text-foreground'
/** The month and day under the weekday. */
export const WEEK_DATE_SUB =
  'font-mono text-[0.75rem] font-normal whitespace-nowrap text-(--text-2)'
/** A mark in the state column ("Tomorrow"). It sits inside the day's h2, so it
 *  sets its own family and weight. */
export const WEEK_MARK =
  'font-sans text-[0.8125rem] font-normal text-[color:var(--text-2)] @max-[400px]:order-last @max-[400px]:col-span-2'
/** "Today": the highlighter on its ink, as the status mark draws it. */
export const WEEK_TODAY_MARK =
  'rounded-[4px] bg-(--highlight) px-[0.35rem] @max-[400px]:order-last @max-[400px]:col-span-2 font-mono text-[0.75rem] leading-normal font-semibold text-(--highlight-ink)'
export const WEEK_WHAT = '[grid-area:what] grid min-w-0 gap-[0.05rem]'
/** The row's text sits in the day's h2: set the family and weight here. A
 *  worn day mutes it with the colour, never an opacity. */
export const WEEK_OCC =
  'font-sans text-[0.875rem] font-normal text-foreground group-data-[state=worn]/week:text-(--text-2)'
/** Where the occasion comes from, and the weather line. */
export const WEEK_SRC =
  'font-mono text-[0.75rem] leading-[1.4] font-normal text-(--text-2)'
/** "changed for this day": --badge, 4.5:1 on the card (contrast.test.js). */
export const WEEK_SRC_CHANGED =
  'font-mono text-[0.75rem] leading-[1.4] font-normal text-(--badge)'
export const WEEK_LOOK =
  '[grid-area:look] flex min-w-0 items-center gap-3 @max-[860px]:flex-col @max-[860px]:items-start @max-[860px]:gap-[0.35rem]'
export const WEEK_NAMES =
  'min-w-0 font-sans text-[0.8125rem] leading-[1.35] font-normal text-(--text-2) [overflow-wrap:anywhere]'
export const WEEK_ST =
  '[grid-area:st] flex min-w-0 flex-wrap items-center justify-end gap-2 justify-self-end @max-[400px]:grid @max-[400px]:grid-cols-[auto_auto] @max-[400px]:justify-items-end @max-[400px]:gap-y-1'
/** The state word in its box: the word is the state; the dashed or solid
 *  edge and the glyph only repeat it. */
export const WEEK_STATE =
  'inline-flex items-center gap-[0.3rem] rounded-[4px] border border-dashed border-border px-[0.4rem] font-mono text-[0.75rem] leading-normal whitespace-nowrap text-(--text-2) data-[state=pinned]:border-solid data-[state=pinned]:border-foreground data-[state=pinned]:font-semibold data-[state=pinned]:text-foreground data-[state=worn]:border-solid data-[state=worn]:border-current'
export const WEEK_CARET =
  'inline-block text-[0.75rem] text-(--text-2) transition-transform group-aria-expanded/day:rotate-90 motion-reduce:transition-none'
/** The notes under a row: a list, gone when empty. */
export const WEEK_NOTES =
  'm-0 grid list-none gap-[0.2rem] px-4 pb-[0.7rem] @max-[860px]:px-3'
export const WEEK_NOTE_ITEM =
  'border-l-[3px] border-l-(--warn) pl-2 text-[0.8125rem] leading-[1.4] text-foreground data-[kind=queue]:[border-left-style:dashed]'
/** An open day's body, below its notes. */
export const WEEK_BODY =
  'grid gap-[0.9rem] border-t border-t-border px-4 pt-[0.9rem] pb-4 @max-[860px]:p-3'
// ---- The History page (#834): a day is the Week ledger's row with an Edit
// button where Week has the state word. ----

/** A worn day's card: date, what, look, then Edit. Stacks under 860px. */
export const HISTORY_DAY =
  "grid min-h-14 grid-cols-[5.5rem_9rem_minmax(8rem,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 [grid-template-areas:'date_what_look_act'] @max-[860px]:grid-cols-[minmax(0,1fr)_auto] @max-[860px]:px-3 @max-[860px]:[grid-template-areas:'date_act'_'what_what'_'look_look']"
/** Edit sits at the row's end. */
export const HISTORY_ACT = '[grid-area:act] justify-self-end'
/** The rule before the first day too old to change. */
export const HISTORY_CUTOFF =
  "flex items-center gap-3 py-2 font-mono text-[0.75rem] text-(--text-2) before:w-4 before:border-t before:border-border before:content-[''] after:flex-1 after:border-t after:border-border after:content-['']"
/** Load more and its count. */
export const HISTORY_MORE = 'mt-4 flex flex-wrap items-center gap-3'

// ---- Saved looks (#836) ---------------------------------------------------

/** A look's row: name, what, look, then Apply and Edit; the reason a look
 *  cannot be applied runs under all of them. Stacks under 860px. */
export const LOOK_ROW =
  "grid min-h-14 grid-cols-[9rem_10rem_minmax(8rem,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 [grid-template-areas:'name_what_look_act'_'why_why_why_why'] @max-[860px]:grid-cols-[minmax(0,1fr)_auto] @max-[860px]:px-3 @max-[860px]:[grid-template-areas:'name_act'_'what_what'_'look_look'_'why_why']"
export const LOOK_NAME =
  '[grid-area:name] m-0 min-w-0 font-display text-[1.125rem] leading-[1.2] font-medium text-foreground [overflow-wrap:anywhere]'
export const LOOK_ACT = '[grid-area:act] flex flex-wrap justify-end gap-2'
/** "Can't be applied: ...", a row's last line. */
export const LOOK_WHY =
  '[grid-area:why] m-0 border-l-[3px] border-l-(--warn) pl-2 text-[0.8125rem] leading-[1.4] text-foreground'
/** A piece that is out: a dimmed swatch with a dashed edge. The status is
 *  always said in words beside the name; this only repeats it. */
export const LOOK_SWATCH_OFF = 'border-dashed opacity-50'
/** A day in the apply sheet: the swap sheet's row, pressed when chosen, and a
 *  dashed edge (no fade) when it cannot take a look. */
export const LOOK_DAY_OPT =
  'disabled:cursor-not-allowed disabled:border-dashed aria-pressed:border-primary aria-pressed:font-semibold'
export const LOOK_DAY_DATE = 'grid font-mono text-[0.8125rem] leading-[1.3]'
/** An Apply that cannot run: dashed and faded like a disabled button, but
 *  still focusable so its reason is read (`aria-describedby`). */
export const LOOK_APPLY_OFF =
  'aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:opacity-55'
export const LOOK_FORM = 'grid gap-3'

/** The slot #563's buttons go in; it takes no room while empty. */
export const WEEK_ACTIONS = 'flex flex-wrap gap-2 empty:hidden'
export const WEEK_ALTS = 'grid list-none gap-3'
export const WEEK_ALT = 'flex items-center gap-3'
export const WEEK_HOW = 'grid gap-2'
/** The pieces, the footnote and the ledger sit a rem apart. */
export const WEEK_PAGE = 'grid gap-4'
export const WEEK_HOW_NOTE =
  'm-0 font-mono text-[0.75rem] leading-normal text-(--text-2)'
/** The pieces panel's list: grouped by the first day each is needed. */
export const WEEK_NEED = 'grid gap-2'
export const WEEK_NEED_HEAD =
  'm-0 pt-2 pb-[0.2rem] font-mono text-[0.75rem] font-normal text-(--text-2)'
export const WEEK_NEED_LIST = 'm-0 grid list-none p-0'
export const WEEK_NEED_ITEM =
  'flex items-center gap-[0.6rem] border-t border-t-border py-[0.35rem]'
export const WEEK_NEED_NAME =
  'min-w-0 flex-auto text-[0.875rem] text-foreground [overflow-wrap:anywhere]'
export const WEEK_NEED_DAYS =
  'flex-none text-right font-mono text-[0.75rem] font-normal text-(--text-2)'
/** The page's honesty lines, quiet text. */
export const WEEK_FOOTNOTE =
  'grid gap-[0.15rem] border-t border-t-border pt-4 font-mono text-[0.75rem] leading-normal text-(--text-2) [&_p]:m-0'
/** The page's quiet lines, under the header. */
export const WEEK_NOTE = 'm-0 text-[0.875rem] text-[color:var(--text-2)]'

// ---- Editing a day and redoing the week (#563) ----------------------------

/** The controls between the notes and the outfit rows. */
export const WEEK_CONTROLS = 'grid gap-2'
export const WEEK_CONTROL_LABEL =
  'm-0 font-mono text-[0.75rem] leading-normal text-(--text-2)'
/**
 * The occasion chips scroll sideways inside their own wrapper, never the page.
 * The padding holds a focus ring (2px outline plus 2px offset) that the
 * scroller would clip; the negative margin cancels it, as `chip-row` does.
 */
export const WEEK_CHIPS =
  '-m-1 flex flex-nowrap items-center gap-2 overflow-x-auto scroll-px-2 p-1 [&>*]:shrink-0 [&>:last-child]:me-1'
export const WEEK_CONTROL_ROW = 'flex flex-wrap items-center gap-2'
/** 44px targets once the ledger (the day head's container) is narrow: the
 *  controls stack on the same container the piece rows do, not the viewport. */
export const WEEK_TAP = '@max-[700px]:min-h-11'
/** The visible status line under an acted-on day, with Undo beside it: ink
 *  text (`--text`) on a 3px highlighter rule, as the mockup's `.status`. The
 *  week's loop line draws the same look. */
export const WEEK_STATUS_LINE =
  'm-0 flex flex-wrap items-baseline gap-x-2 border-l-[3px] border-l-(--highlight) py-[0.15rem] pl-[0.6rem] text-[0.875rem] text-foreground'
/** A waiting or refused line: the rule turns to the warn mark colour. */
export const WEEK_REFUSED = 'border-l-(--warn)!'
/** The Redo the week confirm, and the Plan my week banner, under the header. */
export const WEEK_CONFIRM = 'flex flex-wrap items-center gap-2'
/** The armed confirm: a bordered, padded box between the header and the
 *  ledger; the detail takes the first line, the buttons the next. */
export const WEEK_CONFIRM_BOX =
  'flex flex-wrap items-center gap-2 mb-4 rounded-md border border-line-card bg-background px-3 py-[0.6rem] text-[0.875rem] text-foreground'
export const WEEK_BANNER = 'grid gap-2 p-4'
/** The week's status line: the day status look, a rem clear above and below. */
export const WEEK_LOOP_LINE =
  'my-4 flex flex-wrap items-baseline gap-x-2 border-l-[3px] border-l-(--highlight) py-[0.15rem] pl-[0.6rem] text-[0.875rem] text-foreground'

// ---- The What-if view (#564) -----------------------------------------------

/** The view's container: the 700px rule reads the view's width (as the ledger's does), not the window's. */
export const WHATIF_VIEW = '@container'
/** The form card and the result card: the padded grid the ledger's banner uses. */
export const WHATIF_FORM = 'mt-0 grid gap-3 p-4'
/** The date, low and high fields and the Use button, wrapping on a phone. */
export const WHATIF_FIELDS = 'flex flex-wrap items-end gap-x-4 gap-y-3'
/** One field: its visible label over the input (44px tall, set on the input). */
export const WHATIF_FIELD = 'grid gap-[0.2rem] text-[0.8125rem] text-(--text-2)'
/** The mono, dashed "Not stored" line that ends every result. */
export const WHATIF_KEPT =
  'm-0 rounded-md border border-dashed border-line-card px-[0.6rem] py-[0.4rem] font-mono text-[0.75rem] leading-normal text-(--text-2)'

// ---- The profile form (#675) ----------------------------------------------

/** The cards stack in one column; each holds its own grid of short fields. */
export const PROFILE_FORM = 'grid max-w-[48rem] gap-4 [&>section]:mt-0'
const PROFILE_GRID = 'm-0 grid min-w-0 items-start gap-3 border-0 p-0'
export const PROFILE_FIELDS = PROFILE_GRID
export const PROFILE_FIELDS_2 = `${PROFILE_GRID} sm:grid-cols-2`
export const PROFILE_FIELDS_3 = `${PROFILE_GRID} sm:grid-cols-2 md:grid-cols-3`
/** The usual week: a day per row, two across from 640px. */
export const PROFILE_WEEK = `${PROFILE_GRID} gap-x-6 sm:grid-cols-2`
/** A day: name, occasion, then Bike with 12px of air and a 44px target on a phone. */
export const PROFILE_DAY =
  'grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 [&_label]:inline-flex [&_label]:items-center [&_label]:gap-2 max-[700px]:[&_label]:min-h-11'
/** "Rank outfits from photos" sits apart from the numbers above it. */
export const PROFILE_RANK = 'col-span-full mt-1 border-t border-line-card pt-3'

// ---- Insights (AdminClosetInsights) -----------------------------------------

/** A note under a figure or a list: small, quiet. */
export const INSIGHT_NOTE = 'm-0 mt-3 text-[0.8125rem] text-(color:--text-3)'
/** Two columns from the tablet width, one under it. */
export const INSIGHT_PAIR = 'grid min-w-0 gap-4 md:grid-cols-2'
/** The big figure: the serif at 40px. */
export const INSIGHT_FIGURE =
  'm-0 font-heading text-[2.5rem] leading-none font-medium tabular-nums'

/** Recovered's body with no bars: the ledger alone, full width. */
export const RECOVERED_BODY = 'grid gap-4'
/** Recovered's body with bars: beside the ledger from the tablet width. */
export const RECOVERED_SPLIT = 'grid gap-4 md:grid-cols-2 md:gap-8'
/** One ledger row: its name, its number at the right. */
export const RECOVERED_ROW =
  'flex items-baseline justify-between gap-3 border-t border-line-card py-2 text-sm first:border-t-0 first:pt-0'
/** A ledger count. */
export const RECOVERED_COUNT = 'text-right tabular-nums text-(color:--text-2)'
/** The total: the serif at 18px, in ink. */
export const RECOVERED_TOTAL =
  'text-right font-heading text-lg font-medium tabular-nums'
/** The sentence and bars: ruled off above on a phone, at the left beside. */
export const RECOVERED_BOTH =
  'min-w-0 border-t border-line-card pt-4 md:border-t-0 md:border-l md:pt-0 md:pl-8'
/** One bar row: its name, the track, the amount. */
export const RECOVERED_BAR_ROW =
  'grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-3 border-t border-line-card py-2 text-sm first:border-t-0'
/** The amount at the end of a bar. */
export const RECOVERED_AMOUNT =
  'min-w-18 text-right tabular-nums text-(color:--text-2)'

// ---- Fit check, in the Match this sheet (#844) ------------------------------

/** The link form: label over the field and its button. */
export const FIT_FORM = 'grid gap-2'
export const FIT_FIELD_ROW = 'flex items-start gap-2'
export const FIT_LABEL = 'text-[0.8125rem] font-medium text-foreground'
/** A control held by a request in flight: it stays focusable and says so with
 *  `aria-disabled`, so focus never jumps. */
/** The fit check's alert: the message, then Try again beside or under it. */
export const FIT_ALERT = 'flex flex-wrap items-center gap-2'
export const FIT_BUSY =
  'aria-disabled:cursor-default aria-disabled:opacity-55 aria-disabled:hover:brightness-100'
/** The answer: one column that may shrink. */
export const FIT_RESULT = 'grid grid-cols-[minmax(0,1fr)] gap-3'
export const FIT_PROD =
  'grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-3 min-[701px]:grid-cols-[4.5rem_minmax(0,1fr)]'
export const FIT_THUMB =
  'flex aspect-[4/5] items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-center font-mono text-[0.75rem] leading-tight text-muted-foreground'
export const FIT_PROD_TEXT = 'grid min-w-0 gap-1'
export const FIT_PROD_TITLE =
  'm-0 font-display text-[1.125rem] font-medium [overflow-wrap:anywhere]'
export const FIT_JUDGED = 'm-0 text-[0.8125rem] leading-snug text-(--text-2)'
/** The colour chips: the chip look, kept apart from the label above. */
export const FIT_CHIPS = 'grid gap-1'
export const FIT_CHIP_ROW = 'flex flex-wrap gap-2'
export const FIT_CHIP = `${chipBtn} items-center aria-disabled:cursor-default aria-disabled:opacity-55 aria-disabled:aria-pressed:opacity-100`
/** The swatch inside a colour chip. */
export const FIT_DOT =
  'mr-1 block aspect-[4/5] w-[0.8rem] shrink-0 rounded-[3px] border border-border'
export const FIT_ASK = 'mt-1 mb-0 font-display text-[1.125rem] font-medium'
/** The grouped verdict panel: several rows in one bordered group. The group
 *  has no `overflow-hidden`, so a focus ring is never clipped. */
export const FIT_VERDICT = 'rounded-md border border-border'
export const FIT_ROW =
  'border-t border-t-border border-l-[3px] first:rounded-t-md first:border-t-0 last:rounded-b-md'
/** Exactly one side colour goes on a row: none, ok or warn. */
export const FIT_ROW_NONE = 'border-l-transparent'
export const FIT_ROW_OK = 'border-l-(--ok)'
export const FIT_ROW_WARN = 'border-l-(--warn)'
export const FIT_HEAD =
  'flex min-h-11 w-full flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-3 text-left font-sans text-base leading-snug font-medium text-foreground'
/** The head of a row that opens: a button with a ring outside it. */
export const FIT_HEAD_BTN = `${FIT_HEAD} cursor-pointer bg-transparent [border:0] [font:inherit] focus-ring`
export const FIT_CARET = 'w-[0.9rem] shrink-0 text-[0.8125rem] text-(--text-2)'
export const FIT_BODY = 'grid gap-3 border-t border-t-border p-3'
export const FIT_OCC =
  'grid gap-2 border-t border-t-border pt-3 first:border-t-0 first:pt-0'
export const FIT_OCC_NAME = 'm-0 text-[0.875rem] font-semibold text-foreground'
export const FIT_TEXT = 'm-0 text-[0.875rem] leading-snug text-foreground'
export const FIT_NAMES = 'text-[0.8125rem] leading-snug text-(--text-2)'
export const FIT_OUTFIT = 'flex items-center gap-3'
export const FIT_OWN =
  'grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-3 border-t border-t-border pt-3 first:border-t-0 first:pt-0'
export const FIT_OWN_PIC =
  'flex aspect-square items-center justify-center overflow-hidden rounded-md border border-border'
export const FIT_MATCH =
  'grid gap-1 border-t border-t-border pt-3 first:border-t-0 first:pt-0'
export const FIT_TAG = 'font-mono text-[0.75rem] font-normal text-(--text-2)'
export const FIT_SKELETON = 'grid gap-2'
export const FIT_SKELETON_BAR =
  'block h-[0.9rem] rounded-[4px] bg-(--skeleton) motion-safe:animate-pulse'
export const FIT_SKELETON_THUMB =
  'block aspect-[4/5] rounded-md bg-(--skeleton) motion-safe:animate-pulse'
