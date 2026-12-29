import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// resolve sibling source packages by path (not via node_modules), so a git
// worktree whose node_modules is linked to another checkout still tests
// against this checkout's edits (same convention as packages/pdf2docx)
const local = (rel: string) => fileURLToPath(new URL(rel, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@lerche/docx-engine/lazy-media': local('../../packages/docx-engine/src/lazy-media.ts'),
      '@lerche/docx-engine/zip-splice': local('../../packages/docx-engine/src/zip-splice.ts'),
      '@lerche/docx-engine': local('../../packages/docx-engine/src/index.ts'),
      '@lerche/font-metrics/resolve': local('../../packages/font-metrics/src/resolve.ts'),
      '@lerche/font-metrics/word-faces.json': local(
        '../../packages/font-metrics/word-faces.json',
      ),
      '@lerche/font-metrics': local('../../packages/font-metrics/src/index.ts'),
      // subpath before the bare name: string aliases are prefix replacements
      '@lerche/electron-utils/headless-export': local(
        '../../packages/electron-utils/src/headless-export.ts',
      ),
      '@lerche/electron-utils/atomic-write': local(
        '../../packages/electron-utils/src/atomic-write.ts',
      ),
      '@lerche/electron-utils/safe-external-url': local(
        '../../packages/electron-utils/src/safe-external-url.ts',
      ),
      '@lerche/electron-utils/program-files': local(
        '../../packages/electron-utils/src/program-files.ts',
      ),
      '@lerche/electron-utils/print-cups': local(
        '../../packages/electron-utils/src/print-cups.ts',
      ),
      '@lerche/electron-utils/print-job': local(
        '../../packages/electron-utils/src/print-job.ts',
      ),
      '@lerche/electron-utils/generated-images': local(
        '../../packages/electron-utils/src/generated-images.ts',
      ),
      '@lerche/electron-utils/remote-image': local(
        '../../packages/electron-utils/src/remote-image.ts',
      ),
      '@lerche/electron-utils/safe-remote-url': local(
        '../../packages/electron-utils/src/safe-remote-url.ts',
      ),
      '@lerche/electron-utils': local('../../packages/electron-utils/src/index.ts'),
      '@lerche/ai-provider/codex-app-server': local(
        '../../packages/ai-provider/src/codex-app-server.ts',
      ),
      '@lerche/ai-provider/trace': local('../../packages/ai-provider/src/trace.ts'),
      '@lerche/ai-provider/custom-models': local(
        '../../packages/ai-provider/src/custom-models.ts',
      ),
      '@lerche/ai-provider/browser': local('../../packages/ai-provider/src/browser.ts'),
      '@lerche/ai-provider': local('../../packages/ai-provider/src/index.ts'),
      '@lerche/i18n': local('../../packages/i18n/src/index.ts'),
      '@lerche/ui/measurement': local('../../packages/ui/src/measurement.ts'),
      '@lerche/ui/view-control': local('../../packages/ui/src/view-control.ts'),
      '@lerche/ui/dark-page-color': local('../../packages/ui/src/dark-page-color.ts'),
      '@lerche/ui/fluent-icon': local('../../packages/ui/src/fluent-icon.tsx'),
      '@lerche/ui/word-glyph.css': local('../../packages/ui/src/word-glyph.css'),
      '@lerche/ui/word-glyph': local('../../packages/ui/src/word-glyph.tsx'),
      '@lerche/ui/ribbon-metrics': local('../../packages/ui/src/ribbon-metrics.ts'),
      '@lerche/ui/ribbon-group-labels': local('../../packages/ui/src/strings-ribbon-groups.ts'),
      '@lerche/ui/ribbon-group-fit': local('../../packages/ui/src/ribbon-group-fit.ts'),
      '@lerche/ui/ribbon-group': local('../../packages/ui/src/ribbon-group.tsx'),
      '@lerche/ui': local('../../packages/ui/src/index.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // the engine's display-only `effective` keys stay out of saved-model toEqual
    setupFiles: [
      local('../../packages/docx-engine/tests/setup-equality.ts'),
      // every package a test saves must read back as strict XML
      local('../../packages/docx-engine/tests/setup-strict-xml.ts'),
      local('./tests/setup-dom.ts'),
    ],
    environment: 'jsdom',
    testTimeout: 20000,
  },
})
