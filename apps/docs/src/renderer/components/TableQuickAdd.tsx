import React, { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import type { ActionCommandId } from '../../shared/commands'
import { useI18n } from '../i18n/locale'

interface TableQuickAddProps {
  editor: Editor | null
  canEdit: boolean
  disabled?: boolean
  onCommand: (id: ActionCommandId, payload?: string) => void
}

interface QuickAddHit {
  kind: 'row' | 'col'
  /** Where the + button sits */
  btnLeft: number
  btnTop: number
  /** Guide hairline along the insertion seam */
  lineLeft: number
  lineTop: number
  lineW: number
  lineH: number
  /** Cell element to focus before invoking the insert command */
  cell: HTMLTableCellElement
  command: 'table-insert-rows-above' | 'table-insert-rows-below' | 'table-insert-cols-left' | 'table-insert-cols-right'
}

/**
 * Word / WPS-style hover "+" quick-insert button on table row and column edges.
 * - Hover near the left outer edge of a row boundary → horizontal hairline + "+" button.
 * - Hover near the top outer edge of a column boundary → vertical hairline + "+" button.
 * - Avoids the top-left table move handle area so the two controls never clash.
 */
export function TableQuickAdd({
  editor,
  canEdit,
  disabled,
  onCommand,
}: TableQuickAddProps): React.JSX.Element | null {
  const { lang } = useI18n()
  const isZh = lang === 'zh' || lang === 'zh-TW'

  const [hit, setHit] = useState<QuickAddHit | null>(null)
  const hitRef = useRef<QuickAddHit | null>(null)
  hitRef.current = hit
  const rafRef = useRef<number | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const hasTableRef = useRef(true)

  useEffect(() => {
    if (!editor || editor.isDestroyed || !canEdit || disabled) {
      if (hitRef.current) setHit(null)
      return
    }
    const getDom = (): HTMLElement | null => {
      if (editor.isDestroyed) return null
      try {
        return editor.view?.dom ?? null
      } catch {
        return null
      }
    }
    const refreshHasTable = () => {
      const dom = getDom()
      hasTableRef.current = !!dom?.querySelector('table.doc-table')
      if (!hasTableRef.current && hitRef.current) setHit(null)
    }
    refreshHasTable()
    editor.on('update', refreshHasTable)

    const probe = (x: number, y: number) => {
      if (!hasTableRef.current) return
      const dom = getDom()
      if (!dom) return
      // Keep visible while pointer rests directly on the "+" button itself
      const btnRect = btnRef.current?.getBoundingClientRect()
      if (
        btnRect &&
        x >= btnRect.left - 4 &&
        x <= btnRect.right + 4 &&
        y >= btnRect.top - 4 &&
        y <= btnRect.bottom + 4
      ) {
        return
      }

      const tables = dom.querySelectorAll<HTMLTableElement>('table.doc-table')
      let next: QuickAddHit | null = null

      for (const table of tables) {
        const tr = table.getBoundingClientRect()
        if (tr.width < 24 || tr.height < 16) continue
        if (x < tr.left - 26 || x > tr.right + 20 || y < tr.top - 26 || y > tr.bottom + 20) {
          continue
        }

        // Skip top-left table move handle corner (~22px square outside top-left)
        if (x < tr.left + 8 && y < tr.top + 8) continue

        // 1. Check left edge row seams
        if (x >= tr.left - 24 && x <= tr.left + 18 && y >= tr.top + 6 && y <= tr.bottom + 10) {
          const rows = Array.from(table.rows)
          for (let r = 0; r < rows.length; r++) {
            const row = rows[r]!
            const rr = row.getBoundingClientRect()
            const firstCell = row.cells[0]
            if (!firstCell) continue
            if (Math.abs(y - rr.bottom) <= 8) {
              next = {
                kind: 'row',
                btnLeft: tr.left - 11,
                btnTop: rr.bottom - 9,
                lineLeft: tr.left,
                lineTop: rr.bottom - 1,
                lineW: tr.width,
                lineH: 2,
                cell: firstCell,
                command: 'table-insert-rows-below',
              }
              break
            }
          }
          if (next) break
        }

        // 2. Check top edge column seams
        if (y >= tr.top - 24 && y <= tr.top + 18 && x >= tr.left + 10 && x <= tr.right + 12) {
          const firstRow = table.rows[0]
          if (firstRow) {
            const cells = Array.from(firstRow.cells)
            for (let c = 0; c < cells.length; c++) {
              const cell = cells[c]!
              const cr = cell.getBoundingClientRect()
              if (Math.abs(x - cr.right) <= 8) {
                next = {
                  kind: 'col',
                  btnLeft: cr.right - 9,
                  btnTop: tr.top - 11,
                  lineLeft: cr.right - 1,
                  lineTop: tr.top,
                  lineW: 2,
                  lineH: tr.height,
                  cell,
                  command: 'table-insert-cols-right',
                }
                break
              }
            }
          }
          if (next) break
        }
      }

      if (next || hitRef.current) setHit(next)
    }

    const onMove = (e: MouseEvent) => {
      if (!hasTableRef.current) return
      if (e.buttons !== 0) {
        if (hitRef.current) setHit(null)
        return
      }
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      const cx = e.clientX
      const cy = e.clientY
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        probe(cx, cy)
      })
    }
    const onScroll = () => {
      if (hitRef.current) setHit(null)
    }

    window.addEventListener('mousemove', onMove, { passive: true })
    window.addEventListener('scroll', onScroll, true)
    return () => {
      editor.off('update', refreshHasTable)
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [editor, canEdit, disabled])

  if (!hit || !editor) return null

  const triggerInsert = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    try {
      const pos = editor.view.posAtDOM(hit.cell, 0)
      const $pos = editor.state.doc.resolve(Math.min(pos + 1, editor.state.doc.content.size))
      const sel = TextSelection.near($pos)
      editor.view.dispatch(editor.state.tr.setSelection(sel))
      editor.view.focus()
      onCommand(hit.command)
      setHit(null)
    } catch {
      setHit(null)
    }
  }

  return (
    <>
      <div
        className="table-quick-add-line"
        style={{
          left: hit.lineLeft,
          top: hit.lineTop,
          width: hit.lineW,
          height: hit.lineH,
        }}
        aria-hidden="true"
      />
      <button
        ref={btnRef}
        type="button"
        className="table-quick-add-btn"
        style={{ left: hit.btnLeft, top: hit.btnTop }}
        title={hit.kind === 'row' ? (isZh ? '插入行' : 'Insert Row') : isZh ? '插入列' : 'Insert Column'}
        aria-label={hit.kind === 'row' ? (isZh ? '插入行' : 'Insert Row') : isZh ? '插入列' : 'Insert Column'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={triggerInsert}
      >
        +
      </button>
    </>
  )
}
