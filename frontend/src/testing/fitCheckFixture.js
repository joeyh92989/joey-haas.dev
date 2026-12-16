// Synthetic fit-check answers in the shape the backend builds
// (`FitCheckOut`, backend/closet/fitcheck_schemas.py): the weather low equals
// its high, the price is a decimal string, `top_stage.rule` is a machine key
// and every nullable field can be null. No real store, brand or product.

export const URL0 = 'https://shop.example.com/products/oxford-shirt'

const tile = (slot, id, name, extra = {}) => ({
  slot,
  id,
  name,
  primary_color: 'navy',
  color_name: null,
  primary_hex: '#334455',
  secondary_hex: null,
  image: null,
  qualifier: '',
  transient: false,
  ...extra,
})

export const COLOURS = [
  {
    external_id: 'sky',
    title: 'Sky blue',
    color_name: 'Sky',
    image_url: 'https://shop.example.com/img/oxford-sky.jpg',
    price: '68.00',
    sizes: [],
  },
  {
    external_id: 'olive',
    title: 'Olive green',
    color_name: 'Olive',
    image_url: 'https://shop.example.com/img/oxford-olive.jpg',
    price: '68.00',
    sizes: [],
  },
]

export function overlap(count, extra = {}) {
  return {
    key: { category: 'top', primary_color: 'navy', formality: 3 },
    count,
    warn: count >= 2,
    pieces: Array.from({ length: count }, (_, i) => ({
      id: `o${i}`,
      name: `owned shirt ${i + 1}`,
      primary_color: 'navy',
      color_name: 'Navy',
      primary_hex: '#223344',
      image: null,
    })),
    ...extra,
  }
}

export function gap(extra = {}) {
  const matches = [
    {
      occasion: 'office',
      band: '35-49',
      count: 3,
      fills: true,
      top_stage: { rule: 'formality', removed: 4 },
    },
    {
      occasion: 'date',
      band: 'under 35',
      count: 2,
      fills: false,
      top_stage: null,
    },
  ]
  return {
    bands: ['35-49'],
    fills: true,
    plans_read: 5,
    matches,
    ...extra,
  }
}

/** A 1x1 WebP, the shape of the server's thumbnail (a data URL). */
export const PHOTO =
  'data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='

export const READ = {
  state: 'read',
  message: null,
  url: URL0,
  title: 'Oxford shirt',
  brand: 'Example Co',
  currency: 'USD',
  colours: COLOURS,
  colour: 'sky',
  photo: PHOTO,
  piece: {
    name: 'Oxford shirt',
    category: 'top',
    subtype: 'shirt',
    primary_color: 'blue',
    color_name: 'Sky',
    primary_hex: '#8fb3d9',
    secondary_hex: null,
    pattern: null,
    material: null,
    warmth: 2,
    formality: 3,
    graphic: false,
    seasons: [1, 2],
  },
  weather: { low: 58, high: 58, sentence: 'Mild.' },
  fits: [
    {
      occasion: 'office',
      pairs: [
        { slot: 'bottom', count: 14, relaxed: ['formality'] },
        { slot: 'shoes', count: 1, relaxed: [] },
        { slot: 'outer', count: 0, relaxed: [] },
      ],
      outfits: [
        {
          garments: [
            tile('top', 't1', 'this shirt', { transient: true }),
            tile('bottom', 'b1', 'grey chinos', { primary_hex: '#777777' }),
            tile('shoes', 's1', 'white sneakers', { primary_hex: '#eeeeee' }),
          ],
          reason: null,
          ranked_by: 'rules',
        },
      ],
    },
    {
      occasion: 'date',
      pairs: [{ slot: 'bottom', count: 9, relaxed: [] }],
      outfits: [
        {
          garments: [
            tile('top', 't1', 'this shirt', { transient: true }),
            tile('bottom', 'b2', 'dark jeans', { primary_hex: '#222233' }),
          ],
          reason: null,
          ranked_by: 'rules',
        },
      ],
    },
  ],
  overlap: overlap(2),
  gap: gap(),
}

export const NO_PHOTO = {
  ...READ,
  state: 'no_photo',
  message: 'Could not read the photo: this color has no picture',
  photo: null,
  piece: null,
  weather: null,
  fits: [],
  overlap: null,
  gap: null,
}

export const REFUSED = {
  state: 'refused',
  message: 'That link did not lead to a product page.',
  url: URL0,
  photo: null,
  title: null,
  brand: null,
  currency: null,
  colours: [],
  colour: null,
  piece: null,
  weather: null,
  fits: [],
  overlap: null,
  gap: null,
}
