import { useEffect, useState, type RefObject } from 'react'

/**
 * Indices of thumbnail items near the scroll viewport. Every thumbnail is a live Konva canvas,
 * so a 409-slide deck used to hold 411 canvases (~9 GB); items outside `rootMargin` render a
 * same-size placeholder instead and get their canvas back when scrolled near.
 */
export function useVisibleThumbs(
  rootRef: RefObject<HTMLElement | null>,
  itemSelector: string,
  deps: readonly unknown[],
  initial = 12,
): ReadonlySet<number> {
  const [visible, setVisible] = useState<ReadonlySet<number>>(
    () => new Set(Array.from({ length: initial }, (_, i) => i)),
  )
  useEffect(() => {
    const root = rootRef.current
    if (!root || typeof IntersectionObserver === 'undefined') return
    // The first callback after (re)observing reports every item, so it rebuilds the set from
    // scratch instead of inheriting indices from a previous DOM (collapsed section, other deck)
    let active = true
    let fresh = true
    const io = new IntersectionObserver(
      (entries) => {
        if (!active) return
        const replace = fresh
        fresh = false
        setVisible((prev) => {
          const next = replace ? new Set<number>() : new Set(prev)
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.index)
            if (!Number.isFinite(i)) continue
            if (e.isIntersecting) next.add(i)
            else next.delete(i)
          }
          if (next.size === prev.size && [...next].every(i => prev.has(i))) return prev
          return next
        })
      },
      { root, rootMargin: '75% 0px' },
    )
    for (const el of root.querySelectorAll(itemSelector)) io.observe(el)
    return () => { active = false; io.disconnect() }
  }, deps)
  return visible
}
