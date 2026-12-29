import type { DOMOutputSpec, Node as PmNode } from '@tiptap/pm/model'
import {
  holdsNoMarkup,
  holdsOnly,
  pastedWordElements,
  wordNames,
  type AllowedChildren,
} from './pasted-values'

type AttrKind = 'string' | 'number' | 'boolean' | 'record' | 'numbers'
type AttrKinds = Record<string, AttrKind>

/**
 * Table formatting that rides the clipboard HTML (the drawn CSS is never
 * parsed back). Identity and revision attrs stay out, as for paragraphs: a
 * pasted table is new content. So does continuationCells, keyed by positions
 * a partial copy no longer has.
 */
const TABLE_KINDS: AttrKinds = {
  colWidthsPct: 'numbers',
  widthPx: 'number',
  widthPct: 'number',
  cellMar: 'record',
  cellSpacingTwips: 'number',
  tblFill: 'string',
  cellMarEdited: 'boolean',
  borders: 'record',
  tblAlign: 'string',
  tblFloat: 'string',
  tblFloatSource: 'string',
  tblFloatSuppressed: 'boolean',
  tblFloatXTwips: 'number',
  tblFloatYTwips: 'number',
  tblFloatHorzAnchor: 'string',
  tblFloatVertAnchor: 'string',
  tblFloatXSpec: 'string',
  tblFloatYSpec: 'string',
  tblFloatDistance: 'record',
  tblFloatWidthPx: 'number',
  tblFloatEdited: 'boolean',
  tblAutoFit: 'string',
  tblAutoFitEdited: 'boolean',
  tblFixedLayout: 'boolean',
  tblDrawFixed: 'boolean',
  tblDxaWidth: 'boolean',
  tblOverWide: 'boolean',
  indentTwips: 'number',
  tblIndentEdited: 'boolean',
  tblStyleId: 'string',
  tblLook: 'record',
  tblLookEdited: 'boolean',
  bordersFromStyle: 'boolean',
  tblRowBandSize: 'number',
  bidiVisual: 'boolean',
  bidiVisualEdited: 'boolean',
  tblCaption: 'string',
  tblDescription: 'string',
  tblAltEdited: 'boolean',
}

const ROW_KINDS: AttrKinds = {
  heightTwips: 'number',
  heightRule: 'string',
  repeatHeader: 'boolean',
  repeatHeaderEdited: 'boolean',
  cantSplit: 'boolean',
  cantSplitEdited: 'boolean',
  rawTrPr: 'string',
  rawTblPrEx: 'string',
}

const CELL_KINDS: AttrKinds = {
  vAlign: 'string',
  borders: 'record',
  rawTcPr: 'string',
  cellMar: 'record',
  collapsedBw: 'record',
  textDirection: 'string',
  noWrap: 'boolean',
  fitText: 'boolean',
  tcPrEdited: 'boolean',
  hideMark: 'boolean',
  widthPct: 'boolean',
  clipHeightTwips: 'number',
  gridGap: 'boolean',
  mergeGap: 'boolean',
  colwidth: 'numbers',
  fill: 'string',
  styleFill: 'string',
  styleBorders: 'record',
  color: 'string',
  bold: 'boolean',
  align: 'string',
}

const KINDS: Record<string, AttrKinds> = {
  docTable: TABLE_KINDS,
  docTableRow: ROW_KINDS,
  docTableCell: CELL_KINDS,
  docTableHeader: CELL_KINDS,
}

export const TABLE_CLIP_ATTR = 'data-tbl-clip'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function matches(v: unknown, kind: AttrKind): boolean {
  if (kind === 'record') return isRecord(v)
  if (kind === 'numbers') return Array.isArray(v) && v.every((n) => Number.isFinite(n))
  if (kind === 'number') return Number.isFinite(v)
  return typeof v === kind
}

const RAW_TAGS: Record<string, string> = {
  rawTcPr: 'w:tcPr',
  rawTrPr: 'w:trPr',
  rawTblPrEx: 'w:tblPrEx',
}
const RAW_KEYS = new Set(Object.keys(RAW_TAGS))
// a save escapes these
const TEXT_KEYS = new Set(['tblCaption', 'tblDescription'])

