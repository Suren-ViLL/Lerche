/**
 * The grid's right-click item that withholds the selected cells from the AI.
 *
 * The cell context menu belongs to Univer, not to this app, so the item is
 * contributed through `IMenuManagerService.mergeMenu` — the sanctioned
 * extension point — rather than by replacing the menu. That keeps every
 * built-in item (insert rows, sort, clear formatting…) working untouched, and
 * it is why the label is a Univer locale key: Univer resolves `title` through
 * its own LocaleService at render, so the item follows a language switch for
 * free and is worded exactly like its neighbours.
 *
 * The gesture is one item doing both jobs, as in slides: marking a fresh
 * selection asks what it stands for, and a selection that is already withheld
 * offers to stop withholding it. The command only reports the selection —
 * deciding what to do with it belongs to the app, which owns the dialog.
 */
import { CommandType, ICommandService, UniverInstanceType, toDisposable } from '@univerjs/core'
import {
  ContextMenuGroup,
  ContextMenuPosition,
  IMenuManagerService,
  MenuItemType,
  getMenuHiddenObservable,
  type IMenuButtonItem,
} from '@univerjs/ui'

import type { UniverRuntime } from './univer-state'

export const HIDE_SELECTION_COMMAND_ID = 'lerche.sheets.command.hide-selection-from-ai'

/** The rectangle a right-click acted on, in zero-based screen coordinates. */
export interface SelectionRequest {
  readonly sheetId: string
  readonly startRow: number
  readonly endRow: number
  readonly startColumn: number
  readonly endColumn: number
  readonly isSingleCell: boolean
}

export function installRedactMenu(
  runtime: UniverRuntime,
  onRequest: (selection: SelectionRequest) => void,
  enabled = false,
) {
  // Lerche ships offline. Only explicitly enabled hosts register the AI command.
  if (!enabled) return toDisposable(() => {})
  const injector = runtime.univer.__getInjector()
  const command = injector.get(ICommandService).registerCommand({
    id: HIDE_SELECTION_COMMAND_ID,
    type: CommandType.OPERATION,
    handler: () => {
      const sheet = runtime.univerAPI.getActiveWorkbook()?.getActiveSheet()
      const range = sheet?.getActiveRange()?.getRange()
      if (!sheet || !range) return false
      const { startRow, endRow, startColumn, endColumn } = range
      if (![startRow, endRow, startColumn, endColumn].every(Number.isSafeInteger) ||
          startRow < 0 || startColumn < 0 || endRow < startRow || endColumn < startColumn) return false
      onRequest({
        sheetId: sheet.getSheetId(), startRow, endRow, startColumn, endColumn,
        isSingleCell: startRow === endRow && startColumn === endColumn,
      })
      return true
    },
  })
  injector.get(IMenuManagerService).mergeMenu({
    [ContextMenuPosition.MAIN_AREA]: {
      [ContextMenuGroup.DATA]: {
        [HIDE_SELECTION_COMMAND_ID]: {
          order: 99,
          menuItemFactory: (accessor): IMenuButtonItem => ({
            id: HIDE_SELECTION_COMMAND_ID,
            title: 'sheets-ui.rightClick.hideSelectionFromAi',
            type: MenuItemType.BUTTON,
            hidden$: getMenuHiddenObservable(accessor, UniverInstanceType.UNIVER_SHEET),
          }),
        },
      },
    },
  })
  return command
}
