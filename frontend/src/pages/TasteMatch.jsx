import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import CoverImage from '../components/CoverImage.jsx'
import PageHeader from '../components/PageHeader.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import TasteGrid from '../components/TasteGrid.jsx'
import TasteMatches from '../components/TasteMatches.jsx'
import { btn } from '../components/ui/button-looks.js'
import {
  ACTIONS,
  ADD,
  ARRIVAL,
  CARD,
  COPIED,
  COVER_SMALL,
  FALLBACK,
  FALLBACK_FIELD,
  FIELD_LABEL,
  GAME_TAGS,
  GAME_TITLE,
  HEADLINE,
  HINT,
  LAYOUT,
  LAYOUT_ARRIVED,
  LINE,
  MATCH_LINK_BUTTON,
  METER,
  METER_FILL,
  METHOD,
  METHOD_P,
  METHOD_SUMMARY,
  OPTION,
  OPTION_ADD,
  PAIR,
  RESULTS,
  RESULT_ROW,
  SECTION_COUNT,
  MATCH_SECTION_HEAD,
  SLOT,
  SLOTS,
  SLOT_EMPTY,
  MATCH_STATUS_LINE,
  WAIT,
} from '../components/tasteMatchClasses.js'
import { FIELD_LOOK } from '../components/ui/fieldClasses.js'
import { tasteMatch } from '../content/tasteMatch.js'
import { readSnapshot } from '../lib/snapshot.js'
import { itemKey } from '../lib/spinePaths.js'
import { matches, overlapScore } from '../lib/tasteMatch.js'
import {
  band,
  ownedGames,
  parsePicks,
  picksSearch,
  searchGames,
  tagsText,
} from '../lib/tasteMatchPage.js'
import { usePageTitle } from '../lib/usePageTitle.js'

const copy = tasteMatch
/** Rows the picker shows for a typed search, before "Keep typing". */
const SHOWN = 6

/** A game's cover, title and tags, the shape of a pick and of a search row. */
function GameLine({ item }) {
  return (
    <>
      <span className={COVER_SMALL}>
        <CoverImage src={item.cover_url} type="game" />
      </span>
      <span>
        <span className={GAME_TITLE}>{item.title}</span>
        <span className={GAME_TAGS}>{tagsText(item)}</span>
      </span>
    </>
  )
}

/**
 * /shelf/taste: pick 3 to 5 of my games and see how much their tags overlap,
 * plus three more games from the shelf that fit. The build snapshot is the
 * only data (no API call), and the picks live in the URL (`?picks=a,b,c`,
 * written with `replace`, so a click is no history entry).
 */
