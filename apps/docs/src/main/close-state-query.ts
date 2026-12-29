export interface DocsCloseState {
  dirty: boolean
  autoSave: boolean
  /** Open file path (for recovery-copy cleanup on "Don't Save") */
  filePath?: string | null
  /** The renderer never replied to the close check (busy or wedged) */
  unresponsive?: boolean
}

export interface CloseQueryTarget {
  readonly id: number
  isDestroyed(): boolean
  isCrashed(): boolean
  send(channel: string, requestId?: number): void
  once(event: 'render-process-gone', listener: () => void): unknown
  removeListener(event: 'render-process-gone', listener: () => void): unknown
}

const NOTHING_TO_SAVE: DocsCloseState = { dirty: false, autoSave: false }

/**
 * Asks a docs renderer for its pre-close state. No reply within `timeoutMs`
 * fails CLOSED: a busy or wedged renderer may well hold unsaved changes, so
 * the caller prompts instead of closing silently. A renderer that is gone has
 * nothing left to save and is never asked. Concurrent callers share one query.
 * Each query carries a monotonic requestId so a late reply from a timed-out
 * query can never settle a subsequent query.
 */
export function createCloseStateQuery(timeoutMs = 2000): {
  query(contents: CloseQueryTarget): Promise<DocsCloseState>
  answer(id: number, state: DocsCloseState, requestId?: number): void
} {
  let nextRequestId = 1
  const waiters = new Map<number, { requestId: number; settle: (state: DocsCloseState) => void }>()
  const queries = new Map<number, Promise<DocsCloseState>>()
  return {
    query(contents) {
      if (contents.isDestroyed() || contents.isCrashed()) return Promise.resolve(NOTHING_TO_SAVE)
      const pending = queries.get(contents.id)
      if (pending) return pending
      const requestId = nextRequestId++
      const query = new Promise<DocsCloseState>((resolve) => {
        const settle = (state: DocsCloseState): void => {
          clearTimeout(timer)
          if (waiters.get(contents.id)?.requestId === requestId) {
            waiters.delete(contents.id)
          }
          if (!contents.isDestroyed()) contents.removeListener('render-process-gone', onGone)
          resolve(state)
        }
        const onGone = (): void => settle(NOTHING_TO_SAVE)
        const timer = setTimeout(
          () => settle({ dirty: true, autoSave: false, unresponsive: true }),
          timeoutMs,
        )
        waiters.set(contents.id, { requestId, settle })
        contents.once('render-process-gone', onGone)
        contents.send('docs:close-check', requestId)
      }).finally(() => {
        if (queries.get(contents.id) === query) queries.delete(contents.id)
      })
      queries.set(contents.id, query)
      return query
    },
    answer(id, state, requestId) {
      const waiter = waiters.get(id)
      if (!waiter) return
      if (requestId !== undefined && requestId !== waiter.requestId) return
      waiter.settle(state)
    },
  }
}
