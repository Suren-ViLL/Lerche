import { expect, it } from 'vitest'
import { valueBounds } from '../src/renderer/change-bounds'
it('ignores formatting and handles large formula batches without spreading', () => {
  expect(valueBounds([{row: 0, column: 0}])).toBeNull()
  const batch = Array(200000).fill({row: 3, column: 5, hasValue: true})
  batch.push({row: 9, column: 2, formula: '=A1+B1'}, {row: 0, column: 0})
  expect(valueBounds(batch)).toEqual({startRow: 3, endRow: 9, startColumn: 2, endColumn: 5})
})
