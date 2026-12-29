/**
 * Word 2003 XML (WordprocessingML: `<w:wordDocument>`) and Flat OPC Word XML
 * (`<pkg:package>` containing `<w:document>`) to clean HTML converter.
 *
 * Many Chinese enterprise / government / university / Java FreeMarker export
 * systems generate Word 2003 XML files saved with a `.doc` (or `.docx`)
 * extension. Converting them into clean HTML lets Docs' existing
 * `htmlToDocxBytes` pipeline produce a high-fidelity native `.docx`.
 */

function decodeXmlBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1024)))
  const encMatch = /<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)["']/i.exec(head)
  const declared = encMatch?.[1]?.trim().toLowerCase()
  if (declared && declared !== 'utf-8' && declared !== 'utf8') {
    const mapped =
      declared === 'gb2312' || declared === 'gbk' || declared === 'gb_2312-80' || declared === 'cp936'
        ? 'gb18030'
        : declared
    try {
      return new TextDecoder(mapped).decode(bytes)
    } catch {
      /* fall through to UTF-8 / GB18030 detection */
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(bytes)
    } catch {
      return new TextDecoder('utf-8').decode(bytes)
    }
  }
}

function unescapeXml(text: string): string {
  if (!text.includes('&')) return text
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (full, body: string) => {
    if (body === 'amp') return '&'
    if (body === 'lt') return '<'
    if (body === 'gt') return '>'
    if (body === 'quot') return '"'
    if (body === 'apos') return "'"
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : full
    }
    return full
  })
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

interface XmlNode {
  readonly tag: string
  readonly attrs: Readonly<Record<string, string>>
  readonly children: (XmlNode | string)[]
}

