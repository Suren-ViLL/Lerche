import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@lerche/electron-utils',
          '@lerche/ai-provider',
          '@lerche/ai-search',
          '@lerche/i18n',
          '@lerche/ui',
          '@lerche/vsdx-reader',
          'zod',
        ],
      }),
    ],
  },
  preload: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    plugins: [externalizeDepsPlugin({ exclude: ['@lerche/electron-utils'] })],
  },
  renderer: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    plugins: [react()],
  },
})
