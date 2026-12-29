import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { pictureEditSource } from '../editor/picture-bytes'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { pictureTransformFns } from '../editor/image-rotation'
import { useI18n } from '../i18n/locale'

interface PictureRotateDialProps {
  editor: Editor | null
  onCrop: () => void
  canEdit: boolean
  /** Suppress while inline crop or a modal is open */
  disabled?: boolean
}

interface PictureTarget {
  pos: number
  kind: 'docInlineImage' | 'docProtected'
  rotDeg: number
  flipH: boolean
  flipV: boolean
  img: HTMLImageElement
  /** Element that carries the CSS transform (.doc-img-wrap for docProtected, <img> for inline) */
  transformEl: HTMLElement
}

function getSelectedPictureTarget(editor: Editor | null): PictureTarget | null {
  if (!editor || editor.isDestroyed) return null
  const sel = editor.state.selection
  if (!(sel instanceof NodeSelection)) return null
  const node = sel.node
  let kind: 'docInlineImage' | 'docProtected' | null = null
  let rotDeg = 0
  let flipH = false
  let flipV = false
  if (node.type.name === 'docInlineImage' && !node.attrs.rule && !node.attrs.layers) {
    kind = 'docInlineImage'
    rotDeg = Number(node.attrs.rotDeg ?? 0) || 0
    flipH = !!node.attrs.flipH
    flipV = !!node.attrs.flipV
  } else if (node.type.name === 'docProtected' && node.attrs.blockType === 'image') {
    kind = 'docProtected'
    rotDeg = Number(node.attrs.imageRotDeg ?? 0) || 0
    flipH = !!node.attrs.imageFlipH
    flipV = !!node.attrs.imageFlipV
  }
  if (!kind) return null
  let dom: Node | null = null
  try {
    dom = editor.view.nodeDOM(sel.from)
  } catch {
    return null
  }
  if (!dom) return null
  const img =
    dom instanceof HTMLImageElement
      ? dom
      : dom instanceof HTMLElement
        ? dom.querySelector<HTMLImageElement>('img.doc-inline-img, img.doc-img, img')
        : null
  if (!img) return null
  const transformEl =
    kind === 'docProtected' ? ((img.closest('.doc-img-wrap') as HTMLElement | null) ?? img) : img
  return { pos: sel.from, kind, rotDeg, flipH, flipV, img, transformEl }
}

/** Preserve leading non-rot/flip transforms (e.g. translateX(-50%) on centered floats) during drag preview. */
function preservePrefixTransform(existing: string): string {
  const m = existing.match(/translate[XY3d]*\([^)]*\)/g)
  return m ? m.join(' ') : ''
}

function normalizeDeg(deg: number): number {
  const n = ((deg % 360) + 360) % 360
  return Math.abs(n - 360) < 0.05 || Math.abs(n) < 0.05 ? 0 : Math.round(n * 10) / 10
}

function applyPictureRotation(
  editor: Editor,
  pos: number,
  kind: 'docInlineImage' | 'docProtected',
  deg: number,
): void {
  if (editor.isDestroyed) return
  const node = editor.state.doc.nodeAt(pos)
  if (!node || node.type.name !== kind) return
  const clean = normalizeDeg(deg)
  const attrKey = kind === 'docInlineImage' ? 'rotDeg' : 'imageRotDeg'
  const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    [attrKey]: clean === 0 ? null : clean,
  })
  editor.view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, pos)))
}

interface DialArea {
  cx: number
  cy: number
  radius: number
  clip: { left: number; top: number; width: number; height: number }
}
interface DialProps {
  angle: number
  area: DialArea
  inCrop?: boolean
  onPreview: (degrees: number) => void
  onCommit: (degrees: number) => void
  onCancel: (degrees: number) => void
}

export function CropIcon() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h2m5 0h7a2 2 0 0 1 2 2v7m0 5v2" />
    </svg>
  )
}

