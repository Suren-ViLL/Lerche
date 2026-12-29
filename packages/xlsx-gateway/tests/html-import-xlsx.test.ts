import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

import {
  decodeHtmlBuffer,
  decodeHtmlEntities,
  htmlToXlsxBuffer,
  isOle2Bytes,
  isZipBytes,
  looksLikeDelimitedText,
  looksLikeHtmlSpreadsheet,
  looksLikeSpreadsheetMlXml,
  transcodeSpreadsheetMlToUtf8,
} from '../src/gateway/html-import-xlsx'

describe('html-import-xlsx', () => {
  it('detects Excel-flavored HTML .xls and rejects binary OLE2 / ZIP containers', () => {
    const htmlBytes = Buffer.from(
      "<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:x='urn:schemas-microsoft-com:office:excel'>" +
        '<meta http-equiv="content-type" content="application/vnd.ms-excel; charset=UTF-8">' +
        '<body><table><tr><th>组织</th></tr><tr><td>测试</td></tr></table></body></html>',
      'utf8',
    )
    expect(looksLikeHtmlSpreadsheet(htmlBytes, 'gb18030')).toBe(true)

    const ole2 = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00])
    expect(isOle2Bytes(ole2)).toBe(true)
    expect(looksLikeHtmlSpreadsheet(ole2)).toBe(false)

    const zip = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
    expect(isZipBytes(zip)).toBe(true)
    expect(looksLikeHtmlSpreadsheet(zip)).toBe(false)

    const sml = Buffer.from(
      '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="S1"><Table/></Worksheet></Workbook>',
      'utf8',
    )
    expect(looksLikeSpreadsheetMlXml(sml)).toBe(true)
    expect(looksLikeHtmlSpreadsheet(sml)).toBe(false)
  })

  it('converts Chinese OA HTML-table .xls with mso-number-format and {worksheet} placeholder', async () => {
    const html =
      "<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:x='urn:schemas-microsoft-com:office:excel' xmlns='http://www.w3.org/TR/REC-html40'>" +
      '<meta http-equiv="content-type" content="application/vnd.ms-excel; charset=UTF-8">' +
      '<head><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>{worksheet}</x:Name></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head>' +
      "<body><table><tr><th align='center'>组织</th><th align='center'>当月交纳总额</th><th align='center'>编号</th></tr>" +
      '<tr><td style="mso-number-format:\'\\@\';">中山大学土木工程学院委员会</td><td style="mso-number-format:\'\\@\';">216.50</td><td style="mso-number-format:\'\\@\';">00123</td></tr>' +
      '<tr><td>普通数值行</td><td>42.5</td><td>440103200001011234</td></tr>' +
      '</table></body></html>'

    const result = await htmlToXlsxBuffer(Buffer.from(html, 'utf8'), { preferredCharset: 'gb18030' })
    expect(result.sheetCount).toBe(1)
    expect(result.rowCount).toBe(3)
    expect(result.cellCount).toBe(9)

    const zip = await JSZip.loadAsync(result.buffer)
    const workbookXml = await zip.file('xl/workbook.xml')!.async('string')
    expect(workbookXml).toContain('name="Sheet1"')

    const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
    const stylesXml = await zip.file('xl/styles.xml')!.async('string')
    expect(sheetXml).toContain('中山大学土木工程学院委员会')
    // Plain decimal 216.50 becomes a true numeric cell with 0.00 format; leading-zero 00123 stays text
    expect(sheetXml).toContain('<v>216.5</v>')
    expect(stylesXml).toContain('formatCode="0.00"')
    expect(sheetXml).toContain('<t xml:space="preserve">00123</t>')
    expect(stylesXml).toContain('numFmtId="49"')
    expect(sheetXml).toContain('<v>42.5</v>')
    expect(sheetXml).toContain('<t xml:space="preserve">440103200001011234</t>')
    expect(sheetXml).toContain('<cols>')
    expect(sheetXml.indexOf('<cols>')).toBeLessThan(sheetXml.indexOf('<sheetData>'))
  })

  it('handles colspan, rowspan, nested tables, entities, and line breaks', async () => {
    const html = `
      <html><body>
        <table>
          <tr><th colspan="3">季度 &amp; 年度汇总</th></tr>
          <tr><td rowspan="2">华南<br/>大区</td><td>广州</td><td x:num="1200">1,200</td></tr>
          <tr><td>深圳 &nbsp;分部</td><td><table><tr><td>内嵌</td></tr></table></td></tr>
        </table>
      </body></html>
    `
    const result = await htmlToXlsxBuffer(Buffer.from(html, 'utf8'))
    const zip = await JSZip.loadAsync(result.buffer)
    const sheetXml = await zip.file('xl/worksheets/sheet1.xml')!.async('string')

    expect(sheetXml).toContain('<mergeCells count="2">')
    expect(sheetXml).toContain('<mergeCell ref="A1:C1"/>')
    expect(sheetXml).toContain('<mergeCell ref="A2:A3"/>')
    expect(sheetXml).toContain('季度 &amp; 年度汇总')
    expect(sheetXml).toContain('华南\n大区')
    expect(sheetXml).toContain('<c r="B3"')
    expect(sheetXml).toContain('深圳 分部')
    expect(sheetXml).toContain('<c r="C2"><v>1200</v></c>')
    expect(sheetXml).toContain('内嵌')
    expect(sheetXml.indexOf('</sheetData>')).toBeLessThan(sheetXml.indexOf('<mergeCells'))
  })

  it('decodes GBK-encoded HTML and MHTML quoted-printable UTF-8 sheets', async () => {
    const gbkBytes = Buffer.concat([
      Buffer.from('<meta charset="gb2312"><table><tr><td>', 'ascii'),
      Buffer.from([0xd7, 0xe9, 0xd6, 0xaf]),
      Buffer.from('</td></tr></table>', 'ascii'),
    ])
    expect(decodeHtmlBuffer(gbkBytes, 'gb18030')).toContain('组织')
    const gbkRes = await htmlToXlsxBuffer(gbkBytes, { preferredCharset: 'gb18030' })
    const gbkZip = await JSZip.loadAsync(gbkRes.buffer)
    const gbkSheet = await gbkZip.file('xl/worksheets/sheet1.xml')!.async('string')
    expect(gbkSheet).toContain('组织')

    const mhtml = [
      'MIME-Version: 1.0',
      'Content-Type: multipart/related; boundary="----=_NextPart_001"',
      '',
      '------=_NextPart_001',
      'Content-Location: file:///C:/book.htm',
      'Content-Type: text/html; charset="utf-8"',
      '',
      '<html><head><xml><x:ExcelWorkbook><x:ExcelWorksheets>' +
        '<x:ExcelWorksheet><x:Name>一月</x:Name><x:WorksheetSource HRef="sheet001.htm"/></x:ExcelWorksheet>' +
        '<x:ExcelWorksheet><x:Name>二月</x:Name><x:WorksheetSource HRef="sheet002.htm"/></x:ExcelWorksheet>' +
        '</x:ExcelWorksheets></x:ExcelWorkbook></xml></head></html>',
      '------=_NextPart_001',
      'Content-Location: file:///C:/book_files/sheet001.htm',
      'Content-Transfer-Encoding: quoted-printable',
      'Content-Type: text/html; charset="utf-8"',
      '',
      '<html><body><table><tr><td>=E5=9B=A2=E8=B4=B9</td><td>100</td></tr></table></body></html>',
      '------=_NextPart_001',
      'Content-Location: file:///C:/book_files/sheet002.htm',
      'Content-Type: text/html; charset="utf-8"',
      '',
      '<html><body><table><tr><td>明细</td><td>200</td></tr></table></body></html>',
      '------=_NextPart_001--',
    ].join('\r\n')

    const mhtmlBytes = Buffer.from(mhtml, 'utf8')
    expect(looksLikeHtmlSpreadsheet(mhtmlBytes)).toBe(true)
    const mhtmlRes = await htmlToXlsxBuffer(mhtmlBytes)
    expect(mhtmlRes.sheetCount).toBe(2)
    const mhtmlZip = await JSZip.loadAsync(mhtmlRes.buffer)
    const wbXml = await mhtmlZip.file('xl/workbook.xml')!.async('string')
    expect(wbXml).toContain('name="一月"')
    expect(wbXml).toContain('name="二月"')
    const s1Xml = await mhtmlZip.file('xl/worksheets/sheet1.xml')!.async('string')
    expect(s1Xml).toContain('团费')
    expect(s1Xml).toContain('<v>100</v>')
  })

  it('transcodes non-UTF-8 SpreadsheetML XML to UTF-8 and decodes numeric entities', () => {
    expect(decodeHtmlEntities('&#x4E2D;&#25991;&amp;&nbsp;A')).toBe('中文& A')
    const gbkXml = Buffer.concat([
      Buffer.from(
        '<?xml version="1.0" encoding="GBK"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="',
        'ascii',
      ),
      Buffer.from([0xb2, 0xe2, 0xca, 0xd4]),
      Buffer.from('"><Table/></Worksheet></Workbook>', 'ascii'),
    ])
    expect(looksLikeSpreadsheetMlXml(gbkXml, 'gb18030')).toBe(true)
    const transcoded = transcodeSpreadsheetMlToUtf8(gbkXml, 'gb18030')
    expect(transcoded).not.toBeNull()
    const utf8Text = transcoded!.toString('utf8')
    expect(utf8Text).toContain('encoding="UTF-8"')
    expect(utf8Text).toContain('ss:Name="测试"')

    expect(looksLikeDelimitedText(Buffer.from('a\tb\tc\n1\t2\t3\n', 'utf8'))).toBe(true)
  })
})
