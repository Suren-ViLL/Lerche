import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PDF_DRAFT_ROOT_NAME,
  PdfDraftStore,
  cleanupPdfDraftFile,
  cleanupStalePdfDraftDirs,
  createPdfDraftBackingFile,
  hasPdfRequestEdits,
  normalizePdfDraftTarget,
} from '../src/main/pdf-drafts'
import type { SavePdfRequest } from '../src/shared/ipc'

const tempRoots: string[] = []

function makeTempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lerche-pdf-drafts-test-'))
  tempRoots.push(dir)
  return dir
}

afterEach(() => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

function emptySaveRequest(path: string): SavePdfRequest {
  return {
    path,
    markups: [],
    drawings: [],
    formValues: [],
    stamps: [],
  }
}

describe('PdfDraftStore', () => {
  it('reserves distinct suggested paths for concurrent New PDF calls without touching disk', () => {
    const docsDir = makeTempRoot()
    const store = new PdfDraftStore(true)

    const r1 = store.reserveSuggestedPath(docsDir, 'Untitled PDF.pdf', existsSync)
    const r2 = store.reserveSuggestedPath(docsDir, 'Untitled PDF.pdf', existsSync)
    const r3 = store.reserveSuggestedPath(docsDir, 'Untitled PDF.pdf', existsSync)

    expect(basename(r1.suggestedPath)).toBe('Untitled PDF.pdf')
    expect(basename(r2.suggestedPath)).toBe('Untitled PDF 2.pdf')
    expect(basename(r3.suggestedPath)).toBe('Untitled PDF 3.pdf')
    expect(existsSync(r1.suggestedPath)).toBe(false)
    expect(existsSync(r2.suggestedPath)).toBe(false)
    expect(existsSync(r3.suggestedPath)).toBe(false)
  })

  it('skips existing same-name files on disk and leaves them untouched', () => {
    const docsDir = makeTempRoot()
    const existing = join(docsDir, 'Untitled PDF.pdf')
    writeFileSync(existing, 'existing-content')
    const store = new PdfDraftStore(true)

    const r1 = store.reserveSuggestedPath(docsDir, 'Untitled PDF.pdf', existsSync)
    expect(basename(r1.suggestedPath)).toBe('Untitled PDF 2.pdf')
    expect(readFileSync(existing, 'utf8')).toBe('existing-content')
  })

  it('tracks attach, promote, discard, and frees reserved names once promoted or discarded', () => {
    const docsDir = makeTempRoot()
    const store = new PdfDraftStore(true)
    const r1 = store.reserveSuggestedPath(docsDir, 'Untitled PDF.pdf', existsSync)

    store.attachDraft(101, {
      ...r1,
      tempPath: join(docsDir, 'tmp-a.pdf'),
      tempDir: docsDir,
    })
    expect(store.isUnsavedDraft(101)).toBe(true)
    expect(store.getSuggestedPath(101)).toBe(r1.suggestedPath)

    const discarded = store.discardDraft(101)
    expect(discarded?.reservationId).toBe(r1.reservationId)
    expect(store.isUnsavedDraft(101)).toBe(false)

    // After discarding without saving, the first suggested name is available again
    const r2 = store.reserveSuggestedPath(docsDir, 'Untitled PDF.pdf', existsSync)
    expect(basename(r2.suggestedPath)).toBe('Untitled PDF.pdf')
  })
})

describe('PDF draft backing files & stale cleanup', () => {
  it('creates temp backing file in process-scoped folder and deletes cleanly on discard', async () => {
    const tempRoot = makeTempRoot()
    const { tempPath, tempDir } = await createPdfDraftBackingFile(
      tempRoot,
      new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      424242,
    )
    expect(existsSync(tempPath)).toBe(true)
    expect(tempDir.startsWith(join(tempRoot, PDF_DRAFT_ROOT_NAME))).toBe(true)

    const removed = await cleanupPdfDraftFile(tempPath, tempDir, tempRoot, 5)
    expect(removed).toBe(true)
    expect(existsSync(tempPath)).toBe(false)
    expect(existsSync(tempDir)).toBe(false)
  })

  it('refuses to delete files outside lerche-pdf-drafts or through symlinks/junctions', async () => {
    const tempRoot = makeTempRoot()
    const outsideDir = makeTempRoot()
    const victim = join(outsideDir, '00000000-0000-4000-8000-000000000001.pdf')
    writeFileSync(victim, 'keep-me')

    const draftRoot = join(tempRoot, PDF_DRAFT_ROOT_NAME)
    mkdirSync(draftRoot, { recursive: true })
    const linkDir = join(draftRoot, '999999-00000000-0000-4000-8000-000000000002')
    symlinkSync(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')

    const removedFile = await cleanupPdfDraftFile(
      join(linkDir, '00000000-0000-4000-8000-000000000001.pdf'),
      linkDir,
      tempRoot,
      5,
    )
    expect(removedFile).toBe(false)

    const swept = await cleanupStalePdfDraftDirs(tempRoot, process.pid, () => false)
    expect(swept).toEqual([])
    expect(existsSync(victim)).toBe(true)
  })

  it('sweeps only dead-PID process directories while leaving live-PID directories untouched', async () => {
    const tempRoot = makeTempRoot()
    const draftRoot = join(tempRoot, PDF_DRAFT_ROOT_NAME)
    const deadDir = join(draftRoot, '111111-11111111-1111-4111-8111-111111111111')
    const liveDir = join(draftRoot, '222222-22222222-2222-4222-8222-222222222222')
    const bogusDir = join(draftRoot, 'not-a-pid-dir')
    mkdirSync(deadDir, { recursive: true })
    mkdirSync(liveDir, { recursive: true })
    mkdirSync(bogusDir, { recursive: true })
    writeFileSync(join(deadDir, '33333333-3333-4333-8333-333333333333.pdf'), 'dead')
    writeFileSync(join(liveDir, '44444444-4444-4444-8444-444444444444.pdf'), 'live')

    const swept = await cleanupStalePdfDraftDirs(tempRoot, 999999, (pid) => pid === 222222)
    expect(swept).toEqual([deadDir])
    expect(existsSync(deadDir)).toBe(false)
    expect(existsSync(liveDir)).toBe(true)
    expect(existsSync(bogusDir)).toBe(true)
  })

  it('normalizes target .pdf suffix and detects empty vs edited save requests', () => {
    expect(normalizePdfDraftTarget('C:\\docs\\report')).toBe('C:\\docs\\report.pdf')
    expect(normalizePdfDraftTarget('C:\\docs\\report.PDF')).toBe('C:\\docs\\report.PDF')

    const req = emptySaveRequest('C:\\tmp\\draft.pdf')
    expect(hasPdfRequestEdits(req)).toBe(false)
    expect(hasPdfRequestEdits({ ...req, rotations: [{ pageIndex: 0, delta: 90 }] })).toBe(true)
  })
})
