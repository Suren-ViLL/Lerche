import { randomUUID } from 'node:crypto'
import { existsSync, symlinkSync } from 'node:fs'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  cleanupExpiredPastedFiles,
  cleanupImportTempDirectory,
  cleanupSessionResources,
  cleanupStaleSessionDirectories,
  PASTED_FILE_TTL_MS,
} from '../src/main/temp-files'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lerche-sheets-temp-test-'))
  roots.push(root)
  return root
}

describe('session temporary resources', () => {
  it('removes two-level process-scoped snapshots (<pid>-<uuid>/<uuid>.xlsx) and empty process dir', async () => {
    const root = await tempRoot()
    const processDir = join(root, 'lerche-sheets-sessions', `4711-${randomUUID()}`)
    const importDir = join(root, 'lerche-imports', randomUUID())
    const snapshotPath = join(processDir, `${randomUUID()}.xlsx`)
    await mkdir(importDir, { recursive: true })
    await mkdir(processDir, { recursive: true })
    await writeFile(snapshotPath, 'snapshot')
    await writeFile(join(importDir, 'converted.xlsx'), 'converted')
    let closeObservedOpenFiles = false

    await cleanupSessionResources({
      tempRoot: root,
      snapshotPath,
      importTempDir: importDir,
      retryDelayMs: 5,
      closeSidecar: async () => {
        closeObservedOpenFiles = existsSync(snapshotPath) && existsSync(importDir)
        throw new Error('sidecar already stopped')
      },
    })

    expect(closeObservedOpenFiles).toBe(true)
    expect(existsSync(snapshotPath)).toBe(false)
    expect(existsSync(processDir)).toBe(false)
    expect(existsSync(importDir)).toBe(false)
  })

  it('keeps sibling snapshots in the same process dir intact when closing one workbook', async () => {
    const root = await tempRoot()
    const processDir = join(root, 'lerche-sheets-sessions', `4711-${randomUUID()}`)
    const snapA = join(processDir, `${randomUUID()}.xlsx`)
    const snapB = join(processDir, `${randomUUID()}.xlsx`)
    await mkdir(processDir, { recursive: true })
    await writeFile(snapA, 'a')
    await writeFile(snapB, 'b')

    await cleanupSessionResources({
      tempRoot: root,
      snapshotPath: snapA,
      retryDelayMs: 5,
      closeSidecar: async () => undefined,
    })

    expect(existsSync(snapA)).toBe(false)
    expect(existsSync(snapB)).toBe(true)
    expect(existsSync(processDir)).toBe(true)
  })

  it('still cleans legacy one-level snapshots (<uuid>.xlsx)', async () => {
    const root = await tempRoot()
    const snapshotDir = join(root, 'lerche-sheets-sessions')
    const snapshotPath = join(snapshotDir, `${randomUUID()}.xlsx`)
    await mkdir(snapshotDir, { recursive: true })
    await writeFile(snapshotPath, 'legacy')

    await cleanupSessionResources({
      tempRoot: root,
      snapshotPath,
      retryDelayMs: 5,
      closeSidecar: async () => undefined,
    })

    expect(existsSync(snapshotPath)).toBe(false)
  })

  it('never deletes snapshots or stale dirs through symlinks/junctions', async () => {
    const root = await tempRoot()
    const outsideDir = await tempRoot()
    const victimFile = join(outsideDir, `${randomUUID()}.xlsx`)
    await writeFile(victimFile, 'keep-me')

    const sessionsRoot = join(root, 'lerche-sheets-sessions')
    await mkdir(sessionsRoot, { recursive: true })
    const linkedProcessDir = join(sessionsRoot, `999999-${randomUUID()}`)
    symlinkSync(outsideDir, linkedProcessDir, process.platform === 'win32' ? 'junction' : 'dir')

    await cleanupSessionResources({
      tempRoot: root,
      snapshotPath: join(linkedProcessDir, victimFile.split(/[\\/]/).pop()!),
      retryDelayMs: 5,
      closeSidecar: async () => undefined,
    })
    const swept = await cleanupStaleSessionDirectories(root, process.pid, undefined, () => false)

    expect(swept).toEqual([])
    expect(existsSync(victimFile)).toBe(true)
  })

  it('sweeps only verified dead-PID <pid>-<uuid> directories and ignores bogus or live dirs', async () => {
    const root = await tempRoot()
    const sessionsRoot = join(root, 'lerche-sheets-sessions')
    const deadDir = join(sessionsRoot, `111111-${randomUUID()}`)
    const liveDir = join(sessionsRoot, `222222-${randomUUID()}`)
    const currentDir = join(sessionsRoot, `333333-${randomUUID()}`)
    const bogusDir = join(sessionsRoot, '111111-not-a-uuid')
    await Promise.all([
      mkdir(deadDir, { recursive: true }),
      mkdir(liveDir, { recursive: true }),
      mkdir(currentDir, { recursive: true }),
      mkdir(bogusDir, { recursive: true }),
    ])

    const swept = await cleanupStaleSessionDirectories(
      root,
      333333,
      currentDir.split(/[\\/]/).pop(),
      (pid) => pid === 222222,
    )

    expect(swept).toEqual([deadDir])
    expect(existsSync(deadDir)).toBe(false)
    expect(existsSync(liveDir)).toBe(true)
    expect(existsSync(currentDir)).toBe(true)
    expect(existsSync(bogusDir)).toBe(true)
  })

  it('never recursively deletes an unowned import path', async () => {
    const root = await tempRoot()
    const arbitrary = join(root, 'user-data')
    await mkdir(arbitrary, { recursive: true })
    await writeFile(join(arbitrary, 'keep.txt'), 'keep')

    await cleanupImportTempDirectory(root, arbitrary)

    expect(existsSync(join(arbitrary, 'keep.txt'))).toBe(true)
  })

  it('removes the copy of a protected workbook, which lies among the snapshots', async () => {
    const root = await tempRoot()
    const processDir = join(root, 'lerche-sheets-sessions', `4711-${randomUUID()}`)
    const copy = join(processDir, randomUUID())
    const snapshot = join(processDir, `${randomUUID()}.xlsx`)
    await mkdir(copy, { recursive: true })
    await writeFile(join(copy, 'salaries.xlsx'), 'converted')
    await writeFile(snapshot, 'snapshot of another workbook')

    await cleanupImportTempDirectory(root, processDir)
    expect(existsSync(join(copy, 'salaries.xlsx'))).toBe(true)

    await cleanupImportTempDirectory(root, copy)
    expect(existsSync(copy)).toBe(false)
    expect(existsSync(snapshot)).toBe(true)
  })
})

