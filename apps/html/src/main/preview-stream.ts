// A new stream per request: presentations, reloads and a cancelled navigation
// must never share a read position. Keep pull sizes bounded by backpressure.
export const CHUNK_BYTES = 256 * 1024

export function previewStream(parts: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0
  let offset = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      while (index < parts.length && offset === parts[index]!.byteLength) {
        index++
        offset = 0
      }
      const part = parts[index]
      if (!part) {
        controller.close()
        return
      }
      const end = Math.min(offset + CHUNK_BYTES, part.byteLength)
      // Never transfer or expose the underlying archive buffer to a reader.
      controller.enqueue(Uint8Array.from(part.subarray(offset, end)))
      offset = end
    },
  })
}
