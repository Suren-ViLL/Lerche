/**
 * HTML / MHTML / disguised-spreadsheet import for legacy `.xls` (and
 * misnamed `.xlsx`) files.
 *
 * Many web/OA/ERP/finance/government systems export an HTML `<table>` (often
 * with `xmlns:x="urn:schemas-microsoft-com:office:excel"` and
 * `mso-number-format:'\@'`) or an MHTML package saved with a `.xls` extension.
 * Microsoft Excel sniffs content rather than trusting the extension, whereas
 * binary BIFF/OLE2 readers reject non-CFB containers. This module detects
 * those formats, decodes UTF-8 / UTF-16 / GB18030 / Big5 / Shift_JIS / EUC-KR
 * reliably, and builds a valid OOXML `.xlsx` archive with merges, basic
 * alignment/header/text styles, and CJK-aware auto-fit column widths.
 */

import JSZip from 'jszip'

import {
  MAX_CSV_COLS,
  MAX_CSV_ROWS,
  decodeCsvBuffer,
  escapeXml,
  isNumericCell,
} from './csv-import'
import { DEFAULT_THEME_XML } from './xlsx-default-theme'
import { encodeXlsxEscapes } from './xlsx-escapes'

const OLE2_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const
const INVALID_SHEET_NAME_CHARS = /[\\/?*[\]:]/g
const MAX_SPAN_CLAMP = 256

export function isOle2Bytes(bytes: Uint8Array): boolean {
  if (bytes.length < OLE2_SIGNATURE.length) return false
  for (let i = 0; i < OLE2_SIGNATURE.length; i += 1) {
    if (bytes[i] !== OLE2_SIGNATURE[i]) return false
  }
  return true
}

export function isZipBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  )
}

/**
 * Distinguishes an OOXML `.xlsx`/`.xlsm` archive renamed to `.xls` from other
 * ZIP-based spreadsheet containers (such as `.ods`).
 */
export async function isOoxmlWorkbookZip(bytes: Uint8Array): Promise<boolean> {
  if (!isZipBytes(bytes)) return false
  try {
    const zip = await JSZip.loadAsync(bytes)
    return zip.file('xl/workbook.xml') !== null
  } catch {
    return false
  }
}

function decodeStrict(bytes: Uint8Array, charset: string): string | null {
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function decodeLenient(bytes: Uint8Array, charset: string): string | null {
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes)
  } catch {
    return null
  }
}

function normalizeCharsetLabel(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase().replace(/^['"]|['"]$/g, '')
  if (!cleaned) return null
  if (cleaned === 'utf8' || cleaned === 'utf-8') return 'utf-8'
  if (
    cleaned === 'gb2312' ||
    cleaned === 'gb_2312' ||
    cleaned === 'gb_2312-80' ||
    cleaned === 'gbk' ||
    cleaned === 'gb18030' ||
    cleaned === 'x-gbk' ||
    cleaned === 'cp936' ||
    cleaned === 'ms936' ||
    cleaned === 'chinese'
  ) {
    return 'gb18030'
  }
  if (cleaned === 'big5' || cleaned === 'big-5' || cleaned === 'cp950') return 'big5'
  if (
    cleaned === 'shift_jis' ||
    cleaned === 'shift-jis' ||
    cleaned === 'sjis' ||
    cleaned === 'cp932' ||
    cleaned === 'windows-31j'
  ) {
    return 'shift_jis'
  }
  if (cleaned === 'euc-kr' || cleaned === 'euc_kr' || cleaned === 'ks_c_5601-1987' || cleaned === 'cp949') {
    return 'euc-kr'
  }
  if (cleaned === 'utf-16' || cleaned === 'utf-16le' || cleaned === 'utf16le') return 'utf-16le'
  if (cleaned === 'utf-16be' || cleaned === 'utf16be') return 'utf-16be'
  if (cleaned === 'iso-8859-1' || cleaned === 'latin1' || cleaned === 'windows-1252') {
    return 'windows-1252'
  }
  return cleaned
}

function textPlausibilityScore(text: string): number {
  let score = 0
  const limit = Math.min(text.length, 32_768)
  for (let i = 0; i < limit; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 0xfffd) score -= 25
    else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) score -= 12
    else if (code < 0x7f) score += 1
    else if (code >= 0xff61 && code <= 0xff9f) score -= 2
    else if (
      (code >= 0x3000 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      score += 2
    }
  }
  return score
}

function extractHtmlMetaCharset(bytes: Uint8Array): string | null {
  const head = decodeLenient(bytes.subarray(0, Math.min(bytes.length, 8192)), 'windows-1252') ?? ''
  // <meta charset="utf-8"> or <meta http-equiv="content-type" content="...; charset=gb2312">
  const metaMatch =
    /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(head) ??
    /<meta\b[^>]*\bcontent\s*=\s*["'][^"']*;\s*charset\s*=\s*([a-z0-9._-]+)/i.exec(head)
  if (!metaMatch?.[1]) return null
  return normalizeCharsetLabel(metaMatch[1])
}

function extractXmlDeclaredCharset(bytes: Uint8Array): string | null {
  const head = decodeLenient(bytes.subarray(0, Math.min(bytes.length, 1024)), 'windows-1252') ?? ''
  const match = /<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(head)
  if (!match?.[1]) return null
  return normalizeCharsetLabel(match[1])
}

/**
 * Decode an HTML or XML byte buffer, honoring BOM, UTF-16, `<meta charset>`,
 * and falling back to strict UTF-8 / legacy CJK detection (`decodeCsvBuffer`).
 */
export function decodeHtmlBuffer(
  bytes: Uint8Array,
  preferredCharset?: string,
  explicitCharset?: string,
): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return decodeLenient(bytes.subarray(3), 'utf-8') ?? ''
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return decodeLenient(bytes.subarray(2), 'utf-16le') ?? ''
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decodeLenient(bytes.subarray(2), 'utf-16be') ?? ''
  }

  const declared =
    (explicitCharset ? normalizeCharsetLabel(explicitCharset) : null) ?? extractHtmlMetaCharset(bytes)

  if (declared === 'utf-8') {
    const strictUtf8 = decodeStrict(bytes, 'utf-8')
    if (strictUtf8 !== null) return strictUtf8
    return decodeCsvBuffer(bytes, preferredCharset)
  }

  if (declared && declared !== 'utf-16le' && declared !== 'utf-16be') {
    const declaredText = decodeLenient(bytes, declared)
    if (declaredText !== null) {
      // Guard against backends that emit UTF-8 bytes with a stale `<meta charset="gb2312">`.
      const strictUtf8 = decodeStrict(bytes, 'utf-8')
      if (strictUtf8 !== null && textPlausibilityScore(strictUtf8) > textPlausibilityScore(declaredText)) {
        return strictUtf8
      }
      return declaredText
    }
  }

  return decodeCsvBuffer(bytes, preferredCharset)
}

