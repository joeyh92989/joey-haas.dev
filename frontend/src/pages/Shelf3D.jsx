import { useEffect } from 'react'
import { usePageTitle } from '../lib/usePageTitle.js'

/** Placeholder for the 3D shelf (#708), behind the `shelf3d` flag. */
export default function Shelf3D() {
  usePageTitle('3D shelf · My Shelf')
  useEffect(() => {
    const tag = document.createElement('meta')
    tag.name = 'robots'
    tag.content = 'noindex'
    document.head.appendChild(tag)
    return () => tag.remove()
  }, [])
  return (
    <section>
      <h1>3D shelf</h1>
      <p className="prose">This view is still being built.</p>
    </section>
  )
}
