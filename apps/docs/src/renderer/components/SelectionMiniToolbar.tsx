import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { NONE, type ActionCommandId } from '../../shared/commands'
import { useI18n } from '../i18n/locale'

interface SelectionMiniToolbarProps {
  editor: Editor | null
  canEdit: boolean
  /** Hide when context menu or a modal/crop overlay is active */
  suppressed?: boolean
  onCommand: (id: ActionCommandId, payload?: string) => void
}

const TEXT_SWATCHES = ['#111316', '#dc2626', '#ea580c', '#16a34a', '#2563eb', '#7c3aed', '#6b7280']
const HIGHLIGHT_SWATCHES: ReadonlyArray<{ name: string; hex: string }> = [
  { name: 'yellow', hex: '#fef08a' },
  { name: 'green', hex: '#bbf7d0' },
  { name: 'cyan', hex: '#bae6fd' },
  { name: 'magenta', hex: '#fecdd3' },
  { name: 'lightGray', hex: '#e5e7eb' },
]

/**
 * Word / WPS-style floating Mini Toolbar above non-empty text selections.
 * Appears cleanly after mouseup (never while dragging), hides on scroll,
 * typing, collapsed caret, or right-click menu. All buttons preventDefault on
 * mousedown so the editor selection never drops.
 */
