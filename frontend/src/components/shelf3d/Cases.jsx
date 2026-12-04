import Case from './Case.jsx'

/**
 * Every slot of a layout as a `Case`, keyed by game id.
 *
 * @param {object} props
 * @param {Array<{ id: *, position: number[], size: number[], shape: string }>} props.slots
 * @param {Array<{ id: * }>} props.items - The games laid out (the visible list).
 * @param {Record<string, number>} [props.numbers] - Catalogue number by id.
 * @param {object} props.tokens
 */
export default function Cases({ slots, items, numbers = {}, tokens }) {
  const byId = new Map(items.map((item) => [item.id, item]))
  return slots.map((slot) => (
    <Case
      key={slot.id}
      slot={slot}
      item={byId.get(slot.id)}
      number={numbers[slot.id]}
      tokens={tokens}
    />
  ))
}
