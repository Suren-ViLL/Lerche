// Large offline demos can carry an entire archive on one JSON script line.
// Only elide inert, single-line payloads without '<' (no markup or closing tag).
// The original text remains the authority for edits, saves and exports.
export function embeddedData(text: string): { from: number; to: number } | null {
  const min = 2 * 1024 * 1024
  if (text.length < min) return null
  const open = /<script\b[^<>\r\n]{0,512}?\btype\s*=\s*["']application\/json["'][^<>\r\n]{0,512}>/gi
  while (open.exec(text)) {
    const from = open.lastIndex
    const to = text.indexOf('<', from)
    if (to - from < min || !/^<\/script\s*>/i.test(text.slice(to, to + 32))) continue
    if (!/^[\[{]/.test(text[from]!) || /[\r\n]/.test(text.slice(from, to))) continue
    return { from, to }
  }
  return null
}
