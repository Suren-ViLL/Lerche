import { useEffect, type RefObject } from 'react'

/**
 * Custom drag-selection controller for PDF.js `.textLayer` / `.pdf-ocr-layer`.
 *
 * Why we take full ownership of single-click drag selection (`mousedown` with
 * `e.detail === 1` + `e.preventDefault()`):
 * 1. Chromium's native drag selection over PDF.js absolutely-positioned `<span>`s
 *    breaks whenever the pointer enters whitespace (between lines, margins,
 *    two-column gutters, or `.endOfContent`): Chromium snaps the selection focus
 *    to offset 0 or the end of the page, selecting the entire document.
 * 2. By preventing Chromium's native drag on `mousedown` (while leaving double-
 *    and triple-click `e.detail >= 2` native) and driving `Selection.collapse` /
 *    `Selection.extend` directly with column-aware span hit testing, selection
 *    never overflows or jumps across columns/pages.
 * 3. Smooth rAF edge auto-scroll lets cross-page drags flow cleanly past the
 *    viewport top/bottom edges.
 */

const EDGE_ZONE_Y = 48
const EDGE_ZONE_X = 40
const MAX_SCROLL_STEP = 22
const CLICK_SNAP_TOLERANCE = 16
/** Maximum horizontal distance to snap onto a span without jumping across a column gutter */
const COLUMN_SNAP_X = 28

const IGNORE_TARGET =
  'input, textarea, select, button, a, [contenteditable="true"], .pdf-draw-shape, .pdf-draw-handle, .pdf-note-pin, .pdf-note-margin, .pdf-del-popup, .pdf-sel-popup, .pdf-imgedit-layer, .pdf-stamp-preview, .pdf-textedit-input, .pdf-page-menu, .thumb-menu'

interface CharHit {
  node: Text
  offset: number
  spanRect: DOMRect
}

function getTextNode(span: Element): Text | null {
  const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT)
  return (walker.nextNode() as Text | null) ?? null
}

/** Binary-search the closest character offset inside `text` for client X coordinate. */
function charOffsetAtX(text: Text, clientX: number): number {
  const len = text.length
  if (len === 0) return 0
  const range = document.createRange()
  range.selectNodeContents(text)
  const fullRect = range.getBoundingClientRect()
  if (fullRect.width <= 0) return 0
  if (clientX <= fullRect.left) return 0
  if (clientX >= fullRect.right) return len

  let lo = 0
  let hi = len
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    range.setStart(text, mid)
    range.setEnd(text, Math.min(mid + 1, len))
    const r = range.getBoundingClientRect()
    const center = r.left + r.width / 2
    if (clientX < center) hi = mid
    else lo = mid + 1
  }
  return lo
}

/** Find the page element under or vertically nearest to `(clientX, clientY)`. */
function nearestPage(scrollEl: HTMLElement, clientX: number, clientY: number): HTMLElement | null {
  const pages = scrollEl.querySelectorAll<HTMLElement>('.pdf-page')
  let best: HTMLElement | null = null
  let bestDist = Infinity
  for (const page of pages) {
    const r = page.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0
    const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0
    const dist = dy * 4 + dx
    if (dist < bestDist) {
      bestDist = dist
      best = page
      if (dist === 0) break
    }
  }
  return best
}

function findTextLayerInPage(page: HTMLElement): Element | null {
  return page.querySelector('.textLayer') ?? page.querySelector('.pdf-ocr-layer')
}

/** Direct hit test when pointer is right over a text span. */
function directSpanHit(layer: Element, clientX: number, clientY: number): CharHit | null {
  const el = document.elementFromPoint(clientX, clientY)
  if (!el || !layer.contains(el)) return null
  const span = el.closest('span:not(.markedContent):not([role="img"])')
  if (!span || !layer.contains(span)) return null
  const text = getTextNode(span)
  if (!text || text.length === 0) return null
  const spanRect = span.getBoundingClientRect()
  if (spanRect.width <= 0 || spanRect.height <= 0) return null
  return {
    node: text,
    offset: charOffsetAtX(text, clientX),
    spanRect,
  }
}

