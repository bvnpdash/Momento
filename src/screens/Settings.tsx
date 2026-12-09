import { useState } from 'react'
import { GlassTabs, GlassButton } from '@/components/liquid-glass'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { native, isDevice } from '@/lib/bridge'
import { getState, importBackup, refresh, update, useStore } from '@/lib/store'
import type { Settings } from '@/lib/types'
import { Page, Sheet } from '@/ui/common'
import { say } from '@/ui/actions'

export const VERSION = '1.3.0'
const set = (patch: Partial<Settings>) => update((m) => ({ settings: { ...m.settings, ...patch } }))
const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mt-6"><h2 className="mb-2 text-xs font-semibold tracking-[0.14em] text-muted uppercase">{title}</h2><div className="space-y-4 rounded-2xl bg-surface p-4">{children}</div></section>
)

export function SettingsScreen({ onBack, onChangePin }: { onBack: () => void; onChangePin: () => void }) {
  const s = useStore((x) => x.meta.settings)
  const access = useStore((x) => x.access)
  const [sheet, setSheet] = useState<'' | 'licenses' | 'privacy'>('')
  const [license, setLicense] = useState('')
  return (
    <Page title="Settings" onBack={onBack}>
      <div className="scroller h-full overflow-y-auto px-4 pb-[calc(var(--bottom)+32px)]">
        <Section title="Appearance">
          <GlassTabs aria-label="Theme" className="w-full justify-between" value={s.theme} onValueChange={(theme) => set({ theme })} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} />
        </Section>
        <Section title="Gallery">
          <div className="slider"><RangeSlider label="Grid columns" min={2} max={6} value={s.columns} onChange={(columns) => set({ columns })} /></div>
          <div className="slider"><RangeSlider label="Thumbnail spacing" min={0} max={8} value={s.gap} onChange={(gap) => set({ gap })} /></div>
          <GlassSelect label="Sort order" className="w-full" value={s.sort} onValueChange={(v: string | null) => { if (v) set({ sort: v as Settings["sort"] }) }} options={[{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }]} />
          <Switch label="Group by date" checked={s.grouping} onChange={(grouping) => set({ grouping })} />
          {s.grouping && <GlassTabs aria-label="Group by" className="w-full justify-between" value={s.groupBy} onValueChange={(groupBy) => set({ groupBy })} options={[{ value: 'day', label: 'By day' }, { value: 'month', label: 'By month' }]} />}
          <Switch label="Reduce glass effects (smoother scrolling)" checked={s.reduceEffects} onChange={(reduceEffects) => set({ reduceEffects })} />
          {isDevice && access !== 'full' && <GlassButton onClick={async () => { await native.requestAccess(); refresh() }}>Change photo access</GlassButton>}
        </Section>
        <Section title="Privacy">
          <Switch label="Unlock Hidden with biometrics" checked={s.biometric} onChange={(biometric) => set({ biometric })} />
          <button className="row" onClick={async () => { const status = await native.pinStatus().catch(() => null); if (status) onChangePin(); else say('Available in the Android app') }}>Set or change PIN</button>
          <p className="text-xs text-muted">Hidden removes items from MOMENTO’s screens only. Files are not encrypted or moved, and other apps can still see them.</p>
        </Section>
        <Section title="Backup">
          <button className="row" onClick={async () => {
            const { favourites, hidden, albums, prints } = getState().meta
            const text = JSON.stringify({ app: 'momento', version: 1, meta: { favourites, hidden, albums, prints } })
            const r = await native.exportBackup({ text, name: `momento-backup-${new Date().toLocaleDateString('en-CA')}.json` }).catch(() => null)
            say(r?.done ? 'Backup saved' : r ? 'Backup cancelled' : 'Available in the Android app')
          }}>Export albums, favourites and Hidden</button>
          <button className="row" onClick={async () => {
            const r = await native.importBackup().catch(() => null)
            if (!r) return say('Available in the Android app')
            if (!r.text) return
            try { importBackup(r.text); say('Backup added') } catch { say('That file is not a MOMENTO backup') }
          }}>Import a backup</button>
          <p className="text-xs text-muted">The backup lists which files are in albums, favourites and Hidden. It never contains photos or your PIN. Importing only adds to what you have.</p>
        </Section>
        <Section title="About">
          <div className="text-center"><div className="wordmark text-lg">MOMENTO</div><div className="text-xs text-muted">Every moment, beautifully kept.</div><div className="mt-2 text-[11px] tracking-[0.2em]">BY ZLITCH</div><div className="mt-1 text-xs text-muted">Version {VERSION}</div></div>
          <button className="row" onClick={() => { setSheet('licenses'); fetch('./liquid-glass-LICENSE.txt').then((r) => r.text()).then(setLicense).catch(() => {}) }}>Open-source licenses</button>
          <button className="row" onClick={() => setSheet('privacy')}>Privacy policy</button>
        </Section>
      </div>
      {sheet === 'licenses' && (
        <Sheet title="Open-source licenses" onClose={() => setSheet('')}>
          <h3 className="font-semibold">Liquid Glass UI (MIT)</h3>
          <pre className="mt-2 text-[11px] whitespace-pre-wrap text-muted">{license}</pre>
          <p className="mt-4 text-sm">Also built with React (MIT), UI SDK (MIT), Capacitor (MIT), Tailwind CSS (MIT), AndroidX (Apache 2.0) and the Geist typeface (SIL OFL 1.1).</p>
        </Sheet>
      )}
      {sheet === 'privacy' && (
        <Sheet title="Privacy policy" onClose={() => setSheet('')}>
          <div className="space-y-3 text-sm">
            <p>MOMENTO reads the photos and videos you allow it to, to show them on this device. It has no accounts, analytics or advertising, and it sends nothing anywhere.</p>
            <p>Favourites, albums, Recently Deleted, Hidden, recent searches and preferences are stored on this device. Uninstalling the app or clearing its data removes them; your photos remain.</p>
            <p>Your PIN is stored only as a salted hash, encrypted with a key held in Android Keystore. Biometric checks are done by Android; MOMENTO never sees biometric data.</p>
            <p>Sharing sends files to the app you choose, under that app’s policy.</p>
          </div>
        </Sheet>
      )}
    </Page>
  )
}