function localName(rawTag: string): string {
  const colon = rawTag.indexOf(':')
  return (colon >= 0 ? rawTag.slice(colon + 1) : rawTag).toLowerCase()
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([a-zA-Z0-9_.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    const key = localName(m[1]!)
    attrs[key] = unescapeXml(m[2] ?? m[3] ?? '')
  }
  return attrs
}

/** Lightweight, namespace-normalizing XML tree builder for WordML bodies. */
function parseXmlTree(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', attrs: {}, children: [] }
  const stack: XmlNode[] = [root]
  const tokenRe =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([a-zA-Z0-9_.:-]+)((?:\s+(?:[^>/"']|"[^"]*"|'[^']*'|\/(?!>))*)?)\s*(\/?)>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(xml)) !== null) {
    const current = stack[stack.length - 1]!
    if (m[1] !== undefined) {
      current.children.push(m[1])
      continue
    }
    if (m[6] !== undefined) {
      current.children.push(unescapeXml(m[6]))
      continue
    }
    if (m[3] === undefined) continue
    const isClose = m[2] === '/'
    const tag = localName(m[3])
    const isSelfClose = m[5] === '/'
    if (isClose) {
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i]!.tag === tag) {
          stack.length = i
          break
        }
      }
      continue
    }
    const node: XmlNode = {
      tag,
      attrs: m[4] ? parseAttrs(m[4]) : {},
      children: [],
    }
    current.children.push(node)
    if (!isSelfClose) stack.push(node)
  }
  return root
}

function findChild(node: XmlNode, tag: string): XmlNode | undefined {
  for (const child of node.children) {
    if (typeof child !== 'string' && child.tag === tag) return child
  }
  return undefined
}

function findFirstDescendant(node: XmlNode, tag: string): XmlNode | undefined {
  for (const child of node.children) {
    if (typeof child === 'string') continue
    if (child.tag === tag) return child
    const nested = findFirstDescendant(child, tag)
    if (nested) return nested
  }
  return undefined
}

function collectDescendants(node: XmlNode, tag: string, out: XmlNode[] = []): XmlNode[] {
  for (const child of node.children) {
    if (typeof child === 'string') continue
    if (child.tag === tag) out.push(child)
    collectDescendants(child, tag, out)
  }
  return out
}

function textContent(node: XmlNode): string {
  let out = ''
  for (const child of node.children) {
    out += typeof child === 'string' ? child : textContent(child)
  }
  return out
}

function guessImageMime(name: string): string {
  const lower = name.toLowerCase()
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.bmp')) return 'image/bmp'
  return 'image/png'
}

function isEnabledToggle(prop: XmlNode | undefined): boolean {
  if (!prop) return false
  const val = prop.attrs.val?.toLowerCase()
  return val !== 'off' && val !== 'false' && val !== '0' && val !== 'none'
}

function headingLevelForStyle(styleVal: string | undefined): number | null {
  if (!styleVal) return null
  const m = /(?:heading|标题|title)\s*([1-6])/i.exec(styleVal)
  if (m?.[1]) return Number.parseInt(m[1], 10)
  if (/^title$/i.test(styleVal.trim())) return 1
  return null
}

function renderRun(run: XmlNode, binMap: ReadonlyMap<string, string>): string {
  const rPr = findChild(run, 'rpr')
  const styles: string[] = []
  let bold = false
  let italic = false
  let underline = false
  let strike = false

  if (rPr) {
    if (isEnabledToggle(findChild(rPr, 'b'))) bold = true
    if (isEnabledToggle(findChild(rPr, 'i'))) italic = true
    if (isEnabledToggle(findChild(rPr, 'u'))) underline = true
    if (isEnabledToggle(findChild(rPr, 'strike')) || isEnabledToggle(findChild(rPr, 'dstrike'))) {
      strike = true
    }
    const sz = findChild(rPr, 'sz')?.attrs.val
    if (sz) {
      const halfPts = Number.parseFloat(sz)
      if (Number.isFinite(halfPts) && halfPts > 0) {
        styles.push(`font-size:${(halfPts / 2).toFixed(1)}pt`)
      }
    }
    const color = findChild(rPr, 'color')?.attrs.val
    if (color && /^[0-9a-fA-F]{6}$/.test(color)) {
      styles.push(`color:#${color}`)
    }
    const fonts = findChild(rPr, 'rfonts')
    const fontName = fonts?.attrs.eastasia || fonts?.attrs.ascii || fonts?.attrs.hansi
    if (fontName) {
      styles.push(`font-family:${escapeHtml(fontName)}`)
    }
  }

  let inner = ''
  for (const child of run.children) {
    if (typeof child === 'string') continue
    if (child.tag === 't' || child.tag === 'deltext' || child.tag === 'instrtext') {
      if (child.tag === 't') inner += escapeHtml(textContent(child))
    } else if (child.tag === 'br' || child.tag === 'cr') {
      inner += '<br/>'
    } else if (child.tag === 'tab') {
      inner += '&emsp;'
    } else if (child.tag === 'pict' || child.tag === 'drawing') {
      const imgData = findFirstDescendant(child, 'imagedata')
      const srcKey = imgData?.attrs.src
      const dataUrl = srcKey ? binMap.get(srcKey) : undefined
      if (dataUrl) {
        inner += `<img src="${dataUrl}" style="max-width:100%;height:auto;"/>`
      }
    }
  }
  if (!inner) return ''

  let out = inner
  if (strike) out = `<s>${out}</s>`
  if (underline) out = `<u>${out}</u>`
  if (italic) out = `<em>${out}</em>`
  if (bold) out = `<strong>${out}</strong>`
  if (styles.length > 0) out = `<span style="${styles.join(';')}">${out}</span>`
  return out
}

function renderParagraph(p: XmlNode, binMap: ReadonlyMap<string, string>): string {
  const pPr = findChild(p, 'ppr')
  const pStyle = pPr ? findChild(pPr, 'pstyle')?.attrs.val : undefined
  const heading = headingLevelForStyle(pStyle)
  const jc = pPr ? findChild(pPr, 'jc')?.attrs.val?.toLowerCase() : undefined
  const styles: string[] = []
  if (jc === 'center' || jc === 'right' || jc === 'left') {
    styles.push(`text-align:${jc}`)
  } else if (jc === 'both' || jc === 'distribute') {
    styles.push('text-align:justify')
  }

  let content = ''
  const visitInline = (node: XmlNode): void => {
    for (const child of node.children) {
      if (typeof child === 'string') continue
      if (child.tag === 'r') {
        content += renderRun(child, binMap)
      } else if (child.tag === 'hlink' || child.tag === 'hyperlink' || child.tag === 'ins' || child.tag === 'sdtcontent' || child.tag === 'sdt' || child.tag === 'smarttag') {
        visitInline(child)
      }
    }
  }
  visitInline(p)

  const tag = heading ? `h${heading}` : 'p'
  const styleAttr = styles.length > 0 ? ` style="${styles.join(';')}"` : ''
  return `<${tag}${styleAttr}>${content || '&nbsp;'}</${tag}>`
}

interface TableCellPlan {
  readonly html: string
  readonly colSpan: number
  rowSpan: number
  readonly skipped: boolean
}

function renderTable(tbl: XmlNode, binMap: ReadonlyMap<string, string>): string {
  const trs = tbl.children.filter((c): c is XmlNode => typeof c !== 'string' && c.tag === 'tr')
  if (trs.length === 0) return ''

  const grid: TableCellPlan[][] = []
  // Track active vMerge anchor cell by logical column index.
  const activeVMerge = new Map<number, TableCellPlan>()

  for (const tr of trs) {
    const rowCells: TableCellPlan[] = []
    let col = 0
    const tcs = tr.children.filter((c): c is XmlNode => typeof c !== 'string' && c.tag === 'tc')
    for (const tc of tcs) {
      const tcPr = findChild(tc, 'tcpr')
      const spanRaw = tcPr ? findChild(tcPr, 'gridspan')?.attrs.val : undefined
      const colSpan = Math.max(1, Number.parseInt(spanRaw ?? '1', 10) || 1)
      const vMerge = tcPr ? findChild(tcPr, 'vmerge') : undefined
      const vMergeVal = vMerge?.attrs.val?.toLowerCase()

      if (vMerge && vMergeVal !== 'restart') {
        // Continuation of a vertical merge above
        const anchor = activeVMerge.get(col)
        if (anchor) anchor.rowSpan += 1
        rowCells.push({ html: '', colSpan, rowSpan: 1, skipped: true })
        col += colSpan
        continue
      }

      const cellHtml = renderBlocks(tc, binMap)
      const plan: TableCellPlan = {
        html: cellHtml || '&nbsp;',
        colSpan,
        rowSpan: 1,
        skipped: false,
      }
      rowCells.push(plan)
      if (vMerge && vMergeVal === 'restart') {
        for (let c = col; c < col + colSpan; c += 1) activeVMerge.set(c, plan)
      } else {
        for (let c = col; c < col + colSpan; c += 1) activeVMerge.delete(c)
      }
      col += colSpan
    }
    grid.push(rowCells)
  }

  const rowsHtml = grid
    .map((row) => {
      const cellsHtml = row
        .filter((cell) => !cell.skipped)
        .map((cell) => {
          const cs = cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : ''
          const rs = cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''
          return `<td${cs}${rs} style="border:1px solid #bfbfbf;padding:4px 6px;vertical-align:top;">${cell.html}</td>`
        })
        .join('')
      return `<tr>${cellsHtml}</tr>`
    })
    .join('')

  return `<table style="border-collapse:collapse;width:100%;margin:8px 0;">${rowsHtml}</table>`
}

function renderBlocks(container: XmlNode, binMap: ReadonlyMap<string, string>): string {
  const parts: string[] = []
  for (const child of container.children) {
    if (typeof child === 'string') continue
    if (child.tag === 'p') {
      parts.push(renderParagraph(child, binMap))
    } else if (child.tag === 'tbl') {
      parts.push(renderTable(child, binMap))
    } else if (child.tag === 'sect' || child.tag === 'sub-section' || child.tag === 'sdt' || child.tag === 'sdtcontent') {
      parts.push(renderBlocks(child, binMap))
    }
  }
  return parts.join('\n')
}

/**
 * Converts Word 2003 XML (`<w:wordDocument>`) or Flat OPC Word XML
 * (`<pkg:package>`) bytes into a self-contained UTF-8 HTML document.
 * Returns `null` if no `<w:body>` element is found.
 */
export function convertWordMlToHtml(bytes: Uint8Array): string | null {
  const xml = decodeXmlBytes(bytes)
  const tree = parseXmlTree(xml)
  const body = findFirstDescendant(tree, 'body')
  if (!body) return null

  const binMap = new Map<string, string>()
  for (const bin of collectDescendants(tree, 'bindata')) {
    const name = bin.attrs.name
    const b64 = textContent(bin).replace(/\s+/g, '')
    if (name && b64) {
      binMap.set(name, `data:${guessImageMime(name)};base64,${b64}`)
    }
  }

  const bodyHtml = renderBlocks(body, binMap)
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${bodyHtml}</body></html>`
}
