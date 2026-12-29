import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
  // @lerche/i18n and @lerche/electron-utils ship as TS source — must be bundled
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@lerche/i18n', '@lerche/electron-utils'] })],
  },
  preload: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    plugins: [externalizeDepsPlugin({ exclude: ['@lerche/i18n', '@lerche/electron-utils'] })],
  },
  renderer: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    plugins: [react()],
    server: {
      port: Number(process.env.HTML_DEV_PORT) || 5178,
      strictPort: Boolean(process.env.HTML_DEV_PORT),
    },
  },
})