const SIDES = 'top left start bottom right end insideH insideV tl2br tr2bl'
/** what Word puts inside each property element; one not listed holds nothing */
const PROPERTY_CHILDREN: AllowedChildren = Object.fromEntries(
  Object.entries({
    'w:tcPr':
      'tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark headers cnfStyle',
    'w:trPr':
      'cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit trHeight tblHeader tblCellSpacing jc hidden',
    'w:tblPrEx': 'tblW jc tblCellSpacing tblInd tblBorders shd tblLayout tblCellMar tblLook',
    'w:tcBorders': SIDES,
    'w:tblBorders': SIDES,
    'w:tcMar': SIDES,
    'w:tblCellMar': SIDES,
    'w:headers': 'header',
  }).map(([parent, names]) => [parent, wordNames(names)]),
)

/**
 * Raw property bytes land in the saved file as they are, and the clipboard
 * may be anybody's: one element of that name, holding only the properties
 * Word puts there.
 */
function isPropertyXml(xml: string, tag: string): boolean {
  const elements = pastedWordElements(xml)
  return (
    elements?.length === 1 &&
    elements[0].nodeName === tag &&
    holdsOnly(elements[0], PROPERTY_CHILDREN)
  )
}
const isPlain = (key: string, value: unknown) => TEXT_KEYS.has(key) || holdsNoMarkup(value)
const REVISION_MARKUP =
  /<w:(cellIns|cellDel|cellMerge|ins|del|tcPrChange|trPrChange|tblPrExChange)\b(?:[^>]*\/>|[\s\S]*?<\/w:\1>)/g

function clipPayload(node: PmNode): string | null {
  const kinds = KINDS[node.type.name]
  if (!kinds) return null
  const clip: Record<string, unknown> = {}
  for (const key of Object.keys(kinds)) {
    const v = node.attrs[key]
    if (v == null || v === node.type.spec.attrs?.[key]?.default) continue
    // the raw property bytes still hold the revisions the attrs leave behind
    clip[key] = RAW_KEYS.has(key) ? String(v).replace(REVISION_MARKUP, '') : v
  }
  return Object.keys(clip).length > 0 ? JSON.stringify(clip) : null
}

/** parseHTML getAttrs of a table, row or cell: the copied formatting, typed; null for foreign HTML */
export function clipboardTableAttrs(
  el: HTMLElement,
  nodeName: keyof typeof KINDS,
): Record<string, unknown> | null {
  const raw = el.getAttribute?.(TABLE_CLIP_ATTR)
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const attrs: Record<string, unknown> = {}
  for (const [key, kind] of Object.entries(KINDS[nodeName])) {
    const value = parsed[key]
    if (!matches(value, kind)) continue
    if (RAW_TAGS[key] ? !isPropertyXml(value as string, RAW_TAGS[key]) : !isPlain(key, value))
      continue
    attrs[key] = value
  }
  return Object.keys(attrs).length > 0 ? attrs : null
}

type NodeSpecs = Record<string, (node: PmNode) => DOMOutputSpec>

/** clipboard serializers of the table nodes: the page's own elements plus the formatting payload */
export function tableClipboardNodes(nodes: NodeSpecs): NodeSpecs {
  const out: NodeSpecs = {}
  for (const name of Object.keys(KINDS)) {
    const shown = nodes[name]
    if (!shown) continue
    out[name] = (node) => {
      const spec = shown(node)
      const payload = clipPayload(node)
      if (!payload || !Array.isArray(spec) || !isRecord(spec[1])) return spec
      const [tag, attrs, ...rest] = spec as [string, Record<string, unknown>, ...unknown[]]
      return [tag, { ...attrs, [TABLE_CLIP_ATTR]: payload }, ...rest] as unknown as DOMOutputSpec
    }
  }
  return out
}

/**
 * Post-processes serialized clipboard DOM so tables copied out of Lerche Docs
 * carry real standard inline CSS (`border-collapse`, `border-*`, `padding`,
 * `background-color`) instead of relying solely on app-only `--doc-b-*` CSS
 * custom properties. External apps (WeChat, QQ, Word, WPS, browsers, mail)
 * then render crisp borders and shading, while `data-tbl-clip` stays intact
 * for lossless Lerche round-trip.
 */
