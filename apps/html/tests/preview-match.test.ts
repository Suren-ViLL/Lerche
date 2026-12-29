import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { aiHighlightField, addAiRanges, locatePreview, previewMatchField } from '../src/renderer/source/cm-highlight'

describe('preview locator', () => {
  const start = () => EditorState.create({ doc: '<p>one</p><b>two</b>', extensions: [previewMatchField, aiHighlightField] })
  it('shows only the last requested range, without selecting or editing the document', () => {
    const s = start()
    const a = s.update({ effects: locatePreview.of([0, 10]) }).state
    const b = a.update({ effects: locatePreview.of([10, 20]) }).state
    const ranges = b.field(previewMatchField)
    expect(ranges.size).toBe(1)
    expect([ranges.iter().from, ranges.iter().to]).toEqual([10, 20])
    expect(b.selection.main.empty).toBe(true)
    expect(b.doc.eq(s.doc)).toBe(true)
  })
  it('clears on deselection, editing, cursor moves or invalid offsets without clearing AI marks', () => {
    const a = start().update({ effects: [addAiRanges.of([[10, 20]]), locatePreview.of([0, 10])] }).state
    for (const tr of [
      a.update({ effects: locatePreview.of(null) }),
      a.update({ selection: { anchor: 5 } }),
      a.update({ changes: { from: 1, insert: 'x' } }),
      a.update({ effects: locatePreview.of([1, 56]) }),
    ]) {
      expect(tr.state.field(previewMatchField).size).toBe(0)
      expect(tr.state.field(aiHighlightField).size).toBe(1)
    }
  })
})