/**
 * Detects SpreadsheetML 2003 XML (`<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">`),
 * including UTF-16 or GBK-encoded variants that the Rust sidecar's UTF-8 reader would reject.
 */
export function looksLikeSpreadsheetMlXml(bytes: Uint8Array, preferredCharset?: string): boolean {
  if (isOle2Bytes(bytes) || isZipBytes(bytes)) return false
  const head = decodeHtmlBuffer(
    bytes.subarray(0, Math.min(bytes.length, 8192)),
    preferredCharset,
    extractXmlDeclaredCharset(bytes) ?? undefined,
  )
  return (
    head.includes('urn:schemas-microsoft-com:office:spreadsheet') ||
    /<(?:ss:)?Workbook\b/.test(head)
  )
}

/**
 * If a SpreadsheetML XML buffer is encoded in a non-UTF-8 charset (e.g. GBK /
 * GB2312 / UTF-16), returns a UTF-8 transcoded copy with its XML declaration
 * updated to `UTF-8`. Returns `null` when the bytes are already valid UTF-8.
 */
export function transcodeSpreadsheetMlToUtf8(
  bytes: Uint8Array,
  preferredCharset?: string,
): Buffer | null {
  const withoutBom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes
  const xmlCharset = extractXmlDeclaredCharset(bytes)
  const isUtf16Bom =
    bytes.length >= 2 &&
    ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))
  if (!isUtf16Bom && decodeStrict(withoutBom, 'utf-8') !== null) {
    // Already valid UTF-8. Still normalize a stale non-UTF-8 encoding declaration if present.
    if (!xmlCharset || xmlCharset === 'utf-8') return null
  }
  const decoded = decodeHtmlBuffer(bytes, preferredCharset, xmlCharset ?? undefined)
  const rewritten = decoded.replace(
    /(<\?xml\b[^>]*\bencoding\s*=\s*)(["'])[^"']+\2/i,
    '$1"UTF-8"',
  )
  return Buffer.from(rewritten, 'utf8')
}

function isMhtmlText(text: string): boolean {
  const headerBlock = text.slice(0, 4096)
  return (
    /(?:^|\r?\n)MIME-Version\s*:/i.test(headerBlock) &&
    /(?:^|\r?\n)Content-Type\s*:\s*multipart\//i.test(headerBlock)
  )
}

/**
 * Returns true if `bytes` look like an HTML or MHTML spreadsheet disguised
 * under a `.xls` or `.xlsx` filename.
 */
export function looksLikeHtmlSpreadsheet(bytes: Uint8Array, preferredCharset?: string): boolean {
  if (bytes.length === 0 || isOle2Bytes(bytes) || isZipBytes(bytes)) return false
  if (looksLikeSpreadsheetMlXml(bytes, preferredCharset)) return false

  const sample = bytes.subarray(0, Math.min(bytes.length, 65_536))
  const text = decodeHtmlBuffer(sample, preferredCharset)
  if (isMhtmlText(text)) return true

  // Strip leading BOM, whitespace, XML prolog, and HTML comments to inspect opening tag.
  const trimmed = text
    .replace(/^\uFEFF/, '')
    .replace(/^(?:\s|<!--[\s\S]*?-->|<\?xml[^>]*\?>)+/i, '')
  const startsLikeHtml =
    /^(?:<!doctype\s+html\b|<html\b|<head\b|<meta\b|<style\b|<body\b|<table\b|<thead\b|<tbody\b|<tr\b|<div\b|<font\b|<center\b)/i.test(
      trimmed,
    )
  if (!startsLikeHtml) return false

  // Require table markup (or an Office Excel HTML namespace in case the first <table> sits past 64 KB).
  return (
    /<table\b|<tr\b|<td\b|<th\b/i.test(text) ||
    /urn:schemas-microsoft-com:office:excel/i.test(text) ||
    /application\/vnd\.ms-excel/i.test(text)
  )
}

/**
 * Heuristic check for plain-text CSV/TSV files saved with a `.xls` extension
 * (used only as a last-resort fallback after binary/XML/HTML readers decline).
 */
export function looksLikeDelimitedText(bytes: Uint8Array, preferredCharset?: string): boolean {
  if (bytes.length === 0 || isOle2Bytes(bytes) || isZipBytes(bytes)) return false
  const sample = bytes.subarray(0, Math.min(bytes.length, 32_768))
  const text = decodeCsvBuffer(sample, preferredCharset)
  if (!text.trim()) return false
  let controlCount = 0
  let replacementCount = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 0xfffd) replacementCount += 1
    else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) controlCount += 1
  }
  const len = Math.max(text.length, 1)
  if (controlCount / len > 0.01) return false
  if (replacementCount / len > 0.05) return false
  return true
}

