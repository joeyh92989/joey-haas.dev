import { adminCopy } from '../content/adminCopy.js'
import AdminPageHeader from '../components/AdminPageHeader.jsx'
import FilterChips from '../components/FilterChips.jsx'
import WeatherStrip from '../components/WeatherStrip.jsx'
import FunnelPanel from '../components/FunnelTable.jsx'
import NeverRules from '../components/NeverRules.jsx'
import SaveLookSheet from '../components/SaveLookSheet.jsx'
import SwapSheet from '../components/SwapSheet.jsx'
import { STILL_PLANNING, WAKING_OR_PLANNING } from '../content/status.js'
import { SLOW_LOAD_AFTER_S, STILL_PLANNING_AFTER_S } from '../lib/waits.js'
import {
  OCCASION_LABELS,
  footnoteLine,
  photosLine,
  relaxedLines,
  sharedTopLine,
  shortLines,
} from '../lib/closet.js'
import {
  btn,
  closetCard,
  TODAY,
  TODAY_ALTS,
  TODAY_CARD,
  TODAY_FOOTNOTE,
  TODAY_KICKER,
  TODAY_REASON,
  TODAY_STATUS,
} from '../components/closetClasses.js'
import { useClosetToday } from '../features/closet/admin/useClosetToday.js'
import { MatchSheet } from '../features/closet/admin/MatchSheet.jsx'
import { OutfitAlt } from '../features/closet/admin/OutfitAlt.jsx'
import OutfitCard from '../features/closet/admin/OutfitCard.jsx'

/**
 * Today, at /admin/closet/today and the Closet area's home: the weather,
 * the occasion chips, the outfit to wear with two alternatives, and the
 * footnote. The nightly job stores a plan per occasion chip, so a chip
 * reads its stored plan and only a missing one costs a model call.
 *
 * Swap and Wear this instead change the outfit here only; Build around,
 * Match this and Not this re-plan once. Wore this records the outfit with
 * how it was chosen (`source`).
 */
