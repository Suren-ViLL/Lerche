import { describe, expect, it } from 'vitest'

import { convertWordMlToHtml, decodeHtmlBytes, sniffDocContent } from '../src'

describe('wordml and Chinese encoding compatibility', () => {
  it('converts Word 2003 XML with headings, formatting, merged tables, and embedded images', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<?mso-application progid="Word.Document"?>
<w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml" xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/><w:jc w:val="center"/></w:pPr>
      <w:r><w:rPr><w:b/><w:color w:val="1A2B3C"/><w:sz w:val="32"/></w:rPr><w:t>年度工作总结</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>汇总表</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>第一组</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>项目 A</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
        <w:tc><w:p><w:r><w:t>项目 B</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
    <w:p>
      <w:r>
        <w:pict>
          <w:binData w:name="wordml://img1.png">iVBORw0KGgo=</w:binData>
          <v:shape><v:imagedata src="wordml://img1.png"/></v:shape>
        </w:pict>
      </w:r>
    </w:p>
  </w:body>
</w:wordDocument>`

    const bytes = Buffer.from(xml, 'utf8')
    expect(sniffDocContent(bytes)).toBe('wordml')
    const html = convertWordMlToHtml(bytes)
    expect(html).not.toBeNull()
    expect(html).toContain('<h1 style="text-align:center">')
    expect(html).toContain('<strong>年度工作总结</strong>')
    expect(html).toContain('color:#1A2B3C')
    expect(html).toContain('colspan="2"')
    expect(html).toContain('rowspan="2"')
    expect(html).toContain('data:image/png;base64,iVBORw0KGgo=')
  })

  it('decodes GBK Word 2003 XML and meta-less GBK HTML .doc without mojibake', () => {
    // GBK "公文通知" = B9 AB CE C4 CD A8 D6 AA
    const gbkWordMl = Buffer.concat([
      Buffer.from(
        '<?xml version="1.0" encoding="GBK"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"><w:body><w:p><w:r><w:t>',
        'ascii',
      ),
      Buffer.from([0xb9, 0xab, 0xce, 0xc4, 0xcd, 0xa8, 0xd6, 0xaa]),
      Buffer.from('</w:t></w:r></w:p></w:body></w:wordDocument>', 'ascii'),
    ])
    const htmlFromXml = convertWordMlToHtml(gbkWordMl)
    expect(htmlFromXml).toContain('公文通知')

    const gbkHtmlNoMeta = Buffer.concat([
      Buffer.from('<html><body><p>', 'ascii'),
      Buffer.from([0xb9, 0xab, 0xce, 0xc4, 0xcd, 0xa8, 0xd6, 0xaa]),
      Buffer.from('</p></body></html>', 'ascii'),
    ])
    expect(decodeHtmlBytes(gbkHtmlNoMeta)).toContain('公文通知')
  })
})
