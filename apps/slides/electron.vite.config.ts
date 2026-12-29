import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const here = dirname(fileURLToPath(import.meta.url))

// Pin resolution to this repo's workspace sources (matches tsconfig paths;
// avoids bundling stale implementations when node_modules links point elsewhere)
const workspaceAlias = {
  // Subpath before the bare name: string aliases are prefix replacements
  '@lerche/pptx-engine/table-grid': resolve(
    here,
    '../../packages/pptx-engine/src/table-grid.ts',
  ),
  '@lerche/pptx-engine/identity': resolve(here, '../../packages/pptx-engine/src/identity.ts'),
  '@lerche/pptx-engine/named-action': resolve(
    here,
    '../../packages/pptx-engine/src/named-action.ts',
  ),
  '@lerche/pptx-engine/transition-kinds': resolve(
    here,
    '../../packages/pptx-engine/src/transition-kinds.ts',
  ),
  '@lerche/pptx-engine/custgeom': resolve(here, '../../packages/pptx-engine/src/custgeom.ts'),
  '@lerche/pptx-engine/background-promote': resolve(
    here,
    '../../packages/pptx-engine/src/background-promote.ts',
  ),
  '@lerche/pptx-engine/chart-subkind': resolve(
    here,
    '../../packages/pptx-engine/src/chart-subkind.ts',
  ),
  '@lerche/pptx-engine/model3d': resolve(here, '../../packages/pptx-engine/src/model3d.ts'),
  '@lerche/pptx-engine/anim-presets': resolve(
    here,
    '../../packages/pptx-engine/src/anim-presets.ts',
  ),
  '@lerche/pptx-engine/anim-behaviors': resolve(
    here,
    '../../packages/pptx-engine/src/anim-behaviors.ts',
  ),
  '@lerche/pptx-engine/chart-workbook': resolve(
    here,
    '../../packages/pptx-engine/src/chart-workbook.ts',
  ),
  '@lerche/pptx-engine/chart-part': resolve(
    here,
    '../../packages/pptx-engine/src/chart-part.ts',
  ),
  '@lerche/pptx-engine/chartex-build': resolve(
    here,
    '../../packages/pptx-engine/src/chartex-build.ts',
  ),
  '@lerche/pptx-engine': resolve(here, '../../packages/pptx-engine/src/index.ts'),
  '@lerche/pptx-ops/op-docs': resolve(here, '../../packages/pptx-ops/src/op-docs.ts'),
  '@lerche/pptx-ops/font-size': resolve(here, '../../packages/pptx-ops/src/font-size.ts'),
  '@lerche/pptx-ops': resolve(here, '../../packages/pptx-ops/src/index.ts'),
  '@lerche/pptx-render/preset-geometry': resolve(
    here,
    '../../packages/pptx-render/src/preset-geometry.ts',
  ),
  '@lerche/pptx-render': resolve(here, '../../packages/pptx-render/src/index.ts'),
  '@lerche/pipelines/slides/layout-audit': resolve(
    here,
    '../../packages/pipelines/src/slides/layout-audit.ts',
  ),
  '@lerche/pipelines/slides/design-parts': resolve(
    here,
    '../../packages/pipelines/src/slides/design-parts.ts',
  ),
  '@lerche/pipelines/slides/prompts': resolve(
    here,
    '../../packages/pipelines/src/slides/prompts.ts',
  ),
  '@lerche/pipelines/slides/page-patch': resolve(
    here,
    '../../packages/pipelines/src/slides/page-patch.ts',
  ),
  '@lerche/pipelines/slides/deck-style': resolve(
    here,
    '../../packages/pipelines/src/slides/deck-style.ts',
  ),
  '@lerche/pipelines/slides/font-resolve': resolve(
    here,
    '../../packages/pipelines/src/slides/font-resolve.ts',
  ),
  '@lerche/pipelines/slides/outline': resolve(
    here,
    '../../packages/pipelines/src/slides/outline.ts',
  ),
  '@lerche/pipelines/slides': resolve(here, '../../packages/pipelines/src/slides/index.ts'),
  // Metafile (EMF/WMF) rasterizer shared with the docs engine (renderer-only: needs canvas)
  '@lerche/docx-engine/metafile': resolve(here, '../../packages/docx-engine/src/metafile.ts'),
  '@lerche/docx-engine/math': resolve(here, '../../packages/docx-engine/src/math.ts'),
}

export default defineConfig({
  // Main process/preload must bundle @lerche/* sources (they are pulled in as TS
  // source with extensionless relative imports; externalizing them under Node
  // yields ERR_MODULE_NOT_FOUND).
  main: {
    resolve: { alias: workspaceAlias },
    // Bundle opentype.js too (the packaged app ships only out/**, so external deps are unresolvable at runtime)
    plugins: [
      externalizeDepsPlugin({
        exclude: [
          '@lerche/pptx-engine',
          '@lerche/pptx-ops',
          '@lerche/pptx-render',
          '@lerche/pipelines',
          '@lerche/ai-search',
          '@lerche/file-parse',
          '@lerche/xlsx-gateway',
          '@lerche/electron-utils',
          'opentype.js',
        ],
      }),
    ],
  },
  preload: {
    // electron-utils ships raw TS source — must be bundled, not left external
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    plugins: [externalizeDepsPlugin({ exclude: ['@lerche/electron-utils'] })],
  },
  renderer: {
    esbuild: { legalComments: 'none', drop: ['debugger'] },
    build: { minify: 'esbuild', sourcemap: false },
    resolve: { alias: workspaceAlias },
    plugins: [react()],
    server: {
      port: Number(process.env.SLIDES_DEV_PORT) || 5175,
      strictPort: Boolean(process.env.SLIDES_DEV_PORT),
    },
  },
})
