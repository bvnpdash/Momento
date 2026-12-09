import { useEffect, useState, useSyncExternalStore } from 'react'
import { GlassTabs, GlassButton } from '@/components/liquid-glass'
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { native, isDevice, type UpdateInfo } from '@/lib/bridge'
import { getState, importBackup, refresh, update, useStore } from '@/lib/store'
import type { Settings } from '@/lib/types'
import { Page } from '@/ui/common'
import { AboutScreen, VERSION } from './About'
import { PrivacyScreen } from './Privacy'
import { formatSize } from '@/lib/logic'
import { say } from '@/ui/actions'

const set = (patch: Partial<Settings>) => update((m) => ({ settings: { ...m.settings, ...patch } }))

/** A quiet warm grey instead of the kit's blue; mid-toned so the white glass knob stays visible on both themes. */
const ACCENT = { dark: '#8f8b83', light: '#6d6a63' }
const useAccent = () => {
  const theme = useSyncExternalStore(
    (cb) => { const o = new MutationObserver(cb); o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); return () => o.disconnect() },
    () => document.documentElement.dataset.theme,
  )
  return theme === 'dark' ? ACCENT.dark : ACCENT.light
}

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="mt-9">
    <h2 className="px-1 pb-1 text-[11px] font-medium tracking-[0.2em] text-muted uppercase">{title}</h2>
    <div className="divide-y divide-[color-mix(in_srgb,var(--fg)_9%,transparent)] border-y border-[color-mix(in_srgb,var(--fg)_9%,transparent)]">{children}</div>
  </section>
)
const Row = ({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) => (
  <div className="flex min-h-14 items-center justify-between gap-4 px-1 py-2">
    <div className="min-w-0"><div className="text-[15px]">{label}</div>{hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}</div>
    {children}
  </div>
)
const Chevron = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="text-muted" aria-hidden><path d="M9 5l7 7-7 7" /></svg>
const NavRow = ({ label, hint, onClick }: { label: string; hint?: string; onClick: () => void }) => (
  <button className="row justify-between gap-4 px-1 py-2 text-[15px]" onClick={onClick}><span className="min-w-0"><span className="block">{label}</span>{hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}</span><Chevron /></button>
)

type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; info: UpdateInfo }
  | { kind: 'downloading'; info: UpdateInfo; percent: number }
  | { kind: 'error' }

/** Checks the latest GitHub release and installs it over the running app. Only runs when the person taps. */
function UpdateRow() {
  const [installed, setInstalled] = useState<{ versionName: string; versionCode: number } | null>(null)
  const [state, setState] = useState<UpdateState>({ kind: 'idle' })
  useEffect(() => { Promise.resolve().then(() => native.appVersion()).then(setInstalled).catch(() => {}) }, [])
  useEffect(() => {
    const handle = Promise.resolve().then(() => native.addListener('updateProgress', (e) => setState((cur) => (cur.kind === 'downloading' ? { ...cur, percent: e.percent } : cur))))
    return () => { handle.then((h) => h.remove()).catch(() => {}) }
  }, [])

  const check = async () => {
    setState({ kind: 'checking' })
    try {
      const [info, here] = await Promise.all([native.checkUpdate(), installed ? Promise.resolve(installed) : native.appVersion()])
      setInstalled(here)
      setState(info.versionCode > here.versionCode ? { kind: 'available', info } : { kind: 'current' })
    } catch { setState({ kind: 'error' }) }
  }
  const install = async (info: UpdateInfo) => {
    setState({ kind: 'downloading', info, percent: 0 })
    try {
      const r = await native.installUpdate({ sha256: info.sha256 })
      if (r.needsPermission) { setState({ kind: 'available', info }); say('Allow MOMENTO to install updates, then come back and tap Install') }
      else setState({ kind: 'available', info })
    } catch { setState({ kind: 'error' }) }
  }

  const version = installed ? `Installed ${installed.versionName} (build ${installed.versionCode})` : undefined
  return (
    <>
      {state.kind === 'available' || state.kind === 'downloading' ? (
        <div className="px-1 py-3">
          <div className="text-[15px]">Version {state.info.versionName} is available</div>
          {state.info.notes && <p className="mt-1 text-xs leading-relaxed whitespace-pre-line text-muted">{state.info.notes}</p>}
          <div className="mt-3">
            <GlassButton disabled={state.kind === 'downloading'} onClick={() => install(state.info)}>
              {state.kind === 'downloading' ? (state.percent >= 0 ? `Downloading ${state.percent}%` : 'Downloading…') : 'Download and install'}
            </GlassButton>
          </div>
        </div>
      ) : (
        <NavRow
          label="Check for updates"
          hint={state.kind === 'checking' ? 'Checking…' : state.kind === 'current' ? 'You have the latest version' : state.kind === 'error' ? 'Could not check. Try again later.' : version}
          onClick={check}
        />
      )}
    </>
  )
}

