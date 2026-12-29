/**
 * Compound date formula number-format inference.
 *
 * Univer's formula engine emits date patterns for direct date function calls
 * (e.g. `=DATE(2024,2,29)`), but arithmetic operations such as
 * `=DATE(2026,1,31)+1`, `=TODAY()-7`, or `=A1+30` (where A1 is a date cell)
 * lose their pattern in NumberValueObject arithmetic and display as raw serial
 * integers (e.g. `46054`).
 *
 * This module implements Excel-compatible static inference over the formula
 * expression:
 *   - `date + number`, `number + date`, `date - number`  → date pattern
 *   - `date - date`                                      → plain number (days!)
 *   - `date + date`, `date * n`, `date / n`              → plain number (no date format)
 *   - `IF`, `IFERROR`, `IFNA`, `MIN`, `MAX`              → propagate date when consistent
 *
 * Callers must still guard against overwriting explicit user/sheet formats and
 * validate that the evaluated result is a finite Excel date serial number.
 */

export const DEFAULT_COMPOUND_DATE_PATTERN = 'yyyy/mm/dd;@'

/** Excel 1900 date system serial range: 1900-01-00 (0) through 9999-12-31 (2958465). */
const MAX_EXCEL_DATE_SERIAL = 2_958_466

const DATE_FUNCTIONS = new Set([
  'DATE',
  'TODAY',
  'NOW',
  'DATEVALUE',
  'EDATE',
  'EOMONTH',
  'WORKDAY',
  'WORKDAY.INTL',
])

type ExprKind = 'date' | 'number' | 'string' | 'other'

interface Token {
  readonly kind: 'number' | 'string' | 'ident' | 'ref' | 'op' | 'lparen' | 'rparen' | 'comma'
  readonly value: string
}

export interface CellRefLookup {
  readonly sheetName?: string
  readonly row: number
  readonly column: number
}

export interface CompoundDateInferenceOptions {
  /** Number format pattern applied when a compound date expression is detected. */
  readonly defaultDatePattern?: string
  /** Resolve the effective numberFormat pattern of a referenced cell, if any. */
  readonly lookupCellPattern?: (ref: CellRefLookup) => string | null | undefined
}

/**
 * Returns true when an Excel/OOXML number format string formats calendar dates
 * (contains date tokens y/m/d outside literal strings/brackets and is not a
 * pure time format like `h:mm:ss` or text/General).
 */
