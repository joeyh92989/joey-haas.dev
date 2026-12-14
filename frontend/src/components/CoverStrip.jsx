import { useEffect, useState } from 'react'
import { readSnapshot } from '../lib/snapshot.js'
import CoverImage from './CoverImage.jsx'
import { COVER_STRIP } from './sharedClasses.js'

const STRIP_SIZE = 4

/**
 * The strip's slots are about 52x70, so IGDB's 90x128 `t_cover_small` is
 * enough; the stored `t_cover_big` is 264x352. Other hosts' URLs pass through.
 */
export function smallCover(url) {
  return typeof url === 'string'
    ? url.replace('/t_cover_big/', '/t_cover_small/')
    : url
}

/**
 * Four favourite covers from the build-time snapshot, for Home and Projects.
 *
 * Those pages make no API calls, so this reads the static snapshot and
 * renders nothing until it arrives, or at all when there is none: the card
 * around it still reads as text. The covers are decorative. The strip sits
 * inside or beside a link whose text already names the destination, so
 * repeating four titles to a screen reader would be noise, and a link per
 * cover would nest links.
 */
export default function CoverStrip() {
  const [covers, setCovers] = useState([])

  useEffect(() => {
    let cancelled = false
    // lib/shelf.js loads on demand: the strip waits for the snapshot anyway,
    // and a static import would put the shelf helpers in the entry chunk (#977).
    Promise.all([readSnapshot('items'), import('../lib/shelf.js')]).then(
      ([items, { topFavourites }]) => {
        if (!cancelled && items) setCovers(topFavourites(items, STRIP_SIZE))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  if (covers.length === 0) return null
  return (
    <span className={`cover-strip ${COVER_STRIP}`} aria-hidden="true">
      {covers.map((item) => (
        <CoverImage
          key={item.id}
          src={smallCover(item.cover_url)}
          type={item.type}
        />
      ))}
    </span>
  )
}
