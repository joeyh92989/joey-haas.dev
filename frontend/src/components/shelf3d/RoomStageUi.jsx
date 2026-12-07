import { useEffect, useMemo } from 'react'
import { shelf3dCopy, shelf3dWant } from '../../content/shelf3d.js'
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
 * @param {boolean} [props.sidePanel] The record sheet is a side panel (from `lg`), so the camera does not widen.
 * @param {boolean} props.touch True once a finger has touched the canvas.
 * @param {Array<{ id: *, title: string }>} props.items Every game, in shelf order.
 * @param {Map<*, number>} props.numbers
 * @param {Set<*>|null} props.matched
 * @param {() => void} [props.onWant] Opens the want list (the page's bottom
 *   sheet). With it, the room view has a 44 px "Want list" button over the
 *   want box (`useStage`'s `placeWantTap`, from the box's projected place). It
 *   moves no camera.
 * @param {boolean} [props.wantOpen] The want list is open: the button steps aside.
 */
export default function RoomStageUi({
  stage,
  view,
  staged,
  sidePanel = false,
  touch,
  items,
  numbers,
  matched,
  onWant = undefined,
  wantOpen = false,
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
  // The bottom sheet widens the camera. A staged canvas on a wide screen (an
  // iPad in landscape) has the side panel instead, which does not.
  const sheet = staged && !sidePanel && selectedId != null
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
      {onWant && !shelf && selectedId == null && !wantOpen && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          data-want-tap
          ref={(el) => stage.setWantTapEl(el)}
          className="absolute left-1/2 top-[calc(100%-0.75rem)] z-10 min-h-11 min-w-[120px] bg-background/90"
          onClick={onWant}
        >
          {shelf3dWant.button}
        </Button>
      )}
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
