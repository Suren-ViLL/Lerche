import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createLazyI18n, htmlDir, htmlLang, type Lang, type Params } from '@lerche/i18n'
import { zh as appZh } from './app/zh'
import { en as appEn } from './app/en'
import { zh as ribbonZh } from './ribbon/zh'
import { en as ribbonEn } from './ribbon/en'
import { zh as paneZh } from './panes/zh'
import { en as paneEn } from './panes/en'
import { zh as aiZh } from './ai/zh'
import { en as aiEn } from './ai/en'

type LazyLang = Exclude<Lang, 'zh' | 'en'>

const eagerZh = { ...appZh, ...ribbonZh, ...paneZh, ...aiZh }
const eagerEn = { ...appEn, ...ribbonEn, ...paneEn, ...aiEn }

export type StringKey = keyof typeof eagerZh
export type TFunc = (key: StringKey, params?: Params) => string
type Dict = Record<StringKey, string>

const mergeParts = (
  a: Record<string, string>,
  r: Record<string, string>,
  p: Record<string, string>,
  ai: Record<string, string>,
): Dict => ({ ...a, ...r, ...p, ...ai }) as Dict

const LOADERS: Record<LazyLang, () => Promise<Dict>> = {
  ja: () => Promise.all([import('./app/ja'), import('./ribbon/ja'), import('./panes/ja'), import('./ai/ja')]).then(([a, r, p, ai]) => mergeParts(a.ja, r.ja, p.ja, ai.ja)),
  ko: () => Promise.all([import('./app/ko'), import('./ribbon/ko'), import('./panes/ko'), import('./ai/ko')]).then(([a, r, p, ai]) => mergeParts(a.ko, r.ko, p.ko, ai.ko)),
  fr: () => Promise.all([import('./app/fr'), import('./ribbon/fr'), import('./panes/fr'), import('./ai/fr')]).then(([a, r, p, ai]) => mergeParts(a.fr, r.fr, p.fr, ai.fr)),
  de: () => Promise.all([import('./app/de'), import('./ribbon/de'), import('./panes/de'), import('./ai/de')]).then(([a, r, p, ai]) => mergeParts(a.de, r.de, p.de, ai.de)),
  es: () => Promise.all([import('./app/es'), import('./ribbon/es'), import('./panes/es'), import('./ai/es')]).then(([a, r, p, ai]) => mergeParts(a.es, r.es, p.es, ai.es)),
  th: () => Promise.all([import('./app/th'), import('./ribbon/th'), import('./panes/th'), import('./ai/th')]).then(([a, r, p, ai]) => mergeParts(a.th, r.th, p.th, ai.th)),
  id: () => Promise.all([import('./app/id'), import('./ribbon/id'), import('./panes/id'), import('./ai/id')]).then(([a, r, p, ai]) => mergeParts(a.id, r.id, p.id, ai.id)),
  ru: () => Promise.all([import('./app/ru'), import('./ribbon/ru'), import('./panes/ru'), import('./ai/ru')]).then(([a, r, p, ai]) => mergeParts(a.ru, r.ru, p.ru, ai.ru)),
  ar: () => Promise.all([import('./app/ar'), import('./ribbon/ar'), import('./panes/ar'), import('./ai/ar')]).then(([a, r, p, ai]) => mergeParts(a.ar, r.ar, p.ar, ai.ar)),
  pt: () => Promise.all([import('./app/pt'), import('./ribbon/pt'), import('./panes/pt'), import('./ai/pt')]).then(([a, r, p, ai]) => mergeParts(a.pt, r.pt, p.pt, ai.pt)),
  it: () => Promise.all([import('./app/it'), import('./ribbon/it'), import('./panes/it'), import('./ai/it')]).then(([a, r, p, ai]) => mergeParts(a.it, r.it, p.it, ai.it)),
  pl: () => Promise.all([import('./app/pl'), import('./ribbon/pl'), import('./panes/pl'), import('./ai/pl')]).then(([a, r, p, ai]) => mergeParts(a.pl, r.pl, p.pl, ai.pl)),
  cs: () => Promise.all([import('./app/cs'), import('./ribbon/cs'), import('./panes/cs'), import('./ai/cs')]).then(([a, r, p, ai]) => mergeParts(a.cs, r.cs, p.cs, ai.cs)),
  nl: () => Promise.all([import('./app/nl'), import('./ribbon/nl'), import('./panes/nl'), import('./ai/nl')]).then(([a, r, p, ai]) => mergeParts(a.nl, r.nl, p.nl, ai.nl)),
  ms: () => Promise.all([import('./app/ms'), import('./ribbon/ms'), import('./panes/ms'), import('./ai/ms')]).then(([a, r, p, ai]) => mergeParts(a.ms, r.ms, p.ms, ai.ms)),
  he: () => Promise.all([import('./app/he'), import('./ribbon/he'), import('./panes/he'), import('./ai/he')]).then(([a, r, p, ai]) => mergeParts(a.he, r.he, p.he, ai.he)),
  hi: () => Promise.all([import('./app/hi'), import('./ribbon/hi'), import('./panes/hi'), import('./ai/hi')]).then(([a, r, p, ai]) => mergeParts(a.hi, r.hi, p.hi, ai.hi)),
  'zh-TW': () => Promise.all([import('./app/zh-TW'), import('./ribbon/zh-TW'), import('./panes/zh-TW'), import('./ai/zh-TW')]).then(([a, r, p, ai]) => mergeParts(a.zhTW, r.zhTW, p.zhTW, ai.zhTW)),
  vi: () => Promise.all([import('./app/vi'), import('./ribbon/vi'), import('./panes/vi'), import('./ai/vi')]).then(([a, r, p, ai]) => mergeParts(a.vi, r.vi, p.vi, ai.vi)),
  tr: () => Promise.all([import('./app/tr'), import('./ribbon/tr'), import('./panes/tr'), import('./ai/tr')]).then(([a, r, p, ai]) => mergeParts(a.tr, r.tr, p.tr, ai.tr)),
  hu: () => Promise.all([import('./app/hu'), import('./ribbon/hu'), import('./panes/hu'), import('./ai/hu')]).then(([a, r, p, ai]) => mergeParts(a.hu, r.hu, p.hu, ai.hu)),
}

