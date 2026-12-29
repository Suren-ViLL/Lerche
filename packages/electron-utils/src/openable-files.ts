/**
 * Every extension the suite opens, by the app family that takes it. The open
 * route, the open dialog, launch arguments, drops, the folder tree and the
 * sidebar filters all derive from this table, so a format is added once.
 */
export const OPENABLE_FAMILIES = {
  docx: ['docx', 'docm', 'dotx', 'dotm', 'doc', 'dot', 'rtf', 'wps', 'wpt', 'odt', 'ott', 'hwpx'],
  xlsx: ['xlsx', 'xlsm', 'xltx', 'xltm', 'xls', 'xlt', 'et', 'ett', 'csv', 'tsv', 'ods', 'ots'],
  pptx: ['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'ppt', 'pps', 'pot', 'dps', 'dpt', 'odp', 'otp'],
  pdf: ['pdf'],
  md: ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdx', 'txt', 'json', 'xml', 'yaml', 'yml', 'ini', 'toml', 'log', 'conf'],
  html: ['html', 'htm', 'xhtml', 'mht', 'mhtml', 'svg'],
  whiteboard: ['board', 'whiteboard', 'vsdx', 'vsdm'],
} as const satisfies Record<string, readonly string[]>

export type OpenableFamily = keyof typeof OPENABLE_FAMILIES

export const OPENABLE_EXTENSIONS: readonly string[] = Object.values(OPENABLE_FAMILIES).flat()

/** Recognized formats nothing opens: they get an explanation instead of silence. */
export const KNOWN_UNSUPPORTED_EXTENSIONS: readonly string[] = [
  'xlsb',
  'pages',
  'key',
  'numbers',
  'vsd',
  'hwp',
]

export function extensionPattern(extensions: readonly string[]): RegExp {
  return new RegExp(`\\.(${extensions.join('|')})$`, 'i')
}
