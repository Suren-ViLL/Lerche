import { zh } from './strings-lang/zh'
import { en } from './strings-lang/en'
import { vi } from './strings-lang/vi'
import { tr } from './strings-lang/tr'
import { hu } from './strings-lang/hu'
import { ja } from './strings-lang/ja'
import { ko } from './strings-lang/ko'
import { fr } from './strings-lang/fr'
import { de } from './strings-lang/de'
import { es } from './strings-lang/es'
import { th } from './strings-lang/th'
import { id } from './strings-lang/id'
import { ru } from './strings-lang/ru'
import { ar } from './strings-lang/ar'
import { pt } from './strings-lang/pt'
import { it } from './strings-lang/it'
import { pl } from './strings-lang/pl'
import { cs } from './strings-lang/cs'
import { nl } from './strings-lang/nl'
import { ms } from './strings-lang/ms'
import { he } from './strings-lang/he'
import { hi } from './strings-lang/hi'
import { zhTW } from './strings-lang/zh-TW'

/** home-screen dictionary; zh defines the key set, en must match (type-checked) */
export const strings = {
  zh,
  en,
  vi,
  tr,
  hu,
  ja,
  ko,
  fr,
  de,
  es,
  th,
  id,
  ru,
  ar,
  pt,
  it,
  pl,
  cs,
  nl,
  ms,
  he,
  hi,
  'zh-TW': zhTW,
} as const
