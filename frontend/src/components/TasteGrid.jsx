import { tasteMatch } from '../content/tasteMatch.js'
import { gridRows } from '../lib/tasteMatchPage.js'
import {
  CELL,
  CELL_COUNT,
  GRID,
  GRID_HEAD,
  GROUP_HEAD,
  GROUP_WEIGHT,
  KEY,
  MATCH_MARK,
  ROW_ALL,
  ROW_HEAD,
  ROW_RULE,
  ROW_SOME,
  SPINE,
  SPINE_TEXT,
} from './tasteMatchClasses.js'
import { cx } from '../lib/cx.js'

const copy = tasteMatch.grid

/**
 * The tag grid of Taste Match: the picks stand as spines across the top (the
 * title reads down and is cut visually, the full name is the column header),
 * and each tag they carry is a row, in groups with their weight. A square
 * means the pick has the tag; a row every pick has is highlighted.
 *
 * @param {object} props
 * @param {object[]} props.picks Snapshot items, in the order picked.
 */
export default function TasteGrid({ picks }) {
  const groups = gridRows(picks)
  const n = picks.length
  if (groups.length === 0) return <p className={KEY}>{copy.noTagsAtAll}</p>
  const anyAll = groups.some((g) => g.rows.some((r) => r.all))
  return (
    <>
      <table className={GRID}>
        <caption className="sr-only">{copy.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={GRID_HEAD}>
              <span className="sr-only">{copy.tagHeader}</span>
            </th>
            {picks.map((pick) => (
              <th key={pick.id} scope="col" className={GRID_HEAD}>
                <span className={SPINE} title={pick.title} aria-hidden="true">
                  <span className={SPINE_TEXT}>{pick.title}</span>
                </span>
                <span className="sr-only">{pick.title}</span>
              </th>
            ))}
            <th scope="col" className={GRID_HEAD}>
              <span className="sr-only">{copy.countHeader}</span>
            </th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.group}>
            <tr>
              <th scope="rowgroup" colSpan={n + 2} className={GROUP_HEAD}>
                {group.label}
                <span className={GROUP_WEIGHT}>
                  {copy.weight(group.weight)}
                </span>
              </th>
            </tr>
            {group.rows.map((row) => (
              <tr
                key={row.tag}
                data-all={row.all || undefined}
                className={cx(
                  ROW_RULE,
                  row.all ? ROW_ALL : row.count > 1 && ROW_SOME,
                )}
              >
                <th scope="row" className={cx(CELL, ROW_HEAD)}>
                  {row.label}
                </th>
                {row.has.map((has, index) => (
                  <td key={picks[index].id} className={CELL}>
                    {has ? (
                      <>
                        <span className={MATCH_MARK} aria-hidden="true" />
                        <span className="sr-only">{copy.yes}</span>
                      </>
                    ) : (
                      <span className="sr-only">{copy.no}</span>
                    )}
                  </td>
                ))}
                <td className={cx('count', CELL_COUNT)}>
                  {row.all ? copy.all(n) : copy.some(row.count, n)}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className={KEY}>
        {copy.key} {anyAll && copy.keyAll}
      </p>
    </>
  )
}
