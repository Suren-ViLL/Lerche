import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { type CropWindow } from '../editor/auto-crop'
import { useI18n } from '../i18n/locale'
import { RotationDial } from './PictureRotateDial'
import { initialCropRect } from './PictureDialogs'

import {
  type Frame,
  type Handle,
  clamp,
  dragFrame,
  fitRatio,
  height,
  outputPlan,
  picturePlane,
  width,
} from '../editor/page-crop'
type AspectKey = 'free' | 'orig' | '1:1' | '4:3' | '16:9'

const ASPECT_RATIOS: ReadonlyArray<{
  key: AspectKey
  labelZh: string
  labelEn: string
  ratio: number | null
}> = [
  { key: 'free', labelZh: '自由', labelEn: 'Free', ratio: null },
  { key: 'orig', labelZh: '原比例', labelEn: 'Original', ratio: -1 },
  { key: '1:1', labelZh: '1:1', labelEn: '1:1', ratio: 1 },
  { key: '4:3', labelZh: '4:3', labelEn: '4:3', ratio: 4 / 3 },
  { key: '16:9', labelZh: '16:9', labelEn: '16:9', ratio: 16 / 9 },
]

const MIN_CROP_PX = 18

interface InlinePictureCropProps {
  editor: Editor
  dataUrl: string
  shown?: CropWindow | null
  onApply: (
    dataUrl: string | null,
    nextSize?: { widthPx: number; heightPx: number },
    transform?: { rotDeg: number; flipH: boolean; flipV: boolean },
  ) => void
  onCancel: () => void
}

interface InitialPictureMeta {
  rotDeg: number
  flipH: boolean
  flipV: boolean
  displayW: number | null
  displayH: number | null
}

interface InPlaceGeometry {
  /** Exact screen center of the picture on the page */
  cx: number
  cy: number
  /** True unrotated on-screen width & height (never inflated by CSS rotation AABB) */
  w: number
  h: number
  zoom: number
  target: HTMLElement
  /** Scroll viewport rect so the in-place crop NEVER spills over the Ribbon or sidebar */
  clip: { left: number; top: number; width: number; height: number }
}

function normalizeDeg360(deg: number): number {
  const n = ((deg % 360) + 360) % 360
  return Math.abs(n - 360) < 0.05 || Math.abs(n) < 0.05 ? 0 : Math.round(n * 10) / 10
}

function readSelectedPictureMeta(editor: Editor): InitialPictureMeta {
  const empty: InitialPictureMeta = {
    rotDeg: 0,
    flipH: false,
    flipV: false,
    displayW: null,
    displayH: null,
  }
  if (editor.isDestroyed) return empty
  const sel = editor.state.selection
  if (!(sel instanceof NodeSelection)) return empty
  const node = sel.node
  if (node.type.name === 'docInlineImage') {
    return {
      rotDeg: normalizeDeg360(Number(node.attrs.rotDeg ?? 0) || 0),
      flipH: !!node.attrs.flipH,
      flipV: !!node.attrs.flipV,
      displayW: Number(node.attrs.widthPx) || null,
      displayH: Number(node.attrs.heightPx) || null,
    }
  }
  if (node.type.name === 'docProtected' && node.attrs.blockType === 'image') {
    return {
      rotDeg: normalizeDeg360(Number(node.attrs.imageRotDeg ?? 0) || 0),
      flipH: !!node.attrs.imageFlipH,
      flipV: !!node.attrs.imageFlipV,
      displayW: Number(node.attrs.imageWidthPx) || null,
      displayH: Number(node.attrs.imageHeightPx) || null,
    }
  }
  return empty
}