export function SettingsScreen({ onBack, onChangePin }: { onBack: () => void; onChangePin: () => void }) {
  const s = useStore((x) => x.meta.settings)
  const access = useStore((x) => x.access)
  const items = useStore((x) => x.items)
  const [sheet, setSheet] = useState<'' | 'about' | 'privacy'>('')
  const accent = useAccent()
  const toggle = (label: string, checked: boolean, onChange: (v: boolean) => void, hint?: string) => (
    <label className="block cursor-pointer"><Row label={label} hint={hint}><Switch label="" checked={checked} onChange={onChange} color={accent} /></Row></label>
  )
  return (
    <Page title="Settings" onBack={onBack}>
      <div className="scroller h-full overflow-y-auto px-5 pb-[calc(var(--bottom)+40px)]">
        <Group title="Appearance">
          <div className="px-1 py-3"><GlassTabs aria-label="Theme" className="w-full justify-between" value={s.theme} onValueChange={(theme) => set({ theme })} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} /></div>
          {toggle('Pure black', s.amoled, (amoled) => set({ amoled }), 'AMOLED surfaces in dark theme')}
        </Group>

        <Group title="Gallery">
          <div className="slider px-1 py-3"><RangeSlider label="Grid columns" min={2} max={6} value={s.columns} onChange={(columns) => set({ columns })} color={accent} /></div>
          <div className="slider px-1 py-3"><RangeSlider label="Thumbnail spacing" min={0} max={8} value={s.gap} onChange={(gap) => set({ gap })} color={accent} /></div>
          <div className="px-1 py-3"><GlassSelect label="Sort order" className="w-full" value={s.sort} onValueChange={(v: string | null) => { if (v) set({ sort: v as Settings['sort'] }) }} options={[{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }]} /></div>
          {toggle('Group by date', s.grouping, (grouping) => set({ grouping }))}
          {s.grouping && <div className="px-1 py-3"><GlassTabs aria-label="Group by" className="w-full justify-between" value={s.groupBy} onValueChange={(groupBy) => set({ groupBy })} options={[{ value: 'day', label: 'By day' }, { value: 'month', label: 'By month' }]} /></div>}
          {toggle('Reduce glass effects', s.reduceEffects, (reduceEffects) => set({ reduceEffects }), 'Smoother scrolling on slower phones')}
          {isDevice && access !== 'full' && <div className="py-3"><GlassButton onClick={async () => { await native.requestAccess(); refresh() }}>Change photo access</GlassButton></div>}
        </Group>

        <Group title="Privacy">
          {toggle('Unlock Hidden with biometrics', s.biometric, (biometric) => set({ biometric }))}
          <NavRow label="Set or change PIN" onClick={async () => { const status = await native.pinStatus().catch(() => null); if (status) onChangePin(); else say('Available in the Android app') }} />
          <p className="px-1 py-3 text-xs leading-relaxed text-muted">Hidden removes items from MOMENTO’s screens only. Files are not encrypted or moved, and other apps can still see them.</p>
        </Group>

        <Group title="Backup">
          <NavRow label="Export" hint="Albums, favourites and Hidden. No photos, no PIN." onClick={async () => {
            const { favourites, hidden, albums, prints } = getState().meta
            const text = JSON.stringify({ app: 'momento', version: 1, meta: { favourites, hidden, albums, prints } })
            const r = await native.exportBackup({ text, name: `momento-backup-${new Date().toLocaleDateString('en-CA')}.json` }).catch(() => null)
            say(r?.done ? 'Backup saved' : r ? 'Backup cancelled' : 'Available in the Android app')
          }} />
          <NavRow label="Import" hint="Adds to what you already have." onClick={async () => {
            const r = await native.importBackup().catch(() => null)
            if (!r) return say('Available in the Android app')
            if (!r.text) return
            try { importBackup(r.text); say('Backup added') } catch { say('That file is not a MOMENTO backup') }
          }} />
        </Group>

        <Group title="Storage">
          <Row label="Library" hint="Thumbnails are cached on this device and safe to clear."><span className="shrink-0 text-sm whitespace-nowrap text-muted tabular-nums">{items.length.toLocaleString()} · {formatSize(items.reduce((n, i) => n + i.size, 0))}</span></Row>
        </Group>

        {isDevice && <Group title="Updates"><UpdateRow /></Group>}

        <Group title="About">
          <NavRow label="About MOMENTO" onClick={() => setSheet('about')} />
          <NavRow label="Privacy Policy" onClick={() => setSheet('privacy')} />
          <Row label="Version"><span className="text-sm text-muted">{VERSION}</span></Row>
        </Group>
        <p className="mt-10 text-center text-[11px] tracking-[0.2em] text-muted">MOMENTO · BY ZLITCH</p>
      </div>
      {sheet === 'about' && <AboutScreen onBack={() => setSheet('')} onPrivacy={() => setSheet('privacy')} />}
      {sheet === 'privacy' && <PrivacyScreen onBack={() => setSheet('')} />}
    </Page>
  )
}
