import { lazy } from 'react'
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router'
import { kitchen } from './content/kitchen.js'
import RootLayout from './layouts/RootLayout.jsx'
import About from './pages/About.jsx'
import Colophon from './pages/Colophon.jsx'
import Home from './pages/Home.jsx'
import NotFound from './pages/NotFound.jsx'
import Projects from './pages/Projects.jsx'
import { gamesPath, itemPath, monthPath, yearPath } from './lib/spinePaths.js'

// The admin pages serve one person, so they load on demand instead of
// shipping to every visitor in the main chunk. RootLayout's Suspense
// boundary covers the layout's wait, and AdminLayout's each page's.
const Comics = lazy(() => import('./pages/Comics.jsx'))
const ComicVolume = lazy(() => import('./pages/ComicVolume.jsx'))
const ComicIssue = lazy(() => import('./pages/ComicIssue.jsx'))
const Daily = lazy(() => import('./pages/Daily.jsx'))
const Games = lazy(() => import('./pages/Games.jsx'))
const Kitchen = lazy(() => import('./pages/Kitchen.jsx'))
const KitchenRecipe = lazy(() => import('./pages/KitchenRecipe.jsx'))
const TasteMatch = lazy(() => import('./pages/TasteMatch.jsx'))
const Watched = lazy(() => import('./pages/Watched.jsx'))
const WatchedQueue = lazy(() => import('./pages/WatchedQueue.jsx'))
const Lists = lazy(() => import('./pages/Lists.jsx'))
const ShelfList = lazy(() => import('./pages/ShelfList.jsx'))
const IntakeDemo = lazy(() => import('./pages/IntakeDemo.jsx'))
const ClosetSandbox = lazy(() => import('./pages/ClosetSandbox.jsx'))
const HowItWorks = lazy(() => import('./pages/HowItWorks.jsx'))
const Item = lazy(() => import('./pages/Item.jsx'))
const MonthInReview = lazy(() => import('./pages/MonthInReview.jsx'))
const Next = lazy(() => import('./pages/Next.jsx'))
const Now = lazy(() => import('./pages/Now.jsx'))
const Shelf3D = lazy(() => import('./pages/Shelf3D.jsx'))
const Stats = lazy(() => import('./pages/Stats.jsx'))
const YearInReview = lazy(() => import('./pages/YearInReview.jsx'))
const CurrentYear = lazy(() =>
  import('./pages/YearInReview.jsx').then((m) => ({ default: m.CurrentYear })),
)
// The query client lives in its own lazy chunk: only /admin pays for it (#1076).
// AdminLayout renders inside AdminQueryRoot, so its chunk would only start
// downloading once the provider's had finished. The provider's factory starts
// both downloads at once; the layout's own lazy() reuses the same import.
const AdminQueryRoot = lazy(() => {
  void import('./layouts/AdminLayout.jsx')
  return import('./layouts/AdminQueryRoot.jsx')
})
const AdminLayout = lazy(() => import('./layouts/AdminLayout.jsx'))
const Admin = lazy(() => import('./pages/Admin.jsx'))
const AdminAnalytics = lazy(() => import('./pages/AdminAnalytics.jsx'))
const AdminJobs = lazy(() => import('./pages/AdminJobs.jsx'))
const AdminSubmissions = lazy(() => import('./pages/AdminSubmissions.jsx'))
const AdminCatalogue = lazy(() => import('./pages/AdminCatalogue.jsx'))
const AdminDiscover = lazy(() => import('./pages/AdminDiscover.jsx'))
const AdminRadar = lazy(() => import('./pages/AdminRadar.jsx'))
const AdminPullList = lazy(() => import('./pages/AdminPullList.jsx'))
const AdminStoreList = lazy(() => import('./pages/AdminStoreList.jsx'))
const WatchLog = lazy(() => import('./pages/WatchLog.jsx'))
const WatchQueue = lazy(() => import('./pages/WatchQueue.jsx'))
const WatchDiscs = lazy(() => import('./pages/WatchDiscs.jsx'))
const WatchRate = lazy(() => import('./pages/WatchRate.jsx'))
const AdminCollection = lazy(() => import('./pages/AdminCollection.jsx'))
const AdminComics = lazy(() => import('./pages/AdminComics.jsx'))
const AdminLists = lazy(() => import('./pages/AdminLists.jsx'))
const AdminList = lazy(() => import('./pages/AdminList.jsx'))
const AdminAdd = lazy(() => import('./pages/AdminAdd.jsx'))
const AdminSitting = lazy(() => import('./pages/AdminSitting.jsx'))
const AdminNewBatch = lazy(() => import('./pages/AdminNewBatch.jsx'))
const AdminItem = lazy(() => import('./pages/AdminItem.jsx'))
const AdminComic = lazy(() => import('./pages/AdminComic.jsx'))
const AdminComicVolume = lazy(() => import('./pages/AdminComicVolume.jsx'))
const AdminCloset = lazy(() => import('./pages/AdminCloset.jsx'))
const AdminClosetProfile = lazy(() => import('./pages/AdminClosetProfile.jsx'))
const AdminClosetHistory = lazy(() => import('./pages/AdminClosetHistory.jsx'))
const AdminClosetToday = lazy(() => import('./pages/AdminClosetToday.jsx'))
const AdminClosetWeek = lazy(() => import('./pages/AdminClosetWeek.jsx'))
const AdminClosetReview = lazy(() => import('./pages/AdminClosetReview.jsx'))
const AdminClosetLooks = lazy(() => import('./pages/AdminClosetLooks.jsx'))
const AdminClosetTrips = lazy(() => import('./pages/AdminClosetTrips.jsx'))
const AdminClosetTrip = lazy(() => import('./pages/AdminClosetTrip.jsx'))
const AdminClosetTripForm = lazy(
  () => import('./pages/AdminClosetTripForm.jsx'),
)
const AdminClosetInsights = lazy(
  () => import('./pages/AdminClosetInsights.jsx'),
)
const AdminGarment = lazy(() => import('./pages/AdminGarment.jsx'))
const PlayNext = lazy(() => import('./pages/PlayNext.jsx'))