/** Measure exact in-place center, unrotated screen size, and editor scroll clip box. */
function measureInPlaceGeometry(
  editor: Editor,
  fallbackW: number | null,
  fallbackH: number | null,
): InPlaceGeometry | null {
  if (editor.isDestroyed) return null
  const sel = editor.state.selection
  if (!(sel instanceof NodeSelection)) return null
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
  const wrap = (img.closest('.doc-img-wrap') as HTMLElement | null) ?? img
  const rect = wrap.getBoundingClientRect()
  if (!rect.width || !rect.height) return null

  const zoomEl = img.closest('.doc-zoom') as HTMLElement | null
  const zoom = zoomEl ? parseFloat(getComputedStyle(zoomEl).zoom || '1') || 1 : 1
  // offsetWidth / offsetHeight are invariant under CSS transform: rotate(...)
  const rawW =
    (wrap.classList.contains('doc-img-crop') ? wrap : img).offsetWidth ||
    fallbackW ||
    rect.width / zoom
  const rawH =
    (wrap.classList.contains('doc-img-crop') ? wrap : img).offsetHeight ||
    fallbackH ||
    rect.height / zoom
  const w = Math.max(1, rawW * zoom)
  const h = Math.max(1, rawH * zoom)

  const scroller = img.closest('.editor-scroll') as HTMLElement | null
  const sr = scroller?.getBoundingClientRect()
  const clip = sr
    ? { left: sr.left, top: sr.top, width: sr.width, height: sr.height }
    : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }

  return {
    cx: rect.left + rect.width / 2,
    cy: rect.top + rect.height / 2,
    w,
    h,
    zoom,
    target: img.closest<HTMLElement>('.doc-inline-pic') ?? wrap,
    clip,
  }
}

