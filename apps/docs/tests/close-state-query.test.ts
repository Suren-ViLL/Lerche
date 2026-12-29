import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCloseStateQuery, type CloseQueryTarget } from '../src/main/close-state-query'

function target(state: { destroyed?: boolean; crashed?: boolean } = {}) {
  const gone = new Set<() => void>()
  const sent: Array<{ channel: string; requestId?: number }> = []
  const contents: CloseQueryTarget = {
    id: 7,
    isDestroyed: () => state.destroyed === true,
    isCrashed: () => state.crashed === true,
    send: (channel, requestId) => void sent.push({ channel, requestId }),
    once: (_event, listener) => gone.add(listener),
    removeListener: (_event, listener) => gone.delete(listener),
  }
  return { contents, sent, gone, crash: () => [...gone].forEach((listener) => listener()) }
}

describe('docs close-state query', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('resolves with the renderer reply and drops its crash listener', async () => {
    const { contents, sent, gone } = target()
    const closeState = createCloseStateQuery()
    const pending = closeState.query(contents)
    closeState.answer(7, { dirty: true, autoSave: true, filePath: '/a.docx' }, sent[0]?.requestId)
    await expect(pending).resolves.toEqual({ dirty: true, autoSave: true, filePath: '/a.docx' })
    expect(sent).toEqual([{ channel: 'docs:close-check', requestId: 1 }])
    expect(gone.size).toBe(0)
  })

  it('ignores stale replies from a timed-out query when a newer query is in flight', async () => {
    const { contents, sent } = target()
    const closeState = createCloseStateQuery(50)
    const first = closeState.query(contents)
    const firstReqId = sent[0]?.requestId
    vi.advanceTimersByTime(50)
    await expect(first).resolves.toEqual({ dirty: true, autoSave: false, unresponsive: true })

    const second = closeState.query(contents)
    const secondReqId = sent[1]?.requestId
    expect(secondReqId).toBeGreaterThan(firstReqId!)

    // Late "clean" reply from the timed-out first query must be ignored.
    closeState.answer(7, { dirty: false, autoSave: false }, firstReqId)
    // Reply for the second query settles it accurately.
    closeState.answer(7, { dirty: true, autoSave: false, filePath: '/a.docx' }, secondReqId)
    await expect(second).resolves.toEqual({ dirty: true, autoSave: false, filePath: '/a.docx' })
  })

  it('fails closed when the renderer never replies', async () => {
    const { contents } = target()
    const pending = createCloseStateQuery().query(contents)
    vi.advanceTimersByTime(2000)
    await expect(pending).resolves.toEqual({ dirty: true, autoSave: false, unresponsive: true })
  })

  it('does not ask a crashed or destroyed renderer', async () => {
    for (const state of [{ crashed: true }, { destroyed: true }]) {
      const { contents, sent } = target(state)
      await expect(createCloseStateQuery().query(contents)).resolves.toEqual({
        dirty: false,
        autoSave: false,
      })
      expect(sent).toEqual([])
    }
  })

  it('settles clean at once when the renderer dies mid-query', async () => {
    const { contents, crash } = target()
    const closeState = createCloseStateQuery()
    const pending = closeState.query(contents)
    crash()
    await expect(pending).resolves.toEqual({ dirty: false, autoSave: false })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('shares one query between concurrent callers and starts fresh afterwards', async () => {
    const { contents, sent } = target()
    const closeState = createCloseStateQuery()
    const first = closeState.query(contents)
    expect(closeState.query(contents)).toBe(first)
    closeState.answer(7, { dirty: false, autoSave: false })
    await first
    void closeState.query(contents)
    expect(sent).toHaveLength(2)
  })
})
