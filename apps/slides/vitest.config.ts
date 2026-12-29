import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const here = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  // Pin resolution to this repo's workspace sources (matches tsconfig paths)
  resolve: {
    alias: {
      // Subpath before the bare name: string aliases are prefix replacements
      '@lerche/pptx-engine/table-grid': resolve(
        here,
        '../../packages/pptx-engine/src/table-grid.ts',
      ),
      '@lerche/pptx-engine/identity': resolve(
        here,
        '../../packages/pptx-engine/src/identity.ts',
      ),
      '@lerche/pptx-engine/named-action': resolve(
        here,
        '../../packages/pptx-engine/src/named-action.ts',
      ),
      '@lerche/pptx-engine/transition-kinds': resolve(
        here,
        '../../packages/pptx-engine/src/transition-kinds.ts',
      ),
      '@lerche/pptx-engine/background-promote': resolve(
        here,
        '../../packages/pptx-engine/src/background-promote.ts',
      ),
      '@lerche/pptx-engine/chart-subkind': resolve(
        here,
        '../../packages/pptx-engine/src/chart-subkind.ts',
      ),
      '@lerche/pptx-engine/custgeom': resolve(
        here,
        '../../packages/pptx-engine/src/custgeom.ts',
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
      '@lerche/docx-engine/metafile': resolve(
        here,
        '../../packages/docx-engine/src/metafile.ts',
      ),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'jsdom',
    testTimeout: 20000,
  },
})
