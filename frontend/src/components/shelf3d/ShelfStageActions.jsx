import { Link } from 'react-router'
import { Button } from '../ui/button.jsx'
import LampToggle from './LampToggle.jsx'
import { shelf3dRail } from '../../content/shelf3d.js'
import { daily } from '../../content/daily.js'
import { PRESSED_FILL } from '../shelfClasses.js'
import { cn } from '../../lib/utils.js'

/** The 3D shelf page's overlay buttons on a zoomed target: Back, lamp, Daily, N64, overview. */
export default function ShelfStageActions({ body }) {
  const {
    target,
    backToRoom,
    lampOn,
    onLamp,
    dailyReady,
    hasN64,
    n64Shown,
    toggleN64,
  } = body
  return (
    <div className="pointer-events-none absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center gap-2 [&>*]:pointer-events-auto">
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="bg-background/90"
        onClick={backToRoom}
      >
        {shelf3dRail.back}
      </Button>
      <LampToggle on={lampOn} onToggle={onLamp} floating={false} />
      {target === 'tv' && dailyReady && (
        <Button
          variant="outline"
          size="lg"
          className="bg-background/90"
          nativeButton={false}
          render={<Link to={daily.path} />}
        >
          {shelf3dRail.openDaily}
        </Button>
      )}
      {target === 'n64' && hasN64 && (
        <Button
          type="button"
          variant="outline"
          size="lg"
          aria-pressed={n64Shown}
          className={cn('bg-background/90', PRESSED_FILL)}
          onClick={toggleN64}
        >
          {shelf3dRail.showN64}
        </Button>
      )}
      {target === 'board' && (
        <Button
          variant="outline"
          size="lg"
          className="bg-background/90"
          nativeButton={false}
          render={<Link to={shelf3dRail.overviewTo} />}
        >
          {shelf3dRail.openOverview}
        </Button>
      )}
    </div>
  )
}
