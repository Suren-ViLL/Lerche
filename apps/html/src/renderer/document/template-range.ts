import type { ParseMap } from './parse-map'

export interface ControlHint {
  tag: string
  action: string
  title: string
  key: string
  group: string
  nearby: string[]
}
type Candidate = { start: number; end: number; tag: string; attrs: Map<string, string> }
const indexes = new WeakMap<ParseMap, Candidate[]>()

/** Release the cached script-body template index for a parse map without discarding sid bindings. */
export function clearTemplateRangeCache(map: ParseMap): void {
  indexes.delete(map)
}

// Only inspect bounded script bodies. Never execute handlers or build a regexp from page data.
function buildIndex(source: string, map: ParseMap) {
  const result: Candidate[] = []
  let remaining = 2_000_000
  for (const el of map.elements) {
    if (el.tag !== 'script') continue
    const [start, end] = el.inner
    if (end - start > remaining) continue
    remaining -= end - start
    const body = source.slice(start, end)
    for (const m of body.matchAll(/<(button|a|input|select|textarea|summary|label)\b[^<>]{0,768}>/gi)) {
      if (result.length >= 2500) return []
      const attrs = new Map<string, string>()
      for (const a of m[0].matchAll(/\s([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
        attrs.set(a[1]!.toLowerCase(), a[2] ?? a[3] ?? '')
      result.push({ start: start + m.index!, end: start + m.index! + m[0].length, tag: m[1]!.toLowerCase(), attrs })
    }
  }
  return result
}

function matches(pattern: string | undefined, actual: string) {
  if (!pattern || !actual) return false
  if (pattern === actual) return true
  const parts = pattern.split(/\$\{[^}]{1,160}\}/g)
  if (parts.length < 2 || !parts.some(Boolean) || !actual.startsWith(parts[0]!)) return false
  let from = 0
  for (const part of parts.slice(0, -1)) {
    const pos = actual.indexOf(part, from)
    if (pos < 0) return false
    from = pos + part.length
  }
  return actual.slice(from).endsWith(parts.at(-1)!)
}

export function templateRange(source: string, map: ParseMap, hint?: ControlHint): [number, number] | null {
  if (!hint || ![hint.tag, hint.action, hint.title, hint.key, hint.group].every(v => typeof v === 'string' && v.length <= 300)) return null
  if (!hint.action && !/^data-[\w-]+$/.test(hint.key)) return null
  if (!indexes.has(map)) indexes.set(map, buildIndex(source, map))
  const all = indexes.get(map)!
  const candidates = all.filter(({ tag, attrs }) => tag === hint.tag && (hint.action
    ? matches(attrs.get('onclick'), hint.action)
    : hint.group && attrs.get('class')?.split(/\s/)[0] === hint.group && attrs.has(hint.key)))
  if (!candidates.length || candidates.length > 32) return null
  const nearby = Array.isArray(hint.nearby) ? hint.nearby.slice(0, 6).filter(v => typeof v === 'string' && v.length <= 300) : []
  let best: Candidate | undefined
  let high = -1
  for (const item of candidates) {
    let score = matches(item.attrs.get('title'), hint.title) ? 8 : 0
    if (candidates.length > 1) {
      const local = all.filter(c => c !== item && Math.abs(c.start - item.start) < 1800)
      for (const action of nearby)
        if (action !== hint.action && local.some(c => matches(c.attrs.get('onclick'), action))) score++
    }
    if (score > high) { high = score; best = item }
    else if (score === high) best = undefined
  }
  return best ? [best.start, best.end] : null
}