export function isDateNumberFormatPattern(pattern: string | null | undefined): boolean {
  if (typeof pattern !== 'string') return false
  const firstSection = pattern.split(';')[0]?.trim() ?? ''
  if (!firstSection || /^general$/i.test(firstSection) || firstSection === '@') return false
  // Strip quoted literals, escaped chars, and bracketed locale/color/elapsed markers
  const cleaned = firstSection
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '')
  if (!cleaned) return false
  // Pure numeric / percent / scientific formats contain no date letters
  if (/[#0?%]/.test(cleaned) && !/[yd]/i.test(cleaned)) return false
  // Must contain year or day token (distinguishes dates from pure `h:mm:ss` time)
  return /[yd]/i.test(cleaned)
}

function colLettersToIndex(letters: string): number {
  let index = 0
  const upper = letters.toUpperCase()
  for (let i = 0; i < upper.length; i++) {
    index = index * 26 + (upper.charCodeAt(i) - 64)
  }
  return index - 1
}

function parseCellRef(raw: string): CellRefLookup | null {
  const bang = raw.lastIndexOf('!')
  let sheetName: string | undefined
  let addr = raw
  if (bang >= 0) {
    let rawSheet = raw.slice(0, bang)
    if (rawSheet.startsWith("'") && rawSheet.endsWith("'") && rawSheet.length >= 2) {
      rawSheet = rawSheet.slice(1, -1).replace(/''/g, "'")
    }
    sheetName = rawSheet
    addr = raw.slice(bang + 1)
  }
  const match = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/.exec(addr)
  if (!match) return null
  const column = colLettersToIndex(match[1]!)
  const row = Number(match[2]!) - 1
  if (column < 0 || column >= 16_384 || row < 0 || row >= 1_048_576) return null
  return sheetName === undefined ? { row, column } : { sheetName, row, column }
}

function tokenizeFormula(formula: string): Token[] | null {
  const src = formula.trim()
  if (!src.startsWith('=')) return null
  const tokens: Token[] = []
  let i = 1
  const n = src.length
  while (i < n) {
    const ch = src[i]!
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++
      continue
    }
    // String literal
    if (ch === '"') {
      let j = i + 1
      while (j < n) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            j += 2
            continue
          }
          break
        }
        j++
      }
      if (j >= n) return null
      tokens.push({ kind: 'string', value: src.slice(i + 1, j) })
      i = j + 1
      continue
    }
    // Quoted sheet reference: 'My Sheet'!$A$1
    if (ch === "'") {
      let j = i + 1
      while (j < n) {
        if (src[j] === "'") {
          if (src[j + 1] === "'") {
            j += 2
            continue
          }
          break
        }
        j++
      }
      if (j >= n || src[j + 1] !== '!') return null
      let k = j + 2
      while (k < n && /[A-Za-z0-9$:]/.test(src[k]!)) k++
      const refText = src.slice(i, k)
      if (refText.includes(':')) {
        tokens.push({ kind: 'ident', value: refText })
      } else {
        tokens.push({ kind: 'ref', value: refText })
      }
      i = k
      continue
    }
    // Numeric literal
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < n && /[0-9]/.test(src[i + 1]!))) {
      let j = i
      while (j < n && /[0-9.]/.test(src[j]!)) j++
      if (j < n && (src[j] === 'e' || src[j] === 'E')) {
        let e = j + 1
        if (e < n && (src[e] === '+' || src[e] === '-')) e++
        if (e < n && /[0-9]/.test(src[e]!)) {
          j = e
          while (j < n && /[0-9]/.test(src[j]!)) j++
        }
      }
      tokens.push({ kind: 'number', value: src.slice(i, j) })
      i = j
      continue
    }
    // Two-character comparison operators
    const two = src.slice(i, i + 2)
    if (two === '<=' || two === '>=' || two === '<>') {
      tokens.push({ kind: 'op', value: two })
      i += 2
      continue
    }
    if (
      ch === '+' ||
      ch === '-' ||
      ch === '*' ||
      ch === '/' ||
      ch === '^' ||
      ch === '&' ||
      ch === '=' ||
      ch === '<' ||
      ch === '>' ||
      ch === '%'
    ) {
      tokens.push({ kind: 'op', value: ch })
      i++
      continue
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: ch })
      i++
      continue
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ch })
      i++
      continue
    }
    if (ch === ',' || ch === ';') {
      tokens.push({ kind: 'comma', value: ch })
      i++
      continue
    }
    // Identifier, function name, or cell/sheet reference
    if (/[A-Za-z_$]/.test(ch)) {
      let j = i
      while (j < n && /[A-Za-z0-9_.$!:]/.test(src[j]!)) j++
      const raw = src.slice(i, j)
      if (!raw.includes(':') && parseCellRef(raw) !== null && src[j] !== '(') {
        tokens.push({ kind: 'ref', value: raw })
      } else {
        tokens.push({ kind: 'ident', value: raw })
      }
      i = j
      continue
    }
    // Unrecognized token (structured ref, array literal, etc.) — bail safely
    return null
  }
  return tokens
}

function combineAddSub(op: '+' | '-', left: ExprKind, right: ExprKind): ExprKind {
  if (op === '+') {
    if ((left === 'date' && right === 'number') || (left === 'number' && right === 'date')) {
      return 'date'
    }
    if (left === 'number' && right === 'number') return 'number'
    return 'other'
  }
  // Subtraction:
  //   date - number → date
  //   date - date   → number (elapsed days!)
  if (left === 'date' && right === 'number') return 'date'
  if (left === 'date' && right === 'date') return 'number'
  if (left === 'number' && right === 'number') return 'number'
  return 'other'
}

class FormulaKindParser {
  private pos = 0
  private readonly tokens: readonly Token[]
  private readonly lookupCellPattern:
    | ((ref: CellRefLookup) => string | null | undefined)
    | undefined

