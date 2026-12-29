import { beforeEach, describe, expect, it } from 'vitest'
import {
  STROKE_WIDTHS,
  loadDrawColor,
  loadDrawWidth,
  saveDrawColor,
  saveDrawWidth,
  type DrawRgb,
} from '../src/renderer/draw-prefs'
import { STROKE_WIDTH } from '../src/renderer/view-config'

const RED: DrawRgb = [0.86, 0.22, 0.18]

function ensureLocalStorage(): void {
  if (typeof globalThis.localStorage?.clear === 'function') return
  const store = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return store.size
      },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => [...store.keys()][i] ?? null,
      removeItem: (k: string) => {
        store.delete(k)
      },
      setItem: (k: string, v: string) => {
        store.set(k, String(v))
      },
    },
  })
}

describe('pen color and thickness kept across sessions', () => {
  beforeEach(() => {
    ensureLocalStorage()
    localStorage.clear()
  })

  it('falls back to the defaults when nothing is stored', () => {
    expect(loadDrawColor(RED)).toEqual(RED)
    expect(loadDrawWidth()).toBe(STROKE_WIDTH)
    expect(STROKE_WIDTHS).toContain(STROKE_WIDTH)
  })

  it('returns what was saved', () => {
    saveDrawColor([0.1, 0.5, 1])
    saveDrawWidth(5)
    expect(loadDrawColor(RED)).toEqual([0.1, 0.5, 1])
    expect(loadDrawWidth()).toBe(5)
  })

  it('ignores a malformed or out-of-range entry', () => {
    localStorage.setItem('lerche-pdf-draw-color', '[2,0,0]')
    localStorage.setItem('lerche-pdf-draw-width', '400')
    expect(loadDrawColor(RED)).toEqual(RED)
    expect(loadDrawWidth()).toBe(STROKE_WIDTH)
    localStorage.setItem('lerche-pdf-draw-color', '{oops')
    expect(loadDrawColor(RED)).toEqual(RED)
  })
})
