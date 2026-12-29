import { describe, expect, it } from 'vitest'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { locateSource } from '../src/renderer/document/locate'
import { clearTemplateRangeCache } from '../src/renderer/document/template-range'

describe('HTML split-view locate stability across background cache trim', () => {
  it('keeps incremental element sids aligned after inserting a preceding sibling and clearing template cache', () => {
    const original = [
      '<!doctype html>',
      '<html><body>',
      '<main>',
      '<button id="target">Target</button>',
      '</main>',
      '</body></html>',
    ].join('\n')

    const map0 = buildParseMap(original, 0, null)
    const targetBefore = map0.elements.find((e) => e.tag === 'button')!
    expect(targetBefore).toBeDefined()

    // Insert <aside> right before <button> — incremental rebuild preserves button's sid
    const edited = [
      '<!doctype html>',
      '<html><body>',
      '<main>',
      '<aside>Inserted</aside>',
      '<button id="target">Target</button>',
      '</main>',
      '</body></html>',
    ].join('\n')

    const map1 = buildParseMap(edited, 1, map0)
    const targetAfter = map1.elements.find((e) => e.tag === 'button')!
    const asideAfter = map1.elements.find((e) => e.tag === 'aside')!
    expect(targetAfter.sid).toBe(targetBefore.sid)
    expect(asideAfter.sid).not.toBe(targetAfter.sid)

    // Simulating the 15s background trim: clears heavy script template index without discarding ParseMap
    clearTemplateRangeCache(map1)

    const range = locateSource(edited, map1, targetAfter.sid, targetAfter.parentSid, 'Target')
    expect(range).not.toBeNull()
    expect(edited.slice(range![0], range![1])).toBe('<button id="target">Target</button>')
  })
})
