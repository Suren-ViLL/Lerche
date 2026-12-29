/**
 * Headless export host: the single entry every dialog-free export path can be
 * driven through without a visible editor window.
 *
 *   <app binary> --headless-export <input> --to <format> --out <path> [--json]
 *
 * Routing is by input extension; each editor module owns the hidden-window
 * export of its own format and reuses the very same renderer pipeline the
 * File menu uses, so GUI and CLI output cannot drift.
 */
import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'

import {
  HEADLESS_EXIT,
  HEADLESS_SUPPORTED_EXTENSIONS,
  HEADLESS_TARGETS,
  headlessModuleFor,
  type HeadlessExportFormat,
  type HeadlessExportModule,
  type HeadlessExportOutcome,
  type HeadlessExportRequest,
} from '@lerche/electron-utils'

type HeadlessFailure = Extract<HeadlessExportOutcome, { ok: false }>

/** Per-module hidden-window exporters, injected so this file stays testable. */
export type HeadlessExporters = Record<
  HeadlessExportModule,
  (input: string, outPath: string, format: HeadlessExportFormat) => Promise<void>
>

/** Disk probes, injected so the host is testable without touching the filesystem. */
export interface HeadlessFs {
  exists(path: string): boolean
  isFile(path: string): boolean
  /** Canonical path (symlinks resolved); the input itself when it cannot be resolved. */
  realpath?(path: string): string
  mtimeMs?(path: string): number
  size?(path: string): number
  /** Read up to `maxBytes` from the start of a file for container-signature checks. */
  readHead?(path: string, maxBytes: number): Uint8Array | null
  rename?(from: string, to: string): void
  unlink?(path: string): void
}

const realFs: HeadlessFs = {
  exists: existsSync,
  isFile: (path) => statSync(path).isFile(),
  realpath: (path) => {
    try {
      return realpathSync.native(path)
    } catch {
      return path
    }
  },
  mtimeMs: (path) => statSync(path).mtimeMs,
  size: (path) => statSync(path).size,
  readHead: (path, maxBytes) => {
    let fd: number | null = null
    try {
      fd = openSync(path, 'r')
      const buf = Buffer.alloc(maxBytes)
      const bytesRead = readSync(fd, buf, 0, maxBytes, 0)
      return buf.subarray(0, bytesRead)
    } catch {
      return null
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd)
        } catch {
          // ignore
        }
      }
    }
  },
  rename: renameSync,
  unlink: (path) => rmSync(path, { force: true }),
}

/** The output may not exist yet, so only its directory is canonicalised. */
function canonical(path: string, fs: HeadlessFs): string {
  const real = fs.realpath ?? ((p: string) => p)
  const full = fs.exists(path) ? real(path) : join(real(dirname(path)), basename(path))
  return process.platform === 'win32' ? full.toLowerCase() : full
}

/** mtime granularity on FAT/exFAT is 2 s, so a fresh write may stamp slightly before `start`. */
const MTIME_SLACK_MS = 2_000

/** Office/container formats that cannot legally be 0 bytes (OS "New" placeholders must not overwrite valid PDFs). */
const NON_EMPTY_CONTAINER_EXTS = new Set([
  '.docx', '.docm', '.dotx', '.dotm', '.doc', '.dot', '.odt', '.ott', '.hwpx', '.wps', '.wpt', '.rtf',
  '.xlsx', '.xlsm', '.xltx', '.xltm', '.xls', '.xlt', '.ods', '.ots', '.et', '.ett',
  '.pptx', '.pptm', '.ppsx', '.ppsm', '.potx', '.potm', '.ppt', '.pps', '.pot', '.odp', '.otp', '.dps', '.dpt',
])

/** OOXML spreadsheet extensions that must start with a ZIP (OOXML) or OLE2/CFB (encrypted OOXML) signature in batch headless export. */
const STRICT_OOXML_SPREADSHEET_EXTS = new Set(['.xlsx', '.xlsm', '.xltx', '.xltm'])

function hasSpreadsheetContainerSignature(head: Uint8Array): boolean {
  const isZip =
    head.length >= 4 &&
    head[0] === 0x50 &&
    head[1] === 0x4b &&
    ((head[2] === 0x03 && head[3] === 0x04) ||
      (head[2] === 0x05 && head[3] === 0x06) ||
      (head[2] === 0x07 && head[3] === 0x08))
  if (isZip) return true
  const isOle2 =
    head.length >= 8 &&
    head[0] === 0xd0 &&
    head[1] === 0xcf &&
    head[2] === 0x11 &&
    head[3] === 0xe0 &&
    head[4] === 0xa1 &&
    head[5] === 0xb1 &&
    head[6] === 0x1a &&
    head[7] === 0xe1
  return isOle2
}