/**
 * Every /admin route: the query client's provider as AdminLayout's parent, so
 * the layout's own hooks find it (#1076).
 */
function AdminRoot() {
  return (
    <AdminQueryRoot>
      <AdminLayout />
    </AdminQueryRoot>
  )
}

/**
 * A pre-rename URL with a param. `Navigate` does not interpolate route
 * params, so the params are read here and handed to `to`, which builds the
 * /shelf path.
 */
function ParamRedirect({ to }) {
  return <Navigate to={to(useParams())} replace />
}

/**
 * /shelf, until the grouped Shelf page exists: the Games list, keeping the
 * query (the site search's no-match link is /shelf?q=…). Client-side, because
 * a Render redirect rule would loop on a path with no file (CLAUDE.md,
 * 2026-10-19).
 */
function ShelfRedirect() {
  const { search } = useLocation()
  return <Navigate to={`${gamesPath()}${search}`} replace />
}

/**
 * /admin/collection, the list's old path: Games, with the query and the pull
 * list's location state (its Own… prefill) carried over.
 */
function AdminListRedirect() {
  const { search, state } = useLocation()
  return <Navigate to={`/admin/shelf/games${search}`} state={state} replace />
}

/** A canonical issue number: ASCII digits, no leading zero, at most 4. */
const ISSUE_PART = /^[1-9][0-9]{0,3}$/

/** A canonical edition slug: `ed-<from>-<to>`, `-2`... on a repeat. */
const EDITION_PART = /^ed-[1-9][0-9]{0,3}-[1-9][0-9]{0,3}(-[2-9][0-9]*)?$/

/** A canonical new-book slug: `vol-<n>` (the same shape analytics allows). */
const VOLUME_PART = /^vol-[1-9][0-9]{0,3}$/

/**
 * /shelf/:id/:part: an issue's page for a canonical number, or a book's for a
 * canonical `ed-...` or `vol-...` slug, remounted per page. Anything else, a
 * leading zero or a stray suffix included, is NotFound rather than a second
 * address for the same page.
 */