// ── MHTML unpacking ────────────────────────────────────────────────────────

interface MhtmlPart {
  readonly contentType: string
  readonly contentLocation?: string | undefined
  readonly text: string
}

function decodeQuotedPrintableBytes(raw: string): Uint8Array {
  // Remove soft line breaks (`=\r\n` or `=\n`)
  const unwrapped = raw.replace(/=\r?\n/g, '')
  const out: number[] = []
  for (let i = 0; i < unwrapped.length; i += 1) {
    const ch = unwrapped[i]
    if (ch === '=' && i + 2 < unwrapped.length) {
      const hex = unwrapped.slice(i + 1, i + 3)
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out.push(Number.parseInt(hex, 16))
        i += 2
        continue
      }
    }
    out.push(unwrapped.charCodeAt(i) & 0xff)
  }
  return Uint8Array.from(out)
}

function extractMhtmlHtmlParts(bytes: Uint8Array, preferredCharset?: string): MhtmlPart[] {
  // Use raw 1:1 byte-to-char latin1 (NOT windows-1252, which remaps 0x80..0x9F)
  // so 8bit UTF-8/GBK part bodies round-trip back to their exact original bytes.
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
  const boundaryMatch = /boundary\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s;]+))/i.exec(raw.slice(0, 4096))
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2] ?? boundaryMatch?.[3]
  if (!boundary) return []

  const delimiter = `--${boundary}`
  const segments = raw.split(delimiter)
  const parts: MhtmlPart[] = []
  for (let i = 1; i < segments.length; i += 1) {
    const segment = segments[i]
    if (!segment || segment.startsWith('--')) continue
    const sepMatch = /\r?\n\r?\n/.exec(segment)
    if (!sepMatch) continue
    const headerText = segment.slice(0, sepMatch.index)
    const bodyRaw = segment.slice(sepMatch.index + sepMatch[0].length).replace(/\r?\n$/, '')

    // Unfold multi-line MIME headers
    const unfolded = headerText.replace(/\r?\n[ \t]+/g, ' ')
    const contentTypeMatch = /^Content-Type\s*:\s*(.+)$/im.exec(unfolded)
    const contentType = contentTypeMatch?.[1]?.trim() ?? ''
    if (!/^text\/html\b/i.test(contentType)) continue

    const charsetMatch = /charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType)
    const partCharset = charsetMatch?.[1]
    const encodingMatch = /^Content-Transfer-Encoding\s*:\s*([^\s;]+)/im.exec(unfolded)
    const transferEncoding = encodingMatch?.[1]?.trim().toLowerCase() ?? '8bit'
    const locationMatch = /^Content-Location\s*:\s*(.+)$/im.exec(unfolded)
    const contentLocation = locationMatch?.[1]?.trim()

    let bodyBytes: Uint8Array
    if (transferEncoding === 'quoted-printable') {
      bodyBytes = decodeQuotedPrintableBytes(bodyRaw)
    } else if (transferEncoding === 'base64') {
      bodyBytes = Buffer.from(bodyRaw.replace(/\s+/g, ''), 'base64')
    } else {
      bodyBytes = Uint8Array.from(bodyRaw, (c) => c.charCodeAt(0) & 0xff)
    }

    parts.push({
      contentType,
      contentLocation,
      text: decodeHtmlBuffer(bodyBytes, preferredCharset, partCharset),
    })
  }
  return parts
}

// ── HTML entity decoding & sheet name sanitization ─────────────────────────

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  yen: '\u00a5',
  yuan: '\u00a5',
  times: '\u00d7',
  divide: '\u00f7',
  plusmn: '\u00b1',
  deg: '\u00b0',
  laquo: '\u00ab',
  raquo: '\u00bb',
  ldquo: '\u201c',
  rdquo: '\u201d',
  lsquo: '\u2018',
  rsquo: '\u2019',
  middot: '\u00b7',
  bull: '\u2022',
}

