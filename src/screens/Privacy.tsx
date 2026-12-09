import { Page } from '@/ui/common'

export const POLICY_VERSION = '2.0'
export const POLICY_DATE = '9 December 2026'
const TODO = '[Developer to fill in before publishing]'

type Block = { title: string; body: string[] }

/** Written from an audit of this repository's source, manifest and native plugin. If the code changes, update this text. */
const SECTIONS: Block[] = [
  { title: 'Introduction', body: [
    'MOMENTO is a gallery app made by ZLITCH. This policy explains what the app does with your information. It describes what the app’s own code does at the time of this version.',
    'The short version: MOMENTO shows the photos and videos on your device. Its own code does not create accounts, include analytics or advertising, or send your information to any server.',
  ] },
  { title: 'Information We Access', body: [
    'MOMENTO reads the photos and videos you allow it to see, along with their details: file name, folder, date, size, dimensions, duration and, in the photo details view, camera information from the file (EXIF).',
    'It also keeps its own records: favourites, albums, Recently Deleted and Hidden lists, recent searches, a PIN check value and your settings.',
  ] },
  { title: 'Photos and Videos', body: [
    'Photos and videos are used only to show your gallery, play videos, edit, share and organise them on your device. Edits are saved as new copies in Pictures/Momento. The original is not changed.',
    'MOMENTO does not analyse what is in your pictures and does not upload them.',
  ] },
  { title: 'Device Permissions', body: [
    'Photos and Videos (READ_MEDIA_IMAGES, READ_MEDIA_VIDEO): to list and show your media on Android 13 and newer.',
    'Selected photos (READ_MEDIA_VISUAL_USER_SELECTED): lets you give access to only some photos on Android 14 and newer.',
    'Storage read (READ_EXTERNAL_STORAGE, Android 12 and older) and storage write (WRITE_EXTERNAL_STORAGE, Android 9 and older): to read your library and to save edited copies on those versions.',
    'Biometrics (USE_BIOMETRIC): to unlock Hidden with your fingerprint or face. Android performs the check; MOMENTO never receives biometric data.',
    'Internet (INTERNET): this permission is declared in the app. MOMENTO’s own code makes no network requests. It is part of the standard Capacitor app template and is a candidate for removal in a later version.',
  ] },
  { title: 'Local Storage and Processing', body: [
    'Favourites, albums, lists, recent searches and settings are stored in the app’s private storage on your device. Thumbnails and previews are kept in the app’s cache so scrolling is fast; Android can clear this cache at any time.',
    'All processing, including thumbnails, search, edits and finding duplicates, happens on your device.',
  ] },
  { title: 'Private Vault and Security', body: [
    'Hidden is a lock inside MOMENTO. It removes items from MOMENTO’s screens until you unlock it with biometrics or your PIN. It does not encrypt files or move them. Other apps that can see your photos can still see them.',
    'Your PIN is never stored as typed. Only a salted hash is kept, encrypted with a key held in the Android Keystore. Repeated wrong attempts are slowed down.',
  ] },
  { title: 'Internet and Network Access', body: [
    'MOMENTO’s own code does not send or receive data over the internet. Fonts and all app resources are bundled inside the app.',
    'If you share a photo, it goes to the app you choose, which then follows its own network behaviour and policy.',
  ] },
  { title: 'Analytics and Diagnostics', body: [
    'MOMENTO contains no analytics, advertising or crash-reporting SDK. We do not receive usage data or crash reports from the app. Google Play, if you install through it, may collect its own diagnostics under Google’s policy.',
  ] },
  { title: 'Data Sharing', body: [
    'We do not receive your data, so we do not sell or share it. Data leaves your device only when you act: sharing a file, “Open with”, setting a wallpaper (handed to Android’s chooser) or saving a backup file.',
  ] },
  { title: 'Data Retention and Deletion', body: [
    'MOMENTO’s records stay on your device until you remove them or uninstall the app or clear its data. Your photos stay on your device in that case.',
    'Recently Deleted keeps items for 30 days. On Android 11 and newer this uses Android’s own trash, and Android removes the files when time is up. “Delete permanently” removes the file from your device for every app.',
  ] },
  { title: 'Backup and Restore', body: [
    'Settings > Backup saves a file listing which items are in albums, favourites and Hidden. It never contains photos or your PIN. You choose where it is saved and who can read it. Importing only adds to what you already have.',
    'Android cloud backup of the app is turned off, so MOMENTO’s records are not copied to Google’s backup service.',
  ] },
  { title: 'Children’s Privacy', body: [
    'MOMENTO is not directed at children and does not knowingly collect personal information from anyone, including children. The app does not collect personal information, so there is nothing to delete on request.',
  ] },
  { title: 'Security Measures', body: [
    'Measures in place: PIN stored as a salted hash protected by Android Keystore, biometric unlock handled by Android, attempt slowing, screenshots blocked while Hidden is open, and Hidden locking when the app leaves the screen.',
    'No system is perfectly secure. Hidden is not encryption, so do not rely on it to protect files from other apps or people with access to your device.',
  ] },
  { title: 'Changes to This Policy', body: [
    'If the app’s behaviour changes, this policy will be updated and the version and effective date above will change.',
  ] },
  { title: 'Contact Information', body: [
    `Developer: ZLITCH`,
    `Email: ${TODO}`,
    `Postal address / registration details (if applicable): ${TODO}`,
  ] },
]

export function PrivacyScreen({ onBack }: { onBack: () => void }) {
  return (
    <Page title="Privacy Policy" onBack={onBack}>
      <article className="scroller h-full overflow-y-auto px-5 pb-[calc(var(--bottom)+32px)] text-[15px] leading-relaxed" style={{ userSelect: 'text' }}>
        <p className="text-xs text-muted">MOMENTO by ZLITCH · Version {POLICY_VERSION} · Effective {POLICY_DATE}</p>
        {SECTIONS.map((s, i) => (
          <section key={s.title} className="mt-6">
            <h2 className="text-base font-semibold">{i + 1}. {s.title}</h2>
            {s.body.map((p) => <p key={p} className="mt-2 text-muted">{p}</p>)}
          </section>
        ))}
      </article>
    </Page>
  )
}
