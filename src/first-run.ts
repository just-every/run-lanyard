import type { FirstRunContent, FirstRunStarter } from '@runeditrun/rer/modules/first-run'
import firstRun from './first-run.json'

export const { content: firstContent, starter } = firstRun as {
  content?: FirstRunContent & { currency?: string }
  starter: FirstRunStarter
}
