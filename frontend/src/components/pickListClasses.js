// The pick list on Next (PickList), moved from adminPageClasses.js (#877): Next is
// a public page. Plain strings, no imports.

/** "Or instead" as a compact list while a Continue card leads. */
export const PICKS_H =
  'mt-4 mb-2 flex items-baseline justify-between text-(--text-3) text-[0.8125rem] tracking-[0.04em] uppercase [:where(&_.muted)]:text-[0.75rem] [:where(&_.muted)]:tracking-[0] [:where(&_.muted)]:normal-case'

export const PICKLIST =
  'list-none rounded-[6px] border border-(--line-card) bg-(--surface) [:where(&>li)]:grid [:where(&>li)]:[align-items:start] [:where(&>li)]:gap-x-3 [:where(&>li)]:px-4 [:where(&>li)]:py-3 [:where(&>li)]:grid-cols-[2.6rem_minmax(0,1fr)_auto] [@media(max-width:34rem)]:[:where(&>li)]:grid-cols-[2.6rem_minmax(0,1fr)] [@media(max-width:34rem)]:[:where(&>li)]:gap-y-2 [:where(&>li+li)]:border-t [:where(&>li+li)]:border-t-(--line-card)'

export const PICKLIST_COVER = 'col-1'

export const PICKLIST_TEXT = 'flex min-w-0 flex-col gap-1'
