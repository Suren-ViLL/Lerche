import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readdir, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import type { SavePdfRequest } from '../shared/ipc'

export const PDF_DRAFT_ROOT_NAME = 'lerche-pdf-drafts'

const PROCESS_DIRECTORY_NAME = /^(\d+)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DRAFT_FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/i
const RETRYABLE_UNLINK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

export interface PdfDraftReservation {
  readonly reservationId: string
  readonly suggestedPath: string
}

export interface PdfDraftAttachment extends PdfDraftReservation {
  readonly tempPath: string
  readonly tempDir: string
}

const normalizePathKey = (path: string, caseInsensitive: boolean): string => {
  const resolved = resolve(path)
  return caseInsensitive ? resolved.toLowerCase() : resolved
}

export function normalizePdfDraftTarget(picked: string): string {
  return /\.pdf$/i.test(picked) ? picked : `${picked}.pdf`
}

/**
 * In-memory registry of unsaved blank PDF drafts and in-flight path reservations.
 * Reservations happen synchronously before any async PDF generation or file write,
 * guaranteeing concurrent "New PDF" triggers pick distinct suggested filenames.
 */
export class PdfDraftStore {
  private readonly caseInsensitive: boolean
  private readonly reservations = new Map<string, { suggestedPath: string; key: string }>()
  private readonly byWc = new Map<number, PdfDraftAttachment>()
  private readonly byTempKey = new Map<string, number>()

  constructor(caseInsensitive = process.platform === 'win32' || process.platform === 'darwin') {
    this.caseInsensitive = caseInsensitive
  }

  private keyOf(path: string): string {
    return normalizePathKey(path, this.caseInsensitive)
  }

  isSuggestedPathTaken(candidate: string): boolean {
    const key = this.keyOf(candidate)
    for (const entry of this.reservations.values()) {
      if (entry.key === key) return true
    }
    return false
  }

  /**
   * Reserve a unique suggested save path synchronously before async file creation.
   * Never mutates the target folder on disk; avoids both existing files and any
   * other reserved or open unsaved PDF drafts.
   */
  reserveSuggestedPath(
    dir: string,
    fileName: string,
    exists: (path: string) => boolean,
  ): PdfDraftReservation {
    const ext = extname(fileName)
    const stem = ext ? fileName.slice(0, -ext.length) : fileName
    let suggestedPath = join(dir, fileName)
    for (let i = 2; exists(suggestedPath) || this.isSuggestedPathTaken(suggestedPath); i++) {
      suggestedPath = join(dir, `${stem} ${i}${ext}`)
    }
    const reservationId = randomUUID()
    this.reservations.set(reservationId, {
      suggestedPath,
      key: this.keyOf(suggestedPath),
    })
    return { reservationId, suggestedPath }
  }

  releaseReservation(reservationId: string): void {
    this.reservations.delete(reservationId)
  }

  attachDraft(wcId: number, draft: PdfDraftAttachment): void {
    if (!this.reservations.has(draft.reservationId)) {
      this.reservations.set(draft.reservationId, {
        suggestedPath: draft.suggestedPath,
        key: this.keyOf(draft.suggestedPath),
      })
    }
    this.byWc.set(wcId, draft)
    this.byTempKey.set(this.keyOf(draft.tempPath), wcId)
  }

  getDraftByWc(wcId: number): PdfDraftAttachment | undefined {
    return this.byWc.get(wcId)
  }

  getDraftByTempPath(tempPath: string): PdfDraftAttachment | undefined {
    const wcId = this.byTempKey.get(this.keyOf(tempPath))
    return wcId === undefined ? undefined : this.byWc.get(wcId)
  }

  isUnsavedDraft(wcId: number): boolean {
    return this.byWc.has(wcId)
  }

  getSuggestedPath(wcId: number): string | undefined {
    return this.byWc.get(wcId)?.suggestedPath
  }

  promoteDraft(wcId: number): PdfDraftAttachment | undefined {
    return this.removeDraft(wcId)
  }

  discardDraft(wcId: number): PdfDraftAttachment | undefined {
    return this.removeDraft(wcId)
  }

  private removeDraft(wcId: number): PdfDraftAttachment | undefined {
    const draft = this.byWc.get(wcId)
    if (!draft) return undefined
    this.byWc.delete(wcId)
    this.byTempKey.delete(this.keyOf(draft.tempPath))
    this.reservations.delete(draft.reservationId)
    return draft
  }
}

let processDraftDirPromise: Promise<string> | null = null
let processDraftRoot: string | null = null

