import { templateRange, type ControlHint } from './template-range'
import type { ParseMap } from './parse-map'
import { embeddedData } from '../../shared/embedded-data'

const blocks = new WeakMap<ParseMap, ReturnType<typeof embeddedData>>()

// Never interpret a message from the sandbox as an edit. Ambiguous text
// belongs to the closest known container, not the first hit on the page.
export function locateSource(
  src: string,
  map: ParseMap,
  sid: number | null,
  ancestor: number | null,
  text: string,
  hint?: ControlHint,
) {
  const entry = sid === null ? null : map.bySid.get(sid)
  // A script may populate a previously empty static container using textContent.
  if (entry && (!entry.endTag || entry.inner[1] !== entry.inner[0])) return entry.range
  const template = !entry && templateRange(src, map, hint)
  if (template) return template
  const sample = typeof text === 'string' ? text.slice(0, 120).trim() : ''
  if (sample.length >= 2) {
    if (!blocks.has(map)) blocks.set(map, embeddedData(src))
    const skip = blocks.get(map)
    const ranges = skip
      ? [
          [0, skip.from],
          [skip.to, src.length],
        ]
      : [[0, src.length]]
    let result: [number, number] | null = null
    let ambiguous = false
    for (const range of ranges) {
      const start = range[0]!
      const section = src.slice(start, Math.min(range[1]!, start + 4_000_000))
      const offset = section.indexOf(sample)
      if (offset < 0) continue
      if (result || section.indexOf(sample, offset + 1) >= 0) {
        ambiguous = true
        break
      }
      result = [start + offset, start + offset + sample.length]
    }
    if (result && !ambiguous) return result
  }
  if (entry) return entry.range
  const parent = ancestor === null ? null : map.bySid.get(ancestor)
  return parent && parent.tag !== 'body' && parent.tag !== 'html' ? parent.startTag : null
}
