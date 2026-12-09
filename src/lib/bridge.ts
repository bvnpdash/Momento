import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { Access, MediaItem } from './types'

/** What the vault remembers about an encrypted item (decrypted on demand by the native side). */
export type VaultEntry = { id: string; kind: 'image' | 'video'; name: string; mime: string; date: number; width: number; height: number; size: number; duration: number; added: number }
export type VaultInput = Pick<MediaItem, 'id' | 'uri' | 'kind' | 'name' | 'mime' | 'date' | 'width' | 'height' | 'duration'>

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
  vaultList(): Promise<{ items: VaultEntry[] }>
  vaultAdd(o: { items: VaultInput[] }): Promise<{ added: { vaultId: string; uri: string }[]; failed: number }>
  vaultThumb(o: { id: string }): Promise<{ data: string }>
  vaultOpen(o: { id: string }): Promise<{ path: string }>
  vaultPreview(o: { id: string; size: number }): Promise<{ path: string }>
  vaultRestore(o: { ids: string[] }): Promise<{ restored: string[]; failed: number }>
  vaultDelete(o: { ids: string[] }): Promise<void>
  vaultWipe(): Promise<void>
  addListener(event: 'mediaChanged', fn: () => void): Promise<PluginListenerHandle>
}

const plugin = registerPlugin<Native>('Momento')
/** Browser tests inject their own bridge; this branch is compiled out of production builds. */
const injected = import.meta.env.MODE === 'e2e' ? (window as unknown as { __bridge?: Native }).__bridge : undefined
export const native: Native = injected ?? plugin
export const isDevice = Boolean(injected) || Capacitor.isNativePlatform()
export const fileUrl = (path: string) => (path.startsWith('data:') || path.startsWith('blob:') || path.startsWith('/@') ? path : Capacitor.convertFileSrc(path))