export function decodeHtmlEntities(input: string): string {
  if (!input.includes('&')) return input
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g, (full, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) {
        return code === 0xa0 ? ' ' : String.fromCodePoint(code)
      }
      return full
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) {
        return code === 0xa0 ? ' ' : String.fromCodePoint(code)
      }
      return full
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? full
  })
}

function sanitizeSheetName(raw: string | undefined, fallback: string, usedLower: Set<string>): string {
  let candidate = decodeHtmlEntities(raw ?? '').trim()
  // Common web export snippets leave `{worksheet}`, `${sheetName}`, or `{{name}}` unsubstituted.
  if (!candidate || /^\{+[^{}]+\}+$|^\$\{[^{}]+\}$/.test(candidate)) {
    candidate = fallback
  }
  candidate = candidate
    .replace(INVALID_SHEET_NAME_CHARS, '_')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31)
    .replace(/^'+|'+$/g, '')
    .trim()
  if (!candidate) candidate = fallback

  let unique = candidate
  let suffix = 2
  while (usedLower.has(unique.toLowerCase())) {
    const tag = ` (${suffix})`
    unique = `${candidate.slice(0, 31 - tag.length)}${tag}`
    suffix += 1
  }
  usedLower.add(unique.toLowerCase())
  return unique
}

interface ExcelWorksheetMeta {
  readonly name: string
  readonly href?: string | undefined
}

function extractExcelWorksheetMeta(html: string): ExcelWorksheetMeta[] {
  const results: ExcelWorksheetMeta[] = []
  const wsRegex = /<x:ExcelWorksheet\b[^>]*>([\s\S]*?)<\/x:ExcelWorksheet>/gi
  let match: RegExpExecArray | null
  while ((match = wsRegex.exec(html)) !== null) {
    const inner = match[1] ?? ''
    const nameMatch = /<x:Name\b[^>]*>([\s\S]*?)<\/x:Name>/i.exec(inner)
    const hrefMatch = /<x:WorksheetSource\b[^>]*\bHRef\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(inner)
    const name = nameMatch?.[1]?.trim() ?? ''
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3]
    if (name || href) results.push({ name, href })
  }
  return results
}

// ── HTML table parsing ─────────────────────────────────────────────────────

type HorizontalAlign = 'left' | 'center' | 'right'

interface ParsedHtmlCell {
  readonly row: number
  readonly col: number
  readonly value: string
  readonly numericValue?: number | undefined
  readonly decimalPlaces?: number | undefined
  readonly bold: boolean
  readonly textFormat: boolean
  readonly align?: HorizontalAlign | undefined
  readonly wrapText: boolean
  readonly colSpan: number
  readonly rowSpan: number
}

interface ParsedHtmlSheet {
  readonly name: string
  readonly cells: ParsedHtmlCell[]
  readonly merges: string[]
  readonly maxRow: number
  readonly maxCol: number
}

function parseTagAttributes(attrString: string): Map<string, string> {
  const attrs = new Map<string, string>()
  const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let match: RegExpExecArray | null
  while ((match = re.exec(attrString)) !== null) {
    const name = match[1]!.toLowerCase()
    const value = match[2] ?? match[3] ?? match[4] ?? ''
    attrs.set(name, value)
  }
  return attrs
}

function parsePositiveSpan(raw: string | undefined): number {
  if (!raw) return 1
  const n = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(n) || n <= 1) return 1
  return Math.min(n, MAX_SPAN_CLAMP)
}

function parseHorizontalAlign(
  alignAttr: string | undefined,
  styleAttr: string | undefined,
): HorizontalAlign | undefined {
  const fromStyle = styleAttr
    ? /(?:^|;)\s*text-align\s*:\s*(left|center|right)\b/i.exec(styleAttr)?.[1]?.toLowerCase()
    : undefined
  const raw = fromStyle ?? alignAttr?.trim().toLowerCase()
  if (raw === 'left' || raw === 'center' || raw === 'right') return raw
  return undefined
}

