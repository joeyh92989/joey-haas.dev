import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import BarList from '../components/BarList.jsx'
import BarRow from '../components/BarRow.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import RangeControl from '../components/RangeControl.jsx'
import SectionCard from '../components/SectionCard.jsx'
import {
  INSIGHTS,
  gapLine,
  gapWhy,
  keyWords,
  money,
} from '../content/closetInsights.js'
import { apiFetch } from '../lib/api.js'
import { CATEGORIES, garmentTitle } from '../lib/closet.js'
import { READ_DEADLINE_MS, withDeadline } from '../lib/waits.js'

/** The rotation window shown first, in days. */
const DEFAULT_WINDOW = '30'

/** The color families that have a --gc-* swatch token (styles/tokens.css). */
const FAMILIES = new Set([
  'black',
  'white',
  'grey',
  'navy',
  'blue',
  'green',
  'red',
  'orange',
  'yellow',
  'pink',
  'purple',
  'brown',
  'beige',
  'tan',
])

/** Whether a failed read was refused for the session (401 or 403). */
const refused = (response) =>
  response?.status === 401 || response?.status === 403

const spanKicker = (words) => <span className="kicker">{words}</span>

/** "Tops" for "top"; a key the closet does not know shows as it came. */
function categoryPlural(key) {
  return CATEGORIES.find((c) => c.value === key)?.plural ?? key
}

/** The name of a garment row, as a link to its page. */
function GarmentLink({ garment }) {
  return (
    <Link to={`/admin/closet/${garment.id}`}>
      {garmentTitle({ name: garment.name, status: 'active' })}
    </Link>
  )
}

/** A color's swatch, drawn only for a family with a token. */
function Swatch({ color }) {
  const known = FAMILIES.has(color)
  return (
    <span
      aria-hidden="true"
      className="mr-2 inline-block size-3 flex-none rounded-xs border border-line align-[-1px]"
      style={known ? { background: `var(--gc-${color})` } : undefined}
    />
  )
}

/** Cost per wear: the lowest and highest pieces on one ladder. */
function Ladder({ cost }) {
  const { best, worst } = cost
  const bestIds = new Set(best.map((row) => row.id))
  const overlap = worst.some((row) => bestIds.has(row.id))
  const byWear = (a, b) => Number(a.per_wear) - Number(b.per_wear)
  // Each piece once, lowest cost per wear first. Apart, the two ends keep
  // a break between them where the middle is not listed.
  const rows = overlap
    ? [...best, ...worst].filter(
        (row, at, all) => all.findIndex((x) => x.id === row.id) === at,
      )
    : [...best].sort(byWear)
  const ordered = overlap ? rows.sort(byWear) : rows
  const tail = overlap ? [] : [...worst].sort(byWear)
  const entry = (row) => (
    <li
      key={row.id}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 border-t border-line-card py-2 first:border-t-0"
    >
      <span>
        <GarmentLink garment={row} />
      </span>
      <span className="row-span-2 self-center text-right tabular-nums">
        <b className="font-heading text-lg font-medium">
          {money(row.per_wear)}
        </b>{' '}
        <span className="text-xs text-(color:--text-3)">
          {INSIGHTS.cost.perWear}
        </span>
      </span>
      <span className="text-[0.8125rem] text-(color:--text-3)">
        {[
          CATEGORIES.find((c) => c.value === row.category)?.label,
          INSIGHTS.cost.row(row.price, row.wears),
        ]
          .filter(Boolean)
          .join(', ')}
      </span>
    </li>
  )
  return (
    <ul aria-label={INSIGHTS.cost.ladder} className="m-0 list-none p-0">
      {ordered.map(entry)}
      {tail.length > 0 && ordered.length > 0 && (
        <li
          aria-hidden="true"
          className="my-2 border-y border-dashed border-line-card py-2 text-center text-[0.8125rem] text-(color:--text-3)"
        >
          {INSIGHTS.cost.skipped}
        </li>
      )}
      {tail.map(entry)}
    </ul>
  )
}

