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
  INSIGHT_FIGURE,
  INSIGHT_NOTE,
  INSIGHT_PAIR,
  RECOVERED_AMOUNT,
  RECOVERED_BAR_ROW,
  RECOVERED_BODY,
  RECOVERED_BOTH,
  RECOVERED_COUNT,
  RECOVERED_ROW,
  RECOVERED_SPLIT,
  RECOVERED_TOTAL,
} from '../components/closetClasses.js'
import { TOUR_BAR, TOUR_BAR_FILL } from '../components/tourClasses.js'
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

/** The Rotation card's header holds the range chips; Unworn value matches it. */
const HEADER_MIN = 'min-h-13 max-[700px]:min-h-17'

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
  if (!FAMILIES.has(color)) return null
  return (
    <span
      aria-hidden="true"
      className="mr-2 inline-block size-3 flex-none rounded-xs border border-line align-[-1px]"
      style={{ background: `var(--gc-${color})` }}
    />
  )
}

/** One ladder row: the piece, its price over its wears, its cost per wear. */
function entry(row, first) {
  return (
    <li
      key={row.id}
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-2 ${first ? 'border-t-0' : 'border-t border-line-card'}`}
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
}

/**
 * Cost per wear: the lowest and highest pieces on one ladder. Best and
 * worst are merged and each piece kept once. When the route holds more
 * priced pieces than that (`priced`), the middle is not listed and the two
 * ends keep a break between them; otherwise it is one list, lowest first.
 */
function Ladder({ cost }) {
  const byWear = (a, b) => Number(a.per_wear) - Number(b.per_wear)
  const unique = (rows) =>
    rows.filter((row, at) => rows.findIndex((x) => x.id === row.id) === at)
  const all = unique([...cost.best, ...cost.worst])
  const split = cost.priced > all.length
  const head = unique(cost.best).sort(byWear)
  const headIds = new Set(head.map((row) => row.id))
  const tail = unique(cost.worst)
    .filter((row) => !headIds.has(row.id))
    .sort(byWear)
  const kicker = (words) => (
    <li key={words} className="kicker mt-2 first:mt-0">
      {words}
    </li>
  )
  return (
    <ul aria-label={INSIGHTS.cost.ladder} className="m-0 list-none p-0">
      {split ? (
        <>
          {kicker(INSIGHTS.cost.best)}
          {head.map((row, at) => entry(row, at === 0))}
          <li className="my-2 border-y border-dashed border-line-card py-2 text-center text-[0.8125rem] text-(color:--text-3)">
            {INSIGHTS.cost.skipped}
          </li>
          {kicker(INSIGHTS.cost.worst)}
          {tail.map((row, at) => entry(row, at === 0))}
        </>
      ) : (
        all.sort(byWear).map((row, at) => entry(row, at === 0))
      )}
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
          <span className="pl-1">
            <GarmentLink garment={row} />
          </span>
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
        <p className={INSIGHT_NOTE}>
          {INSIGHTS.gaps.read(gaps.plans_read, gaps.plans_skipped)}
        </p>
      )}
    </>
  )
}

/**
 * What was paid against what came back, as two bars on the scale of the
 * larger. Hidden from a screen reader: the sentence above says both amounts.
 */
function BothBars({ soldFor, paidFor }) {
  const words = INSIGHTS.recovered
  const top = Math.max(Number(soldFor), Number(paidFor)) || 1
  // At least 2%, so a small amount beside a large one still shows.
  const width = (amount) =>
    `${Math.max(2, Math.round((Number(amount) / top) * 100))}%`
  return (
    <ul aria-hidden="true" className="m-0 list-none p-0">
      {[
        [words.soldFor, soldFor],
        [words.paid, paidFor],
      ].map(([label, amount]) => (
        <li key={label} className={RECOVERED_BAR_ROW}>
          <span>{label}</span>
          <span className={TOUR_BAR}>
            <span className={TOUR_BAR_FILL} style={{ width: width(amount) }} />
          </span>
          <span className={RECOVERED_AMOUNT}>{money(amount)}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * Recovered: what the sold pieces brought back, all time. A ledger, then the
 * bars when a sale has both a sale price and a price paid. With every sale
 * unpriced it says so instead.
 */
function Recovered({ recovered }) {
  const words = INSIGHTS.recovered
  const { sales, unpriced, paired } = recovered
  const rows = [
    [words.sales, words.count(sales), RECOVERED_COUNT],
    [words.priced, words.count(sales - unpriced), RECOVERED_COUNT],
    unpriced > 0 && [words.unpriced, words.count(unpriced), RECOVERED_COUNT],
    [words.total, money(recovered.recovered), RECOVERED_TOTAL],
  ].filter(Boolean)
  return (
    <SectionCard title={words.title} action={spanKicker(words.span)}>
      {unpriced === sales ? (
        <>
          <p className="m-0">{words.allUnpriced(sales)}</p>
          <p className={INSIGHT_NOTE}>{words.addPrice}</p>
        </>
      ) : (
        <div className={paired > 0 ? RECOVERED_SPLIT : RECOVERED_BODY}>
          <ul aria-label={words.ledger} className="m-0 list-none p-0">
            {rows.map(([label, value, look]) => (
              <li key={label} className={RECOVERED_ROW}>
                <span>{label}</span>
                <span className={look}>{value}</span>
              </li>
            ))}
          </ul>
          {paired > 0 && (
            <div className={RECOVERED_BOTH}>
              <p className="m-0 mb-2 text-sm">
                {words.both(
                  paired,
                  sales,
                  recovered.sold_for,
                  recovered.paid_for,
                )}
              </p>
              <BothBars
                soldFor={recovered.sold_for}
                paidFor={recovered.paid_for}
              />
            </div>
          )}
        </div>
      )}
    </SectionCard>
  )
}

/**
 * `/admin/closet/insights`: cost per wear, rotation, what is worn most and
 * least, the unworn value, what the closet holds, the slots the planner
 * found short and what sold pieces brought back, from one `GET /api/closet/insights`. Only Rotation reads the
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
  // No read is in flight: the last one asked for has settled (`aria-busy`).
  const [idle, setIdle] = useState(false)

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
        setIdle(true)
      })
      .catch((failure) => {
        if (controller.signal.aborted) return
        setEnded(refused(failure))
        setError(INSIGHTS.loadFailed)
        setIdle(true)
      })
    return () => controller.abort()
  }, [days, attempt])

  const changeWindow = useCallback(
    (next) => {
      setError(null)
      setIdle(false)
      setParams(next === DEFAULT_WINDOW ? {} : { window: next }, {
        replace: true,
      })
    },
    [setParams],
  )

  const retry = useCallback(() => {
    setError(null)
    setIdle(false)
    setAttempt((n) => n + 1)
  }, [])

  // A first read, or a refetch for another window, is in flight.
  const busy = !idle
  const cost = data?.cost_per_wear
  const noPrices = data && cost.priced === 0 && data.unworn.priced === 0
  const percent = data && Math.round(data.rotation.ratio * 100)

  return (
    <section className="grid gap-4" aria-busy={busy}>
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
          <div className={INSIGHT_PAIR}>
            <SectionCard
              title={INSIGHTS.rotation.title}
              headerClassName={HEADER_MIN}
              action={
                <RangeControl
                  value={days}
                  onChange={changeWindow}
                  ranges={INSIGHTS.windows}
                />
              }
            >
              <p className={INSIGHT_FIGURE}>{percent}%</p>
              <p className="m-0 mt-2 mb-3 text-sm text-(color:--text-2)">
                {INSIGHTS.rotation.worn(
                  data.rotation.worn,
                  data.rotation.active,
                )}
              </p>
              <p className="kicker m-0 mb-3">
                {INSIGHTS.rotation.span(data.window)}
              </p>
              <BarRow
                label={INSIGHTS.rotation.bar}
                value={percent}
                showValue={false}
              />
            </SectionCard>

            <SectionCard
              title={INSIGHTS.unworn.title}
              headerClassName={HEADER_MIN}
              action={spanKicker(INSIGHTS.unworn.span)}
            >
              {noPrices ? (
                <EmptyState
                  title={INSIGHTS.empty.noPrices}
                  action={INSIGHTS.empty.noPricesAction}
                />
              ) : (
                <>
                  <p className={INSIGHT_FIGURE}>{money(data.unworn.value)}</p>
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
            {noPrices ? (
              <EmptyState
                title={INSIGHTS.empty.noPrices}
                action={INSIGHTS.empty.noPricesAction}
              />
            ) : !cost.best.length && !cost.worst.length ? (
              <p className="muted">{INSIGHTS.cost.noneWorn}</p>
            ) : (
              <>
                <Ladder cost={cost} />
                {cost.unpriced > 0 && (
                  <p className={INSIGHT_NOTE}>
                    {INSIGHTS.cost.unpriced(cost.unpriced)}
                  </p>
                )}
              </>
            )}
          </SectionCard>

          <div className={INSIGHT_PAIR}>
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

          <div className={INSIGHT_PAIR}>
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

      {/* Last, and outside the block above: sold pieces are not active. An
          API from before the block sends none. */}
      {data?.recovered?.sales > 0 && <Recovered recovered={data.recovered} />}
    </section>
  )
}