const { translate, ensure: ensureLocale } = createLazyI18n(
  { zh: eagerZh, en: eagerEn },
  (lang) => LOADERS[lang](),
)

export { ensureLocale }

// mirror for non-React modules (insert-presets, konva-adapter, AI tools …);
// set before first render and on every language switch
let moduleLang: Lang = 'zh'
export const getLang = (): Lang => moduleLang
export const setModuleLang = (lang: Lang): void => {
  moduleLang = lang
}
/** module-level translator — components should prefer useI18n().t so they re-render on switch */
export const t: TFunc = (key, params) => translate(moduleLang, key, params)

const AI_LANG_DIRECTIVES: Record<Lang, string> = {
  zh: '\n\n用与用户消息相同的语言回复；无法判断用户消息的语言时，用简体中文回复。',
  en: "\n\nReply in the same language as the user's message; if it cannot be determined, reply in English.",
  ja: '\n\nユーザーのメッセージと同じ言語で返信してください。言語を判別できない場合は日本語で返信してください。',
  ko: '\n\n사용자 메시지와 같은 언어로 답변하세요. 언어를 판단할 수 없으면 한국어로 답변하세요.',
  fr: "\n\nRéponds dans la même langue que le message de l'utilisateur ; si elle ne peut pas être déterminée, réponds en français.",
  de: '\n\nAntworte in derselben Sprache wie die Nachricht des Benutzers; lässt sie sich nicht bestimmen, antworte auf Deutsch.',
  es: '\n\nResponde en el mismo idioma que el mensaje del usuario; si no se puede determinar, responde en español.',
  th: '\n\nตอบเป็นภาษาเดียวกับข้อความของผู้ใช้ หากไม่สามารถระบุได้ ให้ตอบเป็นภาษาไทย',
  id: '\n\nBalas dalam bahasa yang sama dengan pesan pengguna; jika tidak dapat ditentukan, balas dalam bahasa Indonesia.',
  ru: '\n\nОтвечай на том же языке, что и сообщение пользователя; если его невозможно определить, отвечай на русском.',
  ar: '\n\nأجب بنفس لغة رسالة المستخدم؛ وإذا تعذر تحديدها، فأجب باللغة العربية.',
  pt: '\n\nResponda no mesmo idioma da mensagem do usuário; se não for possível determiná-lo, responda em português.',
  it: "\n\nRispondi nella stessa lingua del messaggio dell'utente; se non può essere determinata, rispondi in italiano.",
  pl: '\n\nOdpowiadaj w tym samym języku, co wiadomość użytkownika; jeśli nie da się go ustalić, odpowiadaj po polsku.',
  cs: '\n\nOdpovídej ve stejném jazyce jako zpráva uživatele; pokud ho nelze určit, odpovídej česky.',
  nl: '\n\nAntwoord in dezelfde taal als het bericht van de gebruiker; als die niet te bepalen is, antwoord dan in het Nederlands.',
  ms: '\n\nBalas dalam bahasa yang sama dengan mesej pengguna; jika tidak dapat ditentukan, balas dalam bahasa Melayu.',
  he: '\n\nהשב באותה שפה של הודעת המשתמש; אם לא ניתן לקבוע אותה, השב בעברית.',
  hi: '\n\nउपयोगकर्ता के संदेश की भाषा में ही उत्तर दें; यदि भाषा निर्धारित न हो सके, तो हिंदी में उत्तर दें।',
  'zh-TW': '\n\n用與使用者訊息相同的語言回覆；無法判斷使用者訊息的語言時，用繁體中文回覆。',
  vi: '\n\nTrả lời bằng ngôn ngữ của tin nhắn người dùng; nếu không xác định được, hãy trả lời bằng tiếng Việt.',
  tr: '\n\nKullanıcının mesajıyla aynı dilde yanıt ver; dil belirlenemiyorsa Türkçe yanıt ver.',
  hu: '\n\nVálaszolj a felhasználó üzenetének nyelvén; ha ez nem állapítható meg, válaszolj magyarul.',
}

/** appended to the agent system prompt: replies follow the user's message language, falling back to the UI language */
export function aiLangDirective(): string {
  return AI_LANG_DIRECTIVES[moduleLang]
}

/** BCP-47 locale per UI language, for date/number formatting */
export const DATE_LOCALES: Record<Lang, string> = {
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

const LocaleContext = createContext<Lang>('zh')

export function LocaleProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initial)
  useEffect(() => {
    let alive = true
    const off = window.slidesApi.onLanguageChanged((next) => {
      void ensureLocale(next).then(() => {
        if (!alive) return
        setModuleLang(next)
        document.documentElement.lang = htmlLang(next)
        document.documentElement.dir = htmlDir(next)
        setLang(next)
      })
    })
    return () => {
      alive = false
      off()
    }
  }, [])
  return <LocaleContext.Provider value={lang}>{children}</LocaleContext.Provider>
}

export interface I18n {
  lang: Lang
  t: TFunc
  /** BCP-47 locale for date/number formatting */
  dateLocale: string
}

export function useI18n(): I18n {
  const lang = useContext(LocaleContext)
  return {
    lang,
    t: (key, params) => translate(lang, key, params),
    dateLocale: DATE_LOCALES[lang],
  }
}
