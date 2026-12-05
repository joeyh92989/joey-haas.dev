import { useThree } from '@react-three/fiber'
import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { useShelfSelectionState } from './SelectionContext.jsx'
import {
  buildBrackets,
  buildHitProxies,
  createProxyHandlers,
  proxyEntries,
  unionBox,
} from './room/hitProxies.js'

/**
 * The whole-room view's clickable places (#757): invisible boxes over each
 * prop and each bookcase section (`room/hitProxies.js`). Hovering one draws
 * corner brackets and shows its name beside the pointer, with a pointer
 * cursor; a click calls `onTarget(id)` and does not deselect (R3F only calls
 * the canvas's `onPointerMissed` when nothing with a handler was hit, and a
 * proxy is one). The proxy that is nearest takes the event, so a case behind
 * it is never hovered or picked from here: that is the point, spines are
 * texture at this distance.
 *
 * Mount it only in the whole-room view, on a desktop, with no case shown;
 * the label element is the stage's (`labelRef`), written without a React render.
 *
 * @param {object} props
 * @param {object|null} props.plan `planBookcase`'s result.
 * @param {Array} props.sections `bookcaseSections(plan)`.
 * @param {Record<string, string>} props.labels Hover text by proxy id.
 * @param {(id: string) => void} props.onTarget
 * @param {{ current: HTMLElement|null }} props.labelRef
 * @param {string|number} [props.color] The cue's colour.
 */
function Proxies({
  plan,
  sections,
  labels,
  onTarget,
  labelRef,
  color = 0xffd84a,
}) {
  const invalidate = useThree((s) => s.invalidate)
  const [group] = useState(() => new THREE.Group())
  const [cue] = useState(() => buildBrackets(color))
  const entries = useMemo(() => proxyEntries(plan, sections), [plan, sections])
  const boxes = useMemo(
    () => new Map(entries.map((e) => [e.id, unionBox(e.boxes)])),
    [entries],
  )

  useEffect(() => {
    const built = buildHitProxies(entries, group)
    return built.dispose
  }, [entries, group])

  useEffect(() => {
    cue.setColor(color)
    invalidate()
  }, [cue, color, invalidate])
  useEffect(() => () => cue.dispose(), [cue])

  // `getLabel` reads the ref when an event fires, never in render.
  const handlers = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      createProxyHandlers({
        cue,
        boxes,
        labels,
        getLabel: () => labelRef?.current ?? null,
        invalidate,
        onTarget,
      }),
    [cue, boxes, labels, labelRef, invalidate, onTarget],
  )
  // Leaving the view (a click, a selection) leaves nothing hovered behind.
  useEffect(() => handlers.clear, [handlers])

  return (
    <primitive object={group} {...handlers}>
      <primitive object={cue.lines} />
    </primitive>
  )
}

/**
 * The proxies where they apply: the whole-room view (`active`) with no case
 * shown (a shown case's click is its own, and a click elsewhere deselects).
 * Takes `Proxies`' props, and `active`.
 */
export default function HitProxies({ active, ...props }) {
  const { selectedId } = useShelfSelectionState()
  if (!active || selectedId != null || !props.plan) return null
  return <Proxies {...props} />
}