function ShelfPart() {
  const { id, part } = useParams()
  if (ISSUE_PART.test(part)) {
    return <ComicIssue key={`${id}/${part}`} id={id} n={Number(part)} />
  }
  if (EDITION_PART.test(part) || VOLUME_PART.test(part)) {
    return <ComicVolume key={`${id}/${part}`} id={id} slug={part} />
  }
  return <NotFound />
}

/**
 * The admin item page, remounted per id: going from one item to another
 * (back and forward included) must not carry the first item's form, or a
 * Save would PATCH it under the second item's URL.
 */
function KeyedAdminItem() {
  const { id } = useParams()
  return <AdminItem key={id} />
}

/** The list editor, remounted per id for the same reason. */
function KeyedAdminList() {
  const { id } = useParams()
  return <AdminList key={id} />
}

/** The comic edit page, remounted per id for the same reason. */
function KeyedAdminComic() {
  const { id } = useParams()
  return <AdminComic key={id} />
}

/** A book's admin page, remounted per title and book for the same reason. */
function KeyedAdminBook() {
  const { id, slug } = useParams()
  return <AdminComicVolume key={`${id}/${slug}`} />
}

/** The garment page, remounted per id for the same reason as the item's. */
function KeyedAdminGarment() {
  const { id } = useParams()
  return <AdminGarment key={id} />
}

/** The trip page, remounted per id for the same reason as the item's. */
function KeyedAdminClosetTrip() {
  const { id } = useParams()
  return <AdminClosetTrip key={id} />
}

/** The trip form: new (no id) or edit, remounted so one never carries the other's fields. */
function KeyedTripForm() {
  const { id } = useParams()
  return <AdminClosetTripForm key={id ?? 'new'} />
}

/**
 * Route table. Declarative mode — see the site shell spec, Key Decision 1.
 * All child routes render inside RootLayout's <Outlet />.
 */
