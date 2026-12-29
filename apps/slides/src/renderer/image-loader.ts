/**
 * Incremental image loading: each decoded image is surfaced in small batches
 * instead of waiting for the whole deck (385 pictures used to render nothing
 * until the last one settled). Loaded/in-flight urls are tracked across calls
 * so re-collecting urls after an edit never reloads or discards progress.
 */
import { metafileToDataUrl } from '@lerche/docx-engine/metafile'

/** Slide media is cross-origin: without CORS a canvas that draws it is tainted (cutout, export). */
export function setImageSource(img: HTMLImageElement, url: string): void {
  if (url.startsWith('lerche-slide-media:')) img.crossOrigin = 'anonymous'
  img.src = url
}

export type ApplyImages = (entries: ReadonlyArray<readonly [string, HTMLImageElement]>) => void

/** EMF/WMF data URLs: browsers cannot decode metafiles — rasterize to PNG first (keyed by the original url). */
const METAFILE_RE = /^data:(image\/x-(?:emf|wmf)|image\/(?:emf|wmf));base64,/
const LAZY_METAFILE_RE = /^lerche-slide-media:.*[?&]mime=image%2F(?:x-)?(emf|wmf)(?:&|$)/i

/**
 * EMF headers size the raster from their device bounds, up to the converter's 8192px cap:
 * a 409-slide deck with 67 metafiles held 2.7 GB of 268 MB canvases. A slide picture never
 * shows above ~2x slide width, so cap the longest side.
 */
export const MAX_METAFILE_RASTER_PX = 2048
/** Base64 budget for metafile raster input (~40MB of bytes). */
export const MAX_METAFILE_BASE64_CHARS = 56 * 1024 * 1024

/**
 * Metafile text draws through canvas fonts, so the Office-private FontFaces (DFonts/cloud/
 * embedded, registered by doc-fonts.ts after the deck settles) must be in place first — an
 * EMF rasterized before that keeps its fallback face forever (Excel OLE previews in
 * Meiryo UI came out in the browser's default sans). `false` = a sync is in flight.
 */
function waitForDocFonts(timeoutMs = 4000): Promise<void> {
  if (typeof window === 'undefined' || window.__lercheDocFontsSynced !== false)
    return Promise.resolve()
  return new Promise((resolve) => {
    const started = Date.now()
    const tick = () => {
      if (window.__lercheDocFontsSynced !== false || Date.now() - started >= timeoutMs) resolve()
      else setTimeout(tick, 50)
    }
    setTimeout(tick, 50)
  })
}

async function rasterizeMetafile(url: string): Promise<string | null> {
  const m = METAFILE_RE.exec(url)
  const lazy = LAZY_METAFILE_RE.exec(url)
  if (!m && !lazy) return null
  await waitForDocFonts()
  if (lazy) {
    const response = await fetch(url)
    if (!response.ok) return null
    const maxBytes = Math.floor((MAX_METAFILE_BASE64_CHARS * 3) / 4)
    const size = Number(response.headers.get('Content-Length'))
    if (size > maxBytes) return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) return null
    return metafileToDataUrl(bytes, `image/x-${lazy[1]!.toLowerCase()}`, {
      maxSidePx: MAX_METAFILE_RASTER_PX,
    })
  }
  const b64 = url.slice(url.indexOf(',') + 1)
  // atob + Uint8Array double-allocate the payload on the main thread: refuse
  // huge metafiles before decoding (mirrors the 40MB PNG cap in element-clipboard).
  if (b64.length > MAX_METAFILE_BASE64_CHARS) return null
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const mime = m![1]!.includes('emf') ? 'image/x-emf' : 'image/x-wmf'
  return metafileToDataUrl(bytes, mime, { maxSidePx: MAX_METAFILE_RASTER_PX })
}

export function createImageLoader(apply: ApplyImages, batchSize = 16, delayMs = 100) {
  const loaded = new Set<string>()
  const loading = new Set<string>()
  const failed = new Set<string>()
  const buf = new Map<string, HTMLImageElement>()
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  const flush = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (disposed || buf.size === 0) return
    const entries = [...buf]
    buf.clear()
    apply(entries)
  }

  // The queue contains URLs only: never allocate an Image per page up front.
  const queue = new Set<string>()
  const limit = 6
  let retained: ReadonlySet<string> | undefined
  const pending = () => queue.size + loading.size
  const pump = () => {
    while (!disposed && loading.size < limit && queue.size) {
      const url = queue.values().next().value!
      queue.delete(url)
      loading.add(url)
      const img = new Image()
      const done = (ok: boolean) => {
        img.onload = img.onerror = null
        loading.delete(url)
        if (disposed) return
        if (!retained || retained.has(url)) {
          if (ok) {
            loaded.add(url)
            buf.set(url, img)
          } else failed.add(url)
        }
        if (buf.size >= batchSize || pending() === 0) flush()
        else if (!timer && buf.size) timer = setTimeout(flush, delayMs)
        pump()
      }
      img.onload = () => done(true)
      img.onerror = () => done(false)
      if (METAFILE_RE.test(url) || LAZY_METAFILE_RE.test(url)) {
        void rasterizeMetafile(url).then((png) => {
          if (png && !disposed) img.src = png
          else done(false)
        }).catch(() => done(false))
      } else setImageSource(img, url)
    }
  }
  function load(urls: Iterable<string>) {
    for (const url of urls) {
      if (!loaded.has(url) && !loading.has(url) && !failed.has(url)) queue.add(url)
    }
    pump()
  }
  return {
    pending,
    load,
    // Only the editor owns a changing deck. Export callers use additive load().
    sync(urls: ReadonlySet<string>, first: Iterable<string>) {
      // Page changes reuse the same immutable deck URL set.
      if (retained === urls && queue.size === 0) return
      retained = urls
      for (const set of [loaded, failed]) for (const url of set) {
        if (!urls.has(url)) { set.delete(url); buf.delete(url) }
      }
      queue.clear()
      load(first)
      load(urls)
    },
    dispose() {
      disposed = true
      if (timer) clearTimeout(timer)
      queue.clear()
      buf.clear()
      loaded.clear()
      failed.clear()
      retained = undefined
    },
  }
}