export default function AdminClosetToday() {
  const {
    answer,
    lead,
    alternatives,
    choice,
    worn,
    busy,
    pending,
    error,
    retryable,
    elapsed,
    swapOpen,
    lookOpen,
    lookSaved,
    swapSlot,
    matchOpen,
    saving,
    tried,
    last,
    rulesKey,
    headingRef,
    plan,
    queueLine,
    wornState,
    lookTiles,
    lookKey,
    description,
    changeChoice,
    lock,
    tryNow,
    answerPiece,
    undoAnswer,
    matchGarment,
    matchPhoto,
    saveOwned,
    wore,
    wearInstead,
    swapped,
    notThis,
    setError,
    setRetryable,
    setAttempt,
    setChanging,
    setLookOpen,
    setSwapSlot,
    setSwapOpen,
    setMatchOpen,
    setLookSaved,
  } = useClosetToday()

  return (
    <section className={`today ${TODAY}`}>
      <AdminPageHeader
        title={adminCopy.closetToday.title}
        description={description}
      />

      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {retryable && !answer && error && (
        <button
          type="button"
          className={btn()}
          onClick={() => {
            setError(null)
            setRetryable(false)
            setAttempt((n) => n + 1)
          }}
        >
          {adminCopy.closetToday.retry}
        </button>
      )}
      {!answer && !error && (
        <p className="muted">
          <span role="status">
            {elapsed < SLOW_LOAD_AFTER_S ? 'Loading…' : WAKING_OR_PLANNING}
          </span>
          {/* The counter ticks every second: outside the live region. */}
          {elapsed >= SLOW_LOAD_AFTER_S && <span> · {elapsed} s</span>}
        </p>
      )}
      {!answer && !error && elapsed >= STILL_PLANNING_AFTER_S && (
        <p className="muted" role="status">
          {STILL_PLANNING}
        </p>
      )}
      <p className={`muted today-status ${TODAY_STATUS}`} role="status">
        {pending}
      </p>

      {answer && (
        <>
          {plan?.weather && <WeatherStrip weather={plan.weather} />}

          <FilterChips
            groups={[
              {
                key: 'occasion',
                label: 'Occasion',
                options: answer.occasions.map((value) => ({
                  value,
                  label: OCCASION_LABELS[value] ?? value,
                  count: null,
                })),
              },
            ]}
            toggles={[
              {
                key: 'bike',
                label: 'Bike',
                count: null,
                className: 'chip-modifier',
              },
            ]}
            togglesLabel="Getting there"
            labelled
            value={choice}
            onChange={changeChoice}
            disabled={busy}
          />

          {lead ? (
            <OutfitCard
              outfit={lead}
              lockId={plan?.lock}
              busy={busy}
              wornState={wornState}
              saving={saving}
              headingRef={headingRef}
              onLock={lock}
              onSave={saveOwned}
              onWore={wore}
              onSaveLook={() => setLookOpen(true)}
              lookSaved={lookSaved?.key === lookKey}
              lookStatus={
                lookSaved?.key === lookKey
                  ? adminCopy.closetLooks.saved(lookSaved.name)
                  : null
              }
              onChange={() => setChanging(true)}
              onSwap={() => {
                setSwapSlot(undefined)
                setSwapOpen(true)
              }}
              onSwapSlot={(slot) => {
                setSwapSlot(slot)
                setSwapOpen(true)
              }}
              onMatch={() => setMatchOpen(true)}
              onNotThis={notThis}
              occasion={choice.occasion}
              last={last}
              onAnswer={answerPiece}
              onUndo={undoAnswer}
            />
          ) : (
            <section className={`${closetCard} today-card ${TODAY_CARD}`}>
              <p className={`today-kicker ${TODAY_KICKER}`}>
                {adminCopy.closetToday.wearThis}
              </p>
              <p className={`today-reason ${TODAY_REASON}`}>
                {plan?.model_note ?? 'Nothing is planned for today yet.'}
              </p>
            </section>
          )}

          {lead && (
            <NeverRules occasion={choice.occasion} refreshKey={rulesKey} />
          )}

          {lead && alternatives.length > 0 && (
            <ul
              className={`today-alts ${TODAY_ALTS}`}
              aria-label={adminCopy.closetToday.alternatives}
            >
              {alternatives.map((outfit, index) => (
                <OutfitAlt
                  key={`${index}-${outfit.garments.map((g) => g.id).join('-')}`}
                  outfit={outfit}
                  busy={busy}
                  onWear={() => wearInstead(index)}
                />
              ))}
            </ul>
          )}

          {lead && <FunnelPanel plan={plan} />}

          {plan && (
            <footer className={`today-footnote ${TODAY_FOOTNOTE}`}>
              <p>{footnoteLine(plan, answer.planned_just_now)}</p>
              {[
                ...relaxedLines(plan),
                ...shortLines(plan),
                sharedTopLine(plan),
                photosLine(plan),
              ]
                .filter(Boolean)
                .map((line) => (
                  <p key={line}>{line}</p>
                ))}
              {lead && plan.model_note && <p>Model: {plan.model_note}</p>}
              {queueLine && <p>{queueLine}</p>}
              {answer.queue_state === 'waiting' && (
                <button
                  type="button"
                  className={btn('ghost', 'sm')}
                  disabled={busy}
                  onClick={tryNow}
                >
                  {adminCopy.closetToday.tryNow}
                </button>
              )}
              {tried && <p aria-live="polite">{tried}</p>}
            </footer>
          )}

          <SwapSheet
            open={swapOpen}
            outfit={lead}
            occasion={choice.occasion}
            bike={choice.bike}
            slot={swapSlot}
            onClose={() => setSwapOpen(false)}
            onChoose={swapped}
          />
          {lead && (
            <SaveLookSheet
              open={lookOpen}
              tiles={lookTiles}
              entry={
                wornState === 'other'
                  ? { occasion: worn.occasion, bike: worn.bike }
                  : choice
              }
              onClose={() => setLookOpen(false)}
              onSaved={(look) => {
                setLookOpen(false)
                setLookSaved({ key: lookKey, name: look.name })
                // The opener is disabled or replaced now, so the status line
                // takes the focus and says what happened.
                setTimeout(
                  () => document.querySelector('[data-look-status]')?.focus(),
                  0,
                )
              }}
            />
          )}
          <MatchSheet
            open={matchOpen}
            onClose={() => setMatchOpen(false)}
            onGarment={matchGarment}
            onPhoto={matchPhoto}
          />
        </>
      )}
    </section>
  )
}
