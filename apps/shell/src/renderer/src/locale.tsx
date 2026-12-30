import { createContext, useContext, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { createLazyI18n, htmlDir, htmlLang, type Lang, type Params } from '@lerche/i18n'
import { zh } from './strings-lang/zh'
import { en } from './strings-lang/en'

type LazyLang = Exclude<Lang, 'zh' | 'en'>

export type StringKey = keyof typeof zh
export type TFunc = (key: StringKey, params?: Params) => string
type Dict = Record<StringKey, string>

const LOADERS: Record<LazyLang, () => Promise<Dict>> = {
  ja: () => import('./strings-lang/ja').then((m) => m.ja),
  ko: () => import('./strings-lang/ko').then((m) => m.ko),
  fr: () => import('./strings-lang/fr').then((m) => m.fr),
  de: () => import('./strings-lang/de').then((m) => m.de),
  es: () => import('./strings-lang/es').then((m) => m.es),
  th: () => import('./strings-lang/th').then((m) => m.th),
  id: () => import('./strings-lang/id').then((m) => m.id),
  ru: () => import('./strings-lang/ru').then((m) => m.ru),
  ar: () => import('./strings-lang/ar').then((m) => m.ar),
  pt: () => import('./strings-lang/pt').then((m) => m.pt),
  it: () => import('./strings-lang/it').then((m) => m.it),
  pl: () => import('./strings-lang/pl').then((m) => m.pl),
  cs: () => import('./strings-lang/cs').then((m) => m.cs),
  nl: () => import('./strings-lang/nl').then((m) => m.nl),
  ms: () => import('./strings-lang/ms').then((m) => m.ms),
  he: () => import('./strings-lang/he').then((m) => m.he),
  hi: () => import('./strings-lang/hi').then((m) => m.hi),
  'zh-TW': () => import('./strings-lang/zh-TW').then((m) => m.zhTW),
  vi: () => import('./strings-lang/vi').then((m) => m.vi),
  tr: () => import('./strings-lang/tr').then((m) => m.tr),
  hu: () => import('./strings-lang/hu').then((m) => m.hu),
}

const { translate, ensure: ensureLocale } = createLazyI18n(
  { zh, en },
  (lang) => LOADERS[lang](),
)

export { ensureLocale }

interface LocaleValue {
  lang: Lang
  setLang: (lang: Lang) => void
}

const LocaleContext = createContext<LocaleValue>({ lang: 'zh', setLang: () => {} })

export function LocaleProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial)
  const value = useMemo<LocaleValue>(
    () => ({
      lang,
      setLang: (next) => {
        // the main process rejects when app-settings.json is unwritable; a language
        // committed here first would survive only until the next launch
        window.aiOffice.setLanguage(next).then(
          () =>
            ensureLocale(next).then(() => {
              setLangState(next)
              document.documentElement.lang = htmlLang(next)
              document.documentElement.dir = htmlDir(next)
            }),
          (err: unknown) => console.warn('language not saved', err),
        )
      },
    }),
    [lang],
  )
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>
}

export interface I18n {
  lang: Lang
  setLang: (lang: Lang) => void
  t: TFunc
  /** BCP-47 locale for date/number formatting */
  dateLocale: string
}

/** BCP-47 locale per UI language, for date/number formatting */
const DATE_LOCALES: Record<Lang, string> = {
  zh: 'zh-CN',
  en: 'en-US',
  ja: 'ja-JP',
  ko: 'ko-KR',
  fr: 'fr-FR',
  de: 'de-DE',
  es: 'es-ES',
  th: 'th-TH',
  id: 'id-ID',
  ru: 'ru-RU',
  ar: 'ar-SA',
  pt: 'pt-BR',
  it: 'it-IT',
  pl: 'pl-PL',
  cs: 'cs-CZ',
  nl: 'nl-NL',
  ms: 'ms-MY',
  he: 'he-IL',
  hi: 'hi-IN',
  'zh-TW': 'zh-TW',
  vi: 'vi-VN',
  tr: 'tr-TR',
  hu: 'hu-HU',
}

export function useI18n(): I18n {
  const { lang, setLang } = useContext(LocaleContext)
  return {
    lang,
    setLang,
    t: (key, params) => translate(lang, key, params),
    dateLocale: DATE_LOCALES[lang],
  }
}
