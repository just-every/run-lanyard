import { DOMParser, type Document, type Element } from '@xmldom/xmldom'
import { unzipSync } from 'fflate'
import { ImportError } from './errors'

const elements = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name))

export type WorkbookRow = { cells: string[]; line: number; numericIds?: Map<number, string | null> }

function numericId(value: string, format: string | undefined) {
  // Excel stores up to 15 significant digits. Use text cells for longer IDs.
  if (!/^\d{1,15}$/.test(value) || !format) return null
  if (format === 'General') return value
  return /^0{1,100}$/.test(format) ? value.padStart(format.length, '0') : null
}

export function workbookRows(bytes: Uint8Array): WorkbookRow[] {
  try {
    let total = 0, entries = 0
    const files = unzipSync(bytes, { filter(file) {
      total += Math.max(file.originalSize, file.size)
      if (++entries > 100 || total > 1_000_000) throw new Error('Workbook is too large')
      return /\.(?:xml|rels)$/.test(file.name)
    } })
    const read = (path: string) => {
      if (!Object.hasOwn(files, path)) throw new Error('Missing workbook data')
      const xml = new TextDecoder('utf-8', { fatal: true }).decode(files[path])
      if (/<!DOCTYPE/i.test(xml)) throw new Error('Unexpected workbook document type')
      return new DOMParser({ onError: () => { throw new Error('Invalid workbook XML') } }).parseFromString(xml, 'text/xml')
    }
    const sheets = elements(read('xl/workbook.xml'), 'sheet')
    if (sheets.length !== 1) throw new Error('Expected one worksheet')
    const rels = elements(read('xl/_rels/workbook.xml.rels'), 'Relationship')
    const relationshipId = Array.from(sheets[0].attributes).find(attribute => attribute.localName === 'id')?.value
    const sheet = rels.find(rel => rel.getAttribute('Id') === relationshipId && rel.getAttribute('Type')?.endsWith('/worksheet'))
    const shared = rels.find(rel => rel.getAttribute('Type')?.endsWith('/sharedStrings'))
    const readRelated = (rel: Element | undefined) => {
      if (!rel || rel.getAttribute('TargetMode') === 'External') throw new Error('Invalid workbook relationship')
      const path = new URL(rel.getAttribute('Target') ?? '', 'https://workbook.invalid/xl/workbook.xml')
      if (path.origin !== 'https://workbook.invalid' || !path.pathname.startsWith('/xl/')) throw new Error('Invalid workbook path')
      return read(path.pathname.slice(1))
    }
    const text = (cell: Element) => elements(cell, 't').map(part => part.textContent ?? '').join('')
    const strings = shared ? elements(readRelated(shared), 'si').map(text) : []
    const styles = rels.find(rel => rel.getAttribute('Type')?.endsWith('/styles'))
    const styleSheet = styles ? readRelated(styles) : null
    const formats = new Map([['0', 'General'], ['1', '0'], ['49', 'General']])
    if (styleSheet) {
      for (const format of elements(styleSheet, 'numFmt')) formats.set(format.getAttribute('numFmtId') ?? '', format.getAttribute('formatCode') ?? '')
    }
    const cellStyles = styleSheet && elements(styleSheet, 'cellXfs')[0]
    const numberFormats = cellStyles ? elements(cellStyles, 'xf').map(xf => formats.get(xf.getAttribute('numFmtId') ?? '0')) : ['General']
    let line = 0
    const rows = elements(readRelated(sheet), 'row').map(row => {
      const previous = line
      line = Number(row.getAttribute('r') || previous + 1)
      if (!Number.isInteger(line) || line <= previous || line > 1_048_576) throw new Error('Invalid worksheet row')
      const cells: string[] = []
      const numericIds = new Map<number, string | null>()
      let column = 0
      for (const cell of elements(row, 'c')) {
        const ref = cell.getAttribute('r') || ''
        const position = /^([A-Z]{1,2})(\d+)$/.exec(ref)
        const next = position ? [...position[1]].reduce((index, ch) => index * 26 + ch.charCodeAt(0) - 64, 0) : column + 1
        if ((ref && (!position || Number(position[2]) !== line)) || next <= column || next > 100) throw new Error('Invalid worksheet column')
        column = next
        if (elements(cell, 'f').length) throw new Error('Unexpected worksheet formula')
        const type = cell.getAttribute('t'), value = elements(cell, 'v')[0]?.textContent ?? ''
        if (type === 's' && (!/^\d+$/.test(value) || Number(value) >= strings.length)) throw new Error('Invalid shared string')
        if (value && (!type || type === 'n')) {
          numericIds.set(column - 1, numericId(value, numberFormats[Number(cell.getAttribute('s') || '0')]))
        } else if (value && ['b', 'e', 'd'].includes(type ?? '')) {
          numericIds.set(column - 1, null)
        }
        cells[column - 1] = type === 's' ? strings[Number(value)] : type === 'inlineStr' ? text(cell) : value
      }
      return { cells, line, numericIds }
    })
    const width = rows[0]?.cells.length ?? 0
    return rows.map(row => {
      const { cells } = row
      while (cells.length > width && !cells.at(-1)?.trim()) cells.pop()
      return { ...row, cells: Array.from({ length: Math.max(width, cells.length) }, (_, index) => cells[index] ?? '') }
    })
  } catch {
    throw new ImportError('invalid_workbook', 422, 'Choose an unmodified When I Work Users XLSX with one worksheet, or a UTF-8 Users CSV')
  }
}
