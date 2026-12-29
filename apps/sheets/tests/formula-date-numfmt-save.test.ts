import { ICommandService, LocaleType, LogLevel, Univer, UniverInstanceType } from '@univerjs/core'
import { FUniver } from '@univerjs/core/facade'
import { UniverFormulaEnginePlugin } from '@univerjs/engine-formula'
import { SetRangeValuesMutation, UniverSheetsPlugin } from '@univerjs/sheets'
import '@univerjs/sheets/facade'
import { UniverSheetsFormulaPlugin } from '@univerjs/sheets-formula'
import { UniverSheetsNumfmtPlugin } from '@univerjs/sheets-numfmt'
import { StylesheetEditor } from '@lerche/xlsx-gateway/gateway/xlsx-styles'
import { MINIMAL_STYLESHEET_XML } from '@lerche/xlsx-gateway/gateway/xlsx-default-styles'
import { afterEach, describe, expect, it } from 'vitest'

import {
  DEFAULT_COMPOUND_DATE_PATTERN,
  inferCompoundDateNumfmt,
  isDateNumberFormatPattern,
} from '../src/renderer/compound-date-format'
import {
  captureJournalFlush,
  commitJournalFlush,
  createEditJournal,
  journalSize,
  recordFormulaInferredNumfmt,
  recordRemoveNumfmt,
  recordSetNumfmt,
  recordSetRangeValues,
  toSaveEdits,
} from '../src/renderer/edit-journal'

let univer: Univer | null = null
afterEach(() => {
  univer?.dispose()
  univer = null
})

