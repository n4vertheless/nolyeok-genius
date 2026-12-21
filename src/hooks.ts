import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getSetting, setSetting } from './db'

export function useImageUrl(name?: string) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!name) return
    let u: string | undefined
    let alive = true
    db.images.get(name).then((r) => {
      if (r && alive) {
        u = URL.createObjectURL(r.blob)
        setUrl(u)
      }
    })
    return () => {
      alive = false
      if (u) URL.revokeObjectURL(u)
    }
  }, [name])
  return url
}

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  expandAnswers: boolean
  showAnswers: boolean
  textSize: 'small' | 'default' | 'large' | 'xlarge'
  rememberPosition: boolean
  cardNumber: boolean
  imageQuality: 'low' | 'medium' | 'high'
  deckSort: 'alpha' | 'oldest' | 'newest' | 'custom'
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  expandAnswers: true,
  showAnswers: true,
  textSize: 'default',
  rememberPosition: false,
  cardNumber: false,
  imageQuality: 'medium',
  deckSort: 'custom',
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const s = useLiveQuery(() => getSetting<Partial<Settings>>('app', {}), [], {})
  const merged = { ...DEFAULT_SETTINGS, ...s }
  return [merged, (patch) => setSetting('app', { ...merged, ...patch })]
}

export interface ReviewPrefs {
  enabled: boolean
  deckIds: string[]
  pool: 'learning' | 'learned' | 'both'
  starredOnly: boolean
  hideAnswer: boolean
  buttons?: 'grade' | 'nav' // 잠금화면 아래 버튼: 다시 공부/외웠어 또는 이전/다음
  order: 'random' | 'sequential'
  swap: 'default' | 'swap' | 'random'
  background: string
  times: { time: string; on: boolean }[]
  days: boolean[]
  sound: boolean
  intervalMin: number // 0 = off; repeat every N minutes between fromHour and toHour
  fromHour: number
  toHour: number
}

export const DEFAULT_LOCK: ReviewPrefs = {
  enabled: false,
  deckIds: [],
  pool: 'learning',
  starredOnly: false,
  hideAnswer: true,
  buttons: 'grade',
  order: 'random',
  swap: 'default',
  background: '#1f1f1f',
  times: [],
  days: [true, true, true, true, true, true, true],
  sound: true,
  intervalMin: 0,
  fromHour: 9,
  toHour: 23,
}

export function useReviewPrefs(key: 'lock' | 'notify'): [ReviewPrefs, (p: Partial<ReviewPrefs>) => void] {
  const s = useLiveQuery(() => getSetting<Partial<ReviewPrefs>>(key, {}), [key], {})
  const merged = { ...DEFAULT_LOCK, ...(key === 'notify' ? { times: [{ time: '12:00', on: true }] } : {}), ...s }
  return [merged, (patch) => setSetting(key, { ...merged, ...patch })]
}
