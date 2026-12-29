import { createRoot } from 'react-dom/client'
import { htmlDir, htmlLang, type Lang } from '@lerche/i18n'
import App from './App'
import { PresentView } from './PresentView'
import { LocaleProvider } from './i18n/locale'
import type { UiTheme } from '../shared/ipc'
import { applyAiPanelPrefs, installDialogDrag, installScreenTips } from '@lerche/ui'
import '@lerche/ui/tokens.css'
import '@lerche/ui/word-glyph.css'
import '@lerche/ui/screentip.css'
import '@lerche/ui/ai-model-picker.css'
import '@lerche/ui/ai-queue-strip.css'
import '@lerche/ui/ai-usage.css'
import '@lerche/ui/ai-skills.css'
import '@lerche/ui/dropdown.css'
import '@lerche/ui/find-panel.css'
import '@lerche/ui/color-picker.css'
import '@lerche/ui/ribbon-collapse.css'
import '@lerche/ui/ribbon-edge-scroll.css'
import '@lerche/ui/ai-panel-prefs.css'
import '@lerche/ui/ai-scope-quote.css'
import '@lerche/ui/ai-panel-look.css'
import '@lerche/ui/ai-composer.css'
import '@lerche/ui/image-dialogs.css'
import 'katex/dist/katex.min.css'
import './styles.css'

installScreenTips()
installDialogDrag()

function applyTheme(theme: UiTheme): void {
  if (theme === 'system') document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', theme)
}

void (async () => {
  const [lang, theme] = await Promise.all([
    window.htmlApi.getLanguage().catch(() => 'zh' as const),
    window.htmlApi.getTheme().catch(() => 'system' as const),
  ])
  document.documentElement.lang = htmlLang(lang as Lang)
  document.documentElement.dir = htmlDir(lang)
  applyTheme(theme)
  window.htmlApi.onThemeChanged(applyTheme)
  await window.htmlApi
    ?.getAiPanelPrefs?.()
    .then(applyAiPanelPrefs)
    .catch(() => {})
  window.htmlApi?.onAiPanelPrefsChanged?.(applyAiPanelPrefs)
  // a present tab/window (opened by Present → New tab) renders only its owner's preview
  const params = new URLSearchParams(location.search)
  const present = params.has('present')
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider initial={lang}>
      {present ? <PresentView title={params.get('title') ?? ''} /> : <App />}
    </LocaleProvider>,
  )
})()
