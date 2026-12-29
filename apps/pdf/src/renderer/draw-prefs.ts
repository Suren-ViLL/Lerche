import { STROKE_WIDTH } from './view-config'

export type DrawRgb = [number, number, number]

/** Pen / shape stroke widths offered on the Annotate tab (PDF pt) */
export const STROKE_WIDTHS = [1, 2, 3, 5, 8] as const

/** Edge-style freehand fluorescent highlighter widths (PDF pt) */
export const HIGHLIGHT_WIDTHS = [8, 14, 20, 28] as const

/** Edge-style fluorescent highlighter presets */
export const EDGE_HIGHLIGHT_COLORS: readonly { readonly name: string; readonly hex: string; readonly rgb: DrawRgb }[] = [
  { name: '荧光黄', hex: '#fff176', rgb: [1, 0.945, 0.463] },
  { name: '荧光绿', hex: '#81c784', rgb: [0.506, 0.78, 0.518] },
  { name: '荧光蓝', hex: '#64b5f6', rgb: [0.392, 0.71, 0.965] },
  { name: '荧光粉', hex: '#f48fb1', rgb: [0.957, 0.561, 0.694] },
  { name: '荧光橙', hex: '#ffb74d', rgb: [1, 0.718, 0.302] },
]

/** Edge-style pen presets */
export const EDGE_PEN_COLORS: readonly { readonly name: string; readonly hex: string; readonly rgb: DrawRgb }[] = [
  { name: '黑', hex: '#262626', rgb: [0.15, 0.15, 0.15] },
  { name: '红', hex: '#db382e', rgb: [0.86, 0.22, 0.18] },
  { name: '蓝', hex: '#2b66ff', rgb: [0.17, 0.4, 1] },
  { name: '绿', hex: '#21a659', rgb: [0.13, 0.65, 0.35] },
  { name: '紫', hex: '#8e44ad', rgb: [0.557, 0.267, 0.678] },
]

const COLOR_KEY = 'lerche-pdf-draw-color'
const WIDTH_KEY = 'lerche-pdf-draw-width'
const HL_WIDTH_KEY = 'lerche-pdf-highlight-width'
const HL_TEXT_ONLY_KEY = 'lerche-pdf-highlight-text-only'

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // storage unavailable: the choice lasts for this session only
  }
}

export function loadDrawColor(fallback: DrawRgb): DrawRgb {
  try {
    const parsed: unknown = JSON.parse(read(COLOR_KEY) ?? 'null')
    if (
      Array.isArray(parsed) &&
      parsed.length === 3 &&
      parsed.every((v) => typeof v === 'number' && v >= 0 && v <= 1)
    )
      return parsed as DrawRgb
  } catch {
    // malformed entry: fall through
  }
  return fallback
}

export const saveDrawColor = (color: DrawRgb): void => write(COLOR_KEY, JSON.stringify(color))

export function loadDrawWidth(): number {
  const saved = Number(read(WIDTH_KEY))
  return (STROKE_WIDTHS as readonly number[]).includes(saved) ? saved : STROKE_WIDTH
}

export const saveDrawWidth = (width: number): void => write(WIDTH_KEY, String(width))

export function loadHighlightWidth(): number {
  const saved = Number(read(HL_WIDTH_KEY))
  return (HIGHLIGHT_WIDTHS as readonly number[]).includes(saved) ? saved : 14
}

export const saveHighlightWidth = (width: number): void => write(HL_WIDTH_KEY, String(width))

export function loadHighlightTextOnly(): boolean {
  const raw = read(HL_TEXT_ONLY_KEY)
  return raw === null ? true : raw !== 'false'
}

export const saveHighlightTextOnly = (textOnly: boolean): void =>
  write(HL_TEXT_ONLY_KEY, textOnly ? 'true' : 'false')
