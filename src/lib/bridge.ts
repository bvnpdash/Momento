import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { Access, Exif, MediaItem } from './types'

export type UpdateInfo = { versionCode: number; versionName: string; notes: string; sha256: string; size: number }

/** The native side: android/app/src/main/java/com/zlitch/momento/MomentoPlugin.java */
export interface Native {
  access(): Promise<{ access: Access }>
  requestAccess(): Promise<{ access: Access }>
  openAppSettings(): Promise<void>
  list(o: { offset: number; limit: number }): Promise<{ items: MediaItem[] }>
  thumbnail(o: { requestId: string; id: string; uri: string; kind: string; size: number }): Promise<{ path: string }>
  preview(o: { uri: string; size: number }): Promise<{ path: string }>
  cancel(o: { requestId: string }): Promise<void>
  share(o: { uris: string[]; mime: string }): Promise<void>
  openWith(o: { uri: string; mime: string }): Promise<void>
  setWallpaper(o: { uri: string; mime: string }): Promise<void>
  remove(o: { uris: string[] }): Promise<{ deleted: boolean }>
  pinStatus(): Promise<{ hasPin: boolean; biometric: boolean }>
  setPin(o: { pin: string }): Promise<void>
  checkPin(o: { pin: string }): Promise<{ ok: boolean; waitSeconds: number }>
  biometricAuth(): Promise<{ ok: boolean }>
  setSecure(o: { secure: boolean }): Promise<void>
  version(): Promise<{ version: string }>
  trash(o: { uris: string[]; on: boolean }): Promise<{ supported: boolean; done: boolean }>
  saveImage(o: { data: string; name: string }): Promise<void>
  rename(o: { uri: string; name: string }): Promise<{ done: boolean }>
  details(o: { uri: string }): Promise<Exif>
  exportBackup(o: { text: string; name: string }): Promise<{ done: boolean }>
  importBackup(): Promise<{ text: string }>
  appVersion(): Promise<{ versionName: string; versionCode: number }>
  checkUpdate(): Promise<UpdateInfo>
  installUpdate(o: { sha256: string }): Promise<{ started: boolean; needsPermission: boolean }>
  addListener(event: 'mediaChanged', fn: () => void): Promise<PluginListenerHandle>
  addListener(event: 'updateProgress', fn: (e: { percent: number }) => void): Promise<PluginListenerHandle>
}

const plugin = registerPlugin<Native>('Momento')
/** Browser tests inject their own bridge; this branch is compiled out of production builds. */
const injected = import.meta.env.MODE === 'e2e' ? (window as unknown as { __bridge?: Native }).__bridge : undefined
export const native: Native = injected ?? plugin
export const isDevice = Boolean(injected) || Capacitor.isNativePlatform()
export const fileUrl = (path: string) => (path.startsWith('data:') || path.startsWith('blob:') || path.startsWith('/@') ? path : Capacitor.convertFileSrc(path))
