import JustFinishedChip from '../../components/JustFinishedChip.jsx'
import Lane from '../../components/Lane.jsx'
import SkippedToast from '../../components/SkippedToast.jsx'
import TonightAlt from '../../components/TonightAlt.jsx'
import TonightLead from '../../components/TonightLead.jsx'
import ContinueCard from '../../components/ContinueCard.jsx'
import PickList from '../../components/PickList.jsx'
import WrapUpSheet from '../../components/WrapUpSheet.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import { ACTION_ERROR } from '../../content/status.js'
import { itemRowPath } from '../../lib/spinePaths.js'
import {
  NEXT_H2,
  NEXT_SECTION,
  TONIGHT_ALTS,
  TONIGHT_ALTS_H,
  TONIGHT_CONTINUING,
  TONIGHT_OWNER_NOTE,
  TONIGHT_SECTION,
  TONIGHT_SPLIT,
} from '../../components/tonightClasses.js'
import { copy } from './nextLib.js'
import { useTonight } from './useTonight.js'

/** Tonight (Tonight picks spec): the cards, lanes and Wrap up sheet; its state is in useTonight. */
export function Tonight({ tonight, signedIn, onRefresh, onLead }) {
  const {
    section,
    error,
    note,
    announcement,
    setWrap,
    wrap,
    wrapDone,
    today,
    cards,
    leading,
    skipped,
    open,
    upNext,
    lead,
    alts,
    split,
    laneOpen,
    owner,
    laneOwner,
    cardOwner,
    play,
    skip,
    unpin,
    undo,
  } = useTonight({ tonight, signedIn, onRefresh, onLead })
  return (
    <section
      className={`next-section tonight ${NEXT_SECTION} ${TONIGHT_SECTION}${split ? ` tonight-split ${TONIGHT_SPLIT}` : ''}`}
      aria-labelledby="next-tonight"
      ref={section}
    >
      <h2 id="next-tonight" className={NEXT_H2} tabIndex={-1}>
        {copy.sections.tonight}
      </h2>
      {!leading && tonight.last_finish && (
        <JustFinishedChip finish={tonight.last_finish} />
      )}
      {leading ? (
        <>
          <ul className={`tonight-continuing ${TONIGHT_CONTINUING}`}>
            {cards.map((card) =>
              skipped.includes(card.item_id) ? (
                <SkippedToast key={card.item_id} pick={card} onUndo={undo} />
              ) : (
                <ContinueCard
                  key={card.item_id}
                  card={card}
                  to={itemRowPath(card)}
                  loggedToday={card.last_played_on === today}
                  {...cardOwner}
                />
              ),
            )}
          </ul>
          <PickList
            picks={open}
            upNext={upNext}
            skipped={skipped}
            onUndo={undo}
            {...owner}
          />
        </>
      ) : (
        <>
          <div className="tonight-main">
            {cards.length > 0 && (
              <ul className={`tonight-continuing ${TONIGHT_CONTINUING}`}>
                {cards.map((card) => (
                  <SkippedToast key={card.item_id} pick={card} onUndo={undo} />
                ))}
              </ul>
            )}
            {lead ? (
              <TonightLead
                key={lead.item_id}
                pick={lead}
                pinned={Boolean(upNext)}
                signedIn={signedIn}
                onPlay={play}
                onSkip={skip}
                onUnpin={unpin}
              />
            ) : tonight.picks.length === 0 ? (
              <EmptyState
                title={
                  <>
                    {copy.empty.games.before}{' '}
                    <a href="#pick-for-me">{copy.empty.games.link}</a>
                    {copy.empty.games.after}
                  </>
                }
              />
            ) : (
              <p className="muted">{copy.empty.upNext}</p>
            )}
          </div>
          {alts.length > 0 && (
            <div className="tonight-more">
              {alts.some((pick) => !skipped.includes(pick.item_id)) && (
                <p className={`tonight-alts-h ${TONIGHT_ALTS_H}`}>
                  <span>
                    {upNext ? copy.tonight.otherPicks : copy.tonight.orInstead}
                  </span>
                  <span className="muted">{copy.tonight.pickedLive}</span>
                </p>
              )}
              <ul className={`tonight-alts ${TONIGHT_ALTS}`}>
                {alts.map((pick) =>
                  skipped.includes(pick.item_id) ? (
                    <SkippedToast
                      key={pick.item_id}
                      pick={pick}
                      onUndo={undo}
                    />
                  ) : (
                    <TonightAlt key={pick.item_id} pick={pick} {...owner} />
                  ),
                )}
              </ul>
            </div>
          )}
        </>
      )}
      <div className="tonight-lanes">
        <Lane
          title={copy.tonight.readNext}
          caption={copy.tonight.readNextCaption}
          verb={copy.tonight.readTonight}
          picks={laneOpen(tonight.read_next)}
          {...laneOwner}
        />
        <Lane
          title={copy.tonight.watchNext}
          caption={copy.tonight.watchNextCaption}
          verb={copy.tonight.watchTonight}
          picks={laneOpen(tonight.watch_next)}
          {...laneOwner}
        />
      </div>
      {(error || note) && (
        <p className="admin-error" role="alert">
          {error ? ACTION_ERROR : note}
        </p>
      )}
      {signedIn && (
        <>
          <p className={`tonight-owner-note ${TONIGHT_OWNER_NOTE}`}>
            {copy.tonight.ownerNote}
          </p>
          <p className="visually-hidden" role="status">
            {announcement}
          </p>
          <WrapUpSheet
            subject={wrap}
            onClose={() => setWrap(null)}
            onDone={wrapDone}
          />
        </>
      )}
    </section>
  )
}
