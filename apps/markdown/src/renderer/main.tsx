import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@lerche/i18n'
import App from './App'
import { LocaleProvider } from './i18n/locale'
import type { DocTheme, UiTheme } from '../shared/ipc'
import '@lerche/ui/tokens.css'
import '@lerche/ui/word-glyph.css'
import '@lerche/ui/screentip.css'
import '@lerche/ui/ai-model-picker.css'
import '@lerche/ui/ai-queue-strip.css'
import '@lerche/ui/ai-usage.css'
import '@lerche/ui/ai-skills.css'
import '@lerche/ui/dropdown.css'
import '@lerche/ui/find-panel.css'
import '@lerche/ui/ribbon-collapse.css'
import '@lerche/ui/ribbon-edge-scroll.css'
import '@lerche/ui/markdown.css'
import '@lerche/ui/ai-panel-prefs.css'
import '@lerche/ui/ai-scope-quote.css'
import '@lerche/ui/ai-panel-look.css'
import '@lerche/ui/ai-composer.css'
import '@lerche/ui/image-viewer.css'
import 'katex/dist/katex.min.css'
import './styles.css'
import './markdown-themes.css'
import { applyAiPanelPrefs, installDialogDrag, installScreenTips } from '@lerche/ui'
import { applyMarkdownTheme } from './user-theme'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

function applyDocumentTheme(theme: DocTheme): void {
  // data-doc-theme drives the preview paper (lerche#1811); absent means 'follow' the UI theme
  if (theme === 'follow') document.documentElement.removeAttribute('data-doc-theme')
  else document.documentElement.setAttribute('data-doc-theme', theme)
}

void (async () => {
  const [lang, theme, docTheme, mdTheme] = await Promise.all([
    window.markdownApi.getLanguage().catch(() => 'zh' as const),
    window.markdownApi.getTheme().catch(() => 'system' as const),
    window.markdownApi.getDocumentTheme?.().catch(() => 'follow' as const),
    window.markdownApi.getMarkdownTheme?.().catch(() => 'default' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  applyDocumentTheme(docTheme ?? 'follow')
  void applyMarkdownTheme(mdTheme)
  window.markdownApi.onThemeChanged(applyTheme)
  window.markdownApi.onDocumentThemeChanged?.(applyDocumentTheme)
  await window.markdownApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.markdownApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      <App />
    </LocaleProvider>,
  )
})()