export function inlineTableClipboardDom(root: DocumentFragment | HTMLElement): void {
  const tables = Array.from(root.querySelectorAll<HTMLTableElement>('table.doc-table'))
  for (const table of tables) {
    const tStyle = table.style
    if (!tStyle.borderCollapse && !tStyle.borderSpacing) {
      tStyle.borderCollapse = 'collapse'
    }
    const bTop = tStyle.getPropertyValue('--doc-b-t').trim()
    const bRight = tStyle.getPropertyValue('--doc-b-r').trim()
    const bBottom = tStyle.getPropertyValue('--doc-b-b').trim()
    const bLeft = tStyle.getPropertyValue('--doc-b-l').trim()
    const bInsideH = tStyle.getPropertyValue('--doc-b-h').trim()
    const bInsideV = tStyle.getPropertyValue('--doc-b-v').trim()
    const padT = tStyle.getPropertyValue('--doc-cell-pad-t').trim() || '2px'
    const padR = tStyle.getPropertyValue('--doc-cell-pad-r').trim() || '7px'
    const padB = tStyle.getPropertyValue('--doc-cell-pad-b').trim() || '2px'
    const padL = tStyle.getPropertyValue('--doc-cell-pad-l').trim() || '7px'

    // Collect direct rows of this table (ignoring rows inside nested tables)
    const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>('tr')).filter(
      (tr) => tr.closest('table') === table,
    )
    const rowCount = rows.length
    for (let rIdx = 0; rIdx < rowCount; rIdx++) {
      const tr = rows[rIdx]!
      const cells = Array.from(tr.children).filter(
        (el): el is HTMLTableCellElement => el.tagName === 'TD' || el.tagName === 'TH',
      )
      const colCount = cells.length
      for (let cIdx = 0; cIdx < colCount; cIdx++) {
        const cell = cells[cIdx]!
        const cs = cell.style
        const isFirstRow = rIdx === 0
        const isLastRow = rIdx + (cell.rowSpan || 1) >= rowCount
        const isFirstCol = cIdx === 0
        const isLastCol = cIdx === colCount - 1

        if (!cs.borderTop) {
          const v = isFirstRow ? (bTop || bInsideH) : bInsideH
          if (v && v !== 'none') cs.borderTop = v
        }
        if (!cs.borderBottom) {
          const v = isLastRow ? (bBottom || bInsideH) : bInsideH
          if (v && v !== 'none') cs.borderBottom = v
        }
        if (!cs.borderLeft) {
          const v = isFirstCol ? (bLeft || bInsideV) : bInsideV
          if (v && v !== 'none') cs.borderLeft = v
        }
        if (!cs.borderRight) {
          const v = isLastCol ? (bRight || bInsideV) : bInsideV
          if (v && v !== 'none') cs.borderRight = v
        }
        if (!cs.paddingTop && !cs.padding) cs.paddingTop = cs.getPropertyValue('--doc-cell-pad-t').trim() || padT
        if (!cs.paddingRight && !cs.padding) cs.paddingRight = cs.getPropertyValue('--doc-cell-pad-r').trim() || padR
        if (!cs.paddingBottom && !cs.padding) cs.paddingBottom = cs.getPropertyValue('--doc-cell-pad-b').trim() || padB
        if (!cs.paddingLeft && !cs.padding) cs.paddingLeft = cs.getPropertyValue('--doc-cell-pad-l').trim() || padL
        if (!cs.verticalAlign) cs.verticalAlign = 'top'
      }
    }
  }
}

type ParsedBorder = { style: string; szEighths?: number; color?: string }

function parseCssColorHex(raw: string): string | undefined {
  const s = raw.trim().toLowerCase()
  if (!s || s === 'transparent' || s === 'none' || s === 'initial' || s === 'inherit') return undefined
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s)
  if (hex) {
    const h = hex[1]!
    return (h.length === 3 ? h.split('').map((c) => c + c).join('') : h).toUpperCase()
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(s)
  if (rgb) {
    if (rgb[4] !== undefined && parseFloat(rgb[4]) === 0) return undefined
    const toHex = (n: string) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0')
    return (toHex(rgb[1]!) + toHex(rgb[2]!) + toHex(rgb[3]!)).toUpperCase()
  }
  const named: Record<string, string> = {
    black: '000000',
    white: 'FFFFFF',
    gray: '808080',
    grey: '808080',
    silver: 'C0C0C0',
    red: 'FF0000',
    blue: '0000FF',
    green: '008000',
    yellow: 'FFFF00',
  }
  return named[s]
}

