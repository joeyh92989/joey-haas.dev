import '@testing-library/jest-dom'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import GarmentTable from './GarmentTable.jsx'
import GarmentTile from './GarmentTile.jsx'
import OutfitBoard from './OutfitBoard.jsx'
import OutfitRows from './OutfitRows.jsx'
import { Swatch } from './OutfitSwatches.jsx'
import { cutoutImg } from './closetClasses.js'

// A cutout is a piece whose image URL says so (#852); `cutout_luma` decides
// the chip when present, else `primary_hex`. The chip is the `--cutout-chip` token, so the theme is CSS's.
const PHOTO = '/api/closet/garments/g1/image?v=1'
const CUT = '/api/closet/garments/g1/image?variant=cutout&v=1'

function piece(extra) {
  return {
    id: 'g1',
    slot: 'top',
    name: 'Navy oxford',
    category: 'top',
    status: 'active',
    primary_hex: '#101820',
    image: CUT,
    wears_12mo: 0,
    seasons: [],
    qualifier: null,
    transient: false,
    ...extra,
  }
}

const CHIP = 'bg-(--cutout-chip)'
const imgOf = (container) => container.querySelector('img')

describe('cutoutImg', () => {
  it('is empty for a photo and for no image', () => {
    expect(cutoutImg(piece({ image: PHOTO }))).toBe('')
    expect(cutoutImg(piece({ image: null }))).toBe('')
  })
  it('contains a light cutout with padding and no chip', () => {
    const cls = cutoutImg(piece({ primary_hex: '#f0f0f0' }))
    expect(cls).toContain('object-contain!')
    expect(cls).toContain('p-[6%]')
    expect(cls).not.toContain(CHIP)
  })
  it('lets cutout_luma override primary_hex', () => {
    expect(
      cutoutImg(piece({ primary_hex: '#f0f0f0', cutout_luma: 0.1 })),
    ).toContain(CHIP)
    expect(
      cutoutImg(piece({ primary_hex: '#101820', cutout_luma: 0.6 })),
    ).not.toContain(CHIP)
  })
  it('adds the chip only for a dark garment', () => {
    expect(cutoutImg(piece())).toContain(CHIP)
    expect(cutoutImg(piece({ primary_hex: null }))).not.toContain(CHIP)
  })
  it('insets 8px in a tile, 4px in a row, 2px small', () => {
    expect(cutoutImg(piece())).toContain('m-2 ')
    expect(cutoutImg(piece(), 'row')).toContain('m-1 ')
    expect(cutoutImg(piece(), 'small')).toContain('m-0.5 ')
  })
  it('drops the small board inset in the light theme too, on specificity', () => {
    expect(cutoutImg(piece())).toContain(
      '[[data-theme=light]_&]:group-data-[size=small]/board:m-0!',
    )
  })
  it('drops the inset in the light theme, where the chip is the ground', () => {
    expect(cutoutImg(piece())).toContain('[[data-theme=light]_&]:m-0')
  })
})

describe('cutouts on the closet tile', () => {
  const tile = (g) =>
    render(
      <MemoryRouter>
        <GarmentTile garment={g} />
      </MemoryRouter>,
    ).container
  it('leaves a photo as it was', () => {
    const img = imgOf(tile(piece({ image: PHOTO })))
    expect(img.className).toBe('')
  })
  it('contains a light cutout without a chip', () => {
    const img = imgOf(tile(piece({ primary_hex: '#eeeeee' })))
    expect(img.className).toContain('object-contain!')
    expect(img.className).not.toContain(CHIP)
  })
  it('puts a dark cutout on the chip', () => {
    expect(imgOf(tile(piece())).className).toContain(CHIP)
  })
})

describe('cutouts in the list rows, swatches and boards', () => {
  it('the table thumb takes the small chip', () => {
    const { container } = render(
      <MemoryRouter>
        <GarmentTable garments={[piece()]} />
      </MemoryRouter>,
    )
    const img = imgOf(container)
    expect(img.className).toContain(CHIP)
    expect(img.className).toContain('m-0.5 ')
  })
  it('the swatch takes the small chip, and a photo nothing', () => {
    expect(
      imgOf(render(<Swatch garment={piece()} />).container).className,
    ).toContain(CHIP)
    expect(
      imgOf(render(<Swatch garment={piece({ image: PHOTO })} />).container)
        .className,
    ).not.toContain('p-[6%]')
  })
  it('the board chip is 8px, 2px in the small board', () => {
    const { container } = render(<OutfitBoard garments={[piece()]} />)
    const cls = imgOf(container).className
    expect(cls).toContain(CHIP)
    expect(cls).toContain('m-2 ')
    expect(cls).toContain('group-data-[size=small]/board:m-0.5')
  })
  it('a board photo is unchanged', () => {
    const { container } = render(
      <OutfitBoard garments={[piece({ image: PHOTO })]} />,
    )
    expect(imgOf(container).className).toBe(
      'block h-full w-full object-contain',
    )
  })
  it('a row picture takes the 4px chip', () => {
    const { container } = render(
      <OutfitRows
        garments={[piece()]}
        onLock={vi.fn()}
        onSwap={vi.fn()}
        onSave={vi.fn()}
      />,
    )
    const cls = imgOf(container).className
    expect(cls).toContain(CHIP)
    expect(cls).toContain('m-1 ')
  })
})
