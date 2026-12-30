import { createContext, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { createLazyI18n, htmlDir, htmlLang, type Lang, type Params } from '@lerche/i18n'
import { zh as appZh } from './app/zh'
import { en as appEn } from './app/en'
import { zh as ribbonZh } from './ribbon/zh'
import { en as ribbonEn } from './ribbon/en'
import { zh as aiZh } from './ai/zh'
import { en as aiEn } from './ai/en'
import { editorStrings } from './strings-editor'
import { tableStrings } from './strings-table'
import { zoteroStrings } from './strings-zotero'

type LazyLang = Exclude<Lang, 'zh' | 'en'>

const eagerZh = {
  ...appZh,
  ...ribbonZh,
  ...tableStrings.zh,
  ...editorStrings.zh,
  ...aiZh,
  ...zoteroStrings.zh,
}
const eagerEn = {
  ...appEn,
  ...ribbonEn,
  ...tableStrings.en,
  ...editorStrings.en,
  ...aiEn,
  ...zoteroStrings.en,
}

export type StringKey = keyof typeof eagerZh
export type TFunc = (key: StringKey, params?: Params) => string
type Dict = Record<StringKey, string>

const mergeParts = (
  lang: LazyLang,
  a: Record<string, string>,
  r: Record<string, string>,
  ai: Record<string, string>,
): Dict =>
  ({
    ...a,
    ...r,
    ...tableStrings[lang],
    ...editorStrings[lang],
    ...ai,
    ...zoteroStrings[lang],
  }) as Dict

const LOADERS: Record<LazyLang, () => Promise<Dict>> = {
  ja: () => Promise.all([import('./app/ja'), import('./ribbon/ja'), import('./ai/ja')]).then(([a, r, ai]) => mergeParts('ja', a.ja, r.ja, ai.ja)),
  ko: () => Promise.all([import('./app/ko'), import('./ribbon/ko'), import('./ai/ko')]).then(([a, r, ai]) => mergeParts('ko', a.ko, r.ko, ai.ko)),
  fr: () => Promise.all([import('./app/fr'), import('./ribbon/fr'), import('./ai/fr')]).then(([a, r, ai]) => mergeParts('fr', a.fr, r.fr, ai.fr)),
  de: () => Promise.all([import('./app/de'), import('./ribbon/de'), import('./ai/de')]).then(([a, r, ai]) => mergeParts('de', a.de, r.de, ai.de)),
  es: () => Promise.all([import('./app/es'), import('./ribbon/es'), import('./ai/es')]).then(([a, r, ai]) => mergeParts('es', a.es, r.es, ai.es)),
  th: () => Promise.all([import('./app/th'), import('./ribbon/th'), import('./ai/th')]).then(([a, r, ai]) => mergeParts('th', a.th, r.th, ai.th)),
  id: () => Promise.all([import('./app/id'), import('./ribbon/id'), import('./ai/id')]).then(([a, r, ai]) => mergeParts('id', a.id, r.id, ai.id)),
  ru: () => Promise.all([import('./app/ru'), import('./ribbon/ru'), import('./ai/ru')]).then(([a, r, ai]) => mergeParts('ru', a.ru, r.ru, ai.ru)),
  ar: () => Promise.all([import('./app/ar'), import('./ribbon/ar'), import('./ai/ar')]).then(([a, r, ai]) => mergeParts('ar', a.ar, r.ar, ai.ar)),
  pt: () => Promise.all([import('./app/pt'), import('./ribbon/pt'), import('./ai/pt')]).then(([a, r, ai]) => mergeParts('pt', a.pt, r.pt, ai.pt)),
  it: () => Promise.all([import('./app/it'), import('./ribbon/it'), import('./ai/it')]).then(([a, r, ai]) => mergeParts('it', a.it, r.it, ai.it)),
  pl: () => Promise.all([import('./app/pl'), import('./ribbon/pl'), import('./ai/pl')]).then(([a, r, ai]) => mergeParts('pl', a.pl, r.pl, ai.pl)),
  cs: () => Promise.all([import('./app/cs'), import('./ribbon/cs'), import('./ai/cs')]).then(([a, r, ai]) => mergeParts('cs', a.cs, r.cs, ai.cs)),
  nl: () => Promise.all([import('./app/nl'), import('./ribbon/nl'), import('./ai/nl')]).then(([a, r, ai]) => mergeParts('nl', a.nl, r.nl, ai.nl)),
  ms: () => Promise.all([import('./app/ms'), import('./ribbon/ms'), import('./ai/ms')]).then(([a, r, ai]) => mergeParts('ms', a.ms, r.ms, ai.ms)),
  he: () => Promise.all([import('./app/he'), import('./ribbon/he'), import('./ai/he')]).then(([a, r, ai]) => mergeParts('he', a.he, r.he, ai.he)),
  hi: () => Promise.all([import('./app/hi'), import('./ribbon/hi'), import('./ai/hi')]).then(([a, r, ai]) => mergeParts('hi', a.hi, r.hi, ai.hi)),
  'zh-TW': () => Promise.all([import('./app/zh-TW'), import('./ribbon/zh-TW'), import('./ai/zh-TW')]).then(([a, r, ai]) => mergeParts('zh-TW', a.zhTW, r.zhTW, ai.zhTW)),
  vi: () => Promise.all([import('./app/vi'), import('./ribbon/vi'), import('./ai/vi')]).then(([a, r, ai]) => mergeParts('vi', a.vi, r.vi, ai.vi)),
  tr: () => Promise.all([import('./app/tr'), import('./ribbon/tr'), import('./ai/tr')]).then(([a, r, ai]) => mergeParts('tr', a.tr, r.tr, ai.tr)),
  hu: () => Promise.all([import('./app/hu'), import('./ribbon/hu'), import('./ai/hu')]).then(([a, r, ai]) => mergeParts('hu', a.hu, r.hu, ai.hu)),
}

const { translate, ensure: ensureLocale } = createLazyI18n(
  { zh: eagerZh, en: eagerEn },
  (lang) => LOADERS[lang](),
)

export { ensureLocale }

// mirror for non-React modules (pagination, editor extensions, AI tools …);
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
  tr: '\n\nKullanıcının iletisiyle aynı dilde yanıt ver; dil belirlenemiyorsa Türkçe yanıt ver.',
  hu: '\n\nVálaszolj ugyanazon a nyelven, amelyen a felhasználó üzenete szól; ha ez nem állapítható meg, válaszolj magyarul.',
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
    const off = window.desktop.onLanguageChanged((next) => {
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
