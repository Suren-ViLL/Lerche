export const TAB_VISIBILITY_CHANNEL = 'lerche:tab-visibility'
export const TAB_VISIBILITY_EVENT = 'lerche:tab-visibility'
export const TAB_MEMORY_PRESSURE_CHANNEL = 'lerche:tab-memory-pressure'
export const TAB_MEMORY_PRESSURE_EVENT = 'lerche:tab-memory-pressure'

export type MemoryPressureLevel = 'normal' | 'moderate' | 'critical'

export interface VisibilityIpcLike {
  on(channel: string, listener: (_event: unknown, payload: unknown) => void): unknown
  removeListener?(channel: string, listener: (_event: unknown, payload: unknown) => void): unknown
}

function isMemoryPressureLevel(value: unknown): value is MemoryPressureLevel {
  return value === 'normal' || value === 'moderate' || value === 'critical'
}

/**
 * Best-effort V8 heap compaction for hidden renderers when the shell enables
 * `--js-flags=--expose-gc`. Safe no-op everywhere else.
 */
export function requestHiddenGc(): void {
  if (typeof window === 'undefined') return
  try {
    const gcFn = (window as unknown as { gc?: () => void }).gc
    if (typeof gcFn === 'function') gcFn()
  } catch {
    // Best-effort only.
  }
}

/**
 * Preload helper: bridges main-process tab visibility and dynamic memory
 * pressure notifications onto the renderer `window` so modules can release
 * rebuildable hidden-layer caches without coupling to shell internals.
 */
export function installTabVisibilityBridge(ipcRenderer: VisibilityIpcLike): () => void {
  const onVis = (_event: unknown, visible: unknown): void => {
    if (typeof window === 'undefined') return
    window.dispatchEvent(
      new CustomEvent(TAB_VISIBILITY_EVENT, { detail: { visible: visible === true } }),
    )
  }
  const onPressure = (_event: unknown, level: unknown, compactHeap = true): void => {
    if (typeof window === 'undefined' || !isMemoryPressureLevel(level)) return
    window.dispatchEvent(
      new CustomEvent(TAB_MEMORY_PRESSURE_EVENT, { detail: { level, compactHeap } }),
    )
  }
  ipcRenderer.on(TAB_VISIBILITY_CHANNEL, onVis)
  ipcRenderer.on(TAB_MEMORY_PRESSURE_CHANNEL, onPressure)
  return () => {
    ipcRenderer.removeListener?.(TAB_VISIBILITY_CHANNEL, onVis)
    ipcRenderer.removeListener?.(TAB_MEMORY_PRESSURE_CHANNEL, onPressure)
  }
}

/**
 * Renderer helper: subscribes to dynamic memory pressure signals sent by the
 * shell's Green/Yellow/Red regulator (`moderate` = L2 trim, `critical` = L3
 * emergency trim).
 */
export function onMemoryPressure(
  handler: (level: MemoryPressureLevel, compactHeap: boolean) => void,
): () => void {
  if (typeof window === 'undefined') return () => {}
  const listener = (event: Event): void => {
    const level = (event as CustomEvent<{ level?: unknown }>).detail?.level
    if (!isMemoryPressureLevel(level)) return
    try {
      handler(level, (event as CustomEvent<{ compactHeap?: boolean }>).detail?.compactHeap !== false)
    } catch {
      // Best-effort cache trim must never break renderer execution.
    }
  }
  window.addEventListener(TAB_MEMORY_PRESSURE_EVENT, listener)
  return () => {
    window.removeEventListener(TAB_MEMORY_PRESSURE_EVENT, listener)
  }
}

/**
 * Renderer helper: runs `onHidden()` after the view stays hidden for `delayMs`,
 * or immediately when the shell signals `moderate`/`critical` memory pressure
 * while the tab is hidden. Rapid tab switches cancel pending timers so caches
 * never thrash.
 */
export function onTabHidden(onHidden: () => void, delayMs = 15_000): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  let timer: ReturnType<typeof setTimeout> | null = null
  let isHidden = document.visibilityState === 'hidden'
  let trimmedWhileHidden = false

  const runTrim = (compactHeap: boolean): void => {
    try {
      onHidden()
    } catch {
      // Best-effort cache trim must never break renderer execution.
    }
    if (compactHeap) requestHiddenGc()
    trimmedWhileHidden = true
  }

  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  const schedule = (): void => {
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      if (!isHidden) return
      runTrim(false)
    }, delayMs)
  }
  const onCustom = (event: Event): void => {
    const visible = (event as CustomEvent<{ visible?: boolean }>).detail?.visible
    if (visible === false) {
      isHidden = true
      trimmedWhileHidden = false
      schedule()
    } else if (visible === true) {
      isHidden = false
      trimmedWhileHidden = false
      cancel()
    }
  }
  const onDocVis = (): void => {
    if (document.visibilityState === 'hidden') {
      isHidden = true
      schedule()
    } else {
      isHidden = false
      trimmedWhileHidden = false
      cancel()
    }
  }
  const offPressure = onMemoryPressure((level, compactHeap) => {
    if (!isHidden || level === 'normal') return
    cancel()
    if (!trimmedWhileHidden || level === 'critical') {
      runTrim(compactHeap)
    } else if (compactHeap) {
      requestHiddenGc()
    }
  })

  window.addEventListener(TAB_VISIBILITY_EVENT, onCustom)
  document.addEventListener('visibilitychange', onDocVis)
  return () => {
    cancel()
    offPressure()
    window.removeEventListener(TAB_VISIBILITY_EVENT, onCustom)
    document.removeEventListener('visibilitychange', onDocVis)
  }
}