/**
 * Column-aware nearest-character search inside `layer`:
 * - Prefers spans whose horizontal interval covers `clientX` (or lies within `COLUMN_SNAP_X`),
 *   so dragging in a two-column PDF never jumps across the middle gutter into the other column.
 * - Within the same horizontal column, picks the vertically closest line.
 * - If `maxDist` is finite (used on initial click), ignores blank margins beyond `maxDist`.
 */
function nearestCharInLayer(
  layer: Element,
  clientX: number,
  clientY: number,
  maxDist = Infinity,
  preferX?: number,
): CharHit | null {
  const direct = directSpanHit(layer, clientX, clientY)
  if (direct) return direct

  const spans = layer.querySelectorAll('span')
  if (spans.length === 0) return null

  let bestSpan: Element | null = null
  let bestText: Text | null = null
  let bestRect: DOMRect | null = null
  let bestScore = Infinity
  let bestRawDist = Infinity

  for (const span of spans) {
    if (span.classList.contains('markedContent') || span.getAttribute('role') === 'img') continue
    const text = getTextNode(span)
    if (!text || text.length === 0) continue
    const r = span.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) continue

    const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0
    const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0
    const rawDist = Math.hypot(dx, dy)

    // In multi-column layouts, heavily penalize jumping across a column gutter (> COLUMN_SNAP_X)
    // unless the pointer is actually aligned with that column.
    let colPenalty = 0
    if (dx > COLUMN_SNAP_X) {
      colPenalty = 500 + dx * 6
      if (preferX !== undefined) {
        const prefDx = preferX < r.left ? r.left - preferX : preferX > r.right ? preferX - r.right : 0
        if (prefDx <= COLUMN_SNAP_X) colPenalty -= 400
      }
    }

    const score = colPenalty + dy * 6 + dx
    if (score < bestScore) {
      bestScore = score
      bestRawDist = rawDist
      bestSpan = span
      bestText = text
      bestRect = r
    }
  }

  if (!bestSpan || !bestText || !bestRect || bestRawDist > maxDist) return null
  // When pointer is well below a line within the same column, snap to end; well above -> start.
  let offset: number
  if (clientY > bestRect.bottom + 4 && clientX >= bestRect.left - COLUMN_SNAP_X) {
    offset = bestText.length
  } else if (clientY < bestRect.top - 4 && clientX <= bestRect.right + COLUMN_SNAP_X) {
    offset = 0
  } else {
    offset = charOffsetAtX(bestText, clientX)
  }
  return { node: bestText, offset, spanRect: bestRect }
}

