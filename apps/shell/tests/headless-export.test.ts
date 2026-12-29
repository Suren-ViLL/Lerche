import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import {
  runHeadlessExport,
  validateHeadlessPaths,
  type HeadlessExporters,
} from '../src/main/headless-export'
import type { HeadlessExportRequest } from '@lerche/electron-utils'

/**
 * The `--headless-export` host (src/main/headless-export.ts): input checks,
 * extension routing and the exit-code mapping. The per-module exporters are
 * injected, so no Electron window is ever created here.
 */

const p = (posixPath: string): string => resolve(posixPath)

const request = (
  input: string,
  outPath = '/out/a.pdf',
  targetFormat: HeadlessExportRequest['targetFormat'] = 'pdf',
): HeadlessExportRequest => ({
  input: p(input),
  targetFormat,
  outPath: p(outPath),
  json: false,
})

/** Every path in `present` exists and is a file; everything else does not. */
const fsWith = (present: readonly string[], isFile = true) => {
  const resolved = present.map(p)
  return {
    exists: (path: string) => resolved.includes(path),
    isFile: () => isFile,
  }
}

function stubExporters(): { exporters: HeadlessExporters; calls: string[] } {
  const calls: string[] = []
  const make = (name: string) => async (input: string, outPath: string, format: string) => {
    calls.push(`${name}:${input}->${outPath}:${format}`)
  }
  return {
    calls,
    exporters: {
      docs: make('docs'),
      sheets: make('sheets'),
      slides: make('slides'),
      markdown: make('markdown'),
      html: make('html'),
    },
  }
}