function parseCssBorderSide(
  styleVal: string,
  widthVal: string,
  colorVal: string,
): ParsedBorder | undefined {
  const st = styleVal.trim().toLowerCase()
  if (!st || st === 'none' || st === 'hidden') return undefined
  const pxMatch = /^([\d.]+)\s*(px|pt)$/i.exec(widthVal.trim())
  let pt = 0.5
  if (pxMatch) {
    const val = parseFloat(pxMatch[1]!)
    pt = pxMatch[2]!.toLowerCase() === 'pt' ? val : val * 0.75
  } else if (widthVal.trim() === 'medium') {
    pt = 1.5
  } else if (widthVal.trim() === 'thick') {
    pt = 2.25
  }
  if (pt <= 0) return undefined
  const styleMap: Record<string, string> = {
    solid: 'single',
    dashed: 'dashed',
    dotted: 'dotted',
    double: 'double',
  }
  const color = parseCssColorHex(colorVal) ?? '000000'
  return {
    style: styleMap[st] ?? 'single',
    szEighths: Math.max(4, Math.round(pt * 8)),
    color,
  }
}

/**
 * Fallback parseHTML attrs for foreign HTML tables (Excel, Sheets, Word, web)
 * without `data-tbl-clip`: preserves table grid borders so pasted external
 * tables don't turn completely borderless.
 */
export function parseForeignTableAttrs(el: HTMLElement): Record<string, unknown> | null {
  const attrs: Record<string, unknown> = {}
  const borderAttr = el.getAttribute('border')
  const hasBorderAttr = borderAttr !== null && borderAttr !== '0' && borderAttr !== ''
  const cs = el.style
  const top = parseCssBorderSide(cs.borderTopStyle, cs.borderTopWidth, cs.borderTopColor)
  const right = parseCssBorderSide(cs.borderRightStyle, cs.borderRightWidth, cs.borderRightColor)
  const bottom = parseCssBorderSide(cs.borderBottomStyle, cs.borderBottomWidth, cs.borderBottomColor)
  const left = parseCssBorderSide(cs.borderLeftStyle, cs.borderLeftWidth, cs.borderLeftColor)
  if (top || right || bottom || left) {
    const fallback = top ?? right ?? bottom ?? left
    attrs.borders = {
      top: top ?? fallback,
      right: right ?? fallback,
      bottom: bottom ?? fallback,
      left: left ?? fallback,
      insideH: fallback,
      insideV: fallback,
    }
  } else if (hasBorderAttr) {
    const line: ParsedBorder = { style: 'single', szEighths: 4, color: 'BFBFBF' }
    attrs.borders = {
      top: line,
      right: line,
      bottom: line,
      left: line,
      insideH: line,
      insideV: line,
    }
  }
  const fill = parseCssColorHex(cs.backgroundColor)
  if (fill) attrs.tblFill = fill
  return Object.keys(attrs).length > 0 ? attrs : null
}

/**
 * Fallback parseHTML attrs for foreign HTML `<td>`/`<th>` cells without
 * `data-tbl-clip`: extracts inline CSS borders and background shading.
 */
export function parseForeignTableCellAttrs(el: HTMLElement): Record<string, unknown> | null {
  const attrs: Record<string, unknown> = {}
  const cs = el.style
  const borders: Record<string, ParsedBorder> = {}
  const top = parseCssBorderSide(cs.borderTopStyle, cs.borderTopWidth, cs.borderTopColor)
  const right = parseCssBorderSide(cs.borderRightStyle, cs.borderRightWidth, cs.borderRightColor)
  const bottom = parseCssBorderSide(cs.borderBottomStyle, cs.borderBottomWidth, cs.borderBottomColor)
  const left = parseCssBorderSide(cs.borderLeftStyle, cs.borderLeftWidth, cs.borderLeftColor)
  if (top) borders.top = top
  if (right) borders.right = right
  if (bottom) borders.bottom = bottom
  if (left) borders.left = left
  if (Object.keys(borders).length > 0) attrs.borders = borders

  const fill = parseCssColorHex(cs.backgroundColor || el.getAttribute('bgcolor') || '')
  if (fill) attrs.fill = fill

  const color = parseCssColorHex(cs.color)
  if (color) attrs.color = color
  return Object.keys(attrs).length > 0 ? attrs : null
}
