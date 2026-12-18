import { Tabs as TabsPrimitive } from '@base-ui/react/tabs'
import { cn } from 'cn'
import { TAB_ACTIVE, TAB_LOOK } from './tabsClasses.js'

// Underline tabs (#528): a rule under the list, a 3px accent bar under the
// active tab. Keyboard and aria-selected come from Base UI. Horizontal only.
function Tabs({ className, ...props }) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      className={cn('flex flex-col gap-3', className)}
      {...props}
    />
  )
}

function TabsList({ className, ...props }) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        'flex w-full flex-wrap gap-1 border-b border-border',
        className,
      )}
      {...props}
    />
  )
}

function TabsTrigger({ className, ...props }) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn(`${TAB_LOOK} ${TAB_ACTIVE}`, className)}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn('flex-1 text-sm outline-none', className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
