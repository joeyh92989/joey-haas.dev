import { useEffect, useState } from 'react'

/** How often the overlay re-reads the canvas's numbers, in ms. */
const POLL_MS = 500

/**
 * The quality overlay behind `?hud=1`: frames a second while frames are
 * being drawn (the canvas renders on demand: after a second with no frame it says idle), draw calls and triangles of the last frame (every pass counted),
 * render targets, the tier and the pixel ratio. Plain DOM over the canvas in
 * the site's own tokens. It polls the stats channel from `useQuality` twice a
 * second; it never touches the canvas, so it asks for no frames. Renders
 * nothing unless `show` is true, and then costs no timer either.
 *
 * @param {object} props
 * @param {boolean} props.show
 * @param {{ get: () => object }} props.stats The channel from `useQuality`.
 * @param {string} props.tier The tier's name.
 * @param {boolean} props.pinned True when `?q=` pins the tier.
 */
export default function QualityHud({ show, stats, tier, pinned }) {
  const [reading, setReading] = useState(stats.get())
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!show) return undefined
    const read = () => {
      setNow(performance.now())
      setReading((last) => {
        const next = stats.get()
        return next === last ? last : next
      })
    }
    read()
    const timer = setInterval(read, POLL_MS)
    return () => clearInterval(timer)
  }, [show, stats])
  if (!show) return null
  const rows = [
    [
      'fps',
      reading.fps === null || now - (reading.at ?? 0) > 1000
        ? 'idle'
        : reading.fps,
    ],
    ['draw calls', reading.calls],
    ['triangles', `${Math.round(reading.triangles / 1000)}k`],
    ['render targets', reading.targets],
    ['tier', pinned ? `${tier} (pinned)` : tier],
    ['pixel ratio', reading.pixelRatio],
  ]
  return (
    <dl
      data-testid="quality-hud"
      aria-label="Rendering stats"
      className="pointer-events-none absolute left-2 top-[4.25rem] z-10 m-0 grid grid-cols-[auto_auto] gap-x-3 rounded border border-border bg-card/90 px-2 py-1.5 font-mono text-xs text-foreground"
    >
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="m-0 text-right">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
