import { CellValueType, LocaleType, LogLevel, Univer, UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import '@univerjs/sheets-formula/facade'
import { describe, expect, it, vi } from 'vitest'
import { handleInsertSymbol, type DataToolsContext } from '../src/renderer/data-tools-actions'
import { installFormulaKeepOnFormat } from '../src/renderer/formula-keep-on-format'
import { findFunctionCallAtCaret, finishedFormula } from '../src/renderer/function-arguments'
import { buildPasteGrid, type SourceGridCell } from '../src/renderer/paste-special'
import type { UniverRuntime } from '../src/renderer/univer-state'

// The action's message and unrelated desktop dependencies have no rendering host.
// The selection, getValue, appendSymbol, setValue and formula engine are real.
vi.mock('@univerjs/preset-sheets-core', () => ({}))
vi.mock('../src/renderer/outline-actions', () => ({}))
vi.mock('../src/renderer/table-actions', () => ({}))
vi.mock('../src/renderer/workbook-ops', () => ({}))
vi.mock('../src/renderer/i18n/locale', () => ({ t: (key: string) => key }))
vi.mock('../src/renderer/univer-sync', async () => ({
  columnLetter: (await import('../src/renderer/function-arguments')).columnLabel,
}))

const log = (group: string, data: Record<string, unknown>) =>
  console.log('[input-probe] ' + JSON.stringify({ group, ...data }))

describe('Insert Symbol / real headless workbook', () => {
  it('records the result of inserting × into a formula and plain text', async () => {
    const univer = new Univer({ locale: LocaleType.EN_US, locales: {}, logLevel: LogLevel.ERROR })
    try {
      univer.registerPlugin(UniverFormulaEnginePlugin)
      univer.registerPlugin(UniverSheetsPlugin)
      univer.registerPlugin(UniverSheetsFormulaPlugin)
      univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
        id: 'probe',
        sheetOrder: ['s1'],
        sheets: { s1: { id: 's1', name: 'Data', rowCount: 10, columnCount: 8, cellData: {} } },
      })
      const univerAPI = FUniver.newAPI(univer)
      const runtime = { univer, univerAPI } as unknown as UniverRuntime
      const hook = installFormulaKeepOnFormat(runtime)
      try {
        const workbook = univerAPI.getActiveWorkbook()!
        const sheet = workbook.getActiveSheet()
        const messages: string[] = []
        const ctx: DataToolsContext = {
          univerRef: { current: runtime },
          lazyWorkbookRef: { current: null },
          setMessage: (key) => messages.push(key),
          setPendingEdits: () => {},
          setAdvancedFilterColumns: () => {},
        }
        sheet.getRange('A1').setFormula('=1+2')
        sheet.getRange('B1').setValue('宽')
        await expect.poll(() => sheet.getRange('A1').getValue(), { timeout: 6000 }).toBe(3)
        for (const [address, column, value] of [
          ['A1', 0, 3],
          ['B1', 1, '宽'],
        ] as const) {
          const cell = sheet.getRange(address)
          workbook.setActiveRange(cell)
          expect(workbook.getActiveRange()?.getColumn()).toBe(column)
          expect(workbook.getActiveRange()?.getRow()).toBe(0)
          const read = () => ({
            formula: cell.getFormula() || null,
            value: cell.getValue(),
            rawFormula: sheet.getSheet().getCellRaw(0, column)?.f ?? null,
          })
          const before = read()
          expect(before.value).toBe(value)
          expect(before.formula).toBe(column === 0 ? '=1+2' : null)
          messages.length = 0
          handleInsertSymbol(ctx, '×')
          await new Promise((resolve) => setTimeout(resolve, 400))
          const after = read()
          log('symbol', {
            address,
            before,
            symbol: '×',
            after,
            messages,
            formulaLost: Boolean(before.formula && !after.formula && !after.rawFormula),
          })
          expect.soft(messages).toEqual([column === 0 ? 'appKeepFormula' : 'appSymbolInserted'])
          expect
            .soft(after)
            .toEqual(
              column === 0
                ? before
                : { formula: null, value: String(value) + '×', rawFormula: null },
            )
        }
      } finally {
        hook.dispose()
      }
    } finally {
      univer.dispose()
    }
  }, 15000)
})

describe('fx / unchanged arguments through the original parser and builder', () => {
  it.each([
    ['=SUM(A1:A2)', 1, '=SUM(A1:A2)'],
    ['=SUM(Table1[净额,元])', 1, '=SUM(Table1[净额,元])'],
    ['=SUM(Table1[[#Data],[Sales]])', 1, '=SUM(Table1[[#Data],[Sales]])'],
    ['=SUM(Table1[[#Data],[净额,元]])', 1, '=SUM(Table1[[#Data],[净额,元]])'],
  ] as const)('%s', (formula, count, observed) => {
    const caret = formula.length
    const span = findFunctionCallAtCaret(formula, caret)!
    const output = finishedFormula({ formula, caret }, span, span.name, span.args)
    log('fx', { formula, args: span.args, output, changed: output !== formula })
    expect(span.args).toHaveLength(count)
    expect(output).toBe(observed)
  })
})

describe('Paste Special / generated writes without the OS clipboard', () => {
  it.each([false, true])('formulas with transpose=%s', (transpose) => {
    // Constants eliminate reference translation as a cause of formula loss.
    const source: SourceGridCell[][] = [
      [
        { row: 0, column: 0, cell: { f: '=1+2', v: 3, t: CellValueType.NUMBER } },
        { row: 0, column: 1, cell: { f: '=2*3', v: 6, t: CellValueType.NUMBER } },
      ],
    ]
    const output = buildPasteGrid(
      source,
      { type: 'formulas', transpose, operation: 'none', skipBlanks: false, link: false },
      { startRow: 2, startColumn: 2, rows: 1, columns: 1, cellAt: () => null },
      (formula) => formula,
      null,
    )
    const writes = output.cells.flat().map((cell) => ({ formula: cell?.f, value: cell?.v }))
    log('paste', {
      source,
      type: 'formulas',
      transpose,
      output,
      formulasKept: writes.filter((cell) => cell.formula).length,
    })
    expect([output.rows, output.columns]).toEqual(transpose ? [2, 1] : [1, 2])
    expect(writes).toEqual([
      { formula: '=1+2', value: null },
      { formula: '=2*3', value: null },
    ])
  })
})
