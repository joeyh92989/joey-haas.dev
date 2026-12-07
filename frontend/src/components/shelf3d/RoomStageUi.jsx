import { useEffect, useMemo } from 'react'
import { shelf3dCopy } from '../../content/shelf3d.js'
import { Button } from '../ui/button.jsx'
import PickBar from './PickBar.jsx'
import { stepId } from './room/stages.js'
import {
  useShelfSelectionActions,
  useShelfSelectionState,
} from './SelectionContext.jsx'

/**
 * The phone stage's controls over the canvas (#745): the "Browse the shelf" /
 * "Back to the room" button, and the pick bar while a tapped case is pulled
 * out. Both are real buttons, and both only exist on a staged canvas (a coarse
 * pointer or a narrow stage); on a desktop the room is the one fixed view and
 * there is nothing here. Reads the selection, so it re-renders on a pull and
 * the canvas does not.
 *
 * @param {object} props
 * @param {ReturnType<import('./useStage.js').createStage>} props.stage
 * @param {'room'|'shelf'} props.view
 * @param {boolean} props.staged
 * @param {boolean} props.touch True once a finger has touched the canvas.
 * @param {Array<{ id: *, title: string }>} props.items Every game, in shelf order.
 * @param {Map<*, number>} props.numbers
 * @param {Set<*>|null} props.matched
 */
export default function RoomStageUi({
  stage,
  view,
  staged,
  touch,
  items,
  numbers,
  matched,
}) {
  const { hoveredId, selectedId } = useShelfSelectionState()
  const actions = useShelfSelectionActions()
  // A search can dim the pulled case: it is put back, and the bar never names it.
  const dimmed = hoveredId != null && matched != null && !matched.has(hoveredId)
  useEffect(() => {
    if (dimmed) actions.unhover(hoveredId)
  }, [dimmed, hoveredId, actions])
  const pulled = useMemo(
    () =>
      dimmed ? null : (items.find((item) => item.id === hoveredId) ?? null),
    [items, hoveredId, dimmed],
  )
  // The bottom sheet (a staged canvas is the phone's) widens the camera.
  const sheet = staged && selectedId != null
  useEffect(() => {
    stage.setSheet(sheet)
    return () => stage.setSheet(false)
  }, [stage, sheet])
  if (!staged) return null
  const shelf = view === 'shelf'
  const step = (dir) => {
    const id = stepId(items, matched, hoveredId, dir, stage.planRef.current)
    if (id == null) return
    actions.hover(id)
    stage.follow(id)
  }
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="absolute right-2 top-2 z-10 min-h-11 bg-background/90"
        onClick={() => {
          if (selectedId != null) actions.deselect()
          if (hoveredId != null) actions.unhover(hoveredId)
          if (shelf) stage.setView('room')
          else stage.browse(hoveredId)
        }}
      >
        {shelf ? shelf3dCopy.backToRoom : shelf3dCopy.browseShelf}
      </Button>
      {touch && pulled && selectedId == null && (
        <PickBar
          title={pulled.title}
          number={numbers.get(pulled.id)}
          onPrevious={() => step(-1)}
          onNext={() => step(1)}
          onShow={() => actions.select(pulled.id)}
        />
      )}
    </>
  )
}
