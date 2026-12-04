import { useEffect } from 'react'
import PageHeader from '../components/PageHeader.jsx'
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
      <PageHeader title="3D shelf" lede="This view is still being built." />
    </section>
  )
}
