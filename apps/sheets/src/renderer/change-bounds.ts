/** Single pass over a paste / fill batch. Style-only records do not affect chart data. */
export function valueBounds(entries: readonly {
  row: number; column: number; hasValue?: boolean | undefined; formula?: unknown
}[]) {
  let startRow = Infinity, endRow = -Infinity
  let startColumn = Infinity, endColumn = -Infinity
  for (const entry of entries) {
    if (!entry.hasValue && entry.formula === undefined) continue
    startRow = Math.min(startRow, entry.row)
    endRow = Math.max(endRow, entry.row)
    startColumn = Math.min(startColumn, entry.column)
    endColumn = Math.max(endColumn, entry.column)
  }
  return startRow === Infinity ? null : { startRow, endRow, startColumn, endColumn }
}
