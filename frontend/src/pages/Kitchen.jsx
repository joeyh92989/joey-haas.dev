import { Link, useSearchParams } from 'react-router'
import PageHeader from '../components/PageHeader.jsx'
import FilterChips from '../components/FilterChips.jsx'
import RecordCard from '../components/RecordCard.jsx'
import TagList from '../components/TagList.jsx'
import {
  KITCHEN_CARD,
  KITCHEN_CARD_BODY,
  KITCHEN_CARD_LINK,
  KITCHEN_CARD_SUMMARY,
  KITCHEN_CARD_TITLE,
  KITCHEN_HEADER,
  KITCHEN_INDEX_LIST,
  KITCHEN_LEDE,
} from '../components/kitchenClasses.js'
import { kitchen } from '../content/kitchen.js'
import { recipes } from '../content/recipes.js'
import { minutes, recipePath, tagCounts, tagWord } from '../lib/kitchen.js'
import { usePageTitle } from '../lib/usePageTitle.js'

const TAGS = tagCounts(recipes)

/**
 * The /kitchen index: every recipe as an index card, filtered by one tag held
 * in `?tag=` so a filtered list is a link. An unknown tag is ignored.
 */
export default function Kitchen() {
  usePageTitle(kitchen.headTitle)
  const [params, setParams] = useSearchParams()
  const asked = params.get('tag')
  const tag = TAGS.some((t) => t.value === asked) ? asked : null
  const shown = tag ? recipes.filter((r) => r.tags.includes(tag)) : recipes

  return (
    <section className="kitchen">
      <PageHeader
        className={KITCHEN_HEADER}
        title={kitchen.title}
        lede={kitchen.lede}
        ledeClassName={KITCHEN_LEDE}
      />
      <div data-print="hide">
        <FilterChips
          labelled
          groups={[{ key: 'tag', label: kitchen.tagLabel, options: TAGS }]}
          value={{ tag }}
          onChange={(next) => {
            const nextParams = new URLSearchParams(params)
            if (next.tag) nextParams.set('tag', next.tag)
            else nextParams.delete('tag')
            setParams(nextParams, { replace: true })
          }}
        />
        <p role="status" className="muted mt-4 mb-0">
          {kitchen.count(shown.length, recipes.length)}
        </p>
      </div>
      <ul role="list" className={KITCHEN_INDEX_LIST}>
        {shown.map((r) => (
          <li key={r.slug}>
            <RecordCard
              className={KITCHEN_CARD}
              label={`${kitchen.prep} ${minutes(r.prepMin)} · ${kitchen.cook} ${minutes(r.cookMin)}`}
            >
              <div className={KITCHEN_CARD_BODY}>
                <h2 className={KITCHEN_CARD_TITLE}>
                  <Link to={recipePath(r.slug)} className={KITCHEN_CARD_LINK}>
                    {r.title}
                  </Link>
                </h2>
                <p className={KITCHEN_CARD_SUMMARY}>{r.summary}</p>
                <TagList items={r.tags.map(tagWord)} />
              </div>
            </RecordCard>
          </li>
        ))}
      </ul>
    </section>
  )
}
