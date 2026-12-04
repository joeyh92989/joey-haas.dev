import { useEffect, useMemo, useState } from 'react'
import EmptyState from '../components/EmptyState.jsx'
import LoadState from '../components/LoadState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import Scene from '../components/shelf3d/Scene.jsx'
import ShelfErrorBoundary from '../components/shelf3d/ShelfErrorBoundary.jsx'
import { shelf3dCopy } from '../content/shelf3d.js'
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
          <ShelfErrorBoundary fallback={fallback}>
            <div
              ref={stage}
              className="aspect-[3/4] max-h-[75vh] w-full md:aspect-[4/3]"
            >
              <Scene layout={layout} items={visible} numbers={numbers} />
            </div>
          </ShelfErrorBoundary>
        </>
      )}
    </section>
  )
}
