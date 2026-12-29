/**
 * A web archive (MHTML) as one HTML page: the first HTML part, decoded, with
 * the pictures and stylesheets it references from the other parts inlined.
 * Word's "Single File Web Page" and wiki exports are written this way, often
 * under a .doc name, and a browser loads an archive with scripts off, which
 * the HTML converter cannot work in.
 */
import { decodeHtmlBytes } from './sniff'

interface Leaf {
  type: string
  charset: string | null
  location: string | null
  id: string | null
  encoding: string
  body: string
}

const MAX_DEPTH = 8

function parameter(value: string, name: string): string | null {
  const found = new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(value)
  return found ? (found[1] ?? found[2]) : null
}

/** raw is the entity as a binary string: one char per byte */
function leavesOf(raw: string, depth: number): Leaf[] {
  const blank = /^\r?\n|\r?\n\r?\n/.exec(raw)
  const headerText = blank ? raw.slice(0, blank.index) : raw
  const body = blank ? raw.slice(blank.index + blank[0].length) : ''
  const headers = new Map<string, string>()
  for (const line of headerText.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const colon = line.indexOf(':')
    if (colon > 0)
      headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
  }
  const contentType = headers.get('content-type') ?? ''
  const boundary = parameter(contentType, 'boundary')
  if (/^multipart\//i.test(contentType) && boundary) {
    if (depth >= MAX_DEPTH) return []
    const pieces = `\n${body}`.split(`\n--${boundary}`).slice(1)
    const leaves: Leaf[] = []
    for (const piece of pieces) {
      if (piece.startsWith('--')) break
      const part = piece.replace(/^[ \t]*\r?\n/, '').replace(/\r$/, '')
      leaves.push(...leavesOf(part, depth + 1))
    }
    return leaves
  }
  return [
    {
      type: contentType.split(';')[0].trim().toLowerCase(),
      charset: parameter(contentType, 'charset'),
      location: headers.get('content-location') ?? null,
      id: headers.get('content-id')?.replace(/^<|>$/g, '') ?? null,
      encoding: (headers.get('content-transfer-encoding') ?? '').toLowerCase(),
      body,
    },
  ]
}

function decodedBody(leaf: Leaf): string {
  if (leaf.encoding === 'base64') {
    try {
      return atob(leaf.body.replace(/[^A-Za-z0-9+/]/g, ''))
    } catch {
      return ''
    }
  }
  if (leaf.encoding === 'quoted-printable') {
    return leaf.body
      .replace(/=[ \t]*\r?\n/g, '')
      .replace(/=([0-9A-Fa-f]{2})/g, (_match, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
  }
  return leaf.body
}

function isInlineableAssetType(type: string): boolean {
  return (
    type.startsWith('image/') ||
    type === 'text/css' ||
    type.startsWith('font/') ||
    type === 'application/font-woff' ||
    type === 'application/font-woff2' ||
    type === 'application/x-font-ttf' ||
    type === 'application/x-font-woff' ||
    type === 'application/vnd.ms-fontobject' ||
    type === 'text/javascript' ||
    type === 'application/javascript' ||
    type === 'application/x-javascript'
  )
}

function isScriptType(type: string): boolean {
  return (
    type === 'text/javascript' ||
    type === 'application/javascript' ||
    type === 'application/x-javascript'
  )
}

function dataUrl(leaf: Leaf, overrideBytes?: Uint8Array): string {
  if (overrideBytes) {
    const base64 = Buffer.from(overrideBytes).toString('base64')
    const hasNonAscii = overrideBytes.some((b) => b >= 0x80)
    const charset =
      (leaf.type === 'text/css' || isScriptType(leaf.type)) && (hasNonAscii || leaf.charset)
        ? ';charset=utf-8'
        : ''
    return `data:${leaf.type}${charset};base64,${base64}`
  }
  const base64 =
    leaf.encoding === 'base64' ? leaf.body.replace(/[^A-Za-z0-9+/=]/g, '') : btoa(decodedBody(leaf))
  const charset =
    (leaf.type === 'text/css' || isScriptType(leaf.type)) && leaf.charset
      ? `;charset=${leaf.charset}`
      : ''
  return `data:${leaf.type}${charset};base64,${base64}`
}

function referenceKey(reference: string): string {
  let text = reference.trim()
  try {
    text = decodeURI(text)
  } catch {
    // a stray % is part of the name
  }
  return text.replace(/\\/g, '/').toLowerCase()
}

function resolved(reference: string, base: string | null): string | null {
  try {
    return new URL(reference, base ?? undefined).href
  } catch {
    return null
  }
}

const ATTRIBUTE_REFERENCE = /(\s(src|href|background|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
const CSS_REFERENCE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]+))\s*\)/gi

