/**
 * The documents the Docs app opens. `.odt`/`.ott`, legacy Word `.doc`/`.dot`
 * and `.hwp`/`.hwpx` arrive through the import filter, which converts a copy —
 * the same route the shell takes — so the standalone argv route, the
 * external-open guard and the open dialog's picker filter all read this one
 * list instead of drifting apart.
 */

export const OPENABLE_DOC_EXTENSIONS = [
  'docx',
  'docm',
  'dotx',
  'dotm',
  'doc',
  'dot',
  'rtf',
  'wps',
  'wpt',
  'odt',
  'ott',
  'hwpx',
  'hwp',
] as const

const OPENABLE_DOC_PATTERN = new RegExp(`\\.(${OPENABLE_DOC_EXTENSIONS.join('|')})$`, 'i')

export function isOpenableDocPath(path: string): boolean {
  return OPENABLE_DOC_PATTERN.test(path.trim())
}

/** Which import filter converts a non-native openable document. */
export type DocImportKind = 'odf' | 'word97' | 'hwp'

/**
 * The import filter an openable document needs: legacy Word 97-2003
 * `.doc`/`.dot`/`.rtf`/`.wps`/`.wpt` through doc2docx (with content sniffing),
 * ODF text through odf2ooxml; native OOXML `.docx`/`.docm`/`.dotx`/`.dotm`
 * returns null (unless content sniffing detects a disguised non-ZIP file).
 */
export function docImportKindForPath(path: string): DocImportKind | null {
  const extension = path
    .trim()
    .toLowerCase()
    .match(/\.([a-z0-9]+)$/)?.[1]
  if (extension === 'odt' || extension === 'ott') return 'odf'
  if (
    extension === 'doc' ||
    extension === 'dot' ||
    extension === 'rtf' ||
    extension === 'wps' ||
    extension === 'wpt'
  ) {
    return 'word97'
  }
  if (extension === 'hwp' || extension === 'hwpx') return 'hwp'
  return null
}

export function findOpenableDocPath(argv: readonly string[]): string | null {
  return (
    argv.find((arg) => {
      const value = arg.trim()
      return value.length > 0 && !value.startsWith('-') && isOpenableDocPath(value)
    }) ?? null
  )
}
