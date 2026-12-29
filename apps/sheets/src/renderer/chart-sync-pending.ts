import type { CellBounds } from '@lerche/xlsx-gateway/domain/chart-visual'

export interface FormulaCellLike {
  readonly f?: string | null | undefined | void
  readonly si?: string | null | undefined | void
  readonly v?: unknown
}

/// A formula cell the engine has not evaluated yet carries `f`/`si` but no
/// `v` (evaluated empties are coerced to 0 by formula-null-result). Baking
/// such a vector into a chart cache would store 0 for every pending point.
export function hasPendingFormulaCells(
  cells: readonly (FormulaCellLike | null | undefined | void)[],
): boolean {
  return cells.some((cell) => cell != null && (cell.f != null || cell.si != null) && cell.v == null)
}

export type ChartGridValue = string | number | boolean | null | undefined

export interface StreamedCellLike {
  readonly row: number
  readonly column: number
  readonly value: ChartGridValue
  readonly formula?: string | undefined
}

export interface StreamedJournalEntryLike extends StreamedCellLike {
  readonly hasValue: boolean
}

export interface StreamedChartGrid {
  readonly values: ChartGridValue[][]
  /// Some cell in the range is a formula with no value to read: a journaled
  /// formula (the journal never receives engine results) or a sidecar
  /// formula saved without a cached `<v>`.
  readonly pendingFormula: boolean
}

/// Streaming-mode chart range: journal edits win, then sidecar-mapped screen
/// cells, then bulk constant fills.
export function buildStreamedChartGrid(
  bounds: CellBounds,
  screenCells: readonly StreamedCellLike[],
  journalEntries: readonly StreamedJournalEntryLike[],
  fillAt: (
    row: number,
    column: number,
  ) => { found: true; value: ChartGridValue } | { found: false },
): StreamedChartGrid {
  // Write straight into the result. Keep only pending formula offsets, not a
  // second string-keyed copy of every visible cell.
  const { startRow, startColumn, endRow, endColumn } = bounds
  const width = Math.max(0, endColumn - startColumn + 1)
  const values: ChartGridValue[][] = Array.from(
    { length: endRow - startRow + 1 },
    () => new Array<ChartGridValue>(width).fill(undefined),
  )
  const pending = new Set<number>()
  const put = (cell: StreamedCellLike) => {
    const i = cell.row - startRow
    const j = cell.column - startColumn
    const line = values[i]
    if (!line || j < 0 || j >= width) return
    line[j] = cell.value
    const offset = i * width + j
    if (cell.formula !== undefined && cell.value == null) pending.add(offset)
    else pending.delete(offset)
  }
  for (const cell of screenCells) put(cell)
  for (const entry of journalEntries) if (entry.hasValue) put(entry)
  for (let i = 0; i < values.length; i++) {
    for (let j = 0; j < width; j++) {
      const fill = fillAt(i + startRow, j + startColumn)
      if (fill.found) {
        values[i]![j] = fill.value
        pending.delete(i * width + j)
      }
    }
  }
  return { values, pendingFormula: pending.size > 0 }
}

export interface ChartSeriesRefsLike {
  readonly valuesRef?: string | undefined
  readonly categoriesRef?: string | undefined
  readonly values: readonly unknown[]
  readonly categories: readonly unknown[]
}

/// Touched refs whose file vector is empty (no strCache/numCache): the
/// renderer hydrates those from the grid, so they are re-read, never baked.
export function cacheLessRefs(
  series: ChartSeriesRefsLike,
  touched: (ref: string | undefined) => boolean,
): string[] {
  const refs: string[] = []
  if (series.valuesRef && series.values.length === 0 && touched(series.valuesRef)) {
    refs.push(series.valuesRef)
  }
  if (series.categoriesRef && series.categories.length === 0 && touched(series.categoriesRef)) {
    refs.push(series.categoriesRef)
  }
  return refs
}

export function unionBounds(a: CellBounds | undefined, b: CellBounds): CellBounds {
  if (!a) return b
  return {
    startRow: Math.min(a.startRow, b.startRow),
    endRow: Math.max(a.endRow, b.endRow),
    startColumn: Math.min(a.startColumn, b.startColumn),
    endColumn: Math.max(a.endColumn, b.endColumn),
  }
}

export interface FormulaResultEventLike {
  readonly id: string
  readonly options?: { fromFormula?: boolean } | undefined
  readonly params?: { subUnitId?: string; cellValue?: unknown } | undefined
}

/// Engine result mutations are not user edits, but the cells they write can
/// sit inside a chart series ref and must be dirtied for the live sync. Without
/// this, editing a formula's precedent leaves the chart cache stale until the
/// result cells are edited directly (Lerche#2647).
export function formulaResultSyncBounds(
  event: FormulaResultEventLike,
  isSetRangeValues: (id: string) => boolean,
  boundsOf: (cellValue: unknown) => CellBounds | null,
): { sheetId: string; bounds: CellBounds } | null {
  if (event.options?.fromFormula !== true || !isSetRangeValues(event.id)) return null
  const sheetId = event.params?.subUnitId
  if (sheetId === undefined) return null
  const bounds = boundsOf(event.params?.cellValue)
  return bounds ? { sheetId, bounds } : null
}

export const PENDING_FORMULA_WAIT_MS = 3_000

/// A formula written a moment ago has no result yet: read again until it has
/// one, so a chart added in the same batch does not find its column empty.
export async function readSettledChartGrid(
  read: () => Promise<StreamedChartGrid>,
  waitMs = PENDING_FORMULA_WAIT_MS,
): Promise<ChartGridValue[][]> {
  const deadline = Date.now() + waitMs
  for (;;) {
    const grid = await read()
    if (!grid.pendingFormula || Date.now() >= deadline) return grid.values
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}
