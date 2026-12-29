import { describe, it, expect, vi } from 'vitest'
import { adjacentRange } from '../src/renderer/adjacent-sum'
import { handleRibbonCommand, type RibbonCommandContext } from '../src/renderer/ribbon-actions'
import { beginFormulaEdit } from '../src/renderer/quick-arithmetic'
vi.mock('../src/renderer/quick-arithmetic', () => ({ beginFormulaEdit: vi.fn(() => true) }))
describe('adjacent formulas', () => {
  it('stops at gaps and subtotal rows', () => {
    expect(adjacentRange(4, 1, (r) => (r === 1 ? { f: '=SUBTOTAL(9,B1)' } : { v: 2 }))).toBe(
      'B3:B4',
    )
    expect(adjacentRange(0, 4, (_, c) => (c === 1 ? null : { v: 0 }))).toBe('C1:D1')
  })
  it.each([
    [0, 2, 1, 1, '=SUM(A1:B1)'],
    [2, 0, 1, 1, '=SUM(A1:A2)'],
    [0, 0, 1, 2, '=SUM(A1:B1)'],
    [0, 0, 2, 1, '=SUM(A1:A2)'],
  ] as const)('uses selection %j,%j of size %j × %j', (r, c, h, w, f) => {
    const write = vi.fn()
    const sheet = {
      getSheet: () => ({
        getCellRaw: (y: number, x: number) => (x < 2 && y < 2 ? { v: 5 } : null),
        getMergedCell: () => null,
      }),
      getMaxRows: () => 20,
      getMaxColumns: () => 20,
      getRange: () => ({ setValues: write }),
    }
    const range = {
      getRow: () => r,
      getColumn: () => c,
      getHeight: () => h,
      getWidth: () => w,
      getCellStyleData: () => ({}),
    }
    const book = { getActiveSheet: () => sheet, getActiveRange: () => range }
    const runtime = { univerAPI: { getActiveWorkbook: () => book } }
    const ctx = {
      univerRef: { current: runtime },
      lazyWorkbookRef: { current: null },
      setMessage: vi.fn(),
    } as unknown as RibbonCommandContext
    handleRibbonCommand(ctx, 'autofn:SUM')
    if (w * h === 1) expect(beginFormulaEdit).toHaveBeenLastCalledWith(runtime, f)
    else expect(write).toHaveBeenCalledWith([[{ f }]])
    vi.clearAllMocks()
    sheet.getSheet = () => ({ getCellRaw: () => ({ v: 7 }), getMergedCell: () => null })
    handleRibbonCommand(ctx, 'autofn:SUM')
    expect(write).not.toHaveBeenCalled()
    expect(beginFormulaEdit).not.toHaveBeenCalled()
  })
})
