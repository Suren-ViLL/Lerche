import { expect, it } from 'vitest'
import { rowOffsets, rowAtOffset } from '../src/renderer/spread'
it('matches the linear page rule including the gutter and the last row', () => {
  for (const zoom of [0.4, 1, 1.74, 4]) {
    const heights = [800, 400, 620, 792]
    const tops = rowOffsets(heights, zoom, 13)
    let y = 13
    heights.forEach((h, i) => {
      expect(rowAtOffset(tops, y - 0.01)).toBe(Math.max(0, i - 1))
      expect(rowAtOffset(tops, y)).toBe(i)
      y += h * zoom + 13
    })
    expect(rowAtOffset(tops, y + 100)).toBe(3)
  }
})
it('indexes long documents without spreading arguments', () => {
  const tops = rowOffsets(Array(200000).fill(10), 1, 2)
  expect(rowAtOffset(tops, 12 * 199999 + 2)).toBe(199999)
})
