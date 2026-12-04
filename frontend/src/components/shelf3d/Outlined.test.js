import { describe, expect, it } from 'vitest'
import { groupedBox } from './Outlined.jsx'

/** The face normal of every triangle in a group, by its first vertex. */
function normalsOf(geometry, group) {
  const normal = geometry.getAttribute('normal')
  const out = new Set()
  for (let i = group.start; i < group.start + group.count; i += 1) {
    const v = geometry.index.getX(i)
    out.add([normal.getX(v), normal.getY(v), normal.getZ(v)].join())
  }
  return [...out]
}

describe('groupedBox', () => {
  it('has three groups: +x, the four plain faces, +z', () => {
    const g = groupedBox(0.15, 1.7, 1.35)
    expect(g.groups).toEqual([
      { start: 0, count: 6, materialIndex: 0 },
      { start: 6, count: 24, materialIndex: 1 },
      { start: 30, count: 6, materialIndex: 2 },
    ])
  })

  it('puts +x in group 0, +z in group 2 and the rest in group 1', () => {
    const g = groupedBox(1, 2, 3)
    const [cover, plain, spine] = g.groups.map((grp) => normalsOf(g, grp))
    expect(cover).toEqual(['1,0,0'])
    expect(spine).toEqual(['0,0,1'])
    expect(plain.sort()).toEqual(['-1,0,0', '0,-1,0', '0,0,-1', '0,1,0'].sort())
  })

  it('keeps all 36 indices', () => {
    expect(groupedBox(1, 1, 1).index.count).toBe(36)
  })
})
