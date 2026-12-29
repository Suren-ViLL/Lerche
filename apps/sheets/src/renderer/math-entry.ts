/** Only used when editing a formula, never when loading a workbook or plain text. */
const symbols: Record<string, string> = {
  '×': '*',
  '÷': '/',
  '−': '-',
  '≤': '<=',
  '≥': '>=',
  '≠': '<>',
  '　': ' ',
}
const width = /[Ａ-Ｚａ-ｚ０-９＝＋－＊／＾％（），：．＄＆＜＞！；＃＠]/
const closing: Record<string, string> = {
  '"': '"',
  "'": "'",
  '“': '”',
  '‘': '’',
  '＂': '＂',
  '＇': '＇',
}

export function normalizeMathEntry(text: string): string {
  if (!/^[=＝+\-＋－−]/.test(text) || text.length < 2 || !/[^\x00-\x7F]/.test(text)) return text
  let out = ''
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '[') depth++
    if (depth) {
      out += ch
      if (ch === "'" && /[\[\]'#@]/.test(text[i + 1] ?? '')) out += text[++i]
      else if (ch === ']') depth--
      continue
    }
    const end = closing[ch]
    if (end) {
      const delim = /['‘＇]/.test(ch) ? "'" : '"'
      let j = i + 1
      while (j < text.length) {
        if (text[j] !== end) {
          j++
          continue
        }
        if (text[j + 1] === end) {
          j += 2
          continue
        }
        break
      }
      if (j === text.length) return out + text.slice(i)
      const content = text.slice(i + 1, j)
      out += delim + (end === delim ? content : content.replaceAll(delim, delim + delim)) + delim
      i = j
      continue
    }
    out += symbols[ch] ?? (width.test(ch) ? String.fromCharCode(ch.charCodeAt(0) - 0xfee0) : ch)
  }
  return out
}
