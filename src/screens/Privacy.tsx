import { Page } from '@/ui/common'

export const POLICY_VERSION = '2.2'
export const POLICY_DATE = '9 December 2026'

type Block = { title: string; body: string[] }

/** Matches the source as audited: one small update-check request, no analytics, local storage only. Update if that changes. */
const SECTIONS: Block[] = [
  { title: 'Introduction', body: [
    'MOMENTO is a gallery app by ZLITCH. It works entirely on your device. We do not collect, take or receive any information about you or your photos.',
  ] },
  { title: 'Information We Access', body: [
    'MOMENTO shows the photos and videos on your phone, so it reads them and their details (name, date, size, camera info) on your device. That information stays on your device and is never sent to us or to anyone else.',
  ] },
  { title: 'Photos and Videos', body: [
    'Your photos and videos are only used to show, play, edit, organise and share them when you ask. Edits are saved as new copies on your device. Nothing is uploaded.',
  ] },
  { title: 'Device Permissions', body: [
    'Photos and videos (and selected photos on Android 14+): to show your gallery.',
    'Storage (older Android versions): to read your library and save edited copies.',
    'Biometrics: to unlock Hidden with your fingerprint or face. Android does the check; MOMENTO never receives your biometric data.',
    'Internet: only to check for and download app updates.',
    'Install unknown apps: asked by Android only if you choose to install an update from inside the app.',
  ] },
  { title: 'Local Storage and Processing', body: [
    'Your favourites, albums, Hidden list, recent searches and settings are saved only on your device. Thumbnails are kept in the app’s cache for speed. Everything is processed on your device.',
  ] },
  { title: 'Private Vault and Security', body: [
    'Hidden keeps items out of MOMENTO’s screens until you unlock it with biometrics or your PIN. It does not encrypt files, so other apps that can see your photos can still see them. Your PIN is stored only as a protected hash on your device.',
  ] },
  { title: 'Internet and Network Access', body: [
    'MOMENTO connects to the internet only to look for app updates: when you tap “Check for updates”, and once a day when you open the app unless you turn off “Check automatically” in Settings. It asks GitHub (where updates are published) for for a small file describing the latest version, and downloads the new app only if you choose. GitHub can see your IP address and basic device request details, as any website does. Nothing from your library or your settings is sent, and nothing is uploaded.',
  ] },
  { title: 'Analytics and Diagnostics', body: [
    'MOMENTO has no analytics, advertising or tracking, and sends no crash reports.',
  ] },
  { title: 'Data Sharing', body: [
    'We have no data to share, and we never sell it. A photo leaves the app only when you choose to share it, set it as wallpaper, or open it in another app.',
  ] },
  { title: 'Data Retention and Deletion', body: [
    'Everything stays on your device until you delete it or uninstall MOMENTO. Recently Deleted keeps items for 30 days before they are removed.',
  ] },
  { title: 'Backup and Restore', body: [
    'If you export a backup, it is a small file saved where you choose. It lists albums, favourites and Hidden, and never contains photos or your PIN. Android cloud backup is turned off for MOMENTO.',
  ] },
  { title: 'Children’s Privacy', body: [
    'MOMENTO collects no information from anyone, including children.',
  ] },
  { title: 'Security Measures', body: [
    'Your data never leaves your device. Hidden locks automatically when you leave the app, and screenshots are blocked while it is open.',
  ] },
  { title: 'Changes to This Policy', body: [
    'If this changes, the version and date above will be updated.',
  ] },
  { title: 'Contact Information', body: [
    'Developer: ZLITCH',
  ] },
]

export function PrivacyScreen({ onBack }: { onBack: () => void }) {
  return (
    <Page title="Privacy Policy" onBack={onBack}>
      <article className="scroller h-full overflow-y-auto px-5 pt-[calc(var(--top)+72px)] pb-[calc(var(--bottom)+32px)] text-[15px] leading-relaxed" style={{ userSelect: 'text' }}>
        <p className="text-xs text-muted">MOMENTO by ZLITCH · Version {POLICY_VERSION} · Effective {POLICY_DATE}</p>
        {SECTIONS.map((s, i) => (
          <section key={s.title} className="panel mt-3 px-4 py-4">
            <h2 className="text-base font-semibold">{i + 1}. {s.title}</h2>
            {s.body.map((p) => <p key={p} className="mt-2 text-muted">{p}</p>)}
          </section>
        ))}
      </article>
    </Page>
  )
}
