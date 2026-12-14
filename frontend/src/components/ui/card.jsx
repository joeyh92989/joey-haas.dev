import * as React from 'react'
import { cn } from 'cn'
import { CARD_SHELL, CARD_SPACING } from './card-classes.js'

function Card({ className, size = 'default', ...props }) {
  return (
    <div
      data-slot="card"
      data-size={size}
      className={cn(CARD_SHELL, CARD_SPACING, className)}
      {...props}
    />
  )
}

function CardHeader({ className, ...props }) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        'group/card-header @container/card-header grid auto-rows-min items-start gap-1.5 border-line-card px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)',
        className,
      )}
      {...props}
    />
  )
}

function CardTitle({ className, ...props }) {
  return (
    <div
      data-slot="card-title"
      className={cn('font-heading text-base font-medium', className)}
      {...props}
    />
  )
}

function CardContent({ className, ...props }) {
  return (
    <div
      data-slot="card-content"
      className={cn('px-(--card-spacing)', className)}
      {...props}
    />
  )
}

export { Card, CardHeader, CardTitle, CardContent }
