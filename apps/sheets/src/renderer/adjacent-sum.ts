import { columnLabel } from '@lerche/xlsx-gateway/domain/cell-address'
import type { ICellData } from '@univerjs/core'

type ReadCell = (row: number, col: number) => ICellData | null | undefined
export const occupied = (cell: ReturnType<ReadCell>) =>
  Boolean(cell?.f || cell?.si || cell?.p || (cell?.v != null && cell.v !== ''))

// Only infer a contiguous numeric run. Prefer the column for a grand total
// below a calculated column. The editor lets the user check the range first.
export function adjacentRange(row: number, col: number, read: ReadCell): string | null {
  for (const vertical of [true, false]) {
    const end = vertical ? row : col
    let from = end
    while (from > 0) {
      const cell = vertical ? read(from - 1, col) : read(row, from - 1)
      if (typeof cell?.v !== 'number' && !cell?.f && !cell?.si) break
      if (/^=\s*(SUBTOTAL|AGGREGATE)\s*\(/i.test(cell.f ?? '')) break
      from--
    }
    if (from === end) continue
    const letter = columnLabel(col)
    return vertical
      ? letter + (from + 1) + ':' + letter + row
      : columnLabel(from) + (row + 1) + ':' + columnLabel(col - 1) + (row + 1)
  }
  return null
}
