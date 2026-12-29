import { it, expect } from 'vitest'
import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { readLocalImage } from '../src/local-image'
it('checks the size before allocation and accepts the exact limit', async () => {
  const path = fileURLToPath(import.meta.url)
  const { size } = await stat(path)
  expect(await readLocalImage(path, size - 1)).toBeNull()
  expect((await readLocalImage(path, size))?.length).toBe(size)
})
