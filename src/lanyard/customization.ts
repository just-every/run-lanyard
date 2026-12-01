import configured from './customization.json'

type LogCategory = { id: string; label: string; exportable?: boolean }
type Customization = {
 workplace?: { singular: string; all: string; unassigned: string }
 logCategories?: LogCategory[]
}

const config: Customization = configured
export const workplace = config.workplace ?? { singular: 'Cafe', all: 'All cafes', unassigned: 'Your cafe' }
export const hasCustomWorkplace = config.workplace !== undefined
for (const key of ['singular', 'all', 'unassigned'] as const) {
 if (typeof workplace[key] !== 'string' || !workplace[key].trim() || /[\r\n]/.test(workplace[key])) {
  throw new Error('Workplace wording needs single-line singular, all and unassigned labels.')
 }
}

export const logCategories: readonly LogCategory[] = [
 { id: 'sales', label: 'Sales notes' },
 { id: 'incident', label: 'Incident', exportable: true },
 { id: 'maintenance', label: 'Maintenance' },
 { id: 'staffing', label: 'Staffing' },
 { id: 'menu', label: 'Menu outage' },
 ...(config.logCategories ?? []),
]

const ids = new Set<string>()
for (const { id, label } of logCategories) {
 if (!/^[a-z][a-z0-9-]{0,39}$/.test(id) || ids.has(id) || !label.trim() || label.length > 80 || /[\r\n]/.test(label)) {
  throw new Error('Logbook categories need unique lowercase IDs and single-line labels of up to 80 characters.')
 }
 ids.add(id)
}

export const logCategory = (id: unknown) => logCategories.find(category => category.id === id)
