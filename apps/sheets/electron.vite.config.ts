import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import { univerMacroTaskPlugin } from './src/build/univer-macro-task'

export default defineConfig({
  main: {
    // @lerche/* workspace packages ship TS source (no build step, no
    // compiled entry point) — externalizing them makes Node's ESM loader try
    // to resolve their relative imports at runtime and fail. Bundle those;
    // externalize everything else (Electron, zod, node builtins).
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@lerche/ai-provider',
          '@lerche/agent-core',
          '@lerche/ai-search',
          '@lerche/docx-engine',
          '@lerche/file-parse',
          '@lerche/electron-utils',
          '@lerche/i18n',
          '@lerche/pptx-render',
          '@lerche/xlsx-gateway',
        ],
      }),
    ],
  },
  preload: {
    // Sandboxed preload scripts cannot require arbitrary npm packages at
    // runtime, so the drop-open bridge and the measurement-unit channels
    // must be bundled, not externalized.
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    plugins: [externalizeDepsPlugin({ exclude: ['@lerche/electron-utils', '@lerche/ui'] })],
  },
  renderer: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    plugins: [react(), univerMacroTaskPlugin()],
  },
})
