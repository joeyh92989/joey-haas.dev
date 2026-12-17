import { useEffect, useState } from 'react'
import { SPINE_LEDE } from '../components/sharedClasses.js'
import { useOutletContext } from 'react-router'
import JumpNav from '../components/JumpNav.jsx'
import LoadState from '../components/LoadState.jsx'
import PickForMe from '../components/PickForMe.jsx'
import SortControl from '../components/SortControl.jsx'
import SpineHeader from '../components/SpineHeader.jsx'
import { spine } from '../content/spine.js'
import { sortBuyNow } from '../lib/next.js'
import { writeShelfPref } from '../lib/shelf.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { isValidSnapshot } from '../lib/snapshot.js'
import { useSnapshotThenLive } from '../lib/useSnapshotThenLive.js'
import { ATTRIBUTION } from '../components/shelfClasses.js'
import {
  NEXT_SKIP,
  NEXT_SKIP_P,
  NEXT_SKIP_SUMMARY,
  NEXT_TITLE,
} from '../components/tonightClasses.js'
import {
  ComicsThisWeek,
  Freshness,
  Rows,
  Section,
} from '../features/recs/NextSections.jsx'
import { Tonight } from '../features/recs/Tonight.jsx'
import {
  SORT_KEY,
  SORTS,
  TOP_PICKS_SHOWN,
  copy,
  jumpItems,
  storedSort,
  withLists,
} from '../features/recs/nextLib.js'

/**
 * What's next (Spine Next spec, C11): tonight's games from the shelf, the
 * want list, and what to look for in a store, from GET /api/public/next.
 * Paints the build-time snapshot first; the waking line only without
 * one. Signed out it is read-only; signed in, Tonight's cards take the
 * owner's answers. Never a store, price or stock.
 */
export default function Next() {
  usePageTitle(`${copy.title} · ${spine.name}`)
  const { signedIn = false } = useOutletContext() ?? {}
  const { data: body, live, failed, retry } = useSnapshotThenLive('next')
  const { data: pickTable } = useSnapshotThenLive('pick-for-me')
  const data = body ? withLists(body) : null
  // Comic Vine's terms ask for the credit wherever its data shows (AC11).
  const showsComics = Boolean(
    data &&
    (data.comics_this_week.length ||
      data.wanted.some((row) => row.type === 'comic')),
  )
  const [sort, setSort] = useState(storedSort)
  // Tonight's lead ({id, title}), which Pick for me leaves out.
  const [lead, setLead] = useState(null)
  const pickTableValid =
    Boolean(data) && isValidSnapshot('pick-for-me', pickTable)
  const jumps = data ? jumpItems(data, pickTableValid) : []
  const [skipOpen, setSkipOpen] = useState(false)
  const hasSkip = Boolean(data && data.not_on_cartridge.length > 0)

  // A link to Not on cartridge (the jump row's, or a shared URL) opens the
  // disclosure and lands on what is in it; a closed one would show a lone
  // summary line. A repeat click leaves the hash as it was, so the click is
  // handled as well as the hash.
  function openSkip() {
    setSkipOpen(true)
    requestAnimationFrame(() =>
      document
        .getElementById('next-not_on_cartridge')
        ?.scrollIntoView?.({ block: 'start' }),
    )
  }

  useEffect(() => {
    if (!hasSkip) return
    function openIfTargeted() {
      if (window.location.hash === '#next-not_on_cartridge') openSkip()
    }
    openIfTargeted()
    window.addEventListener('hashchange', openIfTargeted)
    return () => window.removeEventListener('hashchange', openIfTargeted)
  }, [hasSkip])

  /** Refetches the live body through the hook (deadline, abort and the stale
   *  line included); true when it arrived. */
  async function refresh() {
    return !(await retry()).failed
  }

  function changeSort({ value }) {
    setSort(value)
    writeShelfPref(SORT_KEY, value)
  }

  return (
    <section className="next-page">
      <SpineHeader />
      <h1 className={`next-title ${NEXT_TITLE}`}>{copy.title}</h1>
      <p className={`spine-lede ${SPINE_LEDE}`}>{copy.lede}</p>
      {data && <Freshness generated={data.generated_at} />}

      {!data && <LoadState loading={!failed} failed={failed} onRetry={retry} />}

      {/* A painted snapshot whose live read failed: say so, offer Try again. */}
      {data && <LoadState failed={failed} stale live={live} onRetry={retry} />}

      {data && (
        <>
          <JumpNav
            items={jumps}
            onJump={(id) => id === 'next-not_on_cartridge' && openSkip()}
          />
          <Tonight
            tonight={data.tonight}
            signedIn={signedIn}
            onRefresh={refresh}
            onLead={setLead}
          />
          {pickTableValid && <PickForMe table={pickTable} lead={lead} />}
          <ComicsThisWeek rows={data.comics_this_week} />
          <Section id="wanted" count={data.wanted.length}>
            <Rows
              rows={data.wanted}
              section="wanted"
              label={copy.sections.wanted}
            />
          </Section>
          <Section
            id="buy_now"
            count={data.buy_now.length}
            head={
              <SortControl
                label={copy.sortLabel}
                value={sort}
                direction="desc"
                sorts={SORTS}
                directional={false}
                onChange={changeSort}
                className="my-1"
              />
            }
          >
            <Rows
              rows={sortBuyNow(data.buy_now, sort)}
              section="buy_now"
              topPicks={TOP_PICKS_SHOWN}
              label={copy.sections.buy_now}
            />
          </Section>
          <Section id="preorders" count={data.preorders.length}>
            <Rows
              rows={data.preorders}
              section="preorders"
              label={copy.sections.preorders}
            />
          </Section>
          <Section id="later" count={data.later.length}>
            <Rows
              rows={data.later}
              section="later"
              label={copy.sections.later}
            />
          </Section>
          {data.not_on_cartridge.length > 0 && (
            <details
              className={`next-skip ${NEXT_SKIP}`}
              id="next-not_on_cartridge"
              open={skipOpen}
              onToggle={(event) => setSkipOpen(event.currentTarget.open)}
            >
              <summary className={NEXT_SKIP_SUMMARY}>
                {copy.sections.not_on_cartridge} ({data.not_on_cartridge.length}
                )
              </summary>
              <p className={`muted ${NEXT_SKIP_P}`}>{copy.notOnCartridge}</p>
              <Rows
                rows={data.not_on_cartridge}
                section="not_on_cartridge"
                label={copy.sections.not_on_cartridge}
              />
            </details>
          )}
        </>
      )}

      <footer className={`attribution ${ATTRIBUTION}`}>
        <p>
          {copy.attribution.before}{' '}
          <a href="https://www.igdb.com/" rel="noreferrer noopener">
            {copy.attribution.label}
          </a>
          {copy.attribution.after}
        </p>
        {showsComics && (
          <p>
            {copy.comics.attribution.before}{' '}
            <a href="https://comicvine.gamespot.com/" rel="noreferrer noopener">
              {copy.comics.attribution.label}
            </a>
            {copy.comics.attribution.after}
          </p>
        )}
      </footer>
    </section>
  )
}