function hasMsoTextNumberFormat(styleAttr: string | undefined): boolean {
  if (!styleAttr) return false
  // Matches mso-number-format:'\@', mso-number-format:"\@", mso-number-format:'@', mso-number-format:@
  return /mso-number-format\s*:\s*["']?\\?@["']?(?:\s*;|\s*$)/i.test(styleAttr)
}

function hasBoldStyle(styleAttr: string | undefined): boolean {
  if (!styleAttr) return false
  return /(?:^|;)\s*font-weight\s*:\s*(?:bold|bolder|[6-9]00)\b/i.test(styleAttr)
}

function extractCellText(rawInnerHtml: string): string {
  if (!rawInnerHtml) return ''
  // Normalize HTML source newlines/tabs to spaces first, then turn explicit <br> and block closes into \n.
  const prepared = rawInnerHtml
    .replace(/\r\n?|\n/g, ' ')
    .replace(/<br\b[^>]*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  const decoded = decodeHtmlEntities(prepared)
  // Collapse repeated horizontal spaces per line while preserving explicit line breaks.
  const lines = decoded.split('\n').map((line) => line.replace(/[ \t\f\v]+/g, ' ').trim())
  // Trim leading/trailing blank lines introduced by block wrappers.
  while (lines.length > 0 && lines[0] === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.join('\n')
}

function stripNonContentBlocks(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<xml\b[^>]*>[\s\S]*?<\/xml>/gi, '')
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
}

function columnLabel(column: number): string {
  let label = ''
  let remaining = column + 1
  while (remaining > 0) {
    remaining -= 1
    label = String.fromCharCode(65 + (remaining % 26)) + label
    remaining = Math.floor(remaining / 26)
  }
  return label
}

function cellRef(row: number, col: number): string {
  return `${columnLabel(col)}${row + 1}`
}

interface RawCellSpec {
  readonly isHeader: boolean
  readonly attrs: Map<string, string>
  readonly innerHtml: string
}

/**
 * Extracts all top-level tables from an HTML fragment (treating nested tables
 * inside a `<td>`/`<th>` as inline cell content rather than separate tables).
 */
function extractTablesFromHtml(html: string): RawCellSpec[][][] {
  const cleaned = stripNonContentBlocks(html)
  const tables: RawCellSpec[][][] = []

  // Scan tags respecting quoted attributes so `>` inside attributes doesn't terminate early.
  const tagRegex = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+(?:[^>/"']|"[^"]*"|'[^']*'|\/(?!>))*)?)\s*(\/?)>/g

  let tableDepth = 0
  let currentTable: RawCellSpec[][] | null = null
  let currentRow: RawCellSpec[] | null = null
  let activeCell: { isHeader: boolean; attrs: Map<string, string>; contentStart: number } | null =
    null
  let implicitTable = false

  const closeActiveCell = (endIndex: number): void => {
    if (!activeCell || !currentRow) return
    currentRow.push({
      isHeader: activeCell.isHeader,
      attrs: activeCell.attrs,
      innerHtml: cleaned.slice(activeCell.contentStart, endIndex),
    })
    activeCell = null
  }

  const closeCurrentRow = (endIndex: number): void => {
    closeActiveCell(endIndex)
    if (currentRow && currentRow.length > 0 && currentTable) {
      currentTable.push(currentRow)
    }
    currentRow = null
  }

  const closeCurrentTable = (endIndex: number): void => {
    closeCurrentRow(endIndex)
    if (currentTable && currentTable.length > 0) {
      tables.push(currentTable)
    }
    currentTable = null
    implicitTable = false
  }

  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(cleaned)) !== null) {
    const isClosing = match[1] === '/'
    const tag = match[2]!.toLowerCase()
    const attrStr = match[3] ?? ''
    const isSelfClosing = match[4] === '/'
    const tagStart = match.index
    const tagEnd = tagRegex.lastIndex

    if (tag === 'table') {
      if (!isClosing) {
        if (tableDepth === 0) {
          if (implicitTable) closeCurrentTable(tagStart)
          currentTable = []
          currentRow = null
          activeCell = null
        }
        if (!isSelfClosing) tableDepth += 1
      } else if (tableDepth > 0) {
        tableDepth -= 1
        if (tableDepth === 0) {
          closeCurrentTable(tagStart)
        }
      }
      continue
    }

    // Ignore structural tags inside nested tables (tableDepth > 1); their text is captured by the outer cell.
    if (tableDepth > 1) continue

    if (tag === 'tr') {
      if (!isClosing) {
        if (!currentTable) {
          currentTable = []
          implicitTable = true
        }
        closeCurrentRow(tagStart)
        currentRow = []
      } else {
        closeCurrentRow(tagStart)
      }
      continue
    }

    if (tag === 'td' || tag === 'th') {
      if (!isClosing) {
        if (!currentTable) {
          currentTable = []
          implicitTable = true
        }
        if (!currentRow) {
          currentRow = []
        }
        closeActiveCell(tagStart)
        const attrs = parseTagAttributes(attrStr)
        if (isSelfClosing) {
          currentRow.push({ isHeader: tag === 'th', attrs, innerHtml: '' })
        } else {
          activeCell = { isHeader: tag === 'th', attrs, contentStart: tagEnd }
        }
      } else if (activeCell) {
        closeActiveCell(tagStart)
      }
    }
  }

  closeCurrentTable(cleaned.length)
  return tables
}

function buildParsedSheet(name: string, tables: RawCellSpec[][][]): ParsedHtmlSheet {
  const cells: ParsedHtmlCell[] = []
  const merges: string[] = []
  const occupied = new Map<number, Set<number>>()
  const isOccupied = (r: number, c: number): boolean => occupied.get(r)?.has(c) ?? false
  const markOccupied = (r: number, c: number): void => {
    let rowSet = occupied.get(r)
    if (!rowSet) {
      rowSet = new Set<number>()
      occupied.set(r, rowSet)
    }
    rowSet.add(c)
  }

  let baseRow = 0
  let maxRow = 0
  let maxCol = 0

  for (let tIdx = 0; tIdx < tables.length; tIdx += 1) {
    const table = tables[tIdx]!
    if (tIdx > 0 && maxRow > 0) {
      // Leave one blank separator row between sequential top-level tables.
      baseRow = maxRow + 1
    }
    for (let rOffset = 0; rOffset < table.length; rOffset += 1) {
      const rowIndex = baseRow + rOffset
      if (rowIndex >= MAX_CSV_ROWS) break
      const rawRow = table[rOffset]!
      let colIndex = 0
      for (const rawCell of rawRow) {
        while (isOccupied(rowIndex, colIndex)) colIndex += 1
        if (colIndex >= MAX_CSV_COLS) break

        const desiredColSpan = parsePositiveSpan(rawCell.attrs.get('colspan'))
        const desiredRowSpan = parsePositiveSpan(rawCell.attrs.get('rowspan'))
        // Clamp colspan if it would overlap a previously spanned cell on the same row.
        let colSpan = 1
        while (
          colSpan < desiredColSpan &&
          colIndex + colSpan < MAX_CSV_COLS &&
          !isOccupied(rowIndex, colIndex + colSpan)
        ) {
          colSpan += 1
        }
        const rowSpan = Math.min(desiredRowSpan, MAX_CSV_ROWS - rowIndex)

        for (let r = rowIndex; r < rowIndex + rowSpan; r += 1) {
          for (let c = colIndex; c < colIndex + colSpan; c += 1) {
            markOccupied(r, c)
          }
        }
        if (colSpan > 1 || rowSpan > 1) {
          merges.push(`${cellRef(rowIndex, colIndex)}:${cellRef(rowIndex + rowSpan - 1, colIndex + colSpan - 1)}`)
        }

        const styleAttr = rawCell.attrs.get('style')
        const text = extractCellText(rawCell.innerHtml)
        const hasMsoText = hasMsoTextNumberFormat(styleAttr)
        const forceStr = rawCell.attrs.has('x:str')
        const xNumAttr = rawCell.attrs.get('x:num')

        let numericValue: number | undefined
        let decimalPlaces: number | undefined
        if (!forceStr) {
          if (xNumAttr !== undefined && xNumAttr.trim() !== '') {
            const parsed = Number(xNumAttr.trim())
            if (Number.isFinite(parsed)) numericValue = parsed
          } else if (text !== '' && isNumericCell(text)) {
            // Smart numeric coercion: even when OA HTML stamps mso-number-format:'\@' on
            // every <td>, safe plain numbers (e.g. 663, 0, 216.50) become real numbers so
            // formulas/auto-sum work and "number stored as text" warnings never appear.
            // Leading-zero codes (00123) and >15-digit IDs fail isNumericCell and stay text.
            numericValue = Number(text)
            const fracMatch = /\.([0-9]+)$/.exec(text)
            if (fracMatch?.[1] && fracMatch[1].endsWith('0') && fracMatch[1].length <= 6) {
              decimalPlaces = fracMatch[1].length
            }
          }
        }
        const textFormat = numericValue === undefined && hasMsoText

        const explicitAlign = parseHorizontalAlign(rawCell.attrs.get('align'), styleAttr)
        const align = explicitAlign ?? (rawCell.isHeader ? 'center' : undefined)
        const bold = rawCell.isHeader || hasBoldStyle(styleAttr)

        if (text !== '' || numericValue !== undefined) {
          cells.push({
            row: rowIndex,
            col: colIndex,
            value: text,
            numericValue,
            decimalPlaces,
            bold,
            textFormat,
            align,
            wrapText: text.includes('\n'),
            colSpan,
            rowSpan,
          })
        }

        maxRow = Math.max(maxRow, rowIndex + rowSpan)
        maxCol = Math.max(maxCol, colIndex + colSpan)
        colIndex += colSpan
      }
      // Drop occupancy tracking for completed rows to keep memory bounded on large tables.
      occupied.delete(rowIndex)
    }
    baseRow = maxRow
  }

  return { name, cells, merges, maxRow, maxCol }
}

function visualWidthOfText(text: string): number {
  let maxLine = 0
  for (const line of text.split('\n')) {
    let width = 0
    for (const ch of line) {
      const code = ch.codePointAt(0) ?? 0
      // CJK / full-width characters take ~2.4 columns in Excel/Univer fonts.
      if (
        (code >= 0x1100 && code <= 0x115f) ||
        (code >= 0x2e80 && code <= 0x9fff) ||
        (code >= 0xac00 && code <= 0xd7af) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xfe10 && code <= 0xfe6f) ||
        (code >= 0xff00 && code <= 0xff60) ||
        (code >= 0xffe0 && code <= 0xffe6)
      ) {
        width += 2.4
      } else {
        width += 1.15
      }
    }
    if (width > maxLine) maxLine = width
  }
  return maxLine
}

// ── Stylesheet & OOXML package builder ─────────────────────────────────────

interface StyleSpec {
  readonly bold: boolean
  readonly textFormat: boolean
  readonly decimalPlaces?: number | undefined
  readonly align?: HorizontalAlign | undefined
  readonly wrapText: boolean
}

class StyleTable {
  private readonly indexByKey = new Map<string, number>()
  private readonly specs: StyleSpec[] = []
  private readonly customNumFmtIds = new Map<number, number>()
  private readonly customNumFmts: { id: number; code: string }[] = []

  constructor() {
    // xf 0 is always the default Normal cell style.
    this.register({ bold: false, textFormat: false, align: undefined, wrapText: false })
  }

  private numFmtIdForDecimals(decimals: number): number {
    const existing = this.customNumFmtIds.get(decimals)
    if (existing !== undefined) return existing
    const id = 164 + this.customNumFmts.length
    this.customNumFmtIds.set(decimals, id)
    this.customNumFmts.push({ id, code: `0.${'0'.repeat(decimals)}` })
    return id
  }

  register(spec: StyleSpec): number {
    const key = `${spec.bold ? 1 : 0}|${spec.textFormat ? 1 : 0}|${spec.decimalPlaces ?? ''}|${spec.align ?? ''}|${spec.wrapText ? 1 : 0}`
    const existing = this.indexByKey.get(key)
    if (existing !== undefined) return existing
    const id = this.specs.length
    this.specs.push(spec)
    this.indexByKey.set(key, id)
    return id
  }

  toXml(): string {
    const needsBoldFont = this.specs.some((s) => s.bold)
    const fontsXml = needsBoldFont
      ? '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
      : '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
    const xfsXml = this.specs
      .map((s) => {
        const numFmtId = s.textFormat
          ? 49
          : s.decimalPlaces !== undefined
            ? this.numFmtIdForDecimals(s.decimalPlaces)
            : 0
        const fontId = s.bold ? 1 : 0
        const applyNum = numFmtId !== 0 ? ' applyNumberFormat="1"' : ''
        const applyFont = s.bold ? ' applyFont="1"' : ''
        const hasAlign = s.align !== undefined || s.wrapText
        if (!hasAlign) {
          return `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="0" borderId="0" xfId="0"${applyNum}${applyFont}/>`
        }
        const hAttr = s.align ? ` horizontal="${s.align}"` : ''
        const wAttr = s.wrapText ? ' wrapText="1"' : ''
        return `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="0" borderId="0" xfId="0"${applyNum}${applyFont} applyAlignment="1"><alignment${hAttr}${wAttr}/></xf>`
      })
      .join('')
    const numFmtsXml =
      this.customNumFmts.length > 0
        ? `<numFmts count="${this.customNumFmts.length}">${this.customNumFmts
            .map((f) => `<numFmt numFmtId="${f.id}" formatCode="${f.code}"/>`)
            .join('')}</numFmts>`
        : ''
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      numFmtsXml +
      fontsXml +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${this.specs.length}">${xfsXml}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>'
    )
  }
}

