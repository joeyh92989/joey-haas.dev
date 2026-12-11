// Stats and its changelog (#536, group G3), moved from adminPageClasses.js (#877):
// a public page must not load an admin class module. Plain strings, no imports.

export const SITE_STATS =
  '[&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:text-[length:var(--fs-18)]'

export const SITE_STATS_STATUS = 'mt-3 text-[0.8125rem]'

export const CHANGELOG_LIST =
  'grid list-none gap-3 [&_time]:text-(--text-2) [&_time]:text-[0.8125rem] [&_time]:leading-[normal] [&_time]:font-mono [&_ul]:list-[circle] [&_ul]:pl-4 [&_ul_li+li]:mt-1'

export const CHANGES_FEED = 'mb-3'
