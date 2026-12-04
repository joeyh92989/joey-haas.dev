import { useEffect, useState } from 'react'
import EmptyState from '../components/EmptyState.jsx'
import PageHeader from '../components/PageHeader.jsx'
import Scene from '../components/shelf3d/Scene.jsx'
import ShelfErrorBoundary from '../components/shelf3d/ShelfErrorBoundary.jsx'
import { shelf3dCopy } from '../content/shelf3d.js'
import { usePageTitle } from '../lib/usePageTitle.js'
import { hasWebGL } from '../lib/webgl.js'

/** The 3D shelf (#708), behind the `shelf3d` flag. */
export default function Shelf3D() {
  usePageTitle('3D shelf · My Shelf')
  const [webgl] = useState(hasWebGL)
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
      {webgl ? (
        <ShelfErrorBoundary fallback={fallback}>
          <Scene />
        </ShelfErrorBoundary>
      ) : (
        fallback
      )}
    </section>
  )
}
