import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  // Bundle everything into the shell main (same policy as apps/docs): the
  // imported docs/sheets main modules are TS source with no build artifacts,
  // so externalizing them would break Node ESM resolution at runtime.
  main: {
    // node:sqlite is a Node 22+ builtin the bundler's builtin list may predate
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false, rollupOptions: { external: ['node:sqlite', 'node:module'] } },
    plugins: [
      {
        name: 'lerche-startup-cache',
        apply: 'build',
        writeBundle(options) {
          if (!options.dir) return
          // Only replace verified identical files, retaining the worker's import path.
          for (const name of readdirSync(options.dir)) {
            if (!/^pdf(?:\.worker)?-[\w-]+\.js$/.test(name)) continue
            const twin = resolve(options.dir, 'chunks', name)
            if (
              existsSync(twin) &&
              readFileSync(twin).equals(readFileSync(resolve(options.dir, name)))
            )
              writeFileSync(twin, 'module.exports = require("../' + name + '")\n')
          }
        },
        generateBundle(_, bundle) {
          // Keep the original entry name for chunk-relative imports. Only the
          // package entry is redirected to this CommonJS loader.
          if (!bundle['index.js']) return
          this.emitFile({
            type: 'asset',
            fileName: 'bootstrap.js',
            source: [
              'try {',
              "  const v8 = require('node:v8')",
              "  v8.setFlagsFromString('--optimize-for-size')",
              "  v8.setFlagsFromString('--expose-gc')",
              "  const gc = require('node:vm').runInNewContext('gc')",
              "  if (typeof gc === 'function') globalThis.__lercheMainGc = gc",
              '} catch {}',
              'try {',
              "  const { app } = require('electron')",
              "  const cache = require('node:module').enableCompileCache",
              "  if (app.isPackaged && cache) cache(require('node:path').join(app.getPath('userData'), 'v8-compile-cache'))",
              '} catch {}',
              "require('./index.js')",
            ].join('\n'),
          })
        },
      },
    ],
  },
  preload: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: {
      minify: 'esbuild',
      sourcemap: false,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          // dedicated preload for the PDF password prompt window
          'pdf-password': resolve(__dirname, 'src/preload/pdf-password.ts'),
        },
      },
    },
  },
  renderer: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    plugins: [
      react(),
      {
        name: 'lerche-offline-help',
        enforce: 'pre',
        apply: 'build',
        transform(source, id) {
          if (id.endsWith('/help/help-registry.ts'))
            return source.replace('./local/*.md', './local/*.{zh,zh-TW,en}.md')
        },
      },
    ],
    build: {
      minify: 'esbuild',
      sourcemap: false,
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          // PDF password prompt window (see src/main/pdf-password-dialog.ts)
          'pdf-password': resolve(__dirname, 'src/renderer/pdf-password.html'),
        },
      },
    },
    server: {
      port: Number(process.env.SHELL_DEV_PORT) || 5199,
      strictPort: Boolean(process.env.SHELL_DEV_PORT),
    },
  },
})
