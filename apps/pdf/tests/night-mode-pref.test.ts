import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  NIGHT_MODE_KEY,
  readNightModePref,
  resolveNightMode,
  uiThemeIsDark,
  writeNightModePref,
} from '../src/renderer/night-mode-pref'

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

describe('pdf night mode preference', () => {
  beforeEach(() => {
    ensureLocalStorage()
    localStorage.clear()
  })
  afterEach(() => document.documentElement.removeAttribute('data-theme'))

  it('is on by default in the dark theme and never in the light theme', () => {
    expect(resolveNightMode(true)).toBe(true)
    expect(resolveNightMode(false)).toBe(false)
  })

  it('an explicit off sticks in the dark theme', () => {
    writeNightModePref(false)
    expect(localStorage.getItem(NIGHT_MODE_KEY)).toBe('0')
    expect(resolveNightMode(true)).toBe(false)
    writeNightModePref(true)
    expect(readNightModePref()).toBe(true)
    expect(resolveNightMode(false)).toBe(false)
  })

  it('reads the effective theme from data-theme', () => {
    document.documentElement.setAttribute('data-theme', 'dark')
    expect(uiThemeIsDark()).toBe(true)
    document.documentElement.setAttribute('data-theme', 'light')
    expect(uiThemeIsDark()).toBe(false)
  })
})