export default function TasteMatch() {
  usePageTitle(copy.headTitle)
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  // undefined while reading, null when the build has no items snapshot.
  const [items, setItems] = useState(undefined)
  const [touched, setTouched] = useState(false)
  const [query, setQuery] = useState('')
  const [browsing, setBrowsing] = useState(false)
  // '' | 'copied' | 'fallback'
  const [copied, setCopied] = useState('')
  const inputRef = useRef(null)
  const fallbackRef = useRef(null)
  const removeRefs = useRef([])
  // Where the keyboard goes after a change: 'input' or a Remove button's index.
  const refocus = useRef(null)

  useEffect(() => {
    let cancelled = false
    readSnapshot('items').then((body) => {
      if (!cancelled) setItems(body)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const owned = useMemo(() => ownedGames(items), [items])
  const parsed = useMemo(() => parsePicks(search, owned), [search, owned])
  const picks = parsed.picks
  const keys = picks.map(itemKey)
  const count = picks.length
  const full = count >= copy.max
  const score = count >= copy.min ? overlapScore(picks) : null
  const words = score === null ? null : band(score)
  const found = score === null ? [] : matches(picks, items)
  const arrival = !touched && Boolean(items) && parsed.asked > 0
  const arrived = arrival && count >= copy.min
  const url = `${window.location.origin}${pathname}${picksSearch(keys)}`

  // The keyboard stays where the visitor was: the same place in the list of
  // picks, or the field, once the row they used is gone.
  useEffect(() => {
    const want = refocus.current
    // The navigation lands a render later: wait for the picks it wrote.
    if (want === null || want.count !== picks.length) return
    refocus.current = null
    const buttons = removeRefs.current.filter(Boolean)
    if (want.target === 'input' || buttons.length === 0) {
      inputRef.current?.focus()
    } else buttons[Math.min(want.target, buttons.length - 1)].focus()
  })

  // The fallback link is selected as it opens, ready to copy.
  useEffect(() => {
    if (copied === 'fallback') fallbackRef.current?.select()
  }, [copied])

  function change(next, focus) {
    setTouched(true)
    setCopied('')
    refocus.current = { target: focus, count: next.length }
    navigate(`${pathname}${picksSearch(next.map(itemKey))}`, { replace: true })
  }
  const add = (item) => {
    if (full || keys.includes(itemKey(item))) return
    const next = [...picks, item]
    change(next, next.length >= copy.max ? next.length - 1 : 'input')
  }
  const remove = (item, index) =>
    change(
      picks.filter((p) => p !== item),
      index,
    )
  const clear = () => change([], 'input')

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied('copied')
    } catch {
      // No Clipboard API, or the browser refused it: show the link instead.
      setCopied('fallback')
    }
  }

  const q = query.trim()
  const pool = searchGames(owned, query, keys)
  const open = q !== '' || browsing
  const rows = browsing ? pool : pool.slice(0, SHOWN)

  const arrivalText = [
    count > 0 && copy.arrival.shown,
    parsed.dropped > 0 && copy.arrival.dropped(parsed.dropped),
    parsed.extra > 0 && copy.arrival.extra(copy.max),
  ]
    .filter(Boolean)
    .join(' ')

  const picksSection = (
    <section key="picks" aria-labelledby="taste-picks">
      <h2 id="taste-picks" className={MATCH_SECTION_HEAD}>
        {copy.picks.heading}
        <span className={SECTION_COUNT}>
          {copy.picks.count(count, copy.max)}
        </span>
      </h2>
      <ul className={SLOTS}>
        {picks.map((item, index) => (
          <li key={item.id} className={SLOT}>
            <GameLine item={item} />
            <button
              type="button"
              className={btn('plain', 'sm')}
              ref={(el) => {
                removeRefs.current[index] = el
              }}
              aria-label={`${copy.picks.remove} ${item.title}`}
              onClick={() => remove(item, index)}
            >
              {copy.picks.remove}
            </button>
          </li>
        ))}
        {Array.from({ length: Math.max(0, copy.min - count) }, (_, i) => (
          <li key={`empty-${i}`}>
            <span className={SLOT_EMPTY}>
              {count + i === 0 ? copy.picks.none : copy.picks.empty}
            </span>
          </li>
        ))}
      </ul>
      <div className={ADD}>
        <p className={MATCH_STATUS_LINE}>
          {copy.picks.status(count, copy.min, copy.max)}
        </p>
        <div hidden={full}>
          <label className={FIELD_LABEL} htmlFor="taste-search">
            {copy.picker.label}
          </label>
          <input
            id="taste-search"
            ref={inputRef}
            type="search"
            className={FIELD_LOOK}
            autoComplete="off"
            spellCheck={false}
            placeholder={copy.picker.placeholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <p className={HINT} role="status">
            {!open
              ? ''
              : pool.length === 0
                ? copy.picker.none
                : rows.length < pool.length
                  ? copy.picker.showing(rows.length, pool.length)
                  : copy.picker.count(pool.length)}
          </p>
          {open && rows.length > 0 && (
            <ul className={RESULTS} aria-label={copy.picker.resultsLabel}>
              {rows.map((item) => (
                <li key={item.id} className={RESULT_ROW}>
                  <button
                    type="button"
                    className={OPTION}
                    aria-label={`${copy.picker.add} ${item.title}`}
                    onClick={() => add(item)}
                  >
                    <GameLine item={item} />
                    <span className={OPTION_ADD} aria-hidden="true">
                      {copy.picker.add}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className={MATCH_LINK_BUTTON}
            aria-expanded={browsing}
            onClick={() => setBrowsing((b) => !b)}
          >
            {browsing
              ? copy.picker.hideBrowse
              : copy.picker.browse(owned.length)}
          </button>
        </div>
      </div>
    </section>
  )

  const resultSection = (
    <section key="result" aria-labelledby="taste-result">
      <h2 id="taste-result" className={MATCH_SECTION_HEAD}>
        {copy.result.heading}
      </h2>
      {arrival && (
        <div className={ARRIVAL}>
          <p className="m-0">{arrivalText}</p>
          <button type="button" className={btn('plain', 'sm')} onClick={clear}>
            {copy.arrival.restart}
          </button>
        </div>
      )}
      <div role="status" className={count === 0 ? CARD : undefined}>
        {count === 0 ? (
          <>
            <p className={WAIT}>{copy.result.waitNone}</p>
            <p className="m-0 text-muted-foreground">
              {copy.result.waitNoneMore}
            </p>
          </>
        ) : words ? (
          <>
            <p className={HEADLINE}>
              {copy.result.headline(words.title, score)}
            </p>
            <p className={LINE}>{words.line}</p>
            <div className={METER} aria-hidden="true">
              <span className={METER_FILL} style={{ width: `${score}%` }} />
            </div>
          </>
        ) : (
          <p className={WAIT}>{copy.result.waitMore(count)}</p>
        )}
      </div>
      {count > 0 && (
        <>
          <div className={PAIR}>
            <div>
              <TasteGrid picks={picks} />
            </div>
            {score !== null && (
              <div>
                <TasteMatches found={found} />
              </div>
            )}
          </div>
          {score !== null && (
            <div className={ACTIONS}>
              <button
                type="button"
                className={btn('primary')}
                onClick={copyLink}
              >
                {copy.actions.copy}
              </button>
              <button type="button" className={btn('ghost')} onClick={clear}>
                {copy.actions.clear}
              </button>
              <span className={COPIED} role="status">
                {copied === 'copied' ? copy.actions.copied : ''}
              </span>
            </div>
          )}
          {copied === 'fallback' && (
            <div className={FALLBACK}>
              <label className={FIELD_LABEL} htmlFor="taste-link">
                {copy.actions.fallbackLabel}
              </label>
              <input
                id="taste-link"
                ref={fallbackRef}
                className={FALLBACK_FIELD}
                readOnly
                value={url}
                onFocus={(e) => e.target.select()}
              />
              <p className={HINT}>{copy.actions.fallbackHelp}</p>
            </div>
          )}
        </>
      )}
      <details className={METHOD}>
        <summary className={METHOD_SUMMARY}>{copy.method.summary}</summary>
        {copy.method.paragraphs.map((text) => (
          <p key={text} className={METHOD_P}>
            {text}
          </p>
        ))}
      </details>
    </section>
  )

  return (
    <section className="taste-page">
      <SpineHeader />
      <PageHeader title={copy.title} lede={copy.lede} />
      {items === undefined ? (
        // Reserve the loaded layout's height so the footer does not jump when
        // the picker arrives (#928). Measured against the loaded page's footer
        // (not the layout box, which sits 16px lower on a phone): 652px up to
        // 699px wide, 608px up to 860px, 412px beyond. Re-measure if the
        // layout changes.
        <div className="mt-2 min-h-103 max-[860px]:min-h-152 max-[699px]:min-h-163">
          <p className="mt-4 text-foreground" role="status">
            {copy.loading}
          </p>
        </div>
      ) : items === null ? (
        <p className="mt-6 text-foreground" role="alert">
          {copy.missing}
        </p>
      ) : (
        <div className={arrived ? LAYOUT_ARRIVED : LAYOUT}>
          {arrived
            ? [resultSection, picksSection]
            : [picksSection, resultSection]}
        </div>
      )}
    </section>
  )
}