describe('validateHeadlessPaths', () => {
  it('routes a readable input to its module', () => {
    const result = validateHeadlessPaths(request('/docs/a.docx'), fsWith(['/docs/a.docx', '/out']))
    expect(result).toEqual({
      ok: true,
      input: p('/docs/a.docx'),
      outPath: p('/out/a.pdf'),
      module: 'docs',
    })
  })

  it('rejects a target the input module does not render as bad args (exit 1)', () => {
    const fs = fsWith(['/docs/a.docx', '/decks/a.pptx', '/out'])
    expect(
      validateHeadlessPaths(request('/decks/a.pptx', '/out/a.docx', 'docx'), fs),
    ).toMatchObject({ ok: false, code: 1, message: expect.stringContaining('pdf') })
    expect(validateHeadlessPaths(request('/docs/a.docx', '/out/a.html', 'html'), fs)).toMatchObject(
      { ok: true, module: 'docs' },
    )
  })

  it('reports a missing input as an input-file error (exit 2)', () => {
    expect(validateHeadlessPaths(request('/nope.docx'), fsWith([]))).toEqual({
      ok: false,
      code: 2,
      message: expect.stringContaining(p('/nope.docx')),
    })
  })

  it('rejects a directory handed in as the input', () => {
    const result = validateHeadlessPaths(
      request('/docs/a.docx'),
      fsWith(['/docs/a.docx', '/out'], false),
    )
    expect(result).toMatchObject({ ok: false, code: 2, message: expect.stringContaining('file') })
  })

  it('rejects an extension no module can render', () => {
    const result = validateHeadlessPaths(request('/docs/a.pdf'), fsWith(['/docs/a.pdf', '/out']))
    expect(result).toMatchObject({ ok: false, code: 2 })
  })

  it('rejects an output path that is the input file, also through a symlink', () => {
    const linkDir = p('/link')
    const docsDir = p('/docs')
    const fs = {
      ...fsWith(['/docs/a.docx', '/docs', '/link/a.docx', '/link']),
      realpath: (path: string) =>
        path.startsWith(linkDir) ? docsDir + path.slice(linkDir.length) : path,
    }
    expect(
      validateHeadlessPaths(request('/docs/a.docx', '/docs/a.docx', 'html'), fs),
    ).toMatchObject({ ok: false, code: 1, message: expect.stringContaining('differ') })
    expect(
      validateHeadlessPaths(request('/docs/a.docx', '/link/a.docx', 'html'), fs),
    ).toMatchObject({ ok: false, code: 1, message: expect.stringContaining('differ') })
    expect(
      validateHeadlessPaths(request('/docs/a.docx', '/link/b.docx', 'html'), fs),
    ).toMatchObject({ ok: true, outPath: p('/link/b.docx') })
  })

  it('rejects an output path that is an existing directory (exit 1)', () => {
    const present = [p('/docs/a.docx'), p('/out'), p('/out/a.pdf')]
    const fs = {
      exists: (path: string) => present.includes(path),
      isFile: (path: string) => path === p('/docs/a.docx'),
    }
    expect(validateHeadlessPaths(request('/docs/a.docx', '/out/a.pdf'), fs)).toMatchObject({
      ok: false,
      code: 1,
      message: expect.stringContaining('directory'),
    })
  })

  it('treats a missing output directory as a bad argument (exit 1)', () => {
    const result = validateHeadlessPaths(
      request('/docs/a.docx', '/gone/a.pdf'),
      fsWith(['/docs/a.docx']),
    )
    expect(result).toMatchObject({ ok: false, code: 1, message: expect.stringContaining('gone') })
  })

  it('rejects 0-byte binary/container Office inputs before touching output while allowing empty text/md/html', () => {
    const zeroFs = {
      ...fsWith(['/docs/empty.docx', '/sheets/empty.xlsx', '/decks/empty.pptx', '/notes/empty.md', '/web/empty.html', '/out']),
      size: () => 0,
    }
    expect(validateHeadlessPaths(request('/docs/empty.docx'), zeroFs)).toMatchObject({
      ok: false,
      code: 2,
      message: expect.stringContaining('empty'),
    })
    expect(validateHeadlessPaths(request('/sheets/empty.xlsx'), zeroFs)).toMatchObject({
      ok: false,
      code: 2,
    })
    expect(validateHeadlessPaths(request('/decks/empty.pptx'), zeroFs)).toMatchObject({
      ok: false,
      code: 2,
    })
    expect(validateHeadlessPaths(request('/notes/empty.md'), zeroFs)).toMatchObject({
      ok: true,
      module: 'markdown',
    })
    expect(validateHeadlessPaths(request('/web/empty.html'), zeroFs)).toMatchObject({
      ok: true,
      module: 'html',
    })
  })

  it('rejects disguised plain-text .xlsx inputs in headless export while allowing ZIP and OLE2 workbooks', () => {
    const base = fsWith(['/sheets/fake.xlsx', '/sheets/real.xlsx', '/sheets/enc.xlsx', '/sheets/data.csv', '/out'])
    const fakeFs = {
      ...base,
      size: () => 28,
      readHead: (path: string) => {
        if (path === p('/sheets/fake.xlsx')) return Buffer.from('not a real workbook file\n')
        if (path === p('/sheets/real.xlsx')) return new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00])
        if (path === p('/sheets/enc.xlsx')) return new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
        return Buffer.from('a,b\n1,2\n')
      },
    }
    expect(validateHeadlessPaths(request('/sheets/fake.xlsx'), fakeFs)).toMatchObject({
      ok: false,
      code: 2,
      message: expect.stringContaining('not a valid OOXML/ZIP'),
    })
    expect(validateHeadlessPaths(request('/sheets/real.xlsx'), fakeFs)).toMatchObject({
      ok: true,
      module: 'sheets',
    })
    expect(validateHeadlessPaths(request('/sheets/enc.xlsx'), fakeFs)).toMatchObject({
      ok: true,
      module: 'sheets',
    })
    expect(validateHeadlessPaths(request('/sheets/data.csv'), fakeFs)).toMatchObject({
      ok: true,
      module: 'sheets',
    })
  })
})