export default function App() {
  return (
    <Routes>
      <Route element={<RootLayout />}>
        <Route index element={<Home />} />
        <Route path="about" element={<About />} />
        <Route path="projects" element={<Projects />} />
        <Route path="now" element={<Now />} />
        <Route path="colophon" element={<Colophon />} />
        <Route path="stats" element={<Stats />} />
        <Route path="daily" element={<Daily />} />
        {kitchen.enabled && <Route path="kitchen" element={<Kitchen />} />}
        {kitchen.enabled && (
          <Route path="kitchen/:slug" element={<KitchenRecipe />} />
        )}
        <Route path="shelf" element={<ShelfRedirect />} />
        <Route path="shelf/daily" element={<Navigate to="/daily" replace />} />
        <Route path="shelf/games" element={<Games />} />
        <Route path="shelf/comics" element={<Comics />} />
        <Route path="shelf/intake" element={<IntakeDemo />} />
        <Route path="shelf/closet" element={<ClosetSandbox />} />
        <Route path="shelf/next" element={<Next />} />
        <Route path="shelf/lists" element={<Lists />} />
        <Route path="shelf/lists/:slug" element={<ShelfList />} />
        <Route path="shelf/how" element={<HowItWorks />} />
        <Route path="shelf/taste" element={<TasteMatch />} />
        <Route path="shelf/watched" element={<Watched />} />
        <Route path="shelf/queue" element={<WatchedQueue />} />
        <Route path="shelf/year" element={<CurrentYear />} />
        <Route path="shelf/year/:year" element={<YearInReview />} />
        <Route path="shelf/journal/:month" element={<MonthInReview />} />
        <Route path="shelf/3d" element={<Shelf3D />} />
        <Route path="shelf/:id" element={<Item />} />
        <Route path="shelf/:id/:part" element={<ShelfPart />} />
        {/* Pre-rename URLs, kept so links already shared still land. Each
            goes straight to its page, never through another redirect. */}
        <Route path="spine" element={<Navigate to={gamesPath()} replace />} />
        <Route
          path="spine/next"
          element={<Navigate to="/shelf/next" replace />}
        />
        <Route
          path="spine/how"
          element={<Navigate to="/shelf/how" replace />}
        />
        <Route path="spine/year" element={<CurrentYear />} />
        <Route
          path="spine/year/:year"
          element={<ParamRedirect to={({ year }) => yearPath(year)} />}
        />
        <Route
          path="spine/journal/:month"
          element={<ParamRedirect to={({ month }) => monthPath(month)} />}
        />
        <Route
          path="spine/:id"
          element={<ParamRedirect to={({ id }) => itemPath(id)} />}
        />
        <Route
          path="collection"
          element={<Navigate to={gamesPath()} replace />}
        />
        <Route
          path="collection/:id"
          element={<ParamRedirect to={({ id }) => itemPath(id)} />}
        />
        <Route path="admin" element={<AdminRoot />}>
          <Route index element={<Admin />} />
          <Route path="analytics" element={<AdminAnalytics />} />
          <Route path="jobs" element={<AdminJobs />} />
          <Route path="site/submissions" element={<AdminSubmissions />} />
          <Route path="shelf/games" element={<AdminCollection />} />
          <Route path="shelf/comics" element={<AdminComics />} />
          <Route path="lists" element={<AdminLists />} />
          <Route path="lists/:id" element={<KeyedAdminList />} />
          <Route path="shelf/comics/:id" element={<KeyedAdminComic />} />
          <Route path="shelf/comics/:id/:slug" element={<KeyedAdminBook />} />
          {/* The old list path lands on Games, keeping the query and the
              pull list's prefill (location state). The item edit routes
              under collection/ are unchanged. */}
          <Route path="collection" element={<AdminListRedirect />} />
          {/* Import photos became Add (intake); old links land there. */}
          <Route
            path="import"
            element={<Navigate replace to="/admin/collection/add" />}
          />
          <Route path="play-next" element={<PlayNext />} />
          <Route path="catalogue" element={<AdminCatalogue />} />
          <Route path="radar" element={<AdminRadar />} />
          <Route path="pull-list" element={<AdminPullList />} />
          <Route path="discover" element={<AdminDiscover />} />
          <Route path="store-list" element={<AdminStoreList />} />
          <Route path="watching/queue" element={<WatchQueue />} />
          <Route path="watching/log" element={<WatchLog />} />
          <Route path="watching/discs" element={<WatchDiscs />} />
          <Route path="watching/rate" element={<WatchRate />} />
          <Route path="closet" element={<AdminCloset />} />
          <Route path="closet/profile" element={<AdminClosetProfile />} />
          <Route path="closet/history" element={<AdminClosetHistory />} />
          <Route path="closet/today" element={<AdminClosetToday />} />
          {/* A static path outranks `closet/:id` below. */}
          <Route path="closet/week" element={<AdminClosetWeek />} />
          <Route path="closet/review" element={<AdminClosetReview />} />
          <Route path="closet/insights" element={<AdminClosetInsights />} />
          <Route path="closet/looks" element={<AdminClosetLooks />} />
          <Route path="closet/trips" element={<AdminClosetTrips />} />
          {/* `new` is declared before `:id`, so it is never read as an id. */}
          <Route path="closet/trips/new" element={<KeyedTripForm />} />
          <Route path="closet/trips/:id" element={<KeyedAdminClosetTrip />} />
          <Route path="closet/trips/:id/edit" element={<KeyedTripForm />} />
          {/* The static `add` outranks `:id` in react-router's ranking. */}
          <Route path="collection/add" element={<AdminAdd />} />
          <Route path="collection/add/new/:kind" element={<AdminNewBatch />} />
          <Route path="collection/add/:sittingId" element={<AdminSitting />} />
          <Route path="closet/add" element={<AdminAdd />} />
          <Route path="closet/add/new/:kind" element={<AdminNewBatch />} />
          <Route path="closet/add/:sittingId" element={<AdminSitting />} />
          <Route path="collection/:id" element={<KeyedAdminItem />} />
          <Route path="closet/:id" element={<KeyedAdminGarment />} />
          {/* Inside the shell, so a mistyped admin URL keeps the sidebar. */}
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
