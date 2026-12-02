import type { FirstRunContent } from '@runeditrun/rer/modules/first-run'
import manifest from './first-run.json'

export const firstContent = (manifest as { content?: FirstRunContent }).content
