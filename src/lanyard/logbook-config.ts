import config from './logbook.config.json'

type Category = { id: string; label: string; exportable?: boolean }

export const logbookCustomCategories: Category[] = []

function validLabel(value: unknown, allowEmpty = false): value is string {
  return typeof value === 'string' && value === value.trim() && value.length <= 160
    && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value) && (allowEmpty || value.length > 0)
}

if (!validLabel(config.title) || !validLabel(config.siteLabel) || !validLabel(config.entryHint, true)
  || !Array.isArray(config.customCategories)) {
  throw new Error('logbook.config.json needs title, siteLabel, entryHint and a customCategories array.')
}

for (const category of config.customCategories as Category[]) {
  if (!category || typeof category.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(category.id)
    || !validLabel(category.label) || (category.exportable !== undefined && typeof category.exportable !== 'boolean')
    || logbookCustomCategories.some(existing => existing.id === category.id)) {
    throw new Error('logbook.config.json categories need a unique lower-case ID, a label and an optional boolean exportable field.')
  }
  logbookCustomCategories.push(category)
}

export const { title, siteLabel, entryHint } = config