function buildWorksheetXml(sheet: ParsedHtmlSheet, styles: StyleTable): string {
  const lastCol = columnLabel(Math.max(sheet.maxCol, 1) - 1)
  const lastRow = Math.max(sheet.maxRow, 1)

  const colWidths = new Map<number, number>()
  const rowsMap = new Map<number, ParsedHtmlCell[]>()

  for (const cell of sheet.cells) {
    let rowCells = rowsMap.get(cell.row)
    if (!rowCells) {
      rowCells = []
      rowsMap.set(cell.row, rowCells)
    }
    rowCells.push(cell)

    // Only size single-column cells so wide banner headers don't stretch column A.
    if (cell.colSpan === 1) {
      const measured = visualWidthOfText(cell.value)
      const prev = colWidths.get(cell.col) ?? 0
      if (measured > prev) colWidths.set(cell.col, measured)
    }
  }

  let colsXml = ''
  if (colWidths.size > 0) {
    const entries: string[] = []
    for (let c = 0; c < sheet.maxCol; c += 1) {
      const rawWidth = colWidths.get(c)
      if (rawWidth === undefined) continue
      const fitted = Math.min(Math.max(rawWidth + 5.0, 10), 70)
      const colNumber = c + 1
      entries.push(
        `<col min="${colNumber}" max="${colNumber}" width="${fitted.toFixed(2)}" customWidth="1"/>`,
      )
    }
    if (entries.length > 0) colsXml = `<cols>${entries.join('')}</cols>`
  }

  const rowNumbers = [...rowsMap.keys()].sort((a, b) => a - b)
  const sheetDataParts: string[] = []
  for (const rowIdx of rowNumbers) {
    const rowCells = rowsMap.get(rowIdx)!
    rowCells.sort((a, b) => a.col - b.col)
    const cellXmls: string[] = []
    for (const cell of rowCells) {
      const styleId = styles.register({
        bold: cell.bold,
        textFormat: cell.textFormat,
        decimalPlaces: cell.decimalPlaces,
        align: cell.align,
        wrapText: cell.wrapText,
      })
      const styleAttr = styleId > 0 ? ` s="${styleId}"` : ''
      const ref = cellRef(cell.row, cell.col)
      if (cell.numericValue !== undefined) {
        cellXmls.push(`<c r="${ref}"${styleAttr}><v>${cell.numericValue}</v></c>`)
      } else {
        const escaped = escapeXml(encodeXlsxEscapes(cell.value))
        cellXmls.push(`<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`)
      }
    }
    if (cellXmls.length > 0) {
      sheetDataParts.push(`<row r="${rowIdx + 1}">${cellXmls.join('')}</row>`)
    }
  }

  const mergesXml =
    sheet.merges.length > 0
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
      : ''

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:${lastCol}${lastRow}"/>` +
    colsXml +
    `<sheetData>${sheetDataParts.join('')}</sheetData>` +
    mergesXml +
    '</worksheet>'
  )
}

