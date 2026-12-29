import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const read = (rel: string) => readFileSync(join(here, '..', rel), 'utf8')

const ribbonSrc = read('src/renderer/components/Ribbon.tsx')
const sharedSrc = read('src/renderer/components/ribbon-shared.tsx')
const appSrc = read('src/renderer/App.tsx')

// Lerche preserves translation keys and callback types but hides AI naming.
describe('the offline slides file menu', () => {
  it('exposes the template gallery and keeps online naming off the menu', () => {
    const fileMenu = ribbonSrc.split('<div className="file-menu">')[1]!.split('</div>')[0]!
    expect(fileMenu).not.toContain('onNameWithAi()')
    expect(fileMenu).not.toContain("t('aiNameFile')")
    expect(fileMenu).toContain('onNewFromTemplate()')
    expect(fileMenu).toContain("t('appTemplateGalleryTitle')")
    expect(appSrc).toContain('onNewFromTemplate={() => void openTemplateGallery()}')
  })

  it('the ribbon takes the handler as a prop', () => {
    expect(sharedSrc).toMatch(/onNameWithAi: \(\) => void/)
  })

  it('the app retains the existing naming callback', () => {
    expect(appSrc).toMatch(/const nameWithAi = useCallback\(\(\) => fileActions\.nameWithAi\(/)
    expect(appSrc).toMatch(/onNameWithAi=\{\(\) => void nameWithAi\(\)\}/)
  })

  it('legacy naming translations remain available', () => {
    const dir = join(here, '..', 'src', 'renderer', 'i18n', 'ribbon')
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'))
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      expect(read(`src/renderer/i18n/ribbon/${file}`), file).toMatch(/aiNameFile:/)
    }
  })
})
