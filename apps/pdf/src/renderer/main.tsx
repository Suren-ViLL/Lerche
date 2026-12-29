import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@lerche/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import '@lerche/ui/tokens.css'
import '@lerche/ui/word-glyph.css'
import '@lerche/ui/screentip.css'
import '@lerche/ui/ai-model-picker.css'
import '@lerche/ui/ai-queue-strip.css'
import '@lerche/ui/ai-usage.css'
import '@lerche/ui/ai-skills.css'
import '@lerche/ui/color-picker.css'
import '@lerche/ui/dropdown.css'
import '@lerche/ui/ribbon-collapse.css'
import '@lerche/ui/ribbon-edge-scroll.css'
import '@lerche/ui/markdown.css'
import 'katex/dist/katex.min.css'
import '@lerche/ui/ai-panel-prefs.css'
import '@lerche/ui/ai-scope-quote.css'
import '@lerche/ui/ai-panel-look.css'
import '@lerche/ui/ai-composer.css'
import './styles.css'
import { applyAiPanelPrefs, installDialogDrag, installScreenTips } from '@lerche/ui'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

void (async () => {
  const [lang, theme] = await Promise.all([
    window.pdfApi.getLanguage().catch(() => 'zh' as const),
    window.pdfApi.getTheme().catch(() => 'system' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  window.pdfApi.onThemeChanged(applyTheme)
  await window.pdfApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.pdfApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
