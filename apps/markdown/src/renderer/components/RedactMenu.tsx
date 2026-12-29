import { useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { useI18n } from '../i18n/locale'
import { hasRedactionIn } from '../editor/Redaction'
import { RedactDialog } from '../editor/RedactDialog'

interface Props {
  editor: Editor | null
  enabled: boolean
}

/**
 * The editor's own right-click menu, carrying the one command that needs a
 * decision rather than a keystroke: withholding a selection from the model.
 *
 * The browser's menu is suppressed rather than merged, because this edit is
 * not one to make by accident. The dialog repeats the decision and shows the
 * resulting marker before anything is committed.
 */
export function RedactMenu(_props: Props) {
  // Lerche: hide-from-AI context menu removed (do not intercept or preventDefault right-click)
  return null
}