describe('runHeadlessExport', () => {
  it('calls the module that owns the extension and reports success', async () => {
    const { exporters, calls } = stubExporters()
    const outcome = await runHeadlessExport(
      request('/decks/a.pptx'),
      exporters,
      fsWith(['/decks/a.pptx', '/out', '/out/a.pdf']),
    )
    expect(calls).toEqual([`slides:${p('/decks/a.pptx')}->${p('/out/a.pdf')}:pdf`])
    expect(outcome).toEqual({ ok: true, input: p('/decks/a.pptx'), outPath: p('/out/a.pdf') })
  })

  it.each([
    ['/a.docx', 'docs'],
    ['/a.xlsx', 'sheets'],
    ['/a.pptx', 'slides'],
    ['/a.md', 'markdown'],
    ['/a.html', 'html'],
  ])('routes %s to the %s exporter', async (input, module) => {
    const { exporters, calls } = stubExporters()
    await runHeadlessExport(request(input), exporters, fsWith([input, '/out', '/out/a.pdf']))
    expect(calls[0]?.startsWith(`${module}:`)).toBe(true)
  })

  it('turns a thrown exporter error into a conversion failure (exit 3)', async () => {
    const { exporters } = stubExporters()
    exporters.docs = vi.fn(() => Promise.reject(new Error('renderer stopped')))
    const outcome = await runHeadlessExport(
      request('/a.docx'),
      exporters,
      fsWith(['/a.docx', '/out']),
    )
    expect(outcome).toEqual({ ok: false, code: 3, message: 'renderer stopped' })
  })

  it('fails when the exporter resolves but wrote nothing', async () => {
    const { exporters } = stubExporters()
    const outcome = await runHeadlessExport(
      request('/a.docx'),
      exporters,
      fsWith(['/a.docx', '/out']),
    )
    expect(outcome).toMatchObject({
      ok: false,
      code: 3,
      message: expect.stringContaining(p('/out/a.pdf')),
    })
  })

  it('fails when the exporter resolves but left a directory at the output path', async () => {
    const { exporters } = stubExporters()
    const present = [p('/a.docx'), p('/out')]
    exporters.docs = async () => {
      present.push(p('/out/a.pdf'))
    }
    const outcome = await runHeadlessExport(request('/a.docx'), exporters, {
      exists: (path) => present.includes(path),
      isFile: (path) => path === p('/a.docx'),
    })
    expect(outcome).toMatchObject({ ok: false, code: 3 })
  })

  it('fails when the exporter resolves but the output predates the run', async () => {
    const { exporters } = stubExporters()
    const fs = fsWith(['/a.docx', '/out', '/out/a.pdf'])
    const fresh = await runHeadlessExport(request('/a.docx'), exporters, {
      ...fs,
      mtimeMs: () => Date.now(),
    })
    expect(fresh).toMatchObject({ ok: true })
    const stale = await runHeadlessExport(request('/a.docx'), exporters, {
      ...fs,
      mtimeMs: () => Date.now() - 60_000,
    })
    expect(stale).toMatchObject({ ok: false, code: 3, message: expect.stringContaining('stale') })
  })

  it('never reaches an exporter when the input is unusable', async () => {
    const { exporters, calls } = stubExporters()
    const outcome = await runHeadlessExport(request('/gone.docx'), exporters, fsWith([]))
    expect(calls).toEqual([])
    expect(outcome).toMatchObject({ ok: false, code: 2 })
  })

  it('stages output atomically so a pre-existing file (<2s old) is never mistaken for a fresh export', async () => {
    const files = new Map<string, string>([
      [p('/a.docx'), 'source'],
      [p('/out/a.pdf'), 'old-bytes'],
    ])
    const dirs = new Set([p('/out')])
    const stagedFs = {
      exists: (path: string) => files.has(path) || dirs.has(path),
      isFile: (path: string) => files.has(path),
      size: (path: string) => files.get(path)?.length ?? 0,
      rename: (from: string, to: string) => {
        files.set(to, files.get(from)!)
        files.delete(from)
      },
      unlink: (path: string) => {
        files.delete(path)
      },
    }
    const { exporters: noopExporters } = stubExporters()
    const failOutcome = await runHeadlessExport(request('/a.docx', '/out/a.pdf'), noopExporters, stagedFs)
    expect(failOutcome).toMatchObject({ ok: false, code: 3 })
    expect(files.get(p('/out/a.pdf'))).toBe('old-bytes')

    const { exporters: goodExporters } = stubExporters()
    goodExporters.docs = async (_input, outPath) => {
      files.set(outPath, '%PDF-1.7 fresh')
    }
    const okOutcome = await runHeadlessExport(request('/a.docx', '/out/a.pdf'), goodExporters, stagedFs)
    expect(okOutcome).toEqual({ ok: true, input: p('/a.docx'), outPath: p('/out/a.pdf') })
    expect(files.get(p('/out/a.pdf'))).toBe('%PDF-1.7 fresh')
  })
})