export function attachPdfTextSelection(scrollEl: HTMLElement): () => void {
  let dragging = false
  let lastX = 0
  let lastY = 0
  let lastSpanCenterX: number | undefined
  let scrollRaf = 0

  const extendToPoint = (clientX: number, clientY: number) => {
    const sel = window.getSelection()
    if (!sel || !sel.anchorNode || !scrollEl.contains(sel.anchorNode)) return
    const page = nearestPage(scrollEl, clientX, clientY)
    if (!page) return
    const layer = findTextLayerInPage(page)
    if (!layer) return
    // Cap search radius so straying far into empty margins does not jump across columns
    const hit = nearestCharInLayer(layer, clientX, clientY, 160, lastSpanCenterX)
    if (!hit) return
    lastSpanCenterX = hit.spanRect.left + hit.spanRect.width / 2
    try {
      sel.extend(hit.node, hit.offset)
    } catch {
      /* anchor node may have unmounted during rapid scroll */
    }
  }

  const stopAutoScroll = () => {
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf)
      scrollRaf = 0
    }
  }

  const stepAutoScroll = () => {
    scrollRaf = 0
    if (!dragging) return
    const rect = scrollEl.getBoundingClientRect()
    let dy = 0
    let dx = 0

    if (lastY < rect.top + EDGE_ZONE_Y) {
      const ratio = Math.min(1.8, (rect.top + EDGE_ZONE_Y - lastY) / EDGE_ZONE_Y)
      dy = -Math.ceil(ratio * ratio * (MAX_SCROLL_STEP / 1.5))
    } else if (lastY > rect.bottom - EDGE_ZONE_Y) {
      const ratio = Math.min(1.8, (lastY - (rect.bottom - EDGE_ZONE_Y)) / EDGE_ZONE_Y)
      dy = Math.ceil(ratio * ratio * (MAX_SCROLL_STEP / 1.5))
    }

    if (lastX < rect.left + EDGE_ZONE_X) {
      const ratio = Math.min(1.5, (rect.left + EDGE_ZONE_X - lastX) / EDGE_ZONE_X)
      dx = -Math.ceil(ratio * ratio * (MAX_SCROLL_STEP / 2))
    } else if (lastX > rect.right - EDGE_ZONE_X) {
      const ratio = Math.min(1.5, (lastX - (rect.right - EDGE_ZONE_X)) / EDGE_ZONE_X)
      dx = Math.ceil(ratio * ratio * (MAX_SCROLL_STEP / 2))
    }

    if (dy !== 0 || dx !== 0) {
      const prevTop = scrollEl.scrollTop
      const prevLeft = scrollEl.scrollLeft
      scrollEl.scrollTop += dy
      scrollEl.scrollLeft += dx
      if (scrollEl.scrollTop !== prevTop || scrollEl.scrollLeft !== prevLeft) {
        extendToPoint(
          Math.max(rect.left + 8, Math.min(rect.right - 8, lastX)),
          Math.max(rect.top + 8, Math.min(rect.bottom - 8, lastY)),
        )
      }
      scrollRaf = requestAnimationFrame(stepAutoScroll)
    }
  }

  const maybeStartAutoScroll = () => {
    if (scrollRaf || !dragging) return
    const rect = scrollEl.getBoundingClientRect()
    const nearEdge =
      lastY < rect.top + EDGE_ZONE_Y ||
      lastY > rect.bottom - EDGE_ZONE_Y ||
      lastX < rect.left + EDGE_ZONE_X ||
      lastX > rect.right - EDGE_ZONE_X
    if (nearEdge) scrollRaf = requestAnimationFrame(stepAutoScroll)
  }

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return
    // Keep native double-click (word) and triple-click (line) selection
    if (e.detail >= 2) return
    const target = e.target as Element | null
    if (!target || target.closest(IGNORE_TARGET)) return
    const box = scrollEl.getBoundingClientRect()
    if (e.clientX - box.left >= scrollEl.clientWidth || e.clientY - box.top >= scrollEl.clientHeight) {
      return
    }
    const layer = target.closest('.textLayer, .pdf-ocr-layer')
    if (!layer) return

    const hit = nearestCharInLayer(layer, e.clientX, e.clientY, CLICK_SNAP_TOLERANCE)
    const sel = window.getSelection()
    if (!sel) return

    if (!hit) {
      // Clicked in wide blank margin: clear any previous selection cleanly without starting a jump drag
      sel.removeAllRanges()
      return
    }

    // Take full ownership of the single-click drag so Chromium's broken native
    // textLayer drag never snaps to offset 0 / end-of-page.
    e.preventDefault()
    if (e.shiftKey && sel.anchorNode && scrollEl.contains(sel.anchorNode)) {
      sel.extend(hit.node, hit.offset)
    } else {
      sel.collapse(hit.node, hit.offset)
    }
    lastX = e.clientX
    lastY = e.clientY
    lastSpanCenterX = hit.spanRect.left + hit.spanRect.width / 2
    dragging = true
  }

  const onMouseMove = (e: MouseEvent) => {
    if (!dragging) return
    if (!(e.buttons & 1)) {
      finishDrag()
      return
    }
    e.preventDefault()
    lastX = e.clientX
    lastY = e.clientY
    maybeStartAutoScroll()
    extendToPoint(e.clientX, e.clientY)
  }

  const finishDrag = () => {
    if (!dragging) return
    dragging = false
    lastSpanCenterX = undefined
    stopAutoScroll()
  }

  scrollEl.addEventListener('mousedown', onMouseDown)
  window.addEventListener('mousemove', onMouseMove, true)
  window.addEventListener('mouseup', finishDrag, true)
  window.addEventListener('blur', finishDrag)

  return () => {
    finishDrag()
    scrollEl.removeEventListener('mousedown', onMouseDown)
    window.removeEventListener('mousemove', onMouseMove, true)
    window.removeEventListener('mouseup', finishDrag, true)
    window.removeEventListener('blur', finishDrag)
  }
}

export function usePdfTextSelection(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const el = ref.current
    if (!active || !el) return
    return attachPdfTextSelection(el)
  }, [ref, active])
}