describe('formula-inferred number format persistence', () => {
  it('captures formula-inferred date format for journaled formula cells without dirtying untouched cells', () => {
    const journal = createEditJournal()
    recordSetRangeValues(journal, 's1', { 0: { 0: { f: '=DATE(2024,2,29)' } } })

    // Simulate Univer CalculateResultApplyController applying both A1 (edited) and B1 (untouched)
    const updated = recordFormulaInferredNumfmt(journal, 's1', {
      0: {
        0: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
        1: { v: 45352, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
      },
    })

    expect(updated).toHaveLength(1)
    expect(journal.cells.get('s1')?.has('0:1')).toBe(false)

    const edits = toSaveEdits(journal)
    expect(edits).toHaveLength(1)
    expect(edits[0]?.formula).toBe('=DATE(2024,2,29)')
    expect(edits[0]?.style?.numberFormat).toBe('yyyy/mm/dd;@')
  })

  it('respects explicit user General or custom number format over inferred format', () => {
    const journal = createEditJournal()
    recordSetRangeValues(journal, 's1', {
      0: {
        0: { f: '=DATE(2024,2,29)' },
        1: { f: '=DATE(2024,2,29)' },
      },
    })
    recordFormulaInferredNumfmt(journal, 's1', {
      0: {
        0: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
        1: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
      },
    })

    // User switches A1 to General and B1 to yyyy-mm-dd
    recordRemoveNumfmt(journal, 's1', {
      ranges: [{ startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }],
    })
    recordSetNumfmt(journal, 's1', {
      refMap: { k1: { pattern: 'yyyy-mm-dd' } },
      values: { k1: { ranges: [{ startRow: 0, endRow: 0, startColumn: 1, endColumn: 1 }] } },
    })

    // A later recalculation must not overwrite either explicit user format
    const later = recordFormulaInferredNumfmt(journal, 's1', {
      0: {
        0: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
        1: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
      },
    })
    expect(later).toHaveLength(0)

    const edits = toSaveEdits(journal)
    const a1 = edits.find((e) => e.row === 0 && e.column === 0)
    const b1 = edits.find((e) => e.row === 0 && e.column === 1)
    expect(a1?.style?.numberFormat).toBe('General')
    expect(b1?.style?.numberFormat).toBe('yyyy-mm-dd')
  })

  it('clears inferred format when formula is replaced, overwritten with a literal, or undone', () => {
    const journal = createEditJournal()
    recordSetRangeValues(journal, 's1', {
      0: {
        0: { f: '=DATE(2024,2,29)' },
        1: { f: '=DATE(2024,2,29)' },
        2: { f: '=DATE(2024,2,29)' },
      },
    })
    recordFormulaInferredNumfmt(journal, 's1', {
      0: {
        0: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
        1: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
        2: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } },
      },
    })

    // A1 replaced with non-date formula, B1 overwritten with number, C1 undone to null
    recordSetRangeValues(journal, 's1', {
      0: {
        0: { f: '=1+1' },
        1: { v: 42, f: null },
        2: null,
      },
    })

    const edits = toSaveEdits(journal)
    expect(edits.find((e) => e.column === 0)?.style?.numberFormat).toBeUndefined()
    expect(edits.find((e) => e.column === 1)?.style?.numberFormat).toBeUndefined()
    expect(edits.find((e) => e.column === 2)?.style?.numberFormat).toBeUndefined()
  })

  it('preserves flush identity when pattern is unchanged and invalidates flush when newly inferred', () => {
    const journal = createEditJournal()
    recordSetRangeValues(journal, 's1', { 0: { 0: { f: '=DATE(2024,2,29)' } } })
    const flushBefore = captureJournalFlush(journal)!
    commitJournalFlush(journal, flushBefore)
    expect(journalSize(journal)).toBe(0)

    // Newly inferred pattern allocates a new entry so a follow-up save writes it
    recordFormulaInferredNumfmt(journal, 's1', {
      0: { 0: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } } },
    })
    expect(journalSize(journal)).toBe(1)

    const flushAfter = captureJournalFlush(journal)!
    commitJournalFlush(journal, flushAfter)
    expect(journalSize(journal)).toBe(0)

    // Identical recalc pattern does not re-dirty the flushed journal
    recordFormulaInferredNumfmt(journal, 's1', {
      0: { 0: { v: 45351, t: 2, s: { n: { pattern: 'yyyy/mm/dd;@' } } } },
    })
    expect(journalSize(journal)).toBe(0)
  })

  it('captures live Univer engine DATE/TODAY/NOW/TIME/EDATE patterns and writes date styles into OOXML styles.xml', async () => {
    univer = new Univer({ locale: LocaleType.EN_US, locales: {}, logLevel: LogLevel.ERROR })
    univer.registerPlugin(UniverFormulaEnginePlugin)
    univer.registerPlugin(UniverSheetsPlugin)
    univer.registerPlugin(UniverSheetsFormulaPlugin)
    univer.registerPlugin(UniverSheetsNumfmtPlugin)
    univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
      id: 'wb-date',
      sheetOrder: ['s1'],
      sheets: {
        s1: {
          id: 's1',
          name: 'Sheet1',
          rowCount: 20,
          columnCount: 10,
          cellData: {},
        },
      },
    })

    const journal = createEditJournal()
    const api = FUniver.newAPI(univer)
    const cmd = univer.__getInjector().get(ICommandService)
    cmd.onCommandExecuted((command, options) => {
      if (command.id !== SetRangeValuesMutation.id) return
      const params = command.params as
        | { unitId?: string; subUnitId?: string; cellValue?: unknown }
        | undefined
      if (params?.unitId !== 'wb-date' || params.subUnitId !== 's1') return
      const opts = options as
        | { fromFormula?: boolean; applyFormulaCalculationResult?: boolean }
        | undefined
      if (opts?.fromFormula) {
        if (opts.applyFormulaCalculationResult) {
          const styles = api.getActiveWorkbook()?.getWorkbook().getStyles()
          recordFormulaInferredNumfmt(
            journal,
            params.subUnitId,
            params.cellValue,
            styles ? (id) => styles.get(id) : undefined,
          )
        }
        return
      }
      recordSetRangeValues(journal, params.subUnitId, params.cellValue)
    })

    const sheet = api.getActiveWorkbook()!.getActiveSheet()
    sheet.getRange('A1').setValue('=DATE(2024,2,29)')
    sheet.getRange('A2').setValue('=TODAY()')
    sheet.getRange('A3').setValue('=NOW()')
    sheet.getRange('A4').setValue('=TIME(12,30,0)')
    sheet.getRange('A5').setValue('=1+2')

    await new Promise((resolve) => setTimeout(resolve, 400))

    const edits = toSaveEdits(journal)
    const byRow = new Map(edits.map((e) => [e.row, e]))
    expect(byRow.get(0)?.style?.numberFormat).toBe('yyyy/mm/dd;@')
    expect(byRow.get(1)?.style?.numberFormat).toBe('yyyy/mm/dd;@')
    expect(byRow.get(2)?.style?.numberFormat).toBe('yyyy/mm/dd hh:mm')
    expect(byRow.get(3)?.style?.numberFormat).toBe('h:mm A/P')
    // Plain arithmetic formula gets no injected numberFormat style
    expect(byRow.get(4)?.style).toBeUndefined()

    // Verify StylesheetEditor persists the date numFmt into xl/styles.xml
    const editor = new StylesheetEditor(MINIMAL_STYLESHEET_XML)
    const xfIndex = editor.resolveStyle(0, byRow.get(0)!.style!)
    expect(xfIndex).toBeGreaterThan(0)
    const xml = editor.serialize()
    expect(xml).toContain('formatCode="yyyy/mm/dd;@"')
    expect(xml).toContain('applyNumberFormat="1"')
  })

  it('infers short-date format for compound date ± number expressions while keeping date - date as plain days', async () => {
    expect(isDateNumberFormatPattern('yyyy/mm/dd;@')).toBe(true)
    expect(isDateNumberFormatPattern('yyyy-mm-dd')).toBe(true)
    expect(isDateNumberFormatPattern('h:mm:ss')).toBe(false)
    expect(isDateNumberFormatPattern('General')).toBe(false)
    expect(isDateNumberFormatPattern('0.00')).toBe(false)

    // Pure formula inference rules
    expect(inferCompoundDateNumfmt('=DATE(2026,1,31)+1', 46054)).toBe(DEFAULT_COMPOUND_DATE_PATTERN)
    expect(inferCompoundDateNumfmt('=1+DATE(2026,1,31)', 46054)).toBe(DEFAULT_COMPOUND_DATE_PATTERN)
    expect(inferCompoundDateNumfmt('=TODAY()-7', 46046)).toBe(DEFAULT_COMPOUND_DATE_PATTERN)
    expect(inferCompoundDateNumfmt('=EDATE(DATE(2024,1,31),1)+1', 45352)).toBe(
      DEFAULT_COMPOUND_DATE_PATTERN,
    )
    expect(inferCompoundDateNumfmt('=IF(1=1,DATE(2026,1,31)+1,"")', 46054)).toBe(
      DEFAULT_COMPOUND_DATE_PATTERN,
    )
    // Date - Date MUST stay plain integer days!
    expect(inferCompoundDateNumfmt('=DATE(2026,2,1)-DATE(2026,1,31)', 1)).toBeNull()
    expect(inferCompoundDateNumfmt('=DATE(2026,1,31)+DATE(2026,1,31)', 92106)).toBeNull()
    expect(inferCompoundDateNumfmt('=DATE(2026,1,31)*2', 92106)).toBeNull()
    // Cell references: A1 is date, B1 is date, C1 is number
    const lookup = ({ row, column }: { row: number; column: number }) =>
      row === 0 && (column === 0 || column === 1) ? 'yyyy/mm/dd;@' : 'General'
    expect(inferCompoundDateNumfmt('=A1+30', 46083, { lookupCellPattern: lookup })).toBe(
      DEFAULT_COMPOUND_DATE_PATTERN,
    )
    expect(inferCompoundDateNumfmt('=B1-A1', 15, { lookupCellPattern: lookup })).toBeNull()
    expect(inferCompoundDateNumfmt('=C1+1', 2, { lookupCellPattern: lookup })).toBeNull()

    // Live Univer end-to-end verification (display value + journal save persistence)
    univer = new Univer({ locale: LocaleType.EN_US, locales: {}, logLevel: LogLevel.ERROR })
    univer.registerPlugin(UniverFormulaEnginePlugin)
    univer.registerPlugin(UniverSheetsPlugin)
    univer.registerPlugin(UniverSheetsFormulaPlugin)
    univer.registerPlugin(UniverSheetsNumfmtPlugin)
    univer.createUnit(UniverInstanceType.UNIVER_SHEET, {
      id: 'wb-compound-date',
      sheetOrder: ['s1'],
      sheets: {
        s1: {
          id: 's1',
          name: 'Sheet1',
          rowCount: 20,
          columnCount: 10,
          cellData: {},
        },
      },
    })

    const journal = createEditJournal()
    const api = FUniver.newAPI(univer)
    const cmd = univer.__getInjector().get(ICommandService)
    cmd.onCommandExecuted((command, options) => {
      if (command.id !== SetRangeValuesMutation.id) return
      const params = command.params as
        | { unitId?: string; subUnitId?: string; cellValue?: unknown }
        | undefined
      if (params?.unitId !== 'wb-compound-date' || params.subUnitId !== 's1') return
      const opts = options as
        | { fromFormula?: boolean; applyFormulaCalculationResult?: boolean }
        | undefined
      if (opts?.fromFormula) {
        if (opts.applyFormulaCalculationResult) {
          const wb = api.getActiveWorkbook()?.getWorkbook()
          const styles = wb?.getStyles()
          const ws = wb?.getSheetBySheetId('s1')
          const resolvePat = (s: unknown): string | undefined => {
            const obj =
              typeof s === 'string'
                ? styles?.get(s)
                : typeof s === 'object' && s !== null
                  ? (s as { n?: { pattern?: unknown } })
                  : undefined
            return typeof obj?.n?.pattern === 'string' ? obj.n.pattern : undefined
          }
          const patch: Record<number, Record<number, { s: { n: { pattern: string } } }>> = {}
          let hasPatch = false
          recordFormulaInferredNumfmt(
            journal,
            params.subUnitId,
            params.cellValue,
            styles ? (id) => styles.get(id) : undefined,
            ({ row, column, formula, value, type }) => {
              if (type !== undefined && type !== 2) return null
              const existingPat = resolvePat(ws?.getCellRaw(row, column)?.s)
              if (existingPat && existingPat.trim() && !/^general$/i.test(existingPat.trim())) {
                return null
              }
              return inferCompoundDateNumfmt(formula, value, {
                lookupCellPattern: ({ row: r, column: c }) => {
                  const j = journal.cells.get('s1')?.get(`${r}:${c}`)
                  return (
                    j?.style?.numberFormat ??
                    j?.inferredNumberFormat ??
                    resolvePat(ws?.getCellRaw(r, c)?.s)
                  )
                },
              })
            },
            (row, column, pattern) => {
              ;(patch[row] ??= {})[column] = { s: { n: { pattern } } }
              hasPatch = true
            },
          )
          if (hasPatch) {
            cmd.syncExecuteCommand(
              SetRangeValuesMutation.id,
              { unitId: params.unitId, subUnitId: params.subUnitId, cellValue: patch },
              { fromFormula: true, localOnly: true },
            )
          }
        }
        return
      }
      recordSetRangeValues(journal, params.subUnitId, params.cellValue)
    })

    const sheet = api.getActiveWorkbook()!.getActiveSheet()
    sheet.getRange('A1').setValue('=DATE(2026,1,31)+1')
    sheet.getRange('A2').setValue('=DATE(2026,2,1)-DATE(2026,1,31)')
    sheet.getRange('A3').setValue('=A1+7')

    await new Promise((resolve) => setTimeout(resolve, 450))

    expect(sheet.getRange('A1').getDisplayValue()).toBe('2026/02/01')
    expect(sheet.getRange('A2').getDisplayValue()).toBe('1')
    expect(sheet.getRange('A3').getDisplayValue()).toBe('2026/02/08')

    const edits = toSaveEdits(journal)
    const byRow = new Map(edits.map((e) => [e.row, e]))
    expect(byRow.get(0)?.style?.numberFormat).toBe('yyyy/mm/dd;@')
    expect(byRow.get(1)?.style?.numberFormat).toBeUndefined()
    expect(byRow.get(2)?.style?.numberFormat).toBe('yyyy/mm/dd;@')
  })
})
