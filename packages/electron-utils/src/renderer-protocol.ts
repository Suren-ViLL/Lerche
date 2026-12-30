import { net, protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  DOCX_MEDIA_SCHEME_PRIVILEGE,
  SLIDE_MEDIA_SCHEME_PRIVILEGE,
  RENDERER_SCHEME,
  RENDERER_SCHEME_PRIVILEGE,
  resolveGeneratedImageFile,
  resolveRendererFile,
} from './renderer-scheme'

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
}

function contentTypeFor(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

/** Before app ready; a process may call registerSchemesAsPrivileged only once,
 * so hosts that register other schemes spread RENDERER_SCHEME_PRIVILEGE into
 * their own list instead. */
export function registerRendererScheme(): void {
  protocol.registerSchemesAsPrivileged([
    RENDERER_SCHEME_PRIVILEGE,
    DOCX_MEDIA_SCHEME_PRIVILEGE,
    SLIDE_MEDIA_SCHEME_PRIVILEGE,
  ])
}

/** After app ready: serve each module's built renderer directory (supports both filesystem and app.asar). */
export function installRendererProtocol(roots: Record<string, string>): void {
  const table = new Map(Object.entries(roots))
  protocol.handle(RENDERER_SCHEME, async (request) => {
    // AI-generated images arrive as file:// URLs from the local store; the
    // renderer asks for them on its own origin instead.
    const generated = resolveGeneratedImageFile(request.url)
    const file = generated ?? resolveRendererFile(table, request.url)
    if (!file) return new Response(null, { status: 404 })
    if (typeof net?.fetch === 'function') {
      try {
        const res = await net.fetch(pathToFileURL(file).href)
        if (!res.ok) return new Response(null, { status: res.status })
        const headers = new Headers(res.headers)
        headers.set('Content-Type', contentTypeFor(file))
        return new Response(res.body, { status: res.status, headers })
      } catch {
        return new Response(null, { status: 404 })
      }
    }
    try {
      const data = await readFile(file)
      // Zero-copy view over the Buffer's slice avoids duplicating multi-MB bundles on startup.
      return new Response(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), {
        status: 200,
        headers: { 'Content-Type': contentTypeFor(file) },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}