export function InlinePictureCrop({
  editor,
  dataUrl,
  shown,
  onApply,
  onCancel,
}: InlinePictureCropProps): React.JSX.Element | null {
  const { lang } = useI18n()
  const isZh = lang === 'zh' || lang === 'zh-TW'

  const initMetaRef = useRef<InitialPictureMeta | null>(null)
  if (!initMetaRef.current) initMetaRef.current = readSelectedPictureMeta(editor)
  const initMeta = initMetaRef.current

  const [angle, setAngle] = useState(initMeta.rotDeg)
  const [flipH, setFlipH] = useState(initMeta.flipH)
  const [flipV, setFlipV] = useState(initMeta.flipV)
  const [aspect, setAspect] = useState<AspectKey>('free')
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const [geom, setGeom] = useState(() =>
    measureInPlaceGeometry(editor, initMeta.displayW, initMeta.displayH),
  )
  const [hudHeight, setHudHeight] = useState(46)
  const imgRef = useRef<HTMLImageElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const hudRef = useRef<HTMLDivElement>(null)
  const selection = useRef(editor.state.selection)
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel
  const [size] = useState(() => ({
    w: geom ? geom.w / geom.zoom : initMeta.displayW || 320,
    h: geom ? geom.h / geom.zoom : initMeta.displayH || 240,
  }))
  const [visible] = useState(() => initialCropRect(shown))
  const [initial] = useState(
    () =>
      picturePlane(size.w, size.h, visible, initMeta.rotDeg, initMeta.flipH, initMeta.flipV).shown,
  )
  const [frame, setFrame] = useState(initial)
  const plane = picturePlane(size.w, size.h, visible, angle, flipH, flipV)
  const ratioFor = (key: AspectKey) =>
    key === 'orig' ? size.w / size.h : (ASPECT_RATIOS.find((a) => a.key === key)?.ratio ?? null)
  const ratio = ratioFor(aspect)
  const plan = natural && outputPlan(plane, frame, natural.w, natural.h)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{
    id: number
    handle: Handle
    x: number
    y: number
    frame: Frame
    limits: Frame
    zoom: number
  } | null>(null)
  const pendingFrame = useRef(0)

  useLayoutEffect(() => {
    const hud = hudRef.current
    const observer = new ResizeObserver(() => {
      if (hud) setHudHeight(hud.offsetHeight)
    })
    if (hud) observer.observe(hud)
    let raf = 0
    const track = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        const next = measureInPlaceGeometry(editor, initMeta.displayW, initMeta.displayH)
        if (!next || !selection.current.eq(editor.state.selection)) return cancelRef.current()
        setGeom(next)
      })
    }
    const scroller = editor.view.dom.closest('.editor-scroll')
    editor.on('transaction', track)
    const destroyed = () => cancelRef.current()
    editor.on('destroy', destroyed)
    track()
    const resize = new ResizeObserver(track)
    if (scroller) resize.observe(scroller)
    window.addEventListener('scroll', track, true)
    window.addEventListener('resize', track)
    return () => {
      editor.off('transaction', track)
      editor.off('destroy', destroyed)
      cancelAnimationFrame(raf)
      cancelAnimationFrame(pendingFrame.current)
      observer.disconnect()
      resize.disconnect()
      window.removeEventListener('scroll', track, true)
      window.removeEventListener('resize', track)
    }
  }, [editor, initMeta])

  useLayoutEffect(() => {
    const target = geom?.target
    if (!target) return
    // Avoid attribute changes inside ProseMirror, which can rebuild the node view.
    if (!natural) return
    const hide = target.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'both' })
    return () => hide.cancel()
  }, [geom?.target, natural])

  function commitApply() {
    if (
      editor.isDestroyed ||
      !geom?.target.isConnected ||
      !selection.current.eq(editor.state.selection)
    )
      return onCancel()
    const same = (box: Frame) =>
      (['l', 't', 'r', 'b'] as const).every((k) => Math.abs(frame[k] - box[k]) < 1e-6)
    const unchanged =
      angle === initMeta.rotDeg && flipH === initMeta.flipH && flipV === initMeta.flipV
    if (unchanged && same(initial)) return onCancel()
    if (same(plane.shown)) {
      onApply(null, undefined, { rotDeg: angle, flipH, flipV })
      return
    }
    const img = imgRef.current
    if (!img || !plan) return
    try {
      const canvas = document.createElement('canvas')
      canvas.width = plan.cols
      canvas.height = plan.rows
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Canvas unavailable')
      ctx.imageSmoothingQuality = 'high'
      ctx.setTransform(...plan.matrix)
      ctx.drawImage(img, 0, 0, plane.sourceW, plane.sourceH)
      // PNG keeps uncovered corners transparent. Clear the node transform in the same undo step.
      const url = canvas.toDataURL('image/png')
      if (!url.startsWith('data:image/png')) throw new Error('Image encoding failed')
      onApply(
        url,
        {
          widthPx: Math.max(1, Math.round(width(frame))),
          heightPx: Math.max(1, Math.round(height(frame))),
        },
        { rotDeg: 0, flipH: false, flipV: false },
      )
    } catch {
      setFailed(true)
    }
  }

  const actions = useRef({ commitApply, onCancel })
  useLayoutEffect(() => {
    actions.current = { commitApply, onCancel }
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && document.querySelector('.picture-orbit')) return
      if (event.isComposing || (event.key !== 'Escape' && event.key !== 'Enter')) return
      if (
        event.key === 'Enter' &&
        event.target instanceof HTMLButtonElement &&
        hudRef.current?.contains(event.target)
      )
        return
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') actions.current.onCancel()
      else actions.current.commitApply()
    }
    const outside = (event: MouseEvent) => {
      if (event.button !== 0) return
      if (
        (event.target as Element)?.closest?.('.picture-orbit') ||
        overlayRef.current?.contains(event.target as Node) ||
        hudRef.current?.contains(event.target as Node)
      )
        return
      if (failed || !natural) actions.current.onCancel()
      else actions.current.commitApply()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', outside, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', outside, true)
    }
  }, [failed, natural])

  // Never centre a stale crop on the whole window when the editor loses its selection.
  if (!geom) return null
  const clip = geom.clip
  const { zoom, cx, cy } = geom
  const startDrag = (handle: Handle) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return
    event.stopPropagation()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const { full } = plane
    const limits = {
      l: Math.min(frame.l, full.l),
      t: Math.min(frame.t, full.t),
      r: Math.max(frame.r, full.r),
      b: Math.max(frame.b, full.b),
    }
    drag.current = {
      id: event.pointerId,
      handle,
      x: event.clientX,
      y: event.clientY,
      frame,
      limits,
      zoom,
    }
    setDragging(true)
  }
  const updateDrag = (event: React.PointerEvent, finish = false) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const dx = (event.clientX - d.x) / d.zoom,
      dy = (event.clientY - d.y) / d.zoom
    const paint = () =>
      setFrame(dragFrame(d.frame, d.limits, d.handle, dx, dy, MIN_CROP_PX / d.zoom, ratio))
    cancelAnimationFrame(pendingFrame.current)
    if (!finish) pendingFrame.current = requestAnimationFrame(paint)
    else {
      paint()
      drag.current = null
      setDragging(false)
    }
  }
  const endDrag = () => {
    cancelAnimationFrame(pendingFrame.current)
    drag.current = null
    setDragging(false)
  }

  const rotateBy = (delta: number) => setAngle((prev) => normalizeDeg360(prev + delta))
  const pickAspect = (key: AspectKey) => {
    setAspect(key)
    const next = ratioFor(key)
    if (next) setFrame(fitRatio(frame, next))
  }
  const resetAll = () => {
    endDrag()
    setAspect('free')
    setFrame(initial)
    setAngle(initMeta.rotDeg)
    setFlipH(initMeta.flipH)
    setFlipV(initMeta.flipV)
    if (!natural) retry((n) => n + 1)
    setFailed(false)
  }

  const top = cy + frame.t * zoom,
    bottom = cy + frame.b * zoom
  const hudTop = clamp(
    bottom + hudHeight + 16 <= clip.top + clip.height ? bottom + 10 : top - hudHeight - 10,
    clip.top + 6,
    clip.top + clip.height - hudHeight - 6,
  )
  const { a, b, c, d, e, f } = plane
  const screen = (box: Frame) => ({
    left: box.l * zoom,
    top: box.t * zoom,
    width: width(box) * zoom,
    height: height(box) * zoom,
  })
  const full = screen(plane.full)
  const corners = [
    [0, 0],
    [plane.sourceW, 0],
    [plane.sourceW, plane.sourceH],
    [0, plane.sourceH],
  ]
  const clipPath =
    'polygon(' +
    corners
      .map(
        ([x, y]) =>
          (a * x + c * y + e) * zoom -
          full.left +
          'px ' +
          ((b * x + d * y + f) * zoom - full.top) +
          'px',
      )
      .join(',') +
    ')'
  const crop = screen(frame)
  const hudWidth = Math.max(100, clip.width - 16)
  return (
    <>
      <div className="inline-crop-viewport" style={clip}>
        <div
          ref={overlayRef}
          className="inline-crop-stage"
          style={{ left: cx - clip.left, top: cy - clip.top }}
          onContextMenu={(event) => event.preventDefault()}
          onPointerMove={(event) => updateDrag(event)}
          onPointerUp={(event) => updateDrag(event, true)}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
        >
          <img
            key={attempt}
            ref={imgRef}
            crossOrigin="anonymous"
            src={dataUrl}
            alt=""
            draggable={false}
            className="inline-crop-img"
            onLoad={(event) =>
              setNatural({
                w: event.currentTarget.naturalWidth,
                h: event.currentTarget.naturalHeight,
              })
            }
            onError={() => setFailed(true)}
            style={{
              width: plane.sourceW * zoom,
              height: plane.sourceH * zoom,
              transform: 'matrix(' + [a, b, c, d, e * zoom, f * zoom].join(',') + ')',
            }}
          />
          <div className="inline-crop-mask" style={{ ...full, clipPath }}>
            <div style={{ ...crop, left: crop.left - full.left, top: crop.top - full.top }} />
          </div>
          <div
            className={dragging ? 'inline-crop-box is-dragging' : 'inline-crop-box'}
            style={crop}
            onPointerDown={startDrag('move')}
          >
            <div className="inline-crop-grid" aria-hidden="true" />
            {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const).map((side) => (
              <div key={side} className={'ic-handle ic-' + side} onPointerDown={startDrag(side)} />
            ))}
          </div>
        </div>
      </div>
      <div
        ref={hudRef}
        className="inline-crop-hud"
        style={{
          left: clip.left + clip.width / 2,
          top: hudTop,
          maxWidth: hudWidth,
          maxHeight: clip.height - 12,
        }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div
          className="inline-crop-group"
          role="group"
          aria-label={isZh ? '旋转与翻转' : 'Rotate & Flip'}
        >
          <button
            type="button"
            className="inline-crop-btn"
            title={isZh ? '向左旋转 90°' : 'Rotate Left 90°'}
            onClick={() => rotateBy(-90)}
          >
            ↺
          </button>
          <button
            type="button"
            className="inline-crop-btn"
            title={isZh ? '向右旋转 90°' : 'Rotate Right 90°'}
            onClick={() => rotateBy(90)}
          >
            ↻
          </button>
          <RotationDial
            inCrop
            area={{
              cx,
              cy,
              clip,
              radius: Math.max(
                42,
                Math.min(
                  260,
                  Math.min(size.w, size.h) * zoom * 0.43,
                  clip.width / 2 - 20,
                  clip.height / 2 - 20,
                ),
              ),
            }}
            angle={angle}
            onPreview={setAngle}
            onCancel={setAngle}
            onCommit={setAngle}
          />
          <button
            type="button"
            className={flipH ? 'inline-crop-btn active' : 'inline-crop-btn'}
            title={isZh ? '水平翻转' : 'Flip Horizontal'}
            onClick={() => setFlipH((v) => !v)}
          >
            ⇄
          </button>
          <button
            type="button"
            className={flipV ? 'inline-crop-btn active' : 'inline-crop-btn'}
            title={isZh ? '垂直翻转' : 'Flip Vertical'}
            onClick={() => setFlipV((v) => !v)}
          >
            ⇅
          </button>
        </div>
        <span className="inline-crop-sep" />
        <div
          className="inline-crop-group"
          role="group"
          aria-label={isZh ? '纵横比' : 'Aspect Ratio'}
        >
          {ASPECT_RATIOS.map((a) => (
            <button
              key={a.key}
              type="button"
              className={aspect === a.key ? 'inline-crop-btn active' : 'inline-crop-btn'}
              onClick={() => pickAspect(a.key)}
            >
              {isZh ? a.labelZh : a.labelEn}
            </button>
          ))}
        </div>
        <span className="inline-crop-sep" />
        <button
          type="button"
          className="inline-crop-btn"
          onClick={() => setFrame(ratio ? fitRatio(plane.full, ratio) : plane.full)}
        >
          {isZh ? '适合图片' : 'Fit picture'}
        </button>
        {failed && (
          <span role="alert">
            {isZh ? '图片处理失败，原图已保留' : 'Cannot process picture. Original kept.'}
          </span>
        )}
        {plan && (
          <span className="inline-crop-dims">
            {plan.cols}×{plan.rows}
          </span>
        )}
        <button type="button" className="inline-crop-btn" onClick={resetAll}>
          {isZh ? '重置' : 'Reset'}
        </button>
        <button type="button" className="inline-crop-btn" onClick={onCancel}>
          {isZh ? '取消' : 'Cancel'}
        </button>
        <button
          type="button"
          className="inline-crop-btn primary"
          disabled={!plan}
          onClick={commitApply}
        >
          {failed && plan ? (isZh ? '重试' : 'Retry') : isZh ? '应用' : 'Apply'}
        </button>
      </div>
    </>
  )
}