export interface HtmlImportOptions {
  readonly preferredCharset?: string | undefined
  readonly fallbackSheetName?: string | undefined
}

export interface HtmlImportResult {
  readonly buffer: Buffer
  readonly sheetCount: number
  readonly rowCount: number
  readonly cellCount: number
}

function parseSheetsFromHtmlBytes(
  bytes: Uint8Array,
  options?: HtmlImportOptions,
): ParsedHtmlSheet[] {
  const preferred = options?.preferredCharset
  const fallbackBase = options?.fallbackSheetName ?? 'Sheet1'
  const usedNames = new Set<string>()

  const headText = decodeHtmlBuffer(bytes.subarray(0, Math.min(bytes.length, 4096)), preferred)
  if (isMhtmlText(headText)) {
    const parts = extractMhtmlHtmlParts(bytes, preferred)
    if (parts.length > 0) {
      // Check if one part is an Excel workbook frame referencing separate worksheet HTML parts.
      const workbookMeta = parts.flatMap((p) => extractExcelWorksheetMeta(p.text))
      const withHrefs = workbookMeta.filter((m) => m.href)
      if (withHrefs.length > 0) {
        const mapped: ParsedHtmlSheet[] = []
        for (let i = 0; i < withHrefs.length; i += 1) {
          const meta = withHrefs[i]!
          const normalizedHref = meta.href!.replace(/\\/g, '/').toLowerCase()
          const matchedPart = parts.find((p) => {
            const loc = p.contentLocation?.replace(/\\/g, '/').toLowerCase() ?? ''
            return loc.endsWith(normalizedHref) || loc.endsWith(`/${normalizedHref.split('/').pop() ?? ''}`)
          })
          if (!matchedPart) continue
          const tables = extractTablesFromHtml(matchedPart.text)
          const sheetName = sanitizeSheetName(meta.name, `Sheet${mapped.length + 1}`, usedNames)
          mapped.push(buildParsedSheet(sheetName, tables))
        }
        if (mapped.length > 0) return mapped
      }

      // Otherwise treat each HTML part containing table data as a sheet.
      const sheets: ParsedHtmlSheet[] = []
      for (const part of parts) {
        const tables = extractTablesFromHtml(part.text)
        if (tables.length === 0) continue
        const meta = extractExcelWorksheetMeta(part.text)
        const name = sanitizeSheetName(
          meta[0]?.name,
          sheets.length === 0 ? fallbackBase : `Sheet${sheets.length + 1}`,
          usedNames,
        )
        sheets.push(buildParsedSheet(name, tables))
      }
      if (sheets.length > 0) return sheets
    }
  }

  const html = decodeHtmlBuffer(bytes, preferred)
  const meta = extractExcelWorksheetMeta(html)
  const tables = extractTablesFromHtml(html)
  const sheetName = sanitizeSheetName(meta[0]?.name, fallbackBase, usedNames)
  return [buildParsedSheet(sheetName, tables)]
}

