import { useState } from 'react'
import { Link } from 'react-router'
import { AnswerButtons, AnswerStatus } from './AnswerControls.jsx'
import { adminCopy } from '../../../content/adminCopy.js'
import OutfitRows from '../../../components/OutfitRows.jsx'
import { NOT_THIS_REASONS, outfitReason } from '../../../lib/closet.js'
import {
  btn,
  chipBtn,
  closetCard,
  ROW_IN_FOR,
  ROW_STATUS_LINE,
  TODAY_ACTS,
  TODAY_CARD,
  TODAY_KICKER,
  TODAY_REASON,
  TODAY_WORN,
} from '../../../components/closetClasses.js'

/** The lead: the outfit board, the reason, and what to do with it. */
export default function OutfitCard({
  outfit,
  lockId,
  busy,
  wornState,
  saving,
  headingRef,
  onLock,
  onSave,
  onWore,
  onSaveLook,
  lookSaved,
  lookStatus,
  onChange,
  onSwap,
  onSwapSlot,
  onMatch,
  onNotThis,
  occasion,
  last,
  onAnswer,
  onUndo,
}) {
  const [asking, setAsking] = useState(false)
  const transient = outfit.garments.some((g) => g.transient)

  return (
    <>
      {/* One region, always mounted, so a screen reader hears each answer;
          the row's line is the sight of it. */}
      <p className="sr-only" role="status" data-answer-live>
        {wornState ? '' : (last?.text ?? '')}
      </p>
      <section
        className={`${closetCard} today-card ${TODAY_CARD}`}
        aria-labelledby="today-wear"
      >
        <p
          className={`today-kicker ${TODAY_KICKER}`}
          id="today-wear"
          tabIndex={-1}
          ref={headingRef}
        >
          {adminCopy.closetToday.wearThis}
        </p>
        {transient && !wornState && (
          <p className="m-0 text-[0.875rem] text-muted-foreground">
            {adminCopy.closetToday.answers.photoFirst}
          </p>
        )}
        <OutfitRows
          garments={outfit.garments}
          lockId={lockId}
          busy={busy}
          saving={saving}
          onLock={onLock}
          onSwap={onSwapSlot}
          onSave={onSave}
          answers={
            wornState || transient
              ? undefined
              : (tile) => (
                  <AnswerButtons
                    tile={tile}
                    occasion={occasion}
                    busy={busy}
                    onAnswer={onAnswer}
                  />
                )
          }
          inFor={
            wornState
              ? undefined
              : (tile) =>
                  last?.inFor && last.tileId === tile.id ? (
                    <span className={`outfit-row-in-for ${ROW_IN_FOR}`}>
                      {adminCopy.closetToday.answers.inFor(last.inFor)}
                    </span>
                  ) : null
          }
          status={
            wornState
              ? undefined
              : (tile) =>
                  last && last.tileId === tile.id ? (
                    <AnswerStatus last={last} busy={busy} onUndo={onUndo} />
                  ) : null
          }
        />
        {last &&
          !wornState &&
          !outfit.garments.some((g) => g.id === last.tileId) && (
            <AnswerStatus last={last} busy={busy} onUndo={onUndo} />
          )}
        <p className={`today-reason ${TODAY_REASON}`}>{outfitReason(outfit)}</p>
        {wornState ? (
          <p className={`today-worn ${TODAY_WORN}`}>
            <span>
              {wornState === 'this' ? 'Worn ✓' : 'Worn today: another outfit'}
            </span>
            <span aria-hidden="true"> · </span>
            <button type="button" className="link-button" onClick={onChange}>
              {adminCopy.closetToday.change}
            </button>
            <span aria-hidden="true"> · </span>
            {lookSaved ? (
              <span>{adminCopy.closetLooks.savedTo}</span>
            ) : (
              <button
                type="button"
                className="link-button"
                disabled={busy}
                onClick={onSaveLook}
              >
                {adminCopy.closetLooks.save}
              </button>
            )}
          </p>
        ) : (
          <div className={`today-acts ${TODAY_ACTS}`}>
            <button
              type="button"
              className={btn('primary')}
              disabled={busy || transient}
              onClick={onWore}
            >
              {adminCopy.closetToday.woreThis}
            </button>
            <button
              type="button"
              className={btn()}
              disabled={busy}
              onClick={onSwap}
            >
              {adminCopy.closetToday.swapPiece}
            </button>
            <button
              type="button"
              className={btn('ghost')}
              disabled={busy}
              onClick={onMatch}
            >
              {adminCopy.closetToday.matchThis}
            </button>
            <button
              type="button"
              className={btn('ghost')}
              aria-expanded={asking}
              disabled={busy}
              onClick={() => setAsking((open) => !open)}
            >
              {adminCopy.closetToday.notThis}
            </button>
            <button
              type="button"
              className={btn('ghost')}
              disabled={busy || transient || lookSaved}
              onClick={onSaveLook}
            >
              {lookSaved
                ? adminCopy.closetLooks.savedTo
                : adminCopy.closetLooks.save}
            </button>
          </div>
        )}

        {asking && !wornState && (
          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={adminCopy.closetToday.whyNotThis}
          >
            {NOT_THIS_REASONS.map((reason) => (
              <button
                key={reason.value}
                type="button"
                className={chipBtn}
                disabled={busy}
                onClick={() => {
                  setAsking(false)
                  onNotThis(reason.value)
                }}
              >
                {reason.label}
              </button>
            ))}
          </div>
        )}
      </section>
      {/* Always mounted, so the result is heard. */}
      <p
        className={lookStatus ? `m-0 ${ROW_STATUS_LINE}` : 'sr-only'}
        role="status"
        tabIndex={-1}
        data-look-status
      >
        {lookStatus && (
          <>
            <span>{lookStatus}</span>{' '}
            <Link to="/admin/closet/looks" className="underline">
              {adminCopy.closetLooks.seeLooks}
            </Link>
          </>
        )}
      </p>
    </>
  )
}
