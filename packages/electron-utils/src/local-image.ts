import { open } from 'node:fs/promises'

/** Read only the checked size from the same handle, even if the file grows. */
export async function readLocalImage(path: string, limit: number): Promise<Buffer | null> {
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || !stat.size || stat.size > limit) return null
    const data = Buffer.allocUnsafe(stat.size)
    for (let offset = 0; offset < data.length;) {
      const { bytesRead } = await file.read(data, offset, data.length - offset, offset)
      if (!bytesRead) return null
      offset += bytesRead
    }
    return (await file.stat()).size === data.length ? data : null
  } finally {
    await file.close()
  }
}
