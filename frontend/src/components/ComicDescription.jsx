import { useState } from 'react'
import { spine } from '../content/spine.js'
import { buttonVariants } from './ui/button-variants.js'
import { cx } from '../lib/cx.js'
import { DESCRIPTION } from './detail-classes.js'

const COPY = spine.comics.issue

/**
 * A Comic Vine description on the issue and book pages: its first paragraph,
 * the rest behind "More". The page's own credit line ("Cover and description
 * from Comic Vine.") sits right below, so the description adds none. With no
 * paragraphs, one muted line says so.
 *
 * @param {object} props
 * @param {string[]} props.paragraphs
 * @param {string} [props.empty] - The line for no description, in the page's
 *   own words ("this issue" or "this book").
 */
export default function ComicDescription({
  paragraphs,
  empty = COPY.noDescription,
}) {
  const [open, setOpen] = useState(false)
  if (!paragraphs.length)
    return (
      <p className={cx('comic-issue-desc muted italic', DESCRIPTION)}>
        {empty}
      </p>
    )
  const [first, ...rest] = paragraphs
  return (
    <div className={cx('comic-issue-desc', DESCRIPTION)}>
      <p>{first}</p>
      {rest.length > 0 && (
        <>
          <div id="issue-more" hidden={!open}>
            {rest.map((text, index) => (
              <p key={index}>{text}</p>
            ))}
          </div>
          <button
            type="button"
            className={buttonVariants({ variant: 'link', size: 'bare' })}
            aria-expanded={open}
            aria-controls="issue-more"
            onClick={() => setOpen((current) => !current)}
          >
            {open ? COPY.less : COPY.more}
          </button>
        </>
      )}
    </div>
  )
}
