// All positions are in page pixels relative to the centre of the visible picture.
// Only the source bitmap passes through this matrix. Pointer deltas stay in page axes.
export type Frame = { l: number; t: number; r: number; b: number }
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'
export const width = (f: Frame) => f.r - f.l
export const height = (f: Frame) => f.b - f.t
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi))

export function picturePlane(
  w: number,
  h: number,
  visible: Frame,
  degrees: number,
  flipH: boolean,
  flipV: boolean,
) {
  const rad = (degrees * Math.PI) / 180
  const cos = Math.round(Math.cos(rad) * 1e12) / 1e12
  const sin = Math.round(Math.sin(rad) * 1e12) / 1e12
  const a = flipH ? -cos : cos
  const b = flipH ? -sin : sin
  const c = flipV ? sin : -sin
  const d = flipV ? -cos : cos
  const sourceW = w / width(visible)
  const sourceH = h / height(visible)
  const x = -visible.l * sourceW - w / 2
  const y = -visible.t * sourceH - h / 2
  const e = a * x + c * y
  const f = b * x + d * y
  const bounds = (w: number, h: number, cx: number, cy: number): Frame => {
    const dx = (Math.abs(a) * w + Math.abs(c) * h) / 2
    const dy = (Math.abs(b) * w + Math.abs(d) * h) / 2
    return { l: cx - dx, t: cy - dy, r: cx + dx, b: cy + dy }
  }
  return {
    a,
    b,
    c,
    d,
    e,
    f,
    sourceW,
    sourceH,
    shown: bounds(w, h, 0, 0),
    full: bounds(
      sourceW,
      sourceH,
      e + (a * sourceW + c * sourceH) / 2,
      f + (b * sourceW + d * sourceH) / 2,
    ),
  }
}

export function fitRatio(box: Frame, ratio: number): Frame {
  const w = Math.min(width(box), height(box) * ratio)
  const h = w / ratio
  const l = (box.l + box.r - w) / 2
  const t = (box.t + box.b - h) / 2
  return { l, t, r: l + w, b: t + h }
}

export function dragFrame(
  start: Frame,
  limits: Frame,
  handle: Handle,
  dx: number,
  dy: number,
  min: number,
  ratio: number | null,
): Frame {
  let { l, t, r, b } = start
  if (handle === 'move') {
    dx = clamp(dx, limits.l - l, limits.r - r)
    dy = clamp(dy, limits.t - t, limits.b - b)
    return { l: l + dx, t: t + dy, r: r + dx, b: b + dy }
  }
  const west = handle.includes('w'),
    east = handle.includes('e')
  const north = handle.includes('n'),
    south = handle.includes('s')
  if (!ratio) {
    if (west) l = clamp(l + dx, limits.l, r - Math.min(min, width(start)))
    if (east) r = clamp(r + dx, l + Math.min(min, width(start)), limits.r)
    if (north) t = clamp(t + dy, limits.t, b - Math.min(min, height(start)))
    if (south) b = clamp(b + dy, t + Math.min(min, height(start)), limits.b)
    return { l, t, r, b }
  }
  // Corners hold the opposite corner. A side handle expands symmetrically on the other axis.
  const cx = (l + r) / 2,
    cy = (t + b) / 2
  const maxW = west
    ? r - limits.l
    : east
      ? limits.r - l
      : 2 * Math.min(cx - limits.l, limits.r - cx)
  const maxH = north
    ? b - limits.t
    : south
      ? limits.b - t
      : 2 * Math.min(cy - limits.t, limits.b - cy)
  const dw = west ? -dx : dx,
    dh = north ? -dy : dy
  const delta = !(west || east)
    ? dh * ratio
    : !(north || south)
      ? dw
      : (dw + dh / ratio) / (1 + 1 / ratio ** 2)
  const cap = Math.min(maxW, maxH * ratio)
  const w = clamp(width(start) + delta, Math.min(cap, Math.max(min, min * ratio)), cap)
  const h = w / ratio
  l = west ? r - w : east ? l : cx - w / 2
  t = north ? b - h : south ? t : cy - h / 2
  return { l, t, r: l + w, b: t + h }
}

export function outputPlan(
  plane: ReturnType<typeof picturePlane>,
  frame: Frame,
  pixelsW: number,
  pixelsH: number,
) {
  const { a, b, c, d, e, f, sourceW, sourceH } = plane
  const density = Math.max(pixelsW / sourceW, pixelsH / sourceH)
  const w = width(frame),
    h = height(frame)
  // Bound canvas allocations even for documents with extreme stretch or source cropping.
  const scale = Math.min(density, 16384 / w, 16384 / h, Math.sqrt(32e6 / (w * h)))
  const cols = Math.max(1, Math.round(w * scale)),
    rows = Math.max(1, Math.round(h * scale))
  const sx = cols / w,
    sy = rows / h
  const matrix: [number, number, number, number, number, number] = [
    a * sx,
    b * sy,
    c * sx,
    d * sy,
    (e - frame.l) * sx,
    (f - frame.t) * sy,
  ]
  return { cols, rows, matrix }
}
