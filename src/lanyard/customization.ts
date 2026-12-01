import configured from './customization.json'
import {logbookCustomCategories,siteLabel} from './logbook-config'

type LogCategory = { id: string; label: string; exportable?: boolean }
type Customization = {
 workplace?: { singular: string; all: string; unassigned: string }
 logCategories?: LogCategory[]
}

const config: Customization = configured
if (!config || typeof config !== 'object' || Array.isArray(config) || Object.keys(config).some(key => key !== 'workplace' && key !== 'logCategories')) {
 throw new Error('Lanyard customization must be an object with optional workplace and logCategories fields.')
}

export const hasCustomWorkplace = config.workplace !== undefined
const singleLine = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim()) && !/[\r\n\u2028\u2029]/.test(value)
if (hasCustomWorkplace && (!config.workplace || ![config.workplace.singular, config.workplace.all, config.workplace.unassigned].every(singleLine))) {
 throw new Error('Workplace wording needs single-line singular, all and unassigned labels.')
}
export const workplace = config.workplace ?? { singular: 'Cafe', all: 'All cafes', unassigned: 'Your cafe' }

if (config.logCategories !== undefined && !Array.isArray(config.logCategories)) {
 throw new Error('Logbook categories must be an array.')
}

const standardAndWorkplaceCategories: readonly LogCategory[] = [
 { id: 'sales', label: 'Sales notes' },
 { id: 'incident', label: 'Incident', exportable: true },
 { id: 'maintenance', label: 'Maintenance' },
 { id: 'staffing', label: 'Staffing' },
 { id: 'menu', label: 'Menu outage' },
 ...(config.logCategories ?? []),
]

const ids = new Set<string>()
for (const category of standardAndWorkplaceCategories) {
 if (!category || typeof category.id !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(category.id) || ids.has(category.id)
     || !singleLine(category.label) || category.label.length > 80 || (category.exportable !== undefined && typeof category.exportable !== 'boolean')) {
  throw new Error('Logbook categories need unique lowercase IDs, single-line labels of up to 80 characters and an optional boolean exportable flag.')
 }
 ids.add(category.id)
}

if (logbookCustomCategories.some(category => ids.has(category.id))) {
 throw new Error('Logbook category IDs must be unique across both customization files.')
}

export const logCategories = [...standardAndWorkplaceCategories, ...logbookCustomCategories]
export const logbookWorkplace = siteLabel === 'Cafe' ? workplace : { singular: siteLabel, unassigned: `Your ${siteLabel.toLowerCase()}` }
export const logCategory = (id: unknown) => logCategories.find(category => category.id === id)
