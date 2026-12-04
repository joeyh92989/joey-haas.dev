// Garment text looks shared by the closet tiles and the public swap sheet.
// Plain strings; kept out of closetClasses.js so a public route chunk can
// take them without loading the admin class module (#729).

/** A garment's name under its picture. */
export const GARMENT_NAME_TEXT =
  'text-[0.8125rem] leading-[1.3] [overflow-wrap:anywhere]'

/** A mono stat line. */
export const GARMENT_STAT =
  'font-mono text-[0.75rem] leading-[normal] font-normal text-muted-foreground'
