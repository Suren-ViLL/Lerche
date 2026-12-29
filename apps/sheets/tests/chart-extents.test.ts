import { expect, it } from 'vitest'
import { chartExtents } from '../src/renderer/chart-extents'
import { buildStreamedChartGrid } from '../src/renderer/chart-sync-pending'

it('handles half a million values without spreading them as arguments', () => {
  const values = Array.from({ length: 500000 }, (_, i) => i - 500001)
  expect(chartExtents([{ values }, { values: [5] }])).toEqual({ min: -500001, max: 5 })
  expect(chartExtents([{ values }]).max).toBe(-2)
})

it('ignores pending values outside the chart, preserving zeros and overwritten formulas', () => {
  expect(buildStreamedChartGrid({ startRow: 2, endRow: 2, startColumn: 4, endColumn: 5 },
    [{ row: 1, column: 5, formula: 'A1', value: null }, { row: 2, column: 4, formula: 'A2', value: null }],
    [{ row: 2, column: 5, hasValue: true, value: 0 }],
    (_, c) => c === 4 ? { found: true, value: 9 } : { found: false },
  )).toEqual({ values: [[9, 0]], pendingFormula: false })
})
