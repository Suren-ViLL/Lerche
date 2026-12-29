import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { Editor } from '@tiptap/core'
import { buildExtensions } from '../src/renderer/editor/extensions'
import { Redaction } from '../src/renderer/editor/Redaction'
import { RedactMenu } from '../src/renderer/components/RedactMenu'

let root: Root | null = null
let editor: Editor | null = null

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  editor = new Editor({
    element: document.createElement('div'),
    extensions: [
      ...buildExtensions({
        slashController: { onOpen() {}, onUpdate() {}, onKeyDown: () => false, onClose() {} },
        slashItems: () => [],
      }),
      Redaction,
    ],
    content: '<p>Call 13800138000 now</p>',
  })
  const container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root!.render(createElement(RedactMenu, { editor, enabled: true })))
})

afterEach(() => {
  if (root) act(() => root!.unmount())
  root = null
  editor?.destroy()
  editor = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('RedactMenu in offline Lerche', () => {
  it('renders nothing and does not intercept the native right-click context menu', () => {
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    act(() => {
      editor!.view.dom.dispatchEvent(ev)
    })
    expect(ev.defaultPrevented).toBe(false)
    expect(document.querySelector('.redact-menu')).toBeNull()
  })
})