export function RotationDial({ angle, area, inCrop, onPreview, onCommit, onCancel }: DialProps) {
  const { lang } = useI18n()
  const zh = lang === 'zh' || lang === 'zh-TW'
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<number | null>(null)
  const control = useRef<HTMLButtonElement>(null)
  const drag = useRef<{
    id: number
    last: number | null
    start: number
    raw: number
    value: number
    x: number
    y: number
    cx: number
    cy: number
    moved: boolean
    previouslyOpen: boolean
    trigger: boolean
  } | null>(null)
  const raf = useRef(0)
  const value = normalizeDeg(preview ?? angle)
  const degrees = Number((value > 180 ? value - 360 : value).toFixed(1)) + '°'
  const { cx, cy, radius: r, clip } = area
  const hint = zh
    ? '单击打开转盘，或直接拖动旋转。Shift 每 15° 吸附，Alt 关闭直角吸附，方向键微调 0.1°，双击归零'
    : 'Click for the dial or drag to rotate. Shift snaps to 15°. Alt disables snapping near right angles. Arrow keys adjust 0.1°. Double-click to reset.'
  const bearing = (x: number, y: number) =>
    Math.hypot(x, y) < 6 ? null : (Math.atan2(y, x) * 180) / Math.PI
  function end(commit: boolean) {
    const d = drag.current
    if (!d) return
    drag.current = null
    cancelAnimationFrame(raf.current)
    setPreview(null)
    setOpen(commit && (d.moved ? d.previouslyOpen : !d.trigger || !d.previouslyOpen))
    if (commit && d.moved && d.value !== d.start) onCommit(d.value)
    else onCancel(d.start)
  }
  const cancel = useRef(() => end(false))
  cancel.current = () => end(false)
  useLayoutEffect(() => {
    if (!open) return
    const close = () => {
      cancel.current()
      setOpen(false)
    }
    const outside = (event: PointerEvent) => {
      const node = event.target as Element
      if (!control.current?.contains(node) && !node.closest?.('.picture-orbit')) close()
    }
    const esc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        close()
      }
    }
    window.addEventListener('blur', close)
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', esc, true)
    return () => {
      window.removeEventListener('blur', close)
      window.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', esc, true)
      cancelAnimationFrame(raf.current)
    }
  }, [open])
  const start = (ev: React.PointerEvent<Element>) => {
    if (ev.button !== 0 || drag.current) return
    ev.preventDefault()
    ev.stopPropagation()
    control.current?.focus({ preventScroll: true })
    ev.currentTarget.setPointerCapture(ev.pointerId)
    drag.current = {
      id: ev.pointerId,
      x: ev.clientX,
      y: ev.clientY,
      cx,
      cy,
      last: bearing(ev.clientX - cx, ev.clientY - cy),
      start: value,
      raw: value,
      value,
      moved: false,
      previouslyOpen: open,
      trigger: ev.currentTarget === control.current,
    }
    setOpen(true)
  }
  const move = (ev: React.PointerEvent<Element>) => {
    const d = drag.current
    if (!d || ev.pointerId !== d.id) return
    if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 2) return
    d.moved = true
    const next = bearing(ev.clientX - d.cx, ev.clientY - d.cy)
    if (next === null) {
      d.last = null
      return
    }
    if (d.last !== null) d.raw += ((next - d.last + 540) % 360) - 180
    d.last = next
    const quarter = Math.round(d.raw / 90) * 90
    const free = !ev.altKey && Math.abs(d.raw - quarter) <= 0.65 ? quarter : d.raw
    d.value = normalizeDeg(ev.shiftKey ? Math.round(d.raw / 15) * 15 : free)
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => {
      setPreview(d.value)
      onPreview(d.value)
    })
  }
  const handlers = {
    onPointerDown: start,
    onPointerMove: move,
    onPointerUp: (ev: React.PointerEvent<Element>) => {
      if (ev.pointerId === drag.current?.id) {
        move(ev)
        end(true)
      }
    },
    onPointerCancel: () => end(false),
    onLostPointerCapture: () => end(false),
    onDoubleClick: () => {
      onCommit(0)
      setOpen(false)
    },
  }
  const half = r + 16
  return (
    <>
      <button
        type="button"
        ref={control}
        className={inCrop ? 'picture-dial in-crop' : 'picture-dial'}
        aria-label={(zh ? '旋转图片 ' : 'Rotate picture ') + degrees}
        aria-expanded={open}
        title={hint}
        {...handlers}
        onClick={(e) => {
          if (e.detail === 0) setOpen((v) => !v)
        }}
        onKeyDown={(ev) => {
          const dir =
            ev.key === 'ArrowLeft' || ev.key === 'ArrowDown'
              ? -1
              : ev.key === 'ArrowRight' || ev.key === 'ArrowUp'
                ? 1
                : 0
          if (!dir && ev.key !== 'Home') return
          ev.preventDefault()
          ev.stopPropagation()
          setOpen(true)
          if (!drag.current)
            onCommit(dir ? normalizeDeg(value + dir * (ev.shiftKey ? 15 : 0.1)) : 0)
        }}
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M20 9a8.2 8.2 0 1 0 0 6M20 3.5V9h-5.5" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" />
        </svg>
        {inCrop && <span>{degrees}</span>}
      </button>
      {open &&
        createPortal(
          <div className="picture-orbit" style={clip}>
            <div
              className="picture-orbit-center"
              style={{ left: cx - clip.left, top: cy - clip.top }}
            >
              <svg
                width={half * 2}
                height={half * 2}
                style={{ position: 'absolute', left: -half, top: -half }}
                {...handlers}
              >
                <circle cx={half} cy={half} r={r} stroke="white" strokeWidth="2.5" fill="none" />
                <circle cx={half} cy={half} r={r} stroke="#263440" strokeWidth="1.2" fill="none" />
                <circle
                  className="picture-orbit-track"
                  cx={half}
                  cy={half}
                  r={r}
                  stroke="transparent"
                  strokeWidth="26"
                  fill="none"
                />
                <circle
                  className="picture-orbit-dot"
                  cx={half}
                  cy={16}
                  r="6"
                  transform={'rotate(' + value + ' ' + half + ' ' + half + ')'}
                  stroke="#263440"
                  strokeWidth="2"
                  fill="white"
                />
              </svg>
              <output>{degrees}</output>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

export function PictureRotateDial({ editor, canEdit, disabled, onCrop }: PictureRotateDialProps) {
  const { t } = useI18n()
  const [target, setTarget] = useState<
    | (PictureTarget & {
        area: DialArea
        left: number
        top: number
        cropLeft: number
        cropTop: number
        canCrop: boolean
      })
    | null
  >(null)
  const restore = useRef<(() => void) | null>(null)
  function resetPreview() {
    restore.current?.()
    restore.current = null
  }
  useLayoutEffect(() => {
    if (!editor || !canEdit || disabled) {
      setTarget(null)
      return
    }
    let raf = 0
    let lastNode: object | null = null
    let canCrop = false
    const sync = () => {
      raf = 0
      if (restore.current) return
      const picture = getSelectedPictureTarget(editor)
      if (!picture) {
        setTarget(null)
        return
      }
      const selected = editor.state.doc.nodeAt(picture.pos)
      if (selected !== lastNode) {
        lastNode = selected
        canCrop = !!pictureEditSource(editor)
      }
      const rect = picture.transformEl.getBoundingClientRect()
      const view = picture.img.closest('.editor-scroll')?.getBoundingClientRect()
      const top = view?.top ?? 0,
        bottom = view?.bottom ?? window.innerHeight
      if (!rect.width || rect.bottom < top || rect.top > bottom) {
        setTarget(null)
        return
      }
      const xmin = view?.left ?? 0,
        xmax = view?.right ?? window.innerWidth
      if (rect.left > xmax || rect.right < xmin) {
        setTarget(null)
        return
      }
      const clip = { left: xmin, top, width: xmax - xmin, height: bottom - top }
      const cx = rect.left + rect.width / 2,
        cy = rect.top + rect.height / 2
      const radius = Math.max(
        42,
        Math.min(
          260,
          Math.min(rect.width, rect.height) * 0.43,
          clip.width / 2 - 20,
          clip.height / 2 - 20,
        ),
      )
      const left = Math.max(xmin + 20, Math.min(cx, xmax - 20))
      const y =
        rect.top - 45 >= top
          ? rect.top - 44
          : rect.bottom + 45 <= bottom
            ? rect.bottom + 10
            : top + 5
      const cropLeft =
        rect.right + 46 < xmax
          ? rect.right + 10
          : rect.left - 46 > xmin
            ? rect.left - 42
            : xmax - 38
      const cropTop = Math.max(top + 6, Math.min(rect.top + 2, bottom - 38))
      setTarget({
        ...picture,
        area: { cx, cy, radius, clip },
        left,
        top: y,
        cropLeft,
        cropTop,
        canCrop,
      })
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(sync)
    }
    const transaction = () => {
      if (editor.state.selection instanceof NodeSelection) schedule()
      else if (!raf) {
        resetPreview()
        setTarget(null)
      }
    }
    sync()
    editor.on('transaction', transaction)
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    return () => {
      editor.off('transaction', transaction)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      cancelAnimationFrame(raf)
      resetPreview()
    }
  }, [editor, canEdit, disabled])
  if (!target || !editor || disabled || !canEdit) return null
  const {
    pos,
    kind,
    rotDeg,
    transformEl,
    flipH,
    flipV,
    left,
    top,
    area,
    cropLeft,
    cropTop,
    canCrop,
  } = target
  return (
    <>
      {canCrop && (
        <button
          type="button"
          className="picture-quick-crop"
          title={t('appCropMenu')}
          aria-label={t('appCropMenu')}
          style={{ left: cropLeft, top: cropTop }}
          onMouseDown={(ev) => ev.preventDefault()}
          onClick={() => {
            if (
              editor.state.selection.from === pos &&
              editor.state.selection instanceof NodeSelection
            )
              onCrop()
          }}
        >
          <CropIcon />
        </button>
      )}
      <div className="picture-dial-anchor" style={{ left, top }}>
        <RotationDial
          area={area}
          key={pos}
          angle={rotDeg}
          onPreview={(deg) => {
            // Keep the preview out of the editor's mutation observer.
            const transform =
              [
                preservePrefixTransform(transformEl.style.transform),
                ...pictureTransformFns(deg, flipH, flipV),
              ]
                .join(' ')
                .trim() || 'none'
            resetPreview()
            const preview = transformEl.animate([{ transform }, { transform }], {
              duration: 1,
              fill: 'both',
            })
            restore.current = () => preview.cancel()
          }}
          onCancel={resetPreview}
          onCommit={(deg) => {
            resetPreview()
            if (
              !editor.isDestroyed &&
              editor.state.selection.from === pos &&
              editor.state.selection instanceof NodeSelection &&
              deg !== rotDeg
            )
              applyPictureRotation(editor, pos, kind, deg)
          }}
        />
      </div>
    </>
  )
}
