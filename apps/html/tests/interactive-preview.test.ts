import { describe, expect, it } from 'vitest'
import { buildPreviewDocument } from '../src/main/preview-document'
import { buildParseMap } from '../src/renderer/document/parse-map'
import { embeddedData } from '../src/shared/embedded-data'
import { locateSource } from '../src/renderer/document/locate'
import { instrumentForPreview } from '../src/renderer/preview/instrument'
import { parseDocText, serializeDocText } from '../src/renderer/document/envelope'

describe('interactive offline preview', () => {
  it('reconstructs the original inline archive while preserving source offsets, BOM and line endings', () => {
    const data = JSON.stringify({ scene: '实拍', images: 'a'.repeat(2200000) })
    const before =
      '<html><head></head><body><img src="data:image/png;base64,' + 'b'.repeat(512) + '">\r\n'
    const raw =
      '\uFEFF' +
      before +
      '<script type="application/json">' +
      data +
      '</script><p>after</p></body></html>\r\n'
    const doc = parseDocText(raw)
    const map = buildParseMap(doc.text, 7)
    const block = embeddedData(doc.text)!
    const omit = { ...block, insertedAt: undefined as number | undefined }
    const tiny = instrumentForPreview(doc.text, map, '/* marker */', omit)
    const at = omit.insertedAt!
    expect(tiny.length).toBeLessThan(2000)
    expect(tiny.slice(0, at) + data + tiny.slice(at)).toBe(
      instrumentForPreview(doc.text, map, '/* marker */'),
    )
    const p = map.elements.find((e) => e.tag === 'p')!
    expect(doc.text.slice(...p.range)).toBe('<p>after</p>')
    expect(serializeDocText(doc)).toBe(raw)
  })
  it('does not fold unclosed scripts or markup', () => {
    const head = '<script type="application/json">[' + '1'.repeat(2100000)
    expect(embeddedData(head)).toBeNull()
    expect(embeddedData(head + '<b>x</b></script>')).toBeNull()
  })
  it('keeps relative assets and resolves same-page history before application code', () => {
    const src = '<head><script>history.replaceState(null,"","#chapter")</script></head>'
    const doc = buildPreviewDocument(src, 'html-asset://local/docs/')
    expect(doc).toContain('<base href="html-asset://local/docs/">')
    expect(doc.indexOf('new URL(args[2], location.href)')).toBeGreaterThan(0)
    expect(doc.indexOf('new URL(args[2], location.href)')).toBeLessThan(
      doc.indexOf('history.replaceState'),
    )
    const authored = '<head><base href="./"></head>' + src
    expect(buildPreviewDocument(authored, 'html-asset://local/docs/')).toBe(authored)
  })
  it('locates dynamic text and falls back to the mount tag on duplicate hits', () => {
    const src = '<main id="app"></main><script>const tabs=["场景回放","实拍","实拍"]</script>'
    const map = buildParseMap(src, 0)
    const main = map.elements.find((el) => el.tag === 'main')!
    const pos = locateSource(src, map, null, main.sid, '场景回放')!
    expect(src.slice(...pos)).toBe('场景回放')
    expect(locateSource(src, map, main.sid, null, '场景回放')).toEqual(pos)
    expect(locateSource(src, map, null, main.sid, '实拍')).toEqual(main.startTag)
    expect(locateSource(src, map, null, null, '')).toBeNull()
    expect(locateSource(src, map, main.sid, null, '')).toEqual(main.range)
  })
})

describe('bounded preview delivery', () => {
  it('preserves multibyte data across chunk boundaries and multiple readers', async () => {
    const { previewStream, CHUNK_BYTES } = await import('../src/main/preview-stream')
    const body = 'a'.repeat(CHUNK_BYTES - 1) + '场景🖼' + 'x'.repeat(CHUNK_BYTES)
    const parts = [Buffer.from('<p>'), Buffer.alloc(0), Buffer.from(body), Buffer.from('</p>')]
    const reader = previewStream(parts).getReader()
    const chunks: Uint8Array[] = []
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      expect(next.value.byteLength).toBeLessThanOrEqual(CHUNK_BYTES)
      chunks.push(next.value)
    }
    expect(Buffer.concat(chunks).toString()).toBe('<p>' + body + '</p>')
    const second = previewStream(parts).getReader()
    const first = await second.read()
    first.value!.fill(1)
    await second.cancel()
    expect(parts[0]!.toString()).toBe('<p>')
  })
})

it('locates action templates without executing them and rejects ambiguous duplicates', () => {
  const src = '<main></main><script>const v = `<button onclick="fold(\'${id}\',true)">折叠</button><button onclick="fold(\'${id}\',false)">展开</button>`</script>'
  const map = buildParseMap(src, 1)
  const hint = { tag: 'button', action: "fold('a',false)", title: '', group: '', key: '', nearby: [] }
  const range = locateSource(src, map, null, null, '展开', hint)!
  expect(src.slice(...range)).toContain('false')
  expect(locateSource(src + src, buildParseMap(src + src, 2), null, null, '展开', hint)).toBeNull()
})
