# Design rules

The layer above the tokens: what each kind of page is made of, which
component does each job, and what things are called. The design step reads
this file before it draws anything (`sdlc-design`), and a design that needs
a rule this file lacks adds the rule here in the same PR.

Decisions only. Each rule names the component that implements it. Where
the code does not follow a rule yet, the gap is listed under
[Not yet migrated](#not-yet-migrated) and is closed when that page is next
touched, not in a sweep.

Scope of this version: the shelf's list, detail and sub-detail pages
(shelf sweep, 12 Nov 2026). Tool and prose pages are named so the feature
list can use them; their rules are added when one of them is next designed.

Tokens (colour, type, spacing, status marks) are in `frontend/src/styles/tokens.css`
(base rules in `base.css`, print in `print.css`) and their rules in CLAUDE.md → Conventions. Words are in `docs/voice.md`.

The Tailwind v4 and shadcn/ui build setup (layers, Preflight, adding a component; the cascade is in `frontend/src/styles/README.md`) is in
`frontend/CLAUDE.md` → "Design system setup".

## Page types

| Type | What it is | Parts, top to bottom | Width |
|---|---|---|---|
| **List** | Many things of one type: Games, Comics, a Year in review | Area band (`SpineHeader`) · page header (`PageHeader`, no trail) · figures (`StatTile` row) · search and links · labelled filters (`FilterChips labelled`) and sort · result bar (`ResultBar`) · the grid (`PosterGrid`) · overview · empty or error state | Full |
| **Detail** | One thing: a game, a comic series | Breadcrumb · detail head (cover beside `PageHeader`'s title and facts) · sections as `item-card` panels · source attribution | Full, sections at reading width |
| **Sub-detail** | One part of a detail: a comic issue or edition | Breadcrumb · detail head · description with its source · neighbours (`NeighbourStrip`) | Full, text at reading width |
| **Tool** | Something you use: Daily game, Pick for me, the admin pages | Area band where the page has one · page header (`PageHeader`; a kicker may carry the day) · for a game, one `Card` holding its controls and its result; Pick for me keeps chips over its results · the result's buttons (`Button`, one primary) · a muted status line. See [Charts and tools](#charts-and-tools) | Reading for a game |
| **Prose** | Something you read: About, Colophon | The page's own `h1` (title, optional lede), then the text. See [Prose pages](#prose-pages) | Reading |

A list page has no breadcrumb: the area band's tabs are its way around. A
detail or sub-detail page has no tabs.

**The order of a list page's parts** (13 Nov 2026; controls moved 23 Nov 2026,
#473), top to bottom: area band, page header, figures, Now playing (Games), the
search field (with the page's own links, such as Tonight), the result bar
(count, Clear filters and the key to the marks), the controls bar, the grid,
then an optional **Overview** section of charts and favourites. A part a page
has no use for is left out, never moved. The empty state replaces the grid and
what is under it.

**The controls bar** (`ShelfControls`) is one row: a **Filters** button (a
disclosure: `aria-expanded`, `aria-controls`, 44px, the count of filters that
are on) and the sort on the left, and the **Display** group (Cards and Spines,
Comfortable and Compact, Dim finished) on the right behind a rule. The labelled
filter rows (`FilterChips labelled`) sit in the panel the button opens, closed
on arrival at every width, so the count and the first game sit within one
screen of the search box. A display toggle never goes inside the panel: it is
how the grid draws, not what it holds. A list with no display toggles (admin
Comics) draws no Display group. On the admin lists the search field sits in this
bar, beside the sort (`ShelfControls` `search`); the public lists keep theirs
above the result bar.

**The area band** is the one `SpineHeader`: the area's name as a link at
`--fs-28`, the byline, the tagline and the tab row. The **byline**
(`ShelfByline`, #470) is one quiet line, "Joey Haas's shelf · Part of
joey-haas.dev", the second part a link Home; a detail page opens with the same
line above its breadcrumb (`ShelfTrail`), so every shelf page names its owner.
A detail trail is always My Shelf / Games or Comics / the title. It is never the page's `h1`, so a
list page has exactly one `h1`, in its `PageHeader` under the band. A type's
tab shows only while the build's snapshot holds a public row of that type.

## One of each

| Job | Component | Rule |
|---|---|---|
| Page header | `PageHeader` | Every list, detail and tool page's `h1` comes from it: optional trail, optional kicker, the title, optional lede. On list pages it sits under the area band with no trail. Prose pages and the gaps in the table below are the only other files with an `h1`, and `designConsistency.test.js` fails a new one. |
| Area band | `SpineHeader` | The shelf's name, tagline and tabs, on shelf list pages only. It is not a page header and never holds the page's `h1`. |
| Breadcrumb | `Breadcrumb` | The one way back on detail and sub-detail pages, at the top. The trail is area › type page › parent › this page, every crumb but the last a link. No second "back" link anywhere on the page. |
| Card (a thing) | `PosterCard` in `PosterGrid` | One card per item on every list page, games and comic series alike. A card's owner controls are a sibling of its link (CLAUDE.md). |
| Cover (a book) | `CoverTile` | A comic issue or collected book inside a title: the cover wall (`CoverWall`), the Books wall (`BookWall`, owned books and hollow "not owned" places), the neighbour strip and the book page. Never on a list page. |
| Figure | `StatTile` (`StatTiles` for a row) | Every number shown as a figure, public and admin. |
| Filter row | `FilterChips` with `labelled` | Every chip row has a visible label naming what it filters, on both sides. A row whose chips would match nothing is not drawn (`FilterChips` hides a group of one; a type with no rows gets no chip). |
| State pill | `StatePill` | A thing's state in words and colour: owned, read, missing, not out, skipped, and the play statuses. One pill per state, the same words everywhere (`content/spine.js`). |
| Empty state | `EmptyState` | One sentence saying what is missing, an optional line, and the next step as a link or button when there is one. Words from `content/`. No page writes its own empty box or `*-empty` class (`designConsistency.test.js`). |
| Load error | `LoadState` | A failed read says so in the shared words (`content/status.js`) with Try again; a stale but painted page says it quietly. A bare `{LOAD_ERROR}` paragraph is refused, and every `admin-error` is a `role="alert"` (`designConsistency.test.js`). |
| Button | `Button` (`components/ui/button.jsx`) | Every button and every link that looks like one. Flat, a 1px outline, no shadow; the primary variant fills with `--accent`. **One primary button per view.** A link-button is `render={<Link />}` with `nativeButton={false}` (it keeps `role="link"`), or `buttonVariants` on a plain `Link`. A filter chip is `Button variant="chip"` (`FilterChips`). New code does not write `className="btn"`: the `btn` class is an `@utility` in `styles/utilities.css`, kept only where a page still carries it (#536). |
| Label | `Badge` (`components/ui/badge.jsx`) | A small mono label with an outline: a tag, a count, a version. `accent` is the one filled variant. A badge names a thing; it is not a status (see Status mark) and not a match confidence (see below). |
| Text field | `Input` (`components/ui/input.jsx`) | A one-line field: 1px ink outline on the card colour. Always with a visible or `aria-label`led label. |
| Tabs | `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent` | **Sections of one page** that swap in place: a rule under the list and a 3px accent bar under the active tab; arrow keys move focus, Enter or Space selects. Where the choices are other pages, they are links (`SpineHeader`), not tabs. |
| Card | `Card` (`components/ui/card.jsx`) | A box on the card colour: 1px `--line` outline, 6px radius, no shadow. Rules inside it use `--line-card`. |
| Panel | `Panel` | A titled section on an admin page: Card's surface (1px outline, 6px radius, the card colour) with a serif 18px title over a hairline and an optional header link (24px tall, 44px on a phone, the 2px ring). `AdminPageHeader` keeps its markup, ids, aria and heading level: only its look changed (serif title, hairline under it). Strings in `components/adminHomeClasses.js`. |
| Record card | `RecordCard` | One record in a **numbered collection**: a mono label strip (catalogue number left, type or status right), a 3px accent left edge, the body below. A card that is not part of a collection is a `Card`. It takes Card's shell from `ui/cardClasses.js` (the same string `Card` uses), with no padding of its own, and joins classes with `lib/cx.js`, so it is safe in the entry chunk. |
| Catalogue number | `CatalogueNumber` | "No. 007": decorative (`aria-hidden`), mono, on a record card's strip, **collections only**, plus the one place a game's own page repeats it: the `RecordHeader` strip, from `shelf_number` (the API's number, the same rule as `lib/catalogue.js`; none on a snapshot preview, and then none is drawn). Still decorative. A want-list card has no number. It never stands in for a title or an id, and no page draws one by hand. |
| Status mark | `StatusMark` | A small outlined square with three fills: `live` is the highlighter (`--highlight`), `active` (playing or reading) is `--status-active` green, `finished` is ink (`--text`); every other status stays outlined. **Always with its word beside it**: colour never carries the meaning alone. The word's text colour is `--text-2`, never `--accent`. It is for a record card's status; the words and colours of a thing's state on the shelf (owned, read, missing) stay with `StatePill` on the detail pages; the public Games and Comics cards are `RecordCard`s whose strip holds the number and a `StatusMark` (`active` draws green; the spine key names all three). The Closet Week's day states (projected, pinned, worn, not planned) are words first: a glyph (◇ ◆ ✓ ○) only repeats the word and is hidden from a screen reader. |
| Record header | `RecordHeader` | The top of a game's page, drawn as its `RecordCard`: a strip with No. NNN (`shelf_number`, left) and the heart and `StatusMark` with its word (right); then the cover, the title, "Released Sep 30, 1998 · Studio" (or "Coming Dec 10, 2026") and my rating, large. The only detail page with a catalogue number. Controls (the owner's Edit link) go under the rating. |
| Facts rail | `FactsRail` | The game page's facts as a labelled list beside About: released, studio, my copy, platforms, tags, community score and IGDB's time to beat (labelled as IGDB's). Chips stay plain text in wave A. The rows are built in `pages/Item.jsx` (copy, platforms, tags, time to beat, played); `lib/recordFacts.js` words only the release row, by the period's end (`releaseEnd` in `lib/releaseWords.js`). |
| Account menu | `AccountMenu` | The admin's one place for who is signed in, View site and Sign out (#503). The `jh` mark at the head of the rail is its button (labelled Account) on a desktop; on a phone it is a 44px rounded-square quiet button, the mark and a caret, at the left of the segment row, with the panel below. A real `button` with `aria-expanded`, `aria-controls` and the name "Account, <email>"; the panel is a plain list, never `role="menu"`. Escape, a press outside and tabbing out close it; Sign out has no confirm, reads "Signing out…" and ignores a second press, and a failure is a `role="alert"` line in the open panel. No page adds its own sign-out or View site link, and the sidebar and phone foot are gone. Words in `adminCopy.shell`. The shell's layout (frame, rail, page list, tab bar, segments, badges, panel, gate) is utilities in `components/adminShellClasses.js` (#536); the old `index.css` is deleted, and no stylesheet has an `.admin-rail`, `.admin-tabs` or `.acct-*` rule. |
| Dialog | `Sheet` | The one modal (CLAUDE.md), and the only `role="dialog"`: the card action sheet on touch renders through it. A non-modal panel, such as the inline add drawer, is a labelled `aside`, not a dialog. |
| Destructive confirm | `ConfirmDelete` (`ShelfConfirm` for rows) | Asks in place, never in a browser dialog, and names the row and what goes with it, with the real counts (`lib/deleteDetail.js`, words in `content/shelfDelete.js`). A delete that cannot read the counts does not go ahead. |
| Price on a sale | `MarkSoldForm` | What Mark sold opens **in place** of the row's buttons (Closet Review) or the garment page's line: "Sold for (optional)", `$`, an empty number field with no placeholder, an outline Mark sold and a ghost Cancel. Enter confirms, Escape or Cancel closes and returns focus to Mark sold, a refused amount or a failed save is said under the field and keeps what was typed. Escape and Cancel wait while anything is writing. One row is open at a time. |
| Price after a sale | `SaleCard` | A gone piece with a current sale has a "Sale" card where "Listed for sale" was: Sold on, Price paid (the garment's own, else the store's marked "(store price)", else "Not set") and a "Sold for" field that holds the saved price. No edit step. Save price (outline) and Cancel (ghost) appear only while the field differs; the page's form keeps the one primary. Emptying a saved price turns Save price into Clear price and says what will be cleared before it is. Enter saves; Escape or Cancel puts the saved price back; focus stays in the field. Refusals and failures are Mark sold's words and keep what was typed. No current sale, no card. The field is `PriceField`, shared with `MarkSoldForm`. |
| Undo toast | `UndoToast` | A closet write that can be undone: the words in a `role="status"`, Undo and Dismiss outside it. At the top of the page, except after a sale: on Review just above Listed for sale, on the garment page where the "Listed for sale" line was, above the Sale card. A price saved on that card closes it. One at a time. |

The phone tap target and the focus ring are three `@utility` primitives in `styles/utilities.css` (#994), not strings to repeat: `tap-phone` (44px high at 700px and below), `tap-tablet` (the same up to 900px, for the admin shell and the intake flow) and `focus-ring` (2px solid `--accent`, 2px off). They are plain classes, not `:where()`, because each stands in for a utility and must tie with a sibling `min-h-*`; both breakpoints are inclusive, where Tailwind's `max-[700px]:` is strictly below. A ring at another offset or colour keeps its own utilities, and `components/ui/` strings keep the long form because `cn` does not know these names.

## Shelf lists

(#532, slice a.) The public Games and Comics lists draw each title as a
numbered `RecordCard` (`PosterCard` with a `number`). The number ("No. 007")
is a position label: the title's place on the whole shelf, oldest first
(`lib/catalogue.js`), stable across filtering, sorting and search, but it
shifts when a title is deleted or made private, so it is never an id. The
status is a `StatusMark` with its word on the strip beside the number; the
strip's word is hidden from assistive tech and the card's link carries the
status as a visually hidden word after the title, so it is read once. The
card's one link covers it, with an inset keyboard ring (`CARD_LINK`); the
title is underlined in the accent, unclipped.

**Deviation from the mockup (3b1):** the mockup keeps only the number on the
strip and puts status and year at the foot. Here the status sits on the strip
with the number and the card keeps its cover, year and rating; at 320px the
grid is one column because a strip's number and word do not fit two across.

**Pressed state.** A filter row that picks one value is underline tabs
(`FilterChips labelled`: a 3px accent bar and weight). Anything that toggles
or sits beside the rows (a `FilterChips` toggle, Comfortable, Dim finished,
Cards and Spines) is a chip button whose pressed state is the ink as a fill
with the page colour on it and weight (`PRESSED_FILL`, measured in
`contrast.test.js`), never a thin rule or colour alone. Search is `Input`, and
the Overview figures on the public Games and Comics pages are boxed
(`STAT_CARD`).

**Spines** is an alternative layout, never the default, kept only in the URL
(`?view=spines`, set with `replace: true`, so toggling adds no history
entry): upright labels on a rail (`SpineCard`), each a link named by its
title with the status as a visually hidden word, a key to the mark over them
(`SpineKey`), and a title that wraps rather than clips (a spine stays under
about 24rem tall; the rail is three columns on a small phone, then 4, 6 and
12).

**Admin twins (#532, slice b).** `/admin/shelf/games` and `/admin/shelf/comics`
draw the same numbered record cards (`PosterCard` with a `number`, in a
`PosterGrid layout="records"`) with the owner's controls as a sibling of the
card's link, in a box above its cover-wide `::after` so they take clicks
(`PosterCard`'s `actions` prop). A private row carries its Private tag. The
admin number counts every row, private included, so a title can be a
different number here than on the public list: it is a position label, never
an id. The page header's actions, the nudge, the bulk bar and the card panel
are the Button look (`components/adminShelfClasses.js`): outline buttons,
toggles with the filled pressed state (`TOGGLE`), `SELECT` and `CHECKBOX`
with the same ring, and the armed Delete/Redo buttons through
`ConfirmDelete`'s `armedClassName`. Each carries `max-[700px]:min-h-11`,
since the Button look has no phone target of its own. Finished and abandoned
titles fade only their cover on the admin lists (`.collection-list`), so the
replay and heart marks keep their contrast. The List view's table keeps the
shared `.item-table` look (Sources has its own table now) until a later slice.

**Admin data and edit pages (#535).** Sources, the Store list, the item and
comic edit pages and a book's page, with the components only they use
(`BooksPanel`, `CollectsEditor`, `MetronFind`, `EditionLinkPicker`,
`PlayJournal`, `TagPicker` and the editable playthrough controls), are the
Button, Card and Input looks through `components/adminDataClasses.js`: a form
is `FORM_GRID` (one column on a phone, label and field from 560px) with
`LABEL`, `FIELD`, `CHECKBOX` and `FORM_ACTIONS`; a titled panel is `Panel` (the
Home slice's, one admin panel look); a wide table sits in `TABLE_WRAP`, which scrolls
inside itself and keeps room for a ring at its edge. A text button in a
sentence (Undo, Cancel) is `LINK_BTN`. Each button, select and text field
carries its own 44px phone target; a checkbox is 24px and its label, a
separate element, is the 44px one, and the pressed Owned and Read marks are the chip look (outline,
weight and bar, never colour alone). `adminDataStyle.test.js` pins the
`btn`, `chip`, `panel` and `link-button` classes off these files.

**What the shared pieces reach.** `STAT_CARD` is used by the public Games and
Comics pages only; `/shelf/next` does not draw it. `ResultBar`'s count line,
`FilterChips labelled` and the `ShelfToolbar` chip buttons are shared by the
public and admin lists.

## Games: Owned and Want list

(#767, D9.) The Games page has two tabs (`Tabs`, "Owned" and "Want list", each
with its count), written to the URL as `show=want` with replace, like the other
keys. The Owned tab's count is the owned count (`stats.owned`). The grid, its
"N games", the chips and the sort cover the games I own plus the games I played
and no longer own (`owned_format = none`, status not backlog): those cards say
"No longer own" in words under the title, and the cover key gains the same
entry. They count in Finished, not in Owned. Finished reads "58 of the 109 I
own" (`finished_owned` over `owned`) and adds "N I no longer own" when the two
counts differ. The Want list is `WantList`: What's next's Out now, Preorders,
Later and Not on cartridge yet, then shelf games marked wanted and unplayed
(status backlog), each a loose poster with cover, title, platform and either
"Coming <date>" or, for a game already out, its date in the meta line. A row
with an `item_id` links to its game page, the rest to IGDB. Release dates are
compared by the period's end, so a Q4 2026 release is Coming through Dec 31. It
has no catalogue number and no status mark, and its figures row shows the want
counts. The 3D bookcase holds owned games only (`useGamesShelf({ ownedOnly })`)
and never carries `show`.

## Year in review: one tab per type

(#1304.) A year with both games and comics puts each under its own tab
(`Tabs`, Games first, each with its count), and another year opens on Games
again. A year with one type has no tab row: its content sits on the page. The
page waits for both reads before it draws, so a tab row never pushes content
down. Comics month bars (`YearComics`) are hatched in `--chart` with an outline
and a Key line, so they differ from games' solid bars without relying on colour.
They are not links, since comics have no month page, but each is focusable and
names its value (`role="img"` with an `aria-label`).

## Library Card: one band per type

(#1305.) The year's share card (`renderYearCard` in `lib/libraryCard.js`) draws
one band for each type with something in the year, games first: a label with the
type's counts and a row of covers. A type with nothing gets no band, and a card
with one type keeps the single layout. A year with nothing keeps the games band.
Save card is offered only once both reads have loaded, so a card never leaves a
type out.

## Game page: browsing, Activity and chip links

(#768, wave B.) A card on the Games list links to its game with a `from`
parameter: the list's own query string (search, filters, sort), left off when
the list is in its default state (`lib/shelfFrom.js`). The game page reads it
to walk the same list and say where it came from.

- **`GameNeighbours`** is the previous / next row on a game detail page. It
  walks the `from` list ("4 of 16", Previous, Next) and keeps `from` on both
  links; at either end the missing link is left out. It is a `nav` of outline
  buttons (44px on a phone) and holds its height while the shelf loads. It is
  not `NeighbourStrip`, which stays the comic sub-detail strip of issue tiles.
  Under it, "In: Shooter, by rating" in mono names the list, and the Games
  crumb returns to that filtered list.
- **`ActivityPanel`** counts **days only, never hours or minutes**: I do not
  time play. It shows last played, days played and start to finish, over a
  strip of one square a day (a week or a month once the span is long, so the
  strip never outgrows its row) with played squares filled in `--chart`, the
  first and last dates under it and a caption naming the scale. The strip is
  decoration (`aria-hidden`); a visually hidden sentence ("Played on 9 days
  between ...") carries it. A game with no `play_days` draws no strip.
- **Chip links in `FactsRail`.** A chip given a path is a link to the Games
  page narrowed to it (`/shelf/games?tag=group/tag` or `?platform=`), drawn as
  the chip's text underlined in the accent with a 44px phone target. Only a
  chip the Games page itself offers links (`linkableChips`): a tag the page
  draws as a filter (one matching over half the shelf is left out there, so
  it stays plain here) and the game's own platform when the shelf has two or
  more of it (the other platforms it is on are muted text). Every
  other chip, and the muted ones, stay plain text, so a link never lands on a
  filter that does not exist.
- **Time to beat** is a sort on the Games list (`sort=ttb`, shortest first),
  from IGDB's estimate; games without one sort last. Search covers a game's
  tags and its year as well as its title.

## Lists, the take and "Finished, by"

(#769, wave C.) Lists are ordered, public groups of games with a note on each.

- **Index (`/shelf/lists`).** Each list is a card (`ShelfListCard`): title link
  (underlined in the accent), description, "N games" and up to five covers side
  by side, never wider than the card; on a phone the strip leads. No public list
  reads "No lists yet." Classes are in `components/shelfListClasses.js`.
- **List page (`/shelf/lists/<slug>/`).** One card of ranked rows. The rank is a
  plain mono numeral (`1..N`, no "No." prefix: it is a place in this list, not a
  shelf number), then cover, title and year, then the entry's note. An entry
  with no note shows the game's take as a quote; with neither, nothing. Every
  game link carries `from=list:<slug>`, so the game page walks the list's own
  order (never re-sorted; a walked list is cached for the tab session, so it
  stays stale until reload after an admin edit), "In: <list title>" names it and the Games crumb
  becomes the list's title, linking back to the list. If the list cannot be
  read the game page falls back to the plain page. A list's entries read live
  from the API; the index and a list's title and description paint from the
  snapshot.
- **The Lists tab** sits in the My Shelf band after Comics. Its presence rule is
  the Games and Comics one: decided at build time from the lists snapshot
  (`public/snapshot/lists.json`, optional like the others). A written, empty
  snapshot hides the tab and the route's link (`hasLists`); dev, tests and a
  failed fetch keep it.
- **Admin twin (`/admin/lists`, `/admin/lists/:id`).** Create and edit a list
  (title, description, public), add games from a search over the admin items, a
  note per entry (200 characters), and reorder with Up and Down buttons (named
  for the game, keyboard reachable; no drag). Deleting a list
  confirms inline with `ConfirmDelete`, never `window.confirm`.
- **The take.** A short line of mine about a game, 200 characters at most
  (`items.take`; the admin item page has a Take field with a live count). On the
  game page it is a quote (`item-take`, serif italic, accent rule) beside the
  rating in the record header. It is never drawn on a grid card; on a list page
  it is the fallback for a missing note.
- **On these lists.** A panel after Activity on the game page ("4 of 5", the
  list's title as a link, and this game's note under the row, muted plain text
  from `entry_note`). A game on no public list draws
  no panel.
- **Finished, by.** One card on the Games Overview (`FinishedBy`) with tabs
  Platform, Play style, Decade and Studio. Each row reads "24 of 31" (finished of
  the grid's games in the group) over a bar (the track is the group's size
  against the largest, the fill the finished share), biggest groups first, at
  most eight. A row links to the Games list filtered the same way only when the
  list offers that filter; otherwise its name is plain text. On a phone the card
  sits behind the Overview's "Status, ratings and finishes" disclosure.
- **Decade and studio filters.** `decade=1990s` and `studio=<creator>` are Games
  list filters written to the URL, shown as rows in the Filters panel and carried
  by `from` and "In:" ("1990s", "by Supergiant Games").

## Shelf details

(#533.) The item page, the comic title page, an issue, a book and the Year and
Month in review take their look from utility strings in
`components/detailClasses.js`, not from a stylesheet. The detail head is
the cover beside a `PageHeader` (kicker, title, one muted line), under the
`Breadcrumb`; a long word in the title breaks inside its box rather than push
the page sideways (`PAGE_WRAP` on each page's root). A game's and a comic
title's status line is a `StatusMark` with its word (green for playing, ink for
finished); an issue's and a book's state stays a `StatePill`. Sections are
panels (`DETAIL_PANEL`: Card's shell, 6px radius, 1px outline, no shadow, body text
at 16px) with a serif 18px heading over a hairline, never upper-case: the
wall, books and single-book panels take the same heading (`DETAIL_PANEL_HEAD`), so
the comic title page reads as one set of panels (the admin comic page shares
those three components and so takes it too). What's next is three `RecordCard`s with no number (a catalogue
number is for collections), and tags and platforms are badge-look chips that
may wrap. A control that was a `.btn.sm` is a `buttonVariants` button
and keeps its 44px phone target (`PHONE_TARGET`). A pressed toggle is built
with `cn`, which merges, since `cx` would leave two `aria-pressed` fills in the
sheet (`classCollisions.test.js` fails any such join). Whole-link rings on the
neighbour strip are drawn inside the tile (`NEIGHBOUR_RING`), because the strip
scrolls and would clip an outward outline.

`Breadcrumb` is restyled in utilities, and it is shared: the admin comic and
book pages draw it too, so they have the same
trail (13px, the current crumb in ink and medium weight, the trail wraps and
breaks a long word, the owner's Edit link sits to the right and drops under
the trail when it does not fit). `Breadcrumb` and `PageHeader` are eager files.

Written in the shared `@utility` classes of `styles/utilities.css` (#536 G3), shared with the admin twins: `CoverWall`, `BookWall`,
`SingleBookCard` (their panel box, `.item-card`, now 6px like `DETAIL_PANEL`),
`StatTile`, `PlaythroughTable`, `StatePill`, `MonthIndex`, `.edition-neighbour`
(the admin book page) and the chips' CSS (`PlayNext`).

## Prose pages

A prose page (Home, About, Projects, Now, Colophon, Not found) keeps its own `h1` in its article: the title, then an
optional lede, then reading-width text. It does not use `PageHeader`, which
is for pages with a trail, a kicker or a list under them. Only a prose page
may hand-write an `h1`, and the list is in `designConsistency.test.js`.

Parts of a prose page (#531). A collection on one (Projects) is one
numbered `RecordCard` per entry, with the type or date on the strip. A card
holding several links (a project) links only its title. Facts and the
contents list are record cards with no number. Tags, tech, toolbox and
certification chips are `TagList`, on the badge's look from
`ui/badge-variants.js`, which an eager page takes instead of `Badge` (Base UI and `cn` stay out of the entry
chunk). A section's `h2` is the serif with a 1px rule (`PROSE_SECTION_HEAD`).
A subsection under it (Now's Playing or Read next) is an `h3` in the smaller
serif with no rule (`PROSE_SUB_HEAD`); directly under the `h2` it has no top
margin.

A drawn diagram on a prose page is a `<figure>` like `ArchitectureFigure`
(Colophon): an inline SVG drawn with tokens, `role="img"` with an
`aria-label`, and a `<figcaption>` that carries the same facts as a list,
since the SVG's children are presentational. Its text and lines are measured
on contrast (4.5:1 and 3:1) and the ratios recorded beside its CSS. A project
card's hero is a pair of WebP files, dark and light, from
`scripts/project-heroes.mjs`.

## A mark that is not match confidence

Intake's `ConfidenceBadge` (Exact, Probable, Check, On shelf) says how far a
*title match* is trusted, and only `matching.py`'s string distance decides
it. Any other mark on an intake row is a different thing and does not reuse
that badge, its words or its pill. The first is a comic book's issue number
(comics item, 5a): a line of words under the number field, Read from the
cover (in the run, not in this series' run), Typed, or Couldn't read the
number. Rules for a mark like it:

- The words carry it, colour only repeats them (`--ok`, `--text-3`,
  `--badge`), and it is plain text under its field, not a pill.
- A check decides it, from data the server holds (the series' run); the
  model's own opinion never does. The model only says whether it saw a
  number at all.
- A number typed by hand reads Typed and stands, whatever the check says.
- It never holds back a write by itself: the thing that holds Next is a
  missing value, named in the words beside the button.

## A cover that is a control

(Comics 5c, 13 Nov 2026.) On the series page and the admin comic page the
signed-in owner's cover is a button, and the issue link is its sibling (the
number under it), never nested inside it. Rules:

- The button's name says where the book is and what a tap does: "Saga #5,
  Missing. Mark owned". A tap moves a book one step (missing, owned, read,
  missing); the visitor's cover stays a link.
- A hover label is a convenience: the same words are in the name, and focus
  draws what hover draws.
- Signed in, the wall is open (no fold), because the owner is working on it.
  A long missing stretch folds for a visitor.

## Text to copy somewhere else

The closet's Draft listing (`ListingDraftSheet`, #1341) is the pattern for text
made here and pasted into another site. It is a `Sheet` (52rem at most on a
desktop, full height on a phone) whose head and copy tray stay put while the
middle scrolls. The text is shown as the reader of the other site will see it;
Edit swaps one part for a textarea in place, and nothing is stored. The tray
has one Copy button per part, and the first one not yet copied is the only
primary. A copied part keeps a tick (also in the button's name) while its text
is what was copied, a `role="status"` line says what was copied and what is next, and focus
moves to that next button. A refused clipboard says so in the same line and
selects the text. What is missing is listed under "Check before you post",
never filled with a stand-in word.

## An instantly saved change

A change that writes at once (a cover tap, an issue page's Owned and Read)
says so in a status line under the thing changed (`role="status"`, the same
line each time, not a toast), with Undo beside it, which posts the previous
state back. A refusal replaces the line with the server's own words and
leaves the control as it was. Nothing asks first: Undo is the safety.

Today's four answers on a piece (#552) are this pattern, with two differences:
Undo deletes the saved row and plans the day again (it does not post a previous
state back), and a refused save goes to the page's alert line, not into the
status line. The card keeps one always-mounted `role="status"` region that
mirrors the text; the row's own line is the sight of it, and Undo is described
by it.

The Week page's variant (#563) restores the day that was acted on: Undo puts the
occasion, pin or piece back (a pin it undid is set again, and says so if it could not
be). A day the follow-on check moved is not moved back: it stays as re-planned, the line
names it ("Saturday moved too, so it does not repeat Wednesday"), and the day carries its
own note. Redo and Plan my week have no Undo; a Redo the week asks first, in place, with
"Keep this plan" as its way out.

## Charts and tools

(#534, 20 Nov 2026.) The site's charts are hand-built bars, not the shadcn
Chart: Chart is recharts, a new runtime dependency and a bundle cost for four
bar rows, with no behaviour the bars lack. The rules below keep them measured.

- **A bar is a track and a fill.** The track (`.bar-list-track`, `.tour-bar`,
  `.pick-term-bar`) is `--sunken` with a 1px `--line-card` outline, which is a
  3:1 mark on the card; the fill is `--chart` (3:1 or better on the track in
  both themes), or `--accent` for a score meter. The day chart's bars are
  `--chart` on the card. `contrast.test.js` holds every pair. The list and day
  bars' classes are `components/overviewClasses.js` (`BAR_TRACK`, `BAR_FILL`,
  `DAY_BAR`), which the test reads.
- **A chart's words are text tokens**: labels and numbers in `--text` or
  `--text-2`, never `--chart` as text, and never faded with `opacity`. A bar is
  `aria-hidden` and the number beside it carries the value; a chart with no
  numbers on it says its peak in words (`DayBars`).
- **A chart sits in a `Card`**; ranked lists share one card each, with
  `--line-card` rules between rows. A changelog day is a `Card` too, its date
  the mono label.
- **The Daily game's cells** keep their three states: match is
  `--accent-ink` on `--status-active` (text, 4.5:1), close is a `--warn` ring on
  the card (a 3:1 mark), no is the plain cell in `--text-2`; the hidden state
  word in each cell carries the same for a screen reader. `contrast.test.js`
  measures all three in both themes.
- **A choice is a chip**: a toggle is `Button variant="chip"` with
  `aria-pressed`; a radio drawn as a chip keeps its native input, visually
  hidden, and its label carries the chip look, the checked bar (`data-checked`)
  and the focus ring (`has-focus-visible`). A chip row has a visible label.
- **A Card sets 14px** (`text-sm` in its shell). Where the content is body
  text, the Card says `text-[1rem]` so it stays 16px (Stats' changelog days,
  Daily's card). A Card that holds a combobox is `overflow-visible`, so the
  list is not clipped.
- **A what-if** (#564, Closet Week) is a Tool card of inputs over a result card that
  ends in a mono "Not stored" line. One `role="status"` line announces each new result;
  focus is never moved by a result arriving, and a refusal shows as one `role="alert"`
  under the fields, with the last result kept and marked.
- **A narrow table header** too wide for its column gets a short, visible
  form with the full word visually hidden for a screen reader (Daily's
  "Plat." below 24rem).
- **A collapsed panel** (Today's Never rules and funnel) is an `h2` holding a
  `button` with `aria-expanded` and `aria-controls`, 44px tall, with a
  `aria-hidden` `▸`/`▾`, the title, and a mono `--text-2` summary at the end
  (under the title below 400px). It is shut on arrival. A table cell with no
  value is an `aria-hidden` "–" with a visually hidden "does not apply". A
  table that scrolls sideways sits in a `role="region"` with a label and
  `tabindex="0"`, so a keyboard can reach it.
- **A grouped verdict panel** (the fit check's "Should I buy this?", #844) is the
  collapsed panel's variant for a few short answers read together: several
  disclosures in one bordered group (`role="group"` named by the question above
  it), each row an `h4` holding the same `button` (`aria-expanded`,
  `aria-controls`, caret, title, mono summary) and shut on arrival. A 3px bar at
  the start of a row is `--ok` for a plus and `--warn` for a warning, and the
  title repeats the meaning in words, so colour never carries it alone. A row
  with nothing to open is a static line with no button and no caret. The group
  has no `overflow-hidden`, so the focus ring is never clipped.
- **Film log** (#1062, admin, `/admin/watching/log`) is a Tool page in the 45rem column: `AdminPageHeader`, then
  two `Panel` steps. "Find the film" holds the `Input` and its results (a `role="list"` of full-row buttons with
  a poster or its first letter, the year, and "logged Dec 12" for a film already in the log); picking a film
  collapses it to a one-line summary with Change and opens "Log it" (a chip radio group "How it went", then only
  the fields the mode takes: Watched has Date and Where, Stopped has Minutes in and Where with no date, Seen before has
  the rating alone). One primary Save, off with its reason beside it. A save leaves one `role="status"` line with Undo
  (none for Seen before, which makes no row), the new diary row tinted `--accent-soft`. **TMDB not set** is the API's
  reason as plain muted words under a disabled field, never `role="alert"`; a failed search is `LoadState`.
  A row's delete is `ConfirmDelete` into the row, never a browser dialog; a watch a disc run counts has no delete.
  "Log it" also has a chip radio group "Who can see it" (Public by default, Private sends `is_public: false`), and
  each recent row says Public or Private in words beside a ghost "Make private" / "Make public" button that changes
  the film, so every row of it follows; the change is announced in the page's `role="status"` line.
  `TmdbCredit` ends the page. Classes are `components/watchLogClasses.js`, tokens only.
- **Disc shelf views** (#1073, admin, `/admin/watching/discs`) is a List page in the 45rem column: `AdminPageHeader` with a
  "N movie discs" tally, then the design system's `Tabs` (Unwatched, Worth upgrading, Also on a service, a mono count in each
  tab; three equal columns with the count under the label on a phone) over one `Card` list. A row is a poster, the title
  (the link to the disc's admin page, 44px on a phone), the year and a format `Badge`; the service view ends the row with
  read-only service pills. One line over the list says what the view holds (the upgrade note is said there once). Empty
  views, the pool-empty state (service tab only, pointing to Jobs) and a failed read use `EmptyState` and `LoadState`. The
  service tab ends with a "N discs are skipped: no TMDB link" disclosure. The page ends with the TMDB credit, then "Streaming
  availability from JustWatch". Admin only: a service is never shown on a public page.
- **Rate a few** (#1072, admin, `/admin/watching/rate`) is a Tool page in the 45rem column: `AdminPageHeader` (tally "N rated" for this
  visit), labelled `FilterChips` (All, Films, Shows, My discs), an always-mounted `role="status"` line ("Rated Heat 7." with Undo), then
  one `Card` list. Each row has a poster, title, year, type badge and where it is held, and the 1-10 scale: a labelled group of ten
  buttons with roving focus (arrows move, Enter or Space rates, 1-9 and 0 for ten, S skips). An instant-save scale uses buttons, not
  radios, because a pick saves at once. Classes are `components/watchRateClasses.js`, tokens only.
- **Queue** (#1070, admin, `/admin/watching/queue`) is a Tool page: `AdminPageHeader`, a three-segment slot meter read
  out in words ("2 of 3 slots used"), then one row per pick with a poster (or its first letter), the reason and its
  actions (watched with date, rating and note; stopped; swap; put off). The empty state is `EmptyState`; a failed read
  is `LoadState`. `TmdbCredit` and `JustWatchCredit` end the page. Classes are `components/watchLogClasses.js`,
  tokens only. Its public twin is This week (`/shelf/queue`, #1071), which shows only title, year, poster, Film or Show
  and a state pill.

## Experience timeline

About's Experience is the page's one rail (`.timeline`). A dot on the rail is a role and a ring is an employer holding several roles.

- An employer with several roles is one `h3` at `--fs-18` with its ring, its dates and a blurb, then the roles as an `ol` of steps. Each role is an `h4` at `--fs-16`, a dates kicker and its bullets. Heading order is h2, h3, h4.
- An employer with one role keeps the `h3` (company and role), the dates kicker and its bullets, with a dot.
- Exactly one dot is the accent, on the present role. A ring is never the accent.
- Bullets are a real `ul` (discs kept, no `role`) at `--fs-14`. Guidance, not a test: at most six bullets per role and three per one-role employer.
- Roles sit on the same rail, with no second indent.
- Print may break between roles, but a role keeps its heading with its bullets, and About's aside stacks above the body.
- Home's shorter list is `homeExperience` and shows neither roles nor bullets.

## Chips inside a section

A detail page's section may carry its own labelled chip row (the wall's
Show: All, Missing), written the page-level way: a visible label naming
what it filters, `aria-pressed` on the chips, counts in each. It filters the
section only and is not saved.

## Tags

A tag is a curated word from its type's vocabulary (`backend/tags.py`,
`content/tags.js`), never a raw source genre. Tags are drawn in labelled
groups (Play style, Setting and Tone for a game; Genre, Based on and Form for
a comic) and are never mixed with platforms, which are their own labelled
row ("Platforms") on the item page. A list filters by tags with labelled chip
rows (`FilterChips labelled`, counted from the unfiltered list). A chip that
would match more than half of the Games shelf is left out, because it narrows
nothing, and a test holds the page to it. The owner edits tags with the
`TagPicker` on the edit page, and saving them keeps them.

## The source line

Text that comes from Comic Vine says so once, in the smallest type, at the
page end ("Cover and description from Comic Vine."). A description does not add
a second line over it. A book page shows the credit whenever it shows any Comic
Vine data (its cover, the series cover it falls back to, or a description); a
manual book with none carries no credit. An empty description shows nothing on a
series page; an issue or book page says plainly that Comic Vine has none.

The TMDB credit is the same rule, drawn by one component: `TmdbCredit`
(`components/TmdbCredit.jsx`) holds the required sentence ("This product uses the TMDB API but is not endorsed or
certified by TMDB", the whole line a link to themoviedb.org), once, at the end of any page that shows TMDB data. No
page writes the sentence itself; a test pins it.

## Kitchen

> Hidden since #1262: the flag `kitchen.enabled` in `frontend/src/content/kitchen.js` is `false`, so `/kitchen*` renders Not found. The re-enable steps are in that file.

(#1056, 14 Dec 2026.) The recipe box at `/kitchen` (public since #1057, reached from More and the footer). Both pages sit in the 45rem
reading column: a recipe is read and cooked from, not browsed in a grid.

- **The index** is a List page without an area band (`SpineHeader` is the shelf's alone): `PageHeader` with no
  trail, one labelled **Tag** row (`FilterChips labelled`, counts from all recipes, the tag in `?tag=`), a
  `role="status"` count line, then one `RecordCard` per recipe in a `role="list"`. A recipe card has **no
  catalogue number** (the box is alphabetical, so a number would move): its strip carries the times ("Prep 10
  min · Cook 30 min"), its body the serif title as the card's one link (`recipePath`, the slash form), the
  summary and a `TagList`.
- **The recipe page** is a Detail page at reading width: the trail Kitchen / title, the `h1` and the summary,
  a balanced `StatTiles` row (Prep, Cook, Makes), then one `Card` of labelled chip rows (`CTL_ROW_WIDE`):
  Scale (0.5×, 1×, 2×), Units (Imperial, Metric) and the Cook mode toggle. **A chip row that must always hold
  one choice** ignores a press on its pressed chip; it is a `role="group"` named by its visible label. The
  toggle takes `PRESSED_FILL`. An always-mounted `role="status"` line under the card carries the wake-lock note.
- **Ingredients** are a ledger (amount and unit in a mono column, `--line-card` hairlines), `h3` per group.
  **Steps** are an `ol` whose items each carry a mono "Step N" label and the timer mark; in Cook mode each step
  is a `label` around a native checkbox, a 44px row at every width, the text at `--fs-18`, a ticked step in
  `--text-2` with a line-through (never opacity). Start over stays mounted, disabled at none ticked.
- **Print**: an element a page leaves out of print carries `data-print="hide"` (`print.css`, `!important`,
  since the sheet sits below the utilities). The kitchen pages also hide their breadcrumb and checkboxes in
  print and print ticked steps in ink.

## The closet sandbox

(#1299.) `/shelf/closet`, a Tool page: controls in a sidebar, the answer and the wardrobe beside them,
one `role="status"` line per change.

- **Temperature stepper:** a labelled group of minus, value and plus, never a slider. The buttons are
  44px and named with the step ("Morning 5 degrees colder"). At the end of the range the button is
  disabled (dashed border) and focus moves to the other one. A step that would put the afternoon below
  the morning moves the other value and says so.
- **Docked controls** (900px and under): once their place scrolls off the top, the controls fix to the
  bottom edge as one summary line with "Change the day" / "Done" (Escape closes). Their place is held
  open and the page takes the dock's height as bottom padding and scroll padding. It docks closed, with focus
  moved to its button, unless a keyboard user's focus ring is on one of the controls.
- **Piece state marks:** a word first, the border style second, colour last. Picked (filled, check),
  ranked (solid outline, "2nd of 3"), ruled out (dashed, cross, the drawing struck through), not needed
  (dotted, one quiet line), rule loosened (badge colour).
- **Drawings** sit on the light cut-out ground in both themes, so dark and white pieces both read.

## Widths

Two widths on shelf pages, set by `RootLayout`, never by a page's own CSS:

- **Full**: 75rem, 1200px, the masthead's own measure (`page-wide`, `WIDE_ROUTES`). Every shelf route.
- **Reading**: 45rem. Long text inside a full-width page (descriptions,
  the About panel, notes) is capped at the reading measure; prose pages
  are reading width throughout.

Home, About and Projects take the same 75rem through `page-content`
(`CONTENT_ROUTES`) until a landing-page rule is written; no new page uses it.
The masthead and footer rows (`.wrap`) are 75rem on every route, so the
bars line up with a full page and a prose page keeps its 45rem column under
them. Gutters are 2rem, 1rem on a phone; a prose page keeps 1.5rem so its
line length is unchanged.

## Masthead

One masthead on every public route: Home, About, Projects, My Shelf, then
**More**, a disclosure button that
opens a panel of Now, Stats, Daily game, Kitchen and Colophon. The list lives in one place,
`lib/navMore.js` (`moreItems`), and feeds both the desktop panel and the
phone sheet's More group, so a new public page is added there. More is
underlined when the route is one of its pages, except Daily game, a My Shelf
tab: on `/daily` My Shelf keeps the underline and the Daily row is marked
current. Below 960px the bar hands over to Menu. The panel is a disclosure, not a dialog:
no focus trap, Escape returns focus to the button.

## Names

One name per thing, on the public site and in the admin. Routes and code
names keep theirs (`spine`, `collection`, `catalogue`); only words a
visitor or the owner reads follow this table. `docs/voice.md` holds the
rest of the naming rules.

| Thing | Public | Admin | Notes |
|---|---|---|---|
| The area | My Shelf (masthead, page titles) | Shelf (area rail) | The one sanctioned difference: admin areas are plain names of what is inside (Closet, Site & jobs): Site & jobs is Analytics and Jobs. |
| All types together | Shelf, at `/shelf`, when built | Shelf | Decided 12 Nov; not built yet. |
| Games list | Games, `/shelf/games` | Games, `/admin/shelf/games` | Built 13 Nov. Replaced the Collection tab. |
| Want list | Want list, a tab on the Games page (`/shelf/games?show=want`, beside Owned) | not in admin | Built 6 Dec. Fed by What's next (`/api/public/next`) plus shelf games marked wanted. Its cards carry no number and no status mark. An old `?want=1` lands here. |
| Comics list | Comics, `/shelf/comics` | Comics, `/admin/shelf/comics` | Built 13 Nov. |
| A comic series | the series title | the series title | |
| A comic book | the series title and `#n` | the same | "issue" in sentences, never "book" in a heading. |
| A collected edition | Trade, Omnibus, … (its kind) | the same | |
| Film diary | Watched, `/shelf/watched` (a tab after Lists) | not in admin (the log is `/admin/watching/log`) | Built 14 Dec (#1063). The diary of finished films: title, year, date, rating. It is a page about the log, not the Film & TV type: "Film & TV" stays reserved below. |
| This week | This week, `/shelf/queue` (a tab after Watched) | the Queue, `/admin/watching/queue` | Built 17 Dec (#1071). This week's queue: poster, title, year, Film or Show, and a state pill (Up next, Watched this week, Paused). No service, reason, score or slot count. Credits TMDB and JustWatch while entries show. |
| Future types | Film & TV, Board games | the same | A type gets a tab, a chip or an admin page only once it has rows. |

In code, a class module is `components/<area>Classes.js` (camelCase, one per
area; `frontend/CLAUDE.md` has the rules), and the paper palette in
`styles/print.css` is generated from `tokens.css`.

## The twin rule

Each public type page has an admin twin with the same name, and the twin's
path is the public path under `/admin` (`/shelf/games` ↔
`/admin/shelf/games`). The admin twin is the same page with controls, not
a different design: same page type, same parts, same order.

**The admin twin's chrome** (13 Nov 2026): the area rail and page list in
place of the public masthead and area band, then `AdminPageHeader` in place
of `PageHeader` (the title, the count public, and the page's actions: a link
to the public twin, Add, Publish all and Hide all, Refresh), then the same
parts in the same order. The card is the same card; the owner's controls are
a sibling of its link, revealed on hover or focus (a "…" sheet on a phone),
except what is a state rather than a control: **Private** always shows.
Bulk publish and hide act on the rows of their own page, by id.
The page's actions sit in groups that wrap inside themselves (#495): the
primary links (`HEAD_GROUP`), **Bulk actions** (`HEAD_BULK`, a labelled
`role="group"`: Publish all, Hide all, Refresh; a row of its own on a phone)
and the view toggle. The add bar (`AddBar`) is a wrapping row, its field a row
of its own on a phone, and every button in it shows a word and a glyph of its own (Photos ▤, From a
file ↥, From links ↗, Scan ▥), none repeated in the placeholder: a placeholder
cannot wrap, so it is written to fit 320px.

Admin paths that predate the rule (`/admin/collection/:id`, the item edit
pages) move when their page is next touched, and the old path redirects
client-side, as `/spine` does: `/admin/collection`, the old list, redirects
to `/admin/shelf/games`, and a comic opened at `/admin/collection/:id` goes
to `/admin/shelf/comics/:id` (item 5c; a game keeps its path).

**Add and recommend pages** (#535, slice c): `/admin/collection/add`,
`/admin/closet/add` and the sitting pages, Discover, Radar and the Pull list
draw their controls and boxes from the Button, Card and Input looks through
`components/addClasses.js` (on `closetClasses.js`): `ibtn` for the intake
rows (44px up to 900px, the shell's phone layout), `bigBtn` and `BIG_PRESSED`
for the Pull list (read in a store, 44px at every width), `TILE` for the
Add page's kind tiles (a disabled tile keeps its ink and is drawn with a
dashed border, so it is never told apart by fading alone), `BOX` for cards
(the unfinished list, a suggestion, Rate a few, the resume line) and
`INTAKE_FIELD` for the add bar, drawer and Details fields. The armed
Discard is the destructive button. Discover's platform chips are the filter
chip, pressed by weight, border and the accent bar. The `btn` class
is an `@utility` in `styles/utilities.css` (#536); `.chip` has no rule left (slice E1:
`components/chipClasses.js`). The ten
half-star targets of Quick rate keep their drawn width (ten 44px targets do
not fit a phone); they are 44px tall on a phone. That is 9px wide on a card
(21.6px tall on a desktop), under WCAG 2.5.8's 24px with no spacing, and the
phone's action sheet draws them 24px wide: a known gap, kept (#598). A page
link on a phone is 44px tall with its label centred (the admin shell's
segments, What's next's jump links); a link with no ring of its own takes the
accent ring from `base.css`, and a hovered tile, card or map pin link is not
underlined.

**The admin twin of a detail page** (comics 5c): the area rail, a
breadcrumb (Shelf › Comics › the series), `AdminPageHeader` with the page's
actions (a link to the public page when there is one), then `Panel`s in the
public page's order: Series, Issues (the same wall, with taps), Books (each
book has its own admin page, below), the source match, Delete. It carries
every field the public page shows and the private ones besides.

**The admin twin of a Book page** (#334): breadcrumb Shelf › Comics › the
title › the book; the cover and `AdminPageHeader` (the name, with the Comic
Vine link under it); then `Panel`s in the public page's order: On the shelf
(Owned and Read), Facts, Collects, the neighbouring books (owned or not),
then the owner's tools Move to another title and Delete, and a View public
page link when the book is owned and its title public. The admin sees what
the public page shows plus the private rows: a collects entry linked to a
title that is not public carries a **Private** tag, and each entry shows
where it came from. Owned and Read save at once with a status line and Undo;
Delete is `ShelfConfirm` reading the book's own preview.

**The title page by kind** (#330): a comic title's page follows its `kind`
(derived by the backend, never stored): a **run** is the run card and the issue
wall, as ever; a **line of books** replaces them with a Books section, one
`CoverTile` per place in the line (an owned book links to its page with its
number and Owned or Read; a place nothing owned fills is a dashed, hollow
"not owned" tile, a word and never hover-only), then the unnumbered books; a
**single book** leads with that one book (cover, name, format, state, a link
to its page) and draws no wall and no run bar; **books and issues** shows
Books, then Issues (the run card and wall). The line's size is never stated
beyond the highest number owned. The admin twin shows the same kind word in
its header ("Run of issues", "Line of books", "Single book", "Books and
issues"), and keeps the Books panel.

**How a book joins a title** (#330): a collected book is on a series' title
only when `comics.shares_title` (backend) says so: its title, with volume and
format words dropped, equals the series' name, and when its contents are known
at least 60% of their issues (`SHARE_MIN_FRACTION = 0.6`) are that series';
empty contents leave the name match to decide. Otherwise the book is its own
title. A page never needs to repeat the rule: it draws what the API says.

**The public mirror**: a public detail page shows what its admin twin shows,
minus the edit controls and the private fields (notes, skips, prices,
following). A fact added to one is added to the other.

Signed-in controls sit in the same places for every type:

- **On a public detail or sub-detail page**, signed in: an Edit link at
  the end of the breadcrumb row, to the admin twin; and only the quick
  actions about the page's own subject (an issue's owned and read, a game's
  status move). Nothing private shows (skips, notes, prices).
- **On a public list page**: nothing. Owner controls live on the admin
  twin's cards.
- **Signed out**, no owner control, skip or private field appears anywhere;
  `test_public_outputs.py` pins the public bodies.

## The 3D shelf

`/shelf/3d` is a small bedroom in a WebGL canvas: a bookcase of game cases, a CRT
television on a stand, a lamp, an N64 on the rug, a brick-built scene on top of the
bookcase and the want box on the floor. It is on for everyone (#746). The old
cel-shaded scene and its camera presets remain in the code behind the flag until #720
deletes them.

- **Objects keep their real colours.** Cases, props and bricks have their own colours
  and materials, with real lighting and shadows. They do not read the site's tokens.
- **The room follows the theme, and the light follows the clock.** The theme sets the
  palette: dark is a cool window, a warm lamp, a lit television; light is a warm low
  sun, no lamp. A theme change rebuilds the walls and lighting at once, with no
  reload. The two moods are `THEMES` in `room/lighting.js`. The light (sun direction,
  colour and intensity, the window sky, the ambient) follows the visitor's local hour
  (Auto: morning 06:00-14:59, golden 15:00-17:59, dusk 18:00-20:59, night 21:00-05:59)
  or the Light control's choice (#856), and each preset has its own values per theme (#1257):
  light keeps the original afternoon look, dark is tuned on its own (a higher mix and
  lifted intensities, the window fill and TV glow eased), so dark morning is a
  warm-white daylit room and not a lavender one, and still darker than light's. The baked
  posters keep each theme's old look (dusk, sunny afternoon).
- **The Light control is a row under the live stage** (#856): a caption ("Light: Auto
  (Golden)") and a radiogroup of Auto, Morning, Golden, Dusk and Night, options 44 px
  high, checked drawn as the Tabs look (weight 500 and a 3 px accent bar, never colour
  alone). It shows wherever the canvas shows and not beside the poster. It sits outside
  the rail because the rail does not exist on a phone or under 1024 px (as the Lamp
  switch, which keeps its own state: the lamp does not follow the light). Stored as
  `shelf.public.room.light` (`auto` by default).
- **UI chrome uses tokens.** Everything drawn in the page and not in the canvas (the
  rail, the record sheet, the want list, the stage buttons, the strip under the stage)
  uses the site's tokens and the shelf's components, like any other page. The status
  square follows `StatusMark`'s rule: filled with the status colour for active, with
  `--text` for finished, and outlined otherwise.
- **Quality tiers.** A phone gets a lighter tier, and a software renderer gets a baked
  still of the room (`public/shelf3d/room-{dark,light}.webp`) with the list beside it.
  See `components/shelf3d/README.md`.

### A bookcase you stand at (#765)

The room's games are on one real bookcase, and the camera goes to it instead of the
cases coming off it. The earlier cover wall (#758) copied the cards page into the room
and is gone, with its tags, stickers and tag atlas.

- **Owned games only.** The bookcase holds what is owned; games no longer owned stay on
  the cards page. A section (the rail's entries) is a square-on camera view of the
  bookcase, 13 degrees off straight, with the whole section in frame.
- **Hover slides, a click picks.** Hovering a case slides it out 4.5 cm with no turn, in
  every view. In the whole room a click on the bookcase goes to that section, not to a
  game; in a section a click picks the case. The easel's face-out case (the Playing
  game) still opens its game directly.
- **The pick comes out, then turns.** The case clears its slot first, then turns its
  cover to the camera while the shelf blurs behind it. Reduced motion cuts the moves.
- **The mini record sheet.** A picked case opens a 320 px panel on the stage's right: No.,
  the status mark and word, the heart, the title, "Released ... · studio", the rating
  and the take, at most three facts, and Open the game page, Previous, Next and Close.
  It is a `RoomPanel` labelled region, not a dialog (E4): no focus trap, and Close and
  Escape put the case back. On a phone it is a bottom sheet, at most 64% of the screen
  height, with the case resting above it.
- **Status uses `StatusMark`'s squares** (E3), the same marks as the game page, with
  `statusLabel` for the word. The room's five-shape rule (Playing as a dot) is dropped
  with the tags.
- **The hover cue** is the pointer cursor and one small name above the thing. No
  brackets, no boxes. The dock, the snow scene and the rug are no longer zoom targets.
- **Focus-twin exception (E12).** The hover name has no focus twin inside the canvas.
  The rail and the list are the keyboard's names for the same things, so everything the
  canvas shows is reachable from them.
- **The tally board** reads OWNED, FINISHED with "N of M owned" under it, and THIS YEAR.
  It is a zoom target (#759) readable from the whole room, from the same function as the
  cards page (`lib/shelfFigures.js`), and the rail's note uses the same bases. The
  finished share (the tile's "53% of what I own") is not on the board.
- **The want box** sits on the floor at the rug's near right corner. Clicking it, or the
  rail's entry, opens the want list in the panel, grouped Out now, Preorders, Later as
  What's next groups them. The rail entry, the panel and the box's aria-label all say
  "Want list" (E5). Whenever the rail is gone (a coarse pointer or under 1024 px) a 44 px button over the box opens it in the bottom sheet.
- **Escape steps back in layers:** the sheet first, then the view (back to the whole
  room), then nothing.

Cards view to room parity:

| Cards view | In the room |
|---|---|
| Cover, title | The case on the bookcase; the sheet and the hover name carry the title |
| Number | The sheet's strip (No. 014), from `lib/catalogue.js` |
| Status mark and word | `StatusMark` and `statusLabel` in the sheet |
| Rating, take | The sheet: the large score with the take beside it |
| Year, creator | The sheet: "Released ... · studio" |
| Favourite heart | The heart in the sheet's strip |
| Search, filters, sort | The same toolbar; cases the filters leave out step back into the shelf |
| Dim finished | On the 3D toolbar: finished cases on the bookcase dim |
| Poster size | Dropped: the camera's distance is the size |
| Figures (owned, finished, finished this year) | The tally board (#759); the rail repeats them as text, and the "In the room" block when the rail is gone |
| Want list | The want box, and the rail's "Want list" |
| Tonight, Daily, Overview links | A strip under the stage (`RoomStrip`), the cards page's copy and classes; Overview goes to `/shelf/games#overview`, and the board's "Open the overview" does too |
| Catalogue freshness line | The same strip: "Behind the shelf: Catalog of N titles ... refreshed D" with the stale warning and the Tour link, from the same `status` read |
| Overview charts | Not in the room: the two links above |
| Empty state | "No games match these filters." (or the search's words) on the stage with Clear filters; the list's own empty state stays |

The canvas is never the only way in. The rail and the keyboard-friendly list beside it and the sheet that opens on selection are its twin. Whenever there is no rail (a coarse pointer, under 1024 px, or beside the poster), the "In the room" block under the stage and its strip (`RoomFacts`) is the twin of the TV, the console and the tally board: Now playing, In the console and the figures line. Anything the scene shows (a title, a status, a rating, the link to the game's page) is also in the list or the sheet, and search, filters and Previous/Next drive both. Without WebGL (or on a slow canvas, or a software renderer) the page shows the baked poster of the room with the list and the sheet beside it; only the plain shelf scene, with the room off, falls back to a link to the spines view.

## Feature status

Every route in `frontend/src/App.jsx`. **Live**: public and maintained.
**Dark**: built and deployed, hidden until it has content. **Parked**: no
design changes until it is picked back up (say so in the design that picks
it up).

| Route | Page | Type | Status |
|---|---|---|---|
| `/` | Home | prose | live |
| `/about`, `/projects`, `/now`, `/colophon` | About, Projects, Now, Colophon | prose | live |
| `/stats` | Stats | list | live |
| `/daily` | Daily game | tool | live |
| `/kitchen` | Kitchen (recipe index, `?tag=`) | list | hidden since #1262, flag in `kitchen.js` |
| `/kitchen/:slug` | Recipe (scale, units, Cook mode) | detail | hidden since #1262, flag in `kitchen.js` |
| `/shelf` | redirect to `/shelf/games` until the grouped Shelf page exists | — | live |
| `/shelf/games` | Games (Owned and Want list tabs, `?show=want`) | list | live |
| `/shelf/comics` | Comics | list | live |
| `/shelf/3d` | 3D shelf | tool | live |
| `/shelf/next` | What's next | list | live |
| `/shelf/how` | Tour | prose | live |
| `/shelf/intake` | Intake demo | tool | live |
| `/shelf/closet` | Closet sandbox | tool | live |
| `/shelf/year`, `/shelf/year/:year` | Year in review | list | live |
| `/shelf/journal/:month` | Month journal | list | live |
| `/shelf/:id` | Game or comic series | detail | live |
| `/shelf/:id/:part` | Comic issue or edition | sub-detail | live |
| `/spine*`, `/collection*` | redirects to `/shelf*` | — | live (legacy links) |
| `/admin` | Home | tool | live |
| `/admin/jobs` | Jobs | tool | live |
| `/admin/shelf/games`, `/admin/shelf/comics` | Games, Comics (Shelf area) | list | live |
| `/admin/collection` | redirect to `/admin/shelf/games` | — | live (legacy path) |
| `/admin/collection/:id` | Edit game (a comic redirects) | detail | live |
| `/admin/shelf/comics/:id` | Edit comic (the twin of `/shelf/:id`) | detail | live |
| `/admin/shelf/comics/:id/:slug` | Edit book (the twin of `/shelf/:id/:part` for a book) | sub-detail | live |
| `/admin/collection/add`, `…/add/:sittingId`, `/admin/import` | Add, sitting (redirect from import) | tool | live |
| `/admin/play-next` | Play Next | tool | live |
| `/admin/discover`, `/admin/radar` | Discover, Radar | tool | live |
| `/admin/pull-list` | Pull list | tool | live |
| `/admin/catalogue` | Sources | tool | live |
| `/admin/store-list` | Store list | tool | live |
| `/admin/closet`, `/today`, `/review`, `/profile`, `/add`, `/trips`, `/trips/new`, `/trips/:id`, `/trips/:id/edit`, `/:id` | Closet | tool, detail | live (admin only) |
| `/admin/analytics` | Analytics | tool | live |
| `*`, `/admin/*` | Not found | prose | live |
| — | Board games (BGG source) | — | parked: BGG needs a registered app (#14) |
| — | Film & TV source in production | — | parked: TMDB not configured (#162) |

## Palette and headings

Paper and graphite, one accent. Headings (h1 to h3) are Source Serif 4 at weight 500; body is Inter; labels and numbers are JetBrains Mono. Coloured text uses `--accent-text`, `--ok-text` or `--warn-text`; `--accent` itself is for fills, edges and underlines. Text never sits on `--line`, and text is never faded with `opacity`. The token table and the reasons are in `frontend/CLAUDE.md`, "Tokens and theme".

## Not yet migrated

Gaps between the rules and the code on 13 Nov 2026, each closed by the
item that next touches the page. Item 3 (the shelf split) closed: the
hand-rolled `h1` on Games and Comics, `SpineHeader` holding the page `h1`,
`HeroNumbers` (deleted), unlabelled admin chip rows, type chips for types
with no rows, the missing `EmptyState` for Games and Comics, the "Collection"
names and the admin list paths.

| Gap | Where | Closed by |
|---|---|---|
| Hand-rolled `h1` under the area band | `Next.jsx`, `HowItWorks.jsx` | when touched |
| Hand-rolled `h1` on a shell or error page | `AdminLayout.jsx` (the signed-out gate), `RouteErrorBoundary.jsx` | when touched |
| Empty words inline, not `EmptyState` | the Closet and intake lists | when touched |
| Admin game edit and add paths not under `/admin/shelf` | `/admin/collection/:id`, `/admin/collection/add*` | next games detail change |
| The admin comic card shows no sync state: `ItemOut` carries no `issues_synced_on` | `AdminComics.jsx` | item 5 |
