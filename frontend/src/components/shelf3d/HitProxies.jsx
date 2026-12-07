import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { useShelfSelectionState } from './SelectionContext.jsx'
import {
  buildHitProxies,
  createProxyHandlers,
  proxyEntries,
} from './room/hitProxies.js'

/**
 * The whole-room view's clickable props (#757): invisible boxes over the TV,
 * the console and the tally board (`room/hitProxies.js`). Hovering one shows
 * its name above the pointer, with a pointer cursor; a click calls
 * `onTarget(id)` and does not deselect (R3F only calls the canvas's
 * `onPointerMissed` when nothing with a handler was hit, and a proxy is one).
 * The bookcase's cases are not proxied: they take their own hover and click
 * (`RoomCases`), so they slide under the pointer in the whole room too.
 *
 * Mount it only in the whole-room view, on a desktop, with no case shown;
 * the label element is the stage's (`labelRef`), written without a React render.
 *
 * @param {object} props
 * @param {Record<string, string>} props.labels Hover text by proxy id.
 * @param {(id: string) => void} props.onTarget
 * @param {{ current: HTMLElement|null }} props.labelRef
 */
function Proxies({ labels, onTarget, labelRef }) {
  const [group] = useState(() => new THREE.Group())
  const entries = useMemo(() => proxyEntries(), [])

  useEffect(() => {
    const built = buildHitProxies(entries, group)
    return built.dispose
  }, [entries, group])

  // `getLabel` reads the ref when an event fires, never in render.
  const handlers = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      createProxyHandlers({
        labels,
        getLabel: () => labelRef?.current ?? null,
        onTarget,
      }),
    [labels, labelRef, onTarget],
  )
  // Leaving the view (a click, a selection) leaves nothing hovered behind.
  useEffect(() => handlers.clear, [handlers])

  return <primitive object={group} {...handlers} />
}

/**
 * The proxies where they apply: the whole-room view (`active`) with no case
 * shown (a shown case's click is its own, and a click elsewhere deselects).
 * Takes `Proxies`' props, and `active`.
 */
export default function HitProxies({ active, ...props }) {
  const { selectedId } = useShelfSelectionState()
  if (!active || selectedId != null) return null
  return <Proxies {...props} />
}