describe('pasted-image TTL cleanup', () => {
  it('removes only expired app-owned files from the direct pasted temp directory', async () => {
    const root = await tempRoot()
    const pastedDir = join(root, 'lerche-pasted')
    const oldOwned = join(pastedDir, 'pasted-20260101-010203-1.png')
    const recentOwned = join(pastedDir, 'pasted-20260101-010203-2.jpeg')
    const arbitrary = join(pastedDir, 'vacation.png')
    const lookalikeDirectory = join(pastedDir, 'pasted-20260101-010203-3.png')
    const nestedOwned = join(lookalikeDirectory, 'pasted-20260101-010203-4.png')
    await mkdir(lookalikeDirectory, { recursive: true })
    await Promise.all([
      writeFile(oldOwned, 'old'),
      writeFile(recentOwned, 'recent'),
      writeFile(arbitrary, 'user'),
      writeFile(nestedOwned, 'nested'),
    ])
    const now = Date.now()
    const expired = new Date(now - PASTED_FILE_TTL_MS - 60_000)
    await Promise.all([
      utimes(oldOwned, expired, expired),
      utimes(arbitrary, expired, expired),
      utimes(nestedOwned, expired, expired),
    ])

    const removed = await cleanupExpiredPastedFiles(root, now)

    expect(removed).toEqual([oldOwned])
    expect(existsSync(oldOwned)).toBe(false)
    expect(existsSync(recentOwned)).toBe(true)
    expect(existsSync(arbitrary)).toBe(true)
    expect(existsSync(nestedOwned)).toBe(true)
  })
})