/**
 * Converts an HTML-table or MHTML `.xls`/`.xlsx` byte buffer into a valid
 * OOXML `.xlsx` archive buffer ready for `xlsx-sidecar.exe` and Excel.
 */
export async function htmlToXlsxBuffer(
  bytes: Uint8Array,
  options?: HtmlImportOptions,
): Promise<HtmlImportResult> {
  const sheets = parseSheetsFromHtmlBytes(bytes, options)
  const styles = new StyleTable()
  const sheetXmls = sheets.map((sheet) => buildWorksheetXml(sheet, styles))

  const zip = new JSZip()
  const sheetOverrides = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('')
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheetOverrides +
      '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>',
  )
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>',
  )

  const sheetEntries = sheets
    .map(
      (sheet, i) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join('')
  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      `<sheets>${sheetEntries}</sheets></workbook>`,
  )

  const sheetRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('')
  const themeRelId = sheets.length + 1
  const stylesRelId = sheets.length + 2
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheetRels +
      `<Relationship Id="rId${themeRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>` +
      `<Relationship Id="rId${stylesRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
      '</Relationships>',
  )
  zip.file('xl/theme/theme1.xml', DEFAULT_THEME_XML)
  zip.file('xl/styles.xml', styles.toXml())
  for (let i = 0; i < sheetXmls.length; i += 1) {
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXmls[i]!)
  }

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const rowCount = sheets.reduce((sum, s) => sum + s.maxRow, 0)
  const cellCount = sheets.reduce((sum, s) => sum + s.cells.length, 0)
  return { buffer, sheetCount: sheets.length, rowCount, cellCount }
}
