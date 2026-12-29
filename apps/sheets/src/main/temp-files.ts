import { lstat, readdir, rm, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

export const PASTED_FILE_TTL_MS = 7 * 24 * 60 * 60 * 1000

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'
const SESSION_SNAPSHOT_NAME = new RegExp(`^${UUID}\\.xlsx$`, 'i')
const IMPORT_DIRECTORY_NAME = new RegExp(`^${UUID}$`, 'i')
const PROCESS_DIRECTORY_NAME = new RegExp(`^([0-9]+)-${UUID}$`, 'i')
const OWNED_PASTED_FILE = /^pasted-[0-9]{8}-[0-9]{6}-[0-9]+\.(?:png|jpe?g|gif|webp)$/i
const RETRYABLE_UNLINK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

export interface SessionTemporaryResources {
  readonly snapshotPath: string
  readonly importTempDir?: string | undefined
}

interface CleanupSessionResourcesOptions extends SessionTemporaryResources {
  readonly tempRoot: string
  readonly closeSidecar: () => Promise<unknown>
  readonly retryDelayMs?: number
}

function isDirectOwnedChild(path: string, parent: string, namePattern: RegExp): boolean {
  const resolvedPath = resolve(path)
  return dirname(resolvedPath) === resolve(parent) && namePattern.test(basename(resolvedPath))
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

async function removeFileWithRetry(path: string, retryDelayMs: number): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await rm(path, { force: true })
      return true
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      if (!code || !RETRYABLE_UNLINK_CODES.has(code) || attempt === 2) return false
      await delay(retryDelayMs * (attempt + 1))
    }
  }
  return false
}

/**
 * Close the sidecar first, remove its snapshot second, then remove a converted
 * CSV/XLS directory. Accepts both the current two-level process-scoped layout
 * (`<temp>/lerche-sheets-sessions/<pid>-<uuid>/<uuid>.xlsx`) and the legacy
 * one-level layout (`<temp>/lerche-sheets-sessions/<uuid>.xlsx`), refusing any
 * symlink or reparse point along the path.
 */
export async function cleanupSessionResources(
  options: CleanupSessionResourcesOptions,
): Promise<void> {
  try {
    await options.closeSidecar()
  } catch {
    // Continue with owned temp cleanup even when the sidecar is already gone.
  }
  const retryDelayMs = options.retryDelayMs ?? 100
  const snapshotRoot = join(options.tempRoot, 'lerche-sheets-sessions')
  const resolvedSnapshot = resolve(options.snapshotPath)
  const snapshotParent = dirname(resolvedSnapshot)
  const isTwoLevel =
    isDirectOwnedChild(snapshotParent, snapshotRoot, PROCESS_DIRECTORY_NAME) &&
    isDirectOwnedChild(resolvedSnapshot, snapshotParent, SESSION_SNAPSHOT_NAME)
  const isOneLevel = isDirectOwnedChild(resolvedSnapshot, snapshotRoot, SESSION_SNAPSHOT_NAME)

  if (isTwoLevel || isOneLevel) {
    const rootOk = await isRealRegularDir(snapshotRoot)
    const parentOk = !isTwoLevel || (await isRealRegularDir(snapshotParent))
    if (rootOk && parentOk && (await isRealRegularFile(resolvedSnapshot))) {
      await removeFileWithRetry(resolvedSnapshot, retryDelayMs)
    }
    if (isTwoLevel && rootOk && parentOk) {
      // Remove the process directory only if no sibling snapshots remain.
      await rmdir(snapshotParent).catch(() => undefined)
    }
  }
  if (options.importTempDir !== undefined) {
    await cleanupImportTempDirectory(options.tempRoot, options.importTempDir)
  }
}

export async function cleanupImportTempDirectory(
  tempRoot: string,
  importTempDir: string,
): Promise<void> {
  // The copy of a protected workbook lies among the snapshots of its process.
  const resolvedTarget = resolve(importTempDir)
  const parent = dirname(resolvedTarget)
  const snapshotRoot = join(tempRoot, 'lerche-sheets-sessions')
  const isUnderProcessDir = isDirectOwnedChild(parent, snapshotRoot, PROCESS_DIRECTORY_NAME)
  const importRoot = isUnderProcessDir ? parent : join(tempRoot, 'lerche-imports')
  if (!isDirectOwnedChild(resolvedTarget, importRoot, IMPORT_DIRECTORY_NAME)) return
  if (isUnderProcessDir && !(await isRealRegularDir(snapshotRoot))) return
  if (!(await isRealRegularDir(importRoot))) return
  if (!(await isRealRegularDir(resolvedTarget))) return
  await rm(resolvedTarget, { recursive: true, force: true }).catch(() => undefined)
  if (isUnderProcessDir) {
    await rmdir(parent).catch(() => undefined)
  }
}

function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException | undefined)?.code !== 'ESRCH'
  }
}

/**
 * Remove abandoned dead-process directories under `<tempRoot>/lerche-sheets-sessions`.
 * Validates the full `<pid>-<uuid>` naming pattern and refuses symlinks/reparse points.
 */
export async function cleanupStaleSessionDirectories(
  tempRoot: string,
  currentPid = process.pid,
  keepDirectoryName?: string,
  isPidAlive: (pid: number) => boolean = defaultIsPidAlive,
): Promise<string[]> {
  const snapshotRoot = join(tempRoot, 'lerche-sheets-sessions')
  if (!(await isRealRegularDir(snapshotRoot))) return []
  const entries = await readdir(snapshotRoot, { withFileTypes: true }).catch(() => [])
  const removed: string[] = []
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue
    if (keepDirectoryName && entry.name === keepDirectoryName) continue
    const match = PROCESS_DIRECTORY_NAME.exec(entry.name)
    if (!match) continue
    const pid = Number(match[1])
    if (pid === currentPid || isPidAlive(pid)) continue
    const candidate = join(snapshotRoot, entry.name)
    if (!(await isRealRegularDir(candidate))) continue
    await rm(candidate, { recursive: true, force: true }).catch(() => undefined)
    removed.push(candidate)
  }
  return removed
}

/**
 * Remove only old regular files created by savePastedImage. Arbitrary files,
 * directories, symlinks, and even similarly named nested paths are untouched.
 */
export async function cleanupExpiredPastedFiles(
  tempRoot: string,
  now = Date.now(),
): Promise<string[]> {
  const dir = join(tempRoot, 'lerche-pasted')
  const cutoff = now - PASTED_FILE_TTL_MS
  const removed: string[] = []
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return removed
  }
  for (const entry of entries) {
    if (!entry.isFile() || !OWNED_PASTED_FILE.test(entry.name)) continue
    const path = join(dir, entry.name)
    try {
      const info = await lstat(path)
      if (!info.isFile() || info.mtimeMs >= cutoff) continue
      await unlink(path)
      removed.push(path)
    } catch {
      // Best-effort startup cleanup; another tab/process may win the race.
    }
  }
  return removed
}
