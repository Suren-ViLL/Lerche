import { expect, it } from 'vitest'
// @vitest-environment jsdom
import '../src/renderer/editor/convert'
import '../src/renderer/editor/extensions'
import { evaluateFormula } from '../src/renderer/editor/table-formula'
it('supports extrema on a large table range', () => {
  const grid = { rows: 2000, cols: 100, text: (i: number) => String(i - 30) }
  const self = { row: -1, col: -1 }
  expect(evaluateFormula('MIN(1:2000)', grid, self)).toBe(-30)
  expect(evaluateFormula('MAX(1:2000)', grid, self)).toBe(1969)
})