  constructor(
    tokens: readonly Token[],
    lookupCellPattern?: (ref: CellRefLookup) => string | null | undefined,
  ) {
    this.tokens = tokens
    this.lookupCellPattern = lookupCellPattern
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos]
  }

  private consume(): Token | undefined {
    return this.tokens[this.pos++]
  }

  parse(): ExprKind {
    const kind = this.parseComparison()
    if (this.pos !== this.tokens.length) return 'other'
    return kind
  }

  private parseComparison(): ExprKind {
    let left = this.parseConcat()
    while (true) {
      const tok = this.peek()
      if (
        tok?.kind === 'op' &&
        (tok.value === '=' ||
          tok.value === '<>' ||
          tok.value === '<' ||
          tok.value === '>' ||
          tok.value === '<=' ||
          tok.value === '>=')
      ) {
        this.consume()
        this.parseConcat()
        left = 'other'
        continue
      }
      break
    }
    return left
  }

  private parseConcat(): ExprKind {
    let left = this.parseAddSub()
    while (this.peek()?.kind === 'op' && this.peek()?.value === '&') {
      this.consume()
      this.parseAddSub()
      left = 'string'
    }
    return left
  }

  private parseAddSub(): ExprKind {
    let left = this.parseMulDiv()
    while (true) {
      const tok = this.peek()
      if (tok?.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
        this.consume()
        const right = this.parseMulDiv()
        left = combineAddSub(tok.value, left, right)
        continue
      }
      break
    }
    return left
  }

  private parseMulDiv(): ExprKind {
    let left = this.parsePower()
    while (true) {
      const tok = this.peek()
      if (tok?.kind === 'op' && (tok.value === '*' || tok.value === '/')) {
        this.consume()
        this.parsePower()
        left = 'number'
        continue
      }
      break
    }
    return left
  }

  private parsePower(): ExprKind {
    let left = this.parseUnary()
    while (this.peek()?.kind === 'op' && this.peek()?.value === '^') {
      this.consume()
      this.parseUnary()
      left = 'number'
    }
    return left
  }

  private parseUnary(): ExprKind {
    const tok = this.peek()
    if (tok?.kind === 'op' && (tok.value === '+' || tok.value === '-')) {
      this.consume()
      const inner = this.parseUnary()
      if (tok.value === '+') return inner
      return inner === 'number' ? 'number' : 'other'
    }
    let kind = this.parsePrimary()
    while (this.peek()?.kind === 'op' && this.peek()?.value === '%') {
      this.consume()
      kind = 'number'
    }
    return kind
  }

  private parsePrimary(): ExprKind {
    const tok = this.peek()
    if (!tok) return 'other'
    if (tok.kind === 'number') {
      this.consume()
      return 'number'
    }
    if (tok.kind === 'string') {
      this.consume()
      return 'string'
    }
    if (tok.kind === 'lparen') {
      this.consume()
      const inner = this.parseComparison()
      if (this.peek()?.kind === 'rparen') this.consume()
      return inner
    }
    if (tok.kind === 'ref') {
      this.consume()
      const parsed = parseCellRef(tok.value)
      if (!parsed) return 'other'
      const pattern = this.lookupCellPattern?.(parsed)
      return isDateNumberFormatPattern(pattern) ? 'date' : 'number'
    }
    if (tok.kind === 'ident') {
      this.consume()
      if (this.peek()?.kind === 'lparen') {
        return this.parseFunctionCall(tok.value)
      }
      const upper = tok.value.toUpperCase()
      if (upper === 'TRUE' || upper === 'FALSE') return 'other'
      return 'number'
    }
    return 'other'
  }

  private parseFunctionCall(rawName: string): ExprKind {
    this.consume() // '('
    const args: ExprKind[] = []
    if (this.peek()?.kind !== 'rparen') {
      while (this.pos < this.tokens.length) {
        if (this.peek()?.kind === 'comma') {
          args.push('other')
        } else {
          args.push(this.parseComparison())
        }
        if (this.peek()?.kind === 'comma') {
          this.consume()
          continue
        }
        break
      }
    }
    if (this.peek()?.kind === 'rparen') this.consume()

    const name = rawName.toUpperCase().replace(/^_XLFN\./, '')
    if (DATE_FUNCTIONS.has(name)) return 'date'
    if (name === 'IF') {
      const branches = args.slice(1).filter((k) => k !== 'string' && k !== 'other')
      if (branches.length > 0 && branches.every((k) => k === 'date')) return 'date'
      if (branches.length > 0 && branches.every((k) => k === 'number')) return 'number'
      return 'other'
    }
    if (name === 'IFERROR' || name === 'IFNA') {
      const primary = args[0]
      const fallback = args[1]
      if (primary === 'date' && (!fallback || fallback === 'date' || fallback === 'string')) {
        return 'date'
      }
      if (primary === 'number' && (!fallback || fallback === 'number')) return 'number'
      return 'other'
    }
    if (name === 'MIN' || name === 'MAX') {
      if (args.length > 0 && args.every((k) => k === 'date')) return 'date'
      return 'number'
    }
    return 'number'
  }
}

/**
 * Infer a short-date display/storage format pattern for compound date formulas
 * whose calculated result is a valid Excel date serial number.
 * Returns `null` when the formula is not a date-valued expression (including
 * `date - date`, which returns plain elapsed days).
 */
export function inferCompoundDateNumfmt(
  formula: string,
  calculatedValue: unknown,
  options: CompoundDateInferenceOptions = {},
): string | null {
  if (typeof calculatedValue !== 'number' || !Number.isFinite(calculatedValue)) return null
  if (calculatedValue < 0 || calculatedValue >= MAX_EXCEL_DATE_SERIAL) return null
  const tokens = tokenizeFormula(formula)
  if (!tokens || tokens.length === 0) return null
  const parser = new FormulaKindParser(tokens, options.lookupCellPattern)
  if (parser.parse() !== 'date') return null
  return options.defaultDatePattern ?? DEFAULT_COMPOUND_DATE_PATTERN
}