/** Checks a caller-supplied path pair before any window is created. */
export function validateHeadlessPaths(
  request: HeadlessExportRequest,
  fs: HeadlessFs = realFs,
): { ok: true; input: string; outPath: string; module: HeadlessExportModule } | HeadlessFailure {
  const input = resolve(request.input)
  if (!fs.exists(input)) {
    return { ok: false, code: HEADLESS_EXIT.inputError, message: `input file not found: ${input}` }
  }
  if (!fs.isFile(input)) {
    return { ok: false, code: HEADLESS_EXIT.inputError, message: `input is not a file: ${input}` }
  }
  const module = headlessModuleFor(input)
  if (!module) {
    return {
      ok: false,
      code: HEADLESS_EXIT.inputError,
      message: `cannot export ${input} (supported inputs: ${HEADLESS_SUPPORTED_EXTENSIONS})`,
    }
  }
  const ext = extname(input).toLowerCase()
  if (fs.size && NON_EMPTY_CONTAINER_EXTS.has(ext) && fs.size(input) === 0) {
    return {
      ok: false,
      code: HEADLESS_EXIT.inputError,
      message: `input file is empty (0 bytes) and cannot be exported: ${input}`,
    }
  }
  if (fs.readHead && STRICT_OOXML_SPREADSHEET_EXTS.has(ext)) {
    const head = fs.readHead(input, 8)
    if (!head || !hasSpreadsheetContainerSignature(head)) {
      return {
        ok: false,
        code: HEADLESS_EXIT.inputError,
        message: `input spreadsheet is not a valid OOXML/ZIP or encrypted OLE2 workbook: ${input}`,
      }
    }
  }
  if (!HEADLESS_TARGETS[module].includes(request.targetFormat)) {
    return {
      ok: false,
      code: HEADLESS_EXIT.badArgs,
      message: `cannot export ${input} to ${request.targetFormat} (this input supports: ${HEADLESS_TARGETS[module].join(', ')})`,
    }
  }
  const outPath = resolve(request.outPath)
  if (!fs.exists(dirname(outPath))) {
    return {
      ok: false,
      code: HEADLESS_EXIT.badArgs,
      message: `output directory does not exist: ${dirname(outPath)}`,
    }
  }
  if (fs.exists(outPath) && !fs.isFile(outPath)) {
    return {
      ok: false,
      code: HEADLESS_EXIT.badArgs,
      message: `output path is a directory: ${outPath}`,
    }
  }
  if (canonical(input, fs) === canonical(outPath, fs)) {
    return {
      ok: false,
      code: HEADLESS_EXIT.badArgs,
      message: `output path must differ from the input: ${outPath}`,
    }
  }
  return { ok: true, input, outPath, module }
}

/**
 * Runs one export end to end. Returns the outcome instead of throwing so the
 * caller can render the envelope and pick the exit code in one place.
 */
export async function runHeadlessExport(
  request: HeadlessExportRequest,
  exporters: HeadlessExporters,
  fs: HeadlessFs = realFs,
): Promise<HeadlessExportOutcome> {
  const checked = validateHeadlessPaths(request, fs)
  if (!checked.ok) return checked

  // Atomic staged write when the filesystem supports rename: export to a unique
  // temp target in the output directory, verify existence & non-empty size,
  // then commit by rename so a silent no-op exporter can never pass off a
  // pre-existing file (even < 2 s old) as freshly written, and failed exports
  // leave any prior destination file untouched.
  if (fs.rename) {
    const ext = extname(checked.outPath)
    const stagedPath = join(
      dirname(checked.outPath),
      `.lerche-export-${process.pid}-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`,
    )
    const cleanup = (): void => {
      try {
        if (fs.exists(stagedPath)) fs.unlink?.(stagedPath)
      } catch {
        // Best-effort cleanup of temp file
      }
    }
    try {
      await exporters[checked.module](checked.input, stagedPath, request.targetFormat)
    } catch (err) {
      cleanup()
      return {
        ok: false,
        code: HEADLESS_EXIT.conversionFailure,
        message: err instanceof Error ? err.message : String(err),
      }
    }
    if (!fs.exists(stagedPath) || !fs.isFile(stagedPath)) {
      cleanup()
      return {
        ok: false,
        code: HEADLESS_EXIT.conversionFailure,
        message: `export reported success but wrote no file at ${checked.outPath}`,
      }
    }
    if (fs.size && fs.size(stagedPath) <= 0) {
      cleanup()
      return {
        ok: false,
        code: HEADLESS_EXIT.conversionFailure,
        message: `export reported success but wrote an empty file at ${checked.outPath}`,
      }
    }
    try {
      fs.rename(stagedPath, checked.outPath)
    } catch (err) {
      cleanup()
      return {
        ok: false,
        code: HEADLESS_EXIT.conversionFailure,
        message: err instanceof Error ? err.message : String(err),
      }
    }
    return { ok: true, input: checked.input, outPath: checked.outPath }
  }

  const startedAt = Date.now()
  try {
    await exporters[checked.module](checked.input, checked.outPath, request.targetFormat)
  } catch (err) {
    return {
      ok: false,
      code: HEADLESS_EXIT.conversionFailure,
      message: err instanceof Error ? err.message : String(err),
    }
  }
  if (!fs.exists(checked.outPath) || !fs.isFile(checked.outPath)) {
    return {
      ok: false,
      code: HEADLESS_EXIT.conversionFailure,
      message: `export reported success but wrote no file at ${checked.outPath}`,
    }
  }
  if (fs.mtimeMs && fs.mtimeMs(checked.outPath) < startedAt - MTIME_SLACK_MS) {
    return {
      ok: false,
      code: HEADLESS_EXIT.conversionFailure,
      message: `export reported success but left a stale file at ${checked.outPath}`,
    }
  }
  return { ok: true, input: checked.input, outPath: checked.outPath }
}