/** Least worn: plain rows with the count, no bars (a bar would scale to 1). */
function LeastWorn({ rows }) {
  return (
    <ul aria-label={INSIGHTS.worn.least} className="m-0 list-none p-0">
      {rows.map((row) => (
        <li
          key={row.id}
          className="flex justify-between gap-3 border-t border-line-card py-2 text-sm first:border-t-0"
        >
          <GarmentLink garment={row} />
          <span className="tabular-nums text-(color:--text-2)">
            {INSIGHTS.worn.wears(row.wears_365)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** The slots that ran short, as sentences. */
function Gaps({ gaps }) {
  if (!gaps.plans_read)
    return (
      <EmptyState
        title={INSIGHTS.empty.noPlans}
        action={INSIGHTS.empty.noPlansAction}
      />
    )
  return (
    <>
      <p className="m-0 mb-4 border-l-3 border-accent pl-3 text-sm">
        {INSIGHTS.gaps.meaning}
      </p>
      {gaps.rows.length ? (
        <ul aria-label={INSIGHTS.gaps.list} className="m-0 list-none p-0">
          {gaps.rows.map((gap) => (
            <li
              key={`${gap.slot}/${gap.occasion}/${gap.band}`}
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-t border-line-card py-3 text-sm first:border-t-0 first:pt-0"
            >
              <p className="m-0 font-medium">{gapLine(gap)}</p>
              <p className="m-0 row-span-2 col-start-2 row-start-1 text-right text-xs leading-tight text-(color:--text-3)">
                <b className="block font-heading text-2xl font-medium text-foreground tabular-nums">
                  {gap.count}
                </b>
                {INSIGHTS.gaps.short(gap.count)}
              </p>
              <p className="m-0 text-[0.8125rem] text-(color:--text-2)">
                {gapWhy(gap)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{INSIGHTS.gaps.none}</p>
      )}
      {gaps.plans_skipped > 0 && (
        <p className="m-0 mt-3 text-[0.8125rem] text-(color:--text-3)">
          {INSIGHTS.gaps.read(gaps.plans_read, gaps.plans_skipped)}
        </p>
      )}
    </>
  )
}

/**
 * `/admin/closet/insights`: cost per wear, rotation, what is worn most and
 * least, the unworn value, what the closet holds and the slots the planner
 * found short, from one `GET /api/closet/insights`. Only Rotation reads the
 * 30 or 90 day window (kept in `?window=`); every other card names its own
 * span.
 */
export default function AdminClosetInsights() {
  const [params, setParams] = useSearchParams()
  const days = params.get('window') === '90' ? '90' : DEFAULT_WINDOW
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [ended, setEnded] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    withDeadline(
      async (signal) => {
        const response = await apiFetch(`/api/closet/insights?window=${days}`, {
          signal,
        })
        if (!response.ok) throw response
        return response.json()
      },
      { ms: READ_DEADLINE_MS, signal: controller.signal },
    )
      .then((body) => {
        if (controller.signal.aborted) return
        setData(body)
        setError(null)
        setEnded(false)
      })
      .catch((failure) => {
        if (controller.signal.aborted) return
        setEnded(refused(failure))
        setError(INSIGHTS.loadFailed)
      })
    return () => controller.abort()
  }, [days, attempt])

  const changeWindow = useCallback(
    (next) => {
      setError(null)
      setParams(next === DEFAULT_WINDOW ? {} : { window: next }, {
        replace: true,
      })
    },
    [setParams],
  )

  const retry = useCallback(() => {
    setError(null)
    setAttempt((n) => n + 1)
  }, [])

  const cost = data?.cost_per_wear
  const noPrices = data && cost.priced === 0 && data.unworn.priced === 0
  const percent = data && Math.round(data.rotation.ratio * 100)

  return (
    <section className="grid gap-4" aria-busy={!data && !error}>
      <AdminPageHeader
        title={INSIGHTS.title}
        description={INSIGHTS.description}
      >
        <Link to="/admin/closet/review">{INSIGHTS.back}</Link>
      </AdminPageHeader>

      <LoadState
        loading={!data && !error}
        failed={!!error}
        stale={!!data}
        live
        ended={ended}
        message={error ?? undefined}
        onRetry={retry}
      />

      {data && data.rotation.active === 0 && (
        <EmptyState
          title={INSIGHTS.empty.noPieces}
          action={INSIGHTS.empty.noPiecesAction}
        />
      )}

      {data && data.rotation.active > 0 && (
        <>
          <div className="grid min-w-0 gap-4 md:grid-cols-2">
            <SectionCard
              title={INSIGHTS.rotation.title}
              action={
                <RangeControl
                  value={days}
                  onChange={changeWindow}
                  ranges={INSIGHTS.windows}
                />
              }
            >
              <p className="m-0 font-heading text-[2.5rem] leading-none font-medium tabular-nums">
                {percent}%
              </p>
              <p className="m-0 mt-2 mb-3 text-sm text-(color:--text-2)">
                {INSIGHTS.rotation.worn(
                  data.rotation.worn,
                  data.rotation.active,
                )}
              </p>
              <p className="kicker m-0 mb-3">
                {INSIGHTS.rotation.span(data.window)}
              </p>
              <BarRow label={INSIGHTS.rotation.bar} value={percent} />
            </SectionCard>

            <SectionCard
              title={INSIGHTS.unworn.title}
              action={spanKicker(INSIGHTS.unworn.span)}
            >
              {noPrices ? (
                <EmptyState
                  title={INSIGHTS.empty.noPrices}
                  action={INSIGHTS.empty.noPricesAction}
                />
              ) : (
                <>
                  <p className="m-0 font-heading text-[2.5rem] leading-none font-medium tabular-nums">
                    {money(data.unworn.value)}
                  </p>
                  <p className="m-0 mt-2 text-sm text-(color:--text-2)">
                    {INSIGHTS.unworn.detail(
                      data.unworn.priced,
                      data.unworn.unpriced,
                    )}
                  </p>
                </>
              )}
            </SectionCard>
          </div>

          <SectionCard
            title={INSIGHTS.cost.title}
            action={spanKicker(INSIGHTS.cost.span)}
          >
            {noPrices || (!cost.best.length && !cost.worst.length) ? (
              <EmptyState
                title={INSIGHTS.empty.noPrices}
                action={INSIGHTS.empty.noPricesAction}
              />
            ) : (
              <>
                <Ladder cost={cost} />
                {cost.unpriced > 0 && (
                  <p className="m-0 mt-3 text-[0.8125rem] text-(color:--text-3)">
                    {INSIGHTS.cost.unpriced(cost.unpriced)}
                  </p>
                )}
              </>
            )}
          </SectionCard>

          <div className="grid min-w-0 gap-4 md:grid-cols-2">
            <SectionCard
              title={INSIGHTS.worn.mostTitle}
              action={spanKicker(INSIGHTS.worn.span)}
            >
              <BarList
                label={INSIGHTS.worn.most}
                rows={data.worn.most.map((row) => ({
                  value: row.id,
                  count: row.wears_365,
                  row,
                }))}
                // The label clips its overflow: 4px of room each side keep the
                // link's focus ring whole.
                name={(id) => (
                  <span className="block px-1">
                    <GarmentLink
                      garment={data.worn.most.find((row) => row.id === id)}
                    />
                  </span>
                )}
              />
            </SectionCard>
            <SectionCard
              title={INSIGHTS.worn.leastTitle}
              action={spanKicker(INSIGHTS.worn.span)}
            >
              <LeastWorn rows={data.worn.least} />
            </SectionCard>
          </div>

          <SectionCard
            title={INSIGHTS.gaps.title}
            action={spanKicker(INSIGHTS.gaps.span)}
          >
            <Gaps gaps={data.gaps} />
          </SectionCard>

          <div className="grid min-w-0 gap-4 md:grid-cols-2">
            <SectionCard
              title={INSIGHTS.distribution.categoryTitle}
              action={spanKicker(INSIGHTS.distribution.span)}
            >
              <BarList
                label={INSIGHTS.distribution.category}
                rows={data.distribution.by_category.map((x) => ({
                  value: x.key,
                  count: x.count,
                }))}
                name={(key) => keyWords(key, categoryPlural)}
              />
            </SectionCard>
            <SectionCard
              title={INSIGHTS.distribution.colorTitle}
              action={spanKicker(INSIGHTS.distribution.span)}
            >
              <BarList
                label={INSIGHTS.distribution.color}
                rows={data.distribution.by_color.map((x) => ({
                  value: x.key,
                  count: x.count,
                }))}
                name={(key) => (
                  <>
                    <Swatch color={key} />
                    {keyWords(key, (k) => k[0].toUpperCase() + k.slice(1))}
                  </>
                )}
              />
            </SectionCard>
          </div>
        </>
      )}
    </section>
  )
}