export async function createPdfDraftBackingFile(
  tempRoot: string,
  bytes: Uint8Array,
  pid = process.pid,
): Promise<{ tempPath: string; tempDir: string }> {
  const root = join(tempRoot, PDF_DRAFT_ROOT_NAME)
  if (!processDraftDirPromise || processDraftRoot !== root) {
    processDraftRoot = root
    const dir = join(root, `${pid}-${randomUUID()}`)
    processDraftDirPromise = mkdir(dir, { recursive: true }).then(() => dir)
  }
  let tempDir: string
  try {
    tempDir = await processDraftDirPromise
    await mkdir(tempDir, { recursive: true })
  } catch (err) {
    processDraftDirPromise = null
    processDraftRoot = null
    throw err
  }
  const tempPath = join(tempDir, `${randomUUID()}.pdf`)
  await writeFile(tempPath, bytes)
  return { tempPath, tempDir }
}

const isDirectSafeChild = (targetPath: string, parentDir: string, pattern: RegExp): boolean => {
  const resolvedParent = resolve(parentDir)
  const resolvedTarget = resolve(targetPath)
  return resolve(dirname(resolvedTarget)) === resolvedParent && pattern.test(basename(resolvedTarget))
}

async function isRealRegularDir(path: string): Promise<boolean> {
  const info = await lstat(path).catch(() => null)
  return Boolean(info && info.isDirectory() && !info.isSymbolicLink())
}

async function isRealRegularFile(path: string): Promise<boolean> {
  const info = await lstat(path).catch(() => null)
  return Boolean(info && info.isFile() && !info.isSymbolicLink())
}

const delay = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Safely delete a single PDF draft backing file (and its process directory if empty).
 * Verifies exact ownership under `<tempRoot>/lerche-pdf-drafts/<pid>-<uuid>/<uuid>.pdf`,
 * refuses symlinks/reparse points, and retries briefly on Windows file lock contention.
 */
export async function cleanupPdfDraftFile(
  tempPath: string,
  tempDir: string,
  tempRoot: string,
  retryDelayMs = 100,
): Promise<boolean> {
  const root = join(tempRoot, PDF_DRAFT_ROOT_NAME)
  if (!isDirectSafeChild(tempDir, root, PROCESS_DIRECTORY_NAME)) return false
  if (!isDirectSafeChild(tempPath, tempDir, DRAFT_FILE_NAME)) return false
  if (!(await isRealRegularDir(root)) || !(await isRealRegularDir(tempDir))) return false
  if (!(await isRealRegularFile(tempPath))) {
    await rmdir(tempDir).catch(() => undefined)
    return false
  }
  let removed = false
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await rm(tempPath, { force: true })
      removed = true
      break
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      if (!code || !RETRYABLE_UNLINK_CODES.has(code) || attempt === 2) break
      await delay(retryDelayMs * (attempt + 1))
    }
  }
  // Remove the process directory only if no sibling drafts remain inside it.
  await rmdir(tempDir).catch(() => undefined)
  return removed
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException | undefined)?.code === 'EPERM'
  }
}

/**
 * Startup sweep of dead-process PDF draft directories under `<tempRoot>/lerche-pdf-drafts`.
 * Refuses symlinks/reparse points and never removes directories belonging to live processes.
 */
export async function cleanupStalePdfDraftDirs(
  tempRoot: string,
  currentPid = process.pid,
  isPidAlive: (pid: number) => boolean = defaultIsPidAlive,
): Promise<string[]> {
  const root = join(tempRoot, PDF_DRAFT_ROOT_NAME)
  if (!(await isRealRegularDir(root))) return []
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const removed: string[] = []
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue
    const match = PROCESS_DIRECTORY_NAME.exec(entry.name)
    if (!match) continue
    const pid = Number(match[1])
    if (pid === currentPid || isPidAlive(pid)) continue
    const candidate = join(root, entry.name)
    if (!(await isRealRegularDir(candidate))) continue
    await rm(candidate, { recursive: true, force: true }).catch(() => undefined)
    removed.push(candidate)
  }
  return removed
}

/** True when a SavePdfRequest carries any user modification over the source bytes. */
export function hasPdfRequestEdits(request: SavePdfRequest): boolean {
  return Boolean(
    request.markups.length > 0 ||
      request.drawings.length > 0 ||
      request.formValues.length > 0 ||
      request.stamps.length > 0 ||
      request.annotDeletes?.length ||
      request.noteEdits?.length ||
      request.textEdits?.length ||
      request.textInserts?.length ||
      request.imageEdits?.length ||
      request.staticFormFills?.length ||
      request.formFields?.length ||
      request.blankPages?.length ||
      request.formWidgetEdits?.length ||
      request.rotations?.length ||
      request.deletedPages?.length ||
      request.pageOrder !== undefined ||
      request.metadata !== undefined ||
      request.protectionDirty ||
      request.encryption !== undefined ||
      (request.outline !== undefined && request.outline !== null) ||
      request.attachments !== undefined ||
      request.redactions?.length,
  )
}
