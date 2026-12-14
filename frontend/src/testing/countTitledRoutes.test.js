import { describe, expect, it } from 'vitest'
import { countTitledRoutes } from './countTitledRoutes.js'

const wrap = (routes) =>
  `export default () => (<Routes><Route element={<Layout />}>${routes}</Route></Routes>)`

describe('countTitledRoutes', () => {
  it('counts a one-line route and an index route', () => {
    expect(
      countTitledRoutes(
        wrap(
          '<Route index element={<A />} /><Route path="b" element={<B />} />',
        ),
      ),
    ).toBe(2)
  })

  it('counts a <Route> split over several lines', () => {
    const source = wrap(`
      <Route
        path="long/path/:id"
        element={
          <Suspense fallback={null}>
            <B />
          </Suspense>
        }
      />
      <Route
        index
        element={<A />}
      />
    `)
    expect(countTitledRoutes(source)).toBe(2)
  })

  it('does not count layout routes, pathless routes or redirects', () => {
    const source = wrap(`
      <Route path="admin" element={<AdminLayout />}>
        <Route index element={<Admin />} />
      </Route>
      <Route element={<Other />} />
      <Route path="old" element={<Navigate to="/new" replace />} />
      <Route
        path="older"
        element={<ParamRedirect to={({ id }) => itemPath(id)} />}
      />
      <Route path="shelf" element={<ShelfRedirect />} />
    `)
    // Only the admin index route is a titled leaf.
    expect(countTitledRoutes(source)).toBe(1)
  })

  it('ignores a Route mentioned in a comment', () => {
    const source = wrap(`
      {/* <Route path="x" element={<X />} /> */}
      <Route path="y" element={<Y />} />
    `)
    expect(countTitledRoutes(source)).toBe(1)
  })
})
