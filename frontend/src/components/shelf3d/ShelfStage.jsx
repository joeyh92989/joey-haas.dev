import { memo } from 'react'
import EmptyState from '../EmptyState.jsx'
import { BrowseContext } from './RoomStageUi.jsx'
import RoomPoster from './RoomPoster.jsx'
import RoomSceneView from './RoomScene.jsx'
import ShelfErrorBoundary from './ShelfErrorBoundary.jsx'
import { STAGE_ID } from './useShelfBody.js'
import { spine } from '../../content/spine.js'
import { cn } from '../../lib/utils.js'

/** The 3D shelf page's stage: the canvas (or poster), and its empty state. */

// Memoised: ShelfBody re-renders on every hover (it reads the selection
// context), and the canvas tree only needs to follow its own props.
const RoomScene = memo(RoomSceneView)

export default function ShelfStage({ body }) {
  const {
    shelf,
    matched,
    ordered,
    roomItems,
    plan,
    sections,
    target,
    zoomOff,
    visible,
    numbers,
    stage,
    poster,
    quality,
    onPoster,
    onLost,
    fallback,
    lampOn,
    onLamp,
    roomLight,
    railed,
    hoverLabels,
    pickTarget,
    want,
    openWant,
    wantShown,
    crtDaily,
    figures,
    origin: originRef,
    canvasLayer,
    canvasReady,
    closeWantSheet,
    games,
    clearAll,
  } = body
  // The stage is full width at 16:9 (3:4 on a phone), and the sheet overlays
  // its right edge from lg up (a bottom sheet below).
  return (
    <BrowseContext.Provider value={closeWantSheet}>
      <ShelfErrorBoundary fallback={fallback}>
        <div
          id={STAGE_ID}
          ref={stage}
          tabIndex={-1}
          onPointerDown={() => {
            originRef.current = 'stage'
          }}
          className="relative aspect-[3/4] w-full focus:outline-none md:aspect-video"
        >
          {poster ? (
            <RoomPoster />
          ) : (
            <>
              {/* In the box from the first paint, so the page does not grow
                when the canvas arrives: a plain panel. The poster is only for
                a device that will not run the canvas; here it would download
                the fallback image and say "3D is off" under a canvas that is
                about to fade in. */}
              <div aria-hidden="true" className="absolute inset-0">
                <div className="h-full w-full bg-muted" />
              </div>
              <div
                ref={canvasLayer}
                className={cn(
                  'absolute inset-0 transition-opacity duration-300 motion-reduce:transition-none',
                  canvasReady ? 'opacity-100' : 'opacity-0',
                )}
              >
                <RoomScene
                  items={zoomOff ? ordered : roomItems}
                  plan={zoomOff ? null : plan}
                  target={target}
                  onTarget={zoomOff ? undefined : pickTarget}
                  sections={sections}
                  labels={hoverLabels}
                  numbers={numbers}
                  matched={matched}
                  dimFinished={shelf.dim}
                  figures={figures}
                  wantCounts={want?.counts ?? null}
                  onWant={openWant}
                  wantOpen={wantShown}
                  staged={zoomOff}
                  lampOn={lampOn}
                  onLamp={onLamp}
                  light={quality.themeLight ? null : roomLight.preset}
                  lampInBar={railed && target != null}
                  onDaily={crtDaily}
                  quality={quality}
                  onPoster={onPoster}
                  onLost={onLost}
                />
              </div>
            </>
          )}
          {/* Nothing matches: say so on the stage, with the cards page's words
            and Clear. Visual only (no live region): the list below keeps the
            announced empty state. */}
          {visible.length === 0 && (
            <div
              data-stage-empty
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4"
            >
              <div className="pointer-events-auto max-w-md">
                <EmptyState
                  title={
                    shelf.query.trim()
                      ? games.noMatchSearch(shelf.query.trim())
                      : games.noMatch
                  }
                  action={{ label: spine.shelf.clear, onClick: clearAll }}
                />
              </div>
            </div>
          )}
        </div>
      </ShelfErrorBoundary>
    </BrowseContext.Provider>
  )
}
