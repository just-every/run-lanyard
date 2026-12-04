import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'

declare const LANYARD_FIRST_CONTENT: (FirstRunContent & { currency?: string }) | undefined
export const firstContent = LANYARD_FIRST_CONTENT
