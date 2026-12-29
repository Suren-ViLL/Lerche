import { DOCS_NORMAL_EDITOR_UNIT_ID_KEY, ICommandService } from '@univerjs/core'
import { CoverContentCommand, IEditorService } from '@univerjs/docs-ui'
import type { UniverRuntime } from './univer-state'

function replaceEntry(runtime: UniverRuntime, text: string) {
  const injector = runtime.univer.__getInjector()
  const id = DOCS_NORMAL_EDITOR_UNIT_ID_KEY
  const editor = injector.get(IEditorService).getEditor(id)
  if (!editor) return false
  const changed = injector.get(ICommandService).syncExecuteCommand(CoverContentCommand.id, {
    unitId: id,
    body: { dataStream: text },
    segmentId: '',
    textRanges: [],
  })
  editor.setSelectionRanges([{ startOffset: text.length, endOffset: text.length }])
  return changed !== false
}

export function beginFormulaEdit(runtime: UniverRuntime, text: string) {
  const book = runtime.univerAPI.getActiveWorkbook()
  if (!book || book.isCellEditing() || !book.startEditing()) return false
  return replaceEntry(runtime, text)
}