function decodeLeafText(leaf: Leaf): string {
  const body = decodedBody(leaf)
  const bytes = new Uint8Array(body.length)
  for (let at = 0; at < body.length; at++) bytes[at] = body.charCodeAt(at)
  return decodeHtmlBytes(bytes, leaf.charset)
}

export function unpackMhtml(bytes: Uint8Array): string | null {
  let raw = ''
  for (let at = 0; at < bytes.length; at += 0x8000) {
    raw += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  }
  const leaves = leavesOf(raw.replace(/^\s+/, ''), 0)
  const main = leaves.find((leaf) => leaf.type === 'text/html')
  if (!main) return null
  const html = decodeLeafText(main)

  const resources = new Map<string, Leaf>()
  for (const leaf of leaves) {
    if (leaf === main || !isInlineableAssetType(leaf.type)) continue
    if (leaf.id) resources.set(referenceKey(`cid:${leaf.id}`), leaf)
    if (!leaf.location) continue
    resources.set(referenceKey(leaf.location), leaf)
    const absolute = resolved(leaf.location, main.location)
    if (absolute) resources.set(referenceKey(absolute), leaf)
  }
  if (resources.size === 0) return html
  const urls = new Map<Leaf, string>()
  const lookup = (reference: string | undefined, base: string | null): Leaf | undefined => {
    if (!reference) return undefined
    const plain = reference.replace(/&amp;/g, '&').trim()
    if (!plain || /^(?:data|javascript|mailto):/i.test(plain)) return undefined
    const absolute = resolved(plain, base)
    return (
      resources.get(referenceKey(plain)) ??
      (absolute ? resources.get(referenceKey(absolute)) : undefined)
    )
  }
  const urlForLeaf = (leaf: Leaf): string => {
    const cached = urls.get(leaf)
    if (cached) return cached
    if (leaf.type === 'text/css') {
      // Rewrite relative url(...) inside CSS leaves (images, fonts) before data-encoding the stylesheet.
      const cssBase = leaf.location ?? main.location
      const cssText = decodeLeafText(leaf).replace(CSS_REFERENCE, (match, a, b, c) => {
        const refLeaf = lookup(a ?? b ?? c, cssBase)
        if (!refLeaf || refLeaf === leaf || refLeaf.type === 'text/css') return match
        return `url(${urlForLeaf(refLeaf)})`
      })
      const encoded = dataUrl(leaf, Buffer.from(cssText, 'utf8'))
      urls.set(leaf, encoded)
      return encoded
    }
    const encoded = dataUrl(leaf)
    urls.set(leaf, encoded)
    return encoded
  }
  const inlined = (reference: string | undefined, attrName: string): string | null => {
    const leaf = lookup(reference, main.location)
    if (!leaf) return null
    if (attrName === 'href') {
      if (leaf.type !== 'text/css') return null
    } else if (attrName === 'src') {
      if (leaf.type === 'text/css') return null
    } else {
      if (!leaf.type.startsWith('image/') && !leaf.type.startsWith('font/')) return null
    }
    return urlForLeaf(leaf)
  }
  return html
    .replace(ATTRIBUTE_REFERENCE, (match, lead: string, name: string, a, b, c) => {
      const url = inlined(a ?? b ?? c, name.toLowerCase())
      return url ? `${lead}"${url}"` : match
    })
    .replace(CSS_REFERENCE, (match, a, b, c) => {
      const url = inlined(a ?? b ?? c, 'css')
      // unquoted: the reference may sit inside a quoted style attribute
      return url ? `url(${url})` : match
    })
}
