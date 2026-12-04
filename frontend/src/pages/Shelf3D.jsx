import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../components/ui/button.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import InspectDrawer from '../components/shelf3d/InspectDrawer.jsx'
import SceneView from '../components/shelf3d/Scene.jsx'
import ShelfErrorBoundary from '../components/shelf3d/ShelfErrorBoundary.jsx'
import { shelf3dCopy, shelf3dPresets } from '../content/shelf3d.js'
import ShelfList from '../components/shelf3d/ShelfList.jsx'
import {
  SelectionProvider,
  useShelfSelection,
} from '../components/shelf3d/SelectionContext.jsx'
import { presetCounts } from '../lib/shelf3dCamera.js'
import { layoutShelf } from '../lib/shelf3dLayout.js'
import { useElementAspect } from '../lib/useElementAspect.js'
import { useGamesShelf } from '../lib/useGamesShelf.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { hasWebGL } from '../lib/webgl.js'

/** The 3D shelf (#708), behind the `shelf3d` flag. */
export default function Shelf3D() {
  usePageTitle('3D shelf · My Shelf')
  const [webgl] = useState(hasWebGL)
  const { itemsRead, failed, liveItems, retry, visible, numbers } =
    useGamesShelf()
  const [stage, aspect] = useElementAspect()
  const [preset, setPreset] = useState(null)
  const counts = presetCounts(visible)
  // Keyed on what the layout reads, not on `visible`'s identity (a fresh array
  // every render), so the slots keep their identity and memo(Case) hits.
  const layoutKey = visible
    .map((i) => [i.id, i.platform, i.disc_format, i.status, i.favorite].join())
    .join('|')
  const layout = useMemo(
    () => layoutShelf(visible, { aspect }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey, aspect],
  )
  useEffect(() => {
    const tag = document.createElement('meta')
    tag.name = 'robots'
    tag.content = 'noindex'
    document.head.appendChild(tag)
    return () => tag.remove()
  }, [])
  const fallback = (
    <EmptyState
      title={shelf3dCopy.fallbackTitle}
      line={shelf3dCopy.fallbackLine}
      action={{
        label: shelf3dCopy.fallbackAction,
        to: shelf3dCopy.fallbackTo,
      }}
    />
  )
  return (
    <section>
      <PageHeader title="3D shelf" lede={shelf3dCopy.lede} />
      {!webgl ? (
        fallback
      ) : !itemsRead.data ? (
        <LoadState loading={!failed} failed={failed} onRetry={retry} />
      ) : (
        <>
          <LoadState failed={failed} stale live={liveItems} onRetry={retry} />
          <SelectionProvider>
            <ShelfBody
              visible={visible}
              numbers={numbers}
              layout={layout}
              stage={stage}
              counts={counts}
              preset={preset}
              setPreset={setPreset}
              fallback={fallback}
            />
          </SelectionProvider>
        </>
      )}
    </section>
  )
}

const STAGE_ID = 'shelf3d-stage'
const LIST_ID = 'shelf3d-list'
const TITLE_ID = 'shelf3d-drawer-title'

// Memoised: ShelfBody re-renders on every hover (it reads the selection
// context), and the canvas tree only needs to follow its own props.
const Scene = memo(SceneView)

/**
 * The page's body, inside the selection provider: the canvas, and beside it
 * (below it on a phone) the drawer and the list, all on one selection.
 */
function ShelfBody({
  visible,
  numbers,
  layout,
  stage,
  counts,
  preset,
  setPreset,
  fallback,
}) {
  const { selectedId, select, deselect } = useShelfSelection()
  // Where focus goes back to on close: the list after a list selection, the
  // canvas wrapper after a press on the canvas.
  const origin = useRef('stage')
  const index = visible.findIndex((item) => item.id === selectedId)
  const selected = index >= 0 ? visible[index] : null
  // A selection whose game left the visible list would reopen its drawer if
  // the game came back; clear it.
  const dangling = selectedId !== null && index < 0
  useEffect(() => {
    if (dangling) deselect()
  }, [dangling, deselect])

  function focusList() {
    document.getElementById(LIST_ID)?.focus()
  }

  return (
    <>
      <a
        className="skip-link"
        href={`#${LIST_ID}`}
        onClick={(event) => {
          event.preventDefault()
          focusList()
        }}
      >
        {shelf3dCopy.skipLink}
      </a>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_22rem] md:items-start">
        <div className="min-w-0">
          <div
            role="group"
            aria-label={shelf3dCopy.presetsLabel}
            className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1"
          >
            {shelf3dPresets.map(({ name, label, empty }) => {
              const none = counts[name] === 0
              return (
                <span key={name} className="inline-flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={none}
                    aria-pressed={(preset?.name ?? 'all') === name}
                    onClick={() =>
                      setPreset((p) => ({ name, n: (p?.n ?? 0) + 1 }))
                    }
                  >
                    {label}
                  </Button>
                  {none && (
                    <span className="text-sm text-muted-foreground">
                      {empty}
                    </span>
                  )}
                </span>
              )
            })}
          </div>
          <ShelfErrorBoundary fallback={fallback}>
            <div
              id={STAGE_ID}
              ref={stage}
              tabIndex={-1}
              onPointerDown={() => {
                origin.current = 'stage'
              }}
              className="aspect-[3/4] max-h-[75vh] w-full focus:outline-none md:aspect-[4/3]"
            >
              <Scene
                layout={layout}
                items={visible}
                numbers={numbers}
                preset={preset}
              />
            </div>
          </ShelfErrorBoundary>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {selected && (
            <InspectDrawer
              item={selected}
              number={numbers.get(selected.id)}
              prevId={index > 0 ? visible[index - 1].id : null}
              nextId={index < visible.length - 1 ? visible[index + 1].id : null}
              focusOnMount={false}
              onSelect={select}
              onClose={deselect}
              returnFocus={() => {
                if (origin.current === 'list') focusList()
                else document.getElementById(STAGE_ID)?.focus()
              }}
            />
          )}
          <ShelfList
            items={visible}
            numbers={numbers}
            selectedId={selectedId}
            onSelect={(id) => {
              origin.current = 'list'
              select(id)
            }}
            onOpen={() => {
              origin.current = 'list'
              document.getElementById(TITLE_ID)?.focus()
            }}
          />
        </div>
      </div>
    </>
  )
}
