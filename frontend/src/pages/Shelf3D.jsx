import { useEffect, useMemo, useState } from 'react'
import { Button } from '../components/ui/button.jsx'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import Scene from '../components/shelf3d/Scene.jsx'
import ShelfErrorBoundary from '../components/shelf3d/ShelfErrorBoundary.jsx'
import { shelf3dCopy, shelf3dPresets } from '../content/shelf3d.js'
import { SelectionProvider } from '../components/shelf3d/SelectionContext.jsx'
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
                ref={stage}
                className="aspect-[3/4] max-h-[75vh] w-full md:aspect-[4/3]"
              >
                <Scene
                  layout={layout}
                  items={visible}
                  numbers={numbers}
                  preset={preset}
                />
              </div>
            </ShelfErrorBoundary>
          </SelectionProvider>
        </>
      )}
    </section>
  )
}
