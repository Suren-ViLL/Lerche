import JSZip from 'jszip'
import { addChart, openPptx, savePptx } from './index'
import { createBlankPptx } from './blank'

// Only these internal definitions can reach the XML writer. Nothing is read from a user path.
const themes = [
  ['季度经营复盘', 'BUSINESS REVIEW', '102C46', '57E1BD', '12675B', '核心指标', '目标完成情况', '增长来自哪里', '需要解决的问题', '下季度行动', '确认资源与负责人'],
  ['项目进度汇报', 'PROJECT UPDATE', '33285D', 'FFB776', '693AB0', '交付范围', '里程碑进度', '本期交付', '延期风险', '接下来两周', '需要协调的事项'],
  ['课程教学设计', 'LESSON PLAN', '18473B', 'E4EF88', '277257', '学习目标', '课堂时间安排', '概念与例子', '小组练习', '课后巩固', '今天学到了什么'],
  ['研究开题答辩', 'RESEARCH PLAN', '522738', 'FFC5A8', 'A44144', '研究问题', '样本构成', '研究路径', '方法与局限', '研究进度', '讨论与提问'],
] as const
type Theme = (typeof themes)[number]
const key = (t: Theme) => t[0] + '.lerche'
export function starterGallery() {
  return themes.map((t) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#${t[2]}"/><path d="M20 36h42M20 146h278" stroke="#${t[3]}" stroke-width="2"/><text x="20" y="92" fill="white" font-family="Microsoft YaHei,sans-serif" font-weight="bold" font-size="26">${t[0]}</text><text x="20" y="116" fill="#${t[3]}" font-family="Arial" font-size="10">${t[1]}</text><circle cx="267" cy="63" r="31" fill="none" stroke="#${t[3]}" stroke-width="14"/></svg>`
    return { name: key(t), thumbnail: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') }
  })
}

const solid = (c: string) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`
const unit = (n: number) => Math.round(n * 12700)
function compose(t: Theme, i: number, blank: string) {
  let id = 1
  const dark = i === 0 || i === 6
  const [, label, ink, pop, accent] = t
  const head = dark ? 'FFFFFF' : ink
  const mark = dark ? pop : accent
  let body = ''
  function box(x: number, y: number, w: number, h: number, color: string, text = '', size = 18, bold = false, geometry = 'rect') {
    const content = text ? `<p:txBody><a:bodyPr lIns="0" rIns="0" tIns="0" bIns="0" anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="${100 * size}" b="${bold ? 1 : 0}">${solid(color)}<a:latin typeface="Arial"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</a:t></a:r></a:p></p:txBody>` : ''
    body += `<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Element ${id}"/><p:cNvSpPr${text ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${unit(x)}" y="${unit(y)}"/><a:ext cx="${unit(w)}" cy="${unit(h)}"/></a:xfrm><a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom>${text ? '<a:noFill/>' : solid(color)}<a:ln><a:noFill/></a:ln></p:spPr>${content}</p:sp>`
  }
  box(56, 34, 600, 22, mark, label, 13, true)
  box(832, 34, 84, 22, mark, '0' + (i + 1) + ' / 07', 13)
  box(56, 475, 848, 2, mark)
  box(56, 484, 650, 28, head, t[0], 12)
  const title = i ? t[i + 4]! : t[0]
  if (dark) {
    box(56, 182, 638, 90, head, title, 48, true)
    box(56, 280, 606, 54, mark, i ? '下一步  /  联系方式' : '汇报人  /  部门  /  日期', 21)
    box(703, 133, 195, 195, mark, '', 0, false, 'ellipse')
    box(744, 174, 113, 113, ink, '', 0, false, 'ellipse')
  } else {
    box(56, 72, 844, 66, ink, title, 35, true)
    const labels = [
      ['背景', '重点', '预期结果'], ['第一组', '第二组', '第三组'],
      ['起点', '过程', '结果'], ['主要问题', '影响范围', '应对措施'], ['第一阶段', '第二阶段', '第三阶段'],
    ][i - 1]!
    for (let j = 0; j < 3; j++) {
      const x = 56 + 288 * j, y = 174 + 85 * j
      if (i === 2) break
      if (i === 4) {
        box(56, y, 6, 50, accent)
        box(82, y, 170, 50, ink, labels[j]!, 22, true)
        box(276, y, 560, 50, ink, '填写说明和具体示例', 19)
      } else {
        if (i === 5) box(x, 209, j === 2 ? 260 : 288, 4, accent)
        box(x, 166, 246, 38, accent, '0' + (j + 1), 18, true)
        if (i !== 5) box(x, 209, 248, 4, accent)
        box(x, 231, 264, 56, ink, labels[j]!, 24, true)
        box(x, 300, 248, 102, ink, i === 5 ? '日期、任务及负责人' : '点击编辑要点和示例', 17)
      }
    }
    if (i === 2) box(56, 417, 800, 38, accent, '示例数据  /  选择图表并编辑数据，替换数值后注明来源', 14)
  }
  return blank.replace('<p:spTree>', `<p:bg><p:bgPr>${solid(dark ? ink : 'FFFFFF')}<a:effectLst/></p:bgPr></p:bg><p:spTree>`).replace('</p:spTree>', body + '</p:spTree>')
}

export async function starterDeck(name: string) {
  const theme = themes.find((t) => key(t) === name)
  if (!theme) return null
  const zip = await JSZip.loadAsync(await createBlankPptx())
  const read = (s: string) => zip.file(s)!.async('string')
  const pres = 'ppt/presentation.xml', rels = 'ppt/_rels/presentation.xml.rels', types = '[Content_Types].xml'
  const blank = await read('ppt/slides/slide1.xml')
  const link = await read('ppt/slides/_rels/slide1.xml.rels')
  let ids = '', refs = '', overrides = ''
  for (let n = 1; n <= 7; n++) {
    zip.file(`ppt/slides/slide${n}.xml`, compose(theme, n - 1, blank))
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, link)
    if (n === 1) continue
    ids += `<p:sldId id="${255 + n}" r:id="rId${n + 1}"/>`
    refs += `<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/>`
    overrides += `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
  }
  zip.file(pres, (await read(pres)).replace('</p:sldIdLst>', ids + '</p:sldIdLst>'))
  zip.file(rels, (await read(rels)).replace('</Relationships>', refs + '</Relationships>'))
  zip.file(types, (await read(types)).replace('</Types>', overrides + '</Types>'))
  const opened = await openPptx(await zip.generateAsync({ type: 'uint8array' }))
  const chart = addChart(opened, 2, {
    kind: 'bar', barDir: 'bar',
    categories: ['第一组', '第二组', '第三组'],
    series: [{ name: '占比（%）', values: [80, 60, 40] }],
    colorScheme: ['#' + theme[4]],
    offset: { x: unit(56), y: unit(146), cx: unit(848), cy: unit(262) },
  })
  if (!chart) throw new Error('Failed to create starter chart')
  return savePptx(opened)
}

