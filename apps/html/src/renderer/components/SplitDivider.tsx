import { useLayoutEffect, useRef } from 'react'

import { splitLimits } from './split-limits'

const key = 'htmlapp.splitLeftPct'
const clamp = (p: number) => Math.max(26, Math.min(72, p))

export function SplitDivider({ label }: { label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const point = useRef<number | null>(null)
  const ratio = useRef(42)
  const shown = useRef(42)
  const limits = useRef(splitLimits(0))
  const dragOffset = useRef(0)
  const nextFrame = useRef(0)
  const apply = (value: number, persist = false) => {
    const el = ref.current
    if (!el) return
    const { min, max } = limits.current
    shown.current = Math.max(min, Math.min(max, value))
    ratio.current = persist ? shown.current : clamp(value)
    el.parentElement!.style.setProperty('--source-share', shown.current + '%')
    el.setAttribute('aria-valuenow', String(Math.round(shown.current)))
    if (persist) localStorage.setItem(key, String(shown.current))
  }
  useLayoutEffect(() => {
    const old = Number(localStorage.getItem(key))
    apply(old >= 26 && old <= 72 ? old : 42)
    const host = ref.current!.parentElement!
    const measure = () => {
      limits.current = splitLimits(host.clientWidth)
      ref.current?.setAttribute('aria-valuemin', String(limits.current.min))
      ref.current?.setAttribute('aria-valuemax', String(limits.current.max))
      apply(ratio.current)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    measure()
    const stop = () => {
      if (point.current === null) return
      cancelAnimationFrame(nextFrame.current)
      nextFrame.current = 0
      point.current = null
      host.classList.remove('splitting')
      apply(ratio.current, true)
    }
    window.addEventListener('blur', stop)
    return () => {
      observer.disconnect()
      stop()
      window.removeEventListener('blur', stop)
    }
  }, [])
  return (
    <div
      className="split-divider"
      ref={ref}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={26}
      aria-valuemax={72}
      tabIndex={0}
      title={label + ' · ↔ / Home'}
      onDoubleClick={() => apply(42, true)}
      onKeyDown={(e) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home'].includes(e.key)) return
        e.preventDefault()
        apply(e.key === 'Home' ? 42 : shown.current + (e.key === 'ArrowRight' ? 2 : -2), true)
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || point.current !== null) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const box = e.currentTarget.getBoundingClientRect()
        dragOffset.current = e.clientX - box.left
        point.current = e.pointerId
        e.currentTarget.parentElement!.classList.add('splitting')
      }}
      onPointerMove={(e) => {
        if (e.pointerId !== point.current) return
        const rect = e.currentTarget.parentElement!.getBoundingClientRect()
        if (!rect.width) return
        ratio.current = clamp((100 * (e.clientX - rect.left - dragOffset.current)) / rect.width)
        if (!nextFrame.current) nextFrame.current = requestAnimationFrame(() => {
          nextFrame.current = 0
          apply(ratio.current)
        })
      }}
      onLostPointerCapture={(e) => {
        if (point.current !== e.pointerId) return
        cancelAnimationFrame(nextFrame.current)
        nextFrame.current = 0
        point.current = null
        e.currentTarget.parentElement!.classList.remove('splitting')
        apply(ratio.current, true)
      }}
    />
  )
}
