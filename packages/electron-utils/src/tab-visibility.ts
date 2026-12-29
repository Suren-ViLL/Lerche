export const TAB_VISIBILITY_CHANNEL = 'lerche:tab-visibility'
export const TAB_VISIBILITY_EVENT = 'lerche:tab-visibility'

export interface VisibilityIpcLike {
  on(channel: string, listener: (_event: unknown, visible: unknown) => void): unknown
  removeListener?(channel: string, listener: (_event: unknown, visible: unknown) => void): unknown
}

/**
 * Preload helper: bridges main-process tab visibility notifications onto the
 * renderer `window` so modules can release rebuildable hidden-layer caches
 * without coupling to shell internals.
 */
export function installTabVisibilityBridge(ipcRenderer: VisibilityIpcLike): () => void {
  const listener = (_event: unknown, visible: unknown): void => {
    if (typeof window === 'undefined') return
    window.dispatchEvent(
      new CustomEvent(TAB_VISIBILITY_EVENT, { detail: { visible: visible === true } }),
    )
  }
  ipcRenderer.on(TAB_VISIBILITY_CHANNEL, listener)
  return () => {
    ipcRenderer.removeListener?.(TAB_VISIBILITY_CHANNEL, listener)
  }
}

/**
 * Renderer helper: runs `onHidden()` after the view stays hidden for `delayMs`.
 * Rapid tab switches cancel the pending timer so caches never thrash.
 */
export function onTabHidden(onHidden: () => void, delayMs = 15_000): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  let timer: ReturnType<typeof setTimeout> | null = null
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
      try {
        onHidden()
      } catch {
        // Best-effort cache trim must never break renderer execution.
      }
    }, delayMs)
  }
  const onCustom = (event: Event): void => {
    const visible = (event as CustomEvent<{ visible?: boolean }>).detail?.visible
    if (visible === false) schedule()
    else if (visible === true) cancel()
  }
  const onDocVis = (): void => {
    if (document.visibilityState === 'hidden') schedule()
    else cancel()
  }
  window.addEventListener(TAB_VISIBILITY_EVENT, onCustom)
  document.addEventListener('visibilitychange', onDocVis)
  return () => {
    cancel()
    window.removeEventListener(TAB_VISIBILITY_EVENT, onCustom)
    document.removeEventListener('visibilitychange', onDocVis)
  }
}
