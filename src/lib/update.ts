import { useSyncExternalStore } from 'react'
import { native, isDevice, type UpdateInfo } from './bridge'

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; info: UpdateInfo }
  | { kind: 'downloading'; info: UpdateInfo; percent: number }
  | { kind: 'error' }

export type Installed = { versionName: string; versionCode: number }

let state: UpdateState = { kind: 'idle' }
let installed: Installed | null = null
const listeners = new Set<() => void>()
const set = (s: UpdateState) => { state = s; listeners.forEach((l) => l()) }
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const useUpdate = () => useSyncExternalStore(subscribe, () => state)

const LAST_KEY = 'momento.updateCheck'
const DAY = 24 * 60 * 60 * 1000
const remember = () => { try { localStorage.setItem(LAST_KEY, String(Date.now())) } catch { /* ignore */ } }
const dueForCheck = () => { try { return Date.now() - Number(localStorage.getItem(LAST_KEY) || 0) > DAY } catch { return true } }

export async function getInstalled(): Promise<Installed | null> {
  if (installed) return installed
  try { installed = await native.appVersion() } catch { /* not on a device */ }
  return installed
}

/** Asks GitHub for update.json. Returns the new version if there is one. */
export async function checkNow(): Promise<UpdateInfo | null> {
  if (!isDevice || state.kind === 'checking' || state.kind === 'downloading') return null
  set({ kind: 'checking' })
  try {
    const [info, here] = await Promise.all([native.checkUpdate(), getInstalled()])
    remember()
    if (here && info.versionCode > here.versionCode) { set({ kind: 'available', info }); return info }
    set({ kind: 'current' })
  } catch { set({ kind: 'error' }) }
  return null
}

/** Quiet once-a-day check on app open. Errors stay silent. */
export async function autoCheck(enabled: boolean): Promise<UpdateInfo | null> {
  if (!enabled || !dueForCheck()) return null
  const info = await checkNow()
  if (state.kind === 'error') set({ kind: 'idle' })
  return info
}

export async function installNow(info: UpdateInfo): Promise<'started' | 'needsPermission' | 'failed'> {
  set({ kind: 'downloading', info, percent: 0 })
  const handle = Promise.resolve().then(() => native.addListener('updateProgress', (e) => {
    if (state.kind === 'downloading') set({ ...state, percent: e.percent })
  }))
  try {
    const r = await native.installUpdate({ sha256: info.sha256 })
    set({ kind: 'available', info })
    return r.needsPermission ? 'needsPermission' : 'started'
  } catch { set({ kind: 'error' }); return 'failed' } finally { handle.then((h) => h.remove()).catch(() => {}) }
}
