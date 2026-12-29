import { expect, it } from 'vitest'
import { editorBounds } from '../src/renderer/editor-bounds'
import { mapLineRangeToBlock } from '../src/renderer/text-wrap'

const box = { left: 10, top: 20, width: 20, height: 10 }
const page = { width: 100, height: 120 }
it('keeps short fields clear of the next column and row', () => {
  expect(
    editorBounds(box, page, [box, { ...box, left: 42 }, { ...box, top: 36 }], 100, 12, 10),
  ).toEqual({ top: 19, width: 31, maxHeight: 12 })
})
it('allows growth to the edge if the next row is in another column', () => {
  expect(editorBounds(box, page, [{ ...box, top: 36, left: 60 }], 21, 10, 10).maxHeight).toBe(100)
  expect(editorBounds(box, page, [], 300, 10, 10).width).toBe(90)
})
it('maps the second identical row past the paragraph break', () => {
  expect(
    mapLineRangeToBlock('重复文字\n重复文字', '重复文字', 1, 3, [{ text: '重复文字' }]),
  ).toEqual([6, 8])
})

it('keeps the top padding out of the row above after widening', () => {
  expect(editorBounds(box, page, [{ ...box, left: 46, top: 10 }], 45, 18, 10).top).toBe(20)
  expect(editorBounds(box, page, [{ ...box, left: 46, top: 10 }], 20, 18, 10).top).toBe(16)
})