export function SelectionMiniToolbar({
  editor,
  canEdit,
  suppressed,
  onCommand,
}: SelectionMiniToolbarProps): React.JSX.Element | null {
  const { lang } = useI18n()
  const isZh = lang === 'zh' || lang === 'zh-TW'

  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const posRef = useRef<{ left: number; top: number } | null>(null)
  posRef.current = pos
  const [palette, setPalette] = useState<'color' | 'highlight' | null>(null)
  const [, setTick] = useState(0)
  const draggingRef = useRef(false)
  const barRef = useRef<HTMLDivElement>(null)

  const getEditorDom = useCallback((): HTMLElement | null => {
    if (!editor || editor.isDestroyed) return null
    try {
      return editor.view?.dom ?? null
    } catch {
      return null
    }
  }, [editor])

  const measureAndShow = useCallback(() => {
    const dom = getEditorDom()
    if (!dom || !editor || !canEdit || suppressed || draggingRef.current) {
      if (posRef.current) {
        setPos(null)
        setPalette(null)
      }
      return
    }
    const { selection } = editor.state
    if (!(selection instanceof TextSelection) || selection.empty) {
      if (posRef.current) {
        setPos(null)
        setPalette(null)
      }
      return
    }
    const domSel = window.getSelection()
    if (!domSel || domSel.rangeCount === 0 || domSel.isCollapsed) {
      if (posRef.current) setPos(null)
      return
    }
    const range = domSel.getRangeAt(0)
    if (!dom.contains(range.commonAncestorContainer)) {
      if (posRef.current) setPos(null)
      return
    }
    const rect = range.getBoundingClientRect()
    if (rect.width < 2 && rect.height < 2) {
      if (posRef.current) setPos(null)
      return
    }
    const barW = 316
    const left = Math.max(12, Math.min(rect.left + rect.width / 2 - barW / 2, window.innerWidth - barW - 12))
    const above = rect.top - 44
    const top = above > 56 ? above : Math.min(window.innerHeight - 48, rect.bottom + 10)
    setPos({ left, top })
    setTick((n) => n + 1)
  }, [editor, canEdit, suppressed, getEditorDom])

  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const onDown = (e: MouseEvent) => {
      const dom = getEditorDom()
      if (e.button === 0 && dom?.contains(e.target as Node)) {
        draggingRef.current = true
        if (posRef.current) {
          setPos(null)
          setPalette(null)
        }
      }
    }
    const onUp = () => {
      if (!draggingRef.current) return
      draggingRef.current = false
      requestAnimationFrame(measureAndShow)
    }
    const onHide = () => {
      if (posRef.current) {
        setPos(null)
        setPalette(null)
      }
    }
    const onSelUpdate = () => {
      if (draggingRef.current || !posRef.current) return
      const { selection } = editor.state
      if (!(selection instanceof TextSelection) || selection.empty) {
        setPos(null)
        setPalette(null)
      } else {
        setTick((n) => n + 1)
      }
    }
    const onKeyDown = () => {
      if (posRef.current) {
        setPos(null)
        setPalette(null)
      }
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('mouseup', onUp, true)
    window.addEventListener('scroll', onHide, true)
    window.addEventListener('keydown', onKeyDown, true)
    editor.on('selectionUpdate', onSelUpdate)
    editor.on('transaction', onSelUpdate)
    return () => {
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mouseup', onUp, true)
      window.removeEventListener('scroll', onHide, true)
      window.removeEventListener('keydown', onKeyDown, true)
      editor.off('selectionUpdate', onSelUpdate)
      editor.off('transaction', onSelUpdate)
    }
  }, [editor, measureAndShow, getEditorDom])

  useEffect(() => {
    if (suppressed) {
      setPos(null)
      setPalette(null)
    }
  }, [suppressed])

  if (!pos || !editor || suppressed || !canEdit) return null

  const bold = editor.isActive('bold')
  const italic = editor.isActive('italic')
  const underline = editor.isActive('underline')
  const strike = editor.isActive('strike')
  const currentHighlight = editor.getAttributes('textStyle')?.highlight as string | undefined

  const keepSel = (e: React.MouseEvent) => e.preventDefault()

  return (
    <div
      ref={barRef}
      className="mini-toolbar"
      style={{ left: pos.left, top: pos.top }}
      role="toolbar"
      aria-label={isZh ? '格式快捷工具栏' : 'Formatting Toolbar'}
      onMouseDown={keepSel}
    >
      <button
        type="button"
        className="mini-tb-btn"
        title={isZh ? '增大字号' : 'Increase Font Size'}
        onClick={() => onCommand('font-grow')}
      >
        A+
      </button>
      <button
        type="button"
        className="mini-tb-btn"
        title={isZh ? '减小字号' : 'Decrease Font Size'}
        onClick={() => onCommand('font-shrink')}
      >
        A-
      </button>
      <span className="mini-tb-sep" />
      <button
        type="button"
        className={bold ? 'mini-tb-btn active' : 'mini-tb-btn'}
        title={isZh ? '加粗 (Ctrl+B)' : 'Bold (Ctrl+B)'}
        onClick={() => onCommand('bold')}
      >
        <b>B</b>
      </button>
      <button
        type="button"
        className={italic ? 'mini-tb-btn active' : 'mini-tb-btn'}
        title={isZh ? '斜体 (Ctrl+I)' : 'Italic (Ctrl+I)'}
        onClick={() => onCommand('italic')}
      >
        <i>I</i>
      </button>
      <button
        type="button"
        className={underline ? 'mini-tb-btn active' : 'mini-tb-btn'}
        title={isZh ? '下划线 (Ctrl+U)' : 'Underline (Ctrl+U)'}
        onClick={() => onCommand('underline')}
      >
        <u>U</u>
      </button>
      <button
        type="button"
        className={strike ? 'mini-tb-btn active' : 'mini-tb-btn'}
        title={isZh ? '删除线' : 'Strikethrough'}
        onClick={() => onCommand('strikethrough')}
      >
        <s>S</s>
      </button>
      <span className="mini-tb-sep" />

      {/* Text color quick picker */}
      <div className="mini-tb-pop-wrap">
        <button
          type="button"
          className={palette === 'color' ? 'mini-tb-btn active' : 'mini-tb-btn'}
          title={isZh ? '字体颜色' : 'Font Color'}
          onClick={() => setPalette((p) => (p === 'color' ? null : 'color'))}
        >
          <span className="mini-tb-color-a">A</span>
        </button>
        {palette === 'color' && (
          <div className="mini-tb-swatches" onMouseDown={keepSel}>
            {TEXT_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                className="mini-tb-swatch"
                style={{ background: hex }}
                onClick={() => {
                  onCommand('font-color', hex)
                  setPalette(null)
                }}
              />
            ))}
            <button
              type="button"
              className="mini-tb-swatch-clear"
              title={isZh ? '自动颜色' : 'Automatic'}
              onClick={() => {
                onCommand('font-color', NONE)
                setPalette(null)
              }}
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Highlight quick picker */}
      <div className="mini-tb-pop-wrap">
        <button
          type="button"
          className={currentHighlight || palette === 'highlight' ? 'mini-tb-btn active' : 'mini-tb-btn'}
          title={isZh ? '文本突出显示' : 'Highlight'}
          onClick={() => setPalette((p) => (p === 'highlight' ? null : 'highlight'))}
        >
          <span className="mini-tb-hl-a">ab</span>
        </button>
        {palette === 'highlight' && (
          <div className="mini-tb-swatches" onMouseDown={keepSel}>
            {HIGHLIGHT_SWATCHES.map(({ name, hex }) => (
              <button
                key={name}
                type="button"
                className="mini-tb-swatch"
                style={{ background: hex }}
                onClick={() => {
                  onCommand('highlight', name)
                  setPalette(null)
                }}
              />
            ))}
            <button
              type="button"
              className="mini-tb-swatch-clear"
              title={isZh ? '无高亮' : 'No Highlight'}
              onClick={() => {
                onCommand('highlight', NONE)
                setPalette(null)
              }}
            >
              ×
            </button>
          </div>
        )}
      </div>

      <span className="mini-tb-sep" />
      <button
        type="button"
        className="mini-tb-btn"
        title={isZh ? '清除格式' : 'Clear Formatting'}
        onClick={() => onCommand('clear-formatting')}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3 4h9M7.5 4 5.8 12M10 10l4 4m0-4-4 4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="mini-tb-btn"
        title={isZh ? '新建批注' : 'New Comment'}
        onClick={() => {
          setPos(null)
          onCommand('insert-comment')
        }}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M2.5 3.5h11v7.5h-6l-3 2.5V11h-2V3.5Z"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </div>
  )
}
