import { Page } from '@/ui/common'

export const VERSION = '2.0.0'

export function AboutScreen({ onBack, onPrivacy, onNotices }: { onBack: () => void; onPrivacy: () => void; onNotices: () => void }) {
  return (
    <Page title="About" onBack={onBack}>
      <div className="scroller h-full overflow-y-auto px-5 pb-[calc(var(--bottom)+32px)]">
        <div className="flex flex-col items-center pt-10 text-center">
          <img src="./icon.png" alt="" className="size-24 rounded-[22px]" />
          <div className="wordmark mt-5 text-2xl">MOMENTO</div>
          <p className="mt-1 text-sm text-muted">Every moment, beautifully kept.</p>
          <p className="mt-4 text-sm">A premium photo gallery experience.</p>
          <p className="mt-4 text-xs text-muted">Version {VERSION}</p>
          <p className="mt-1 text-[11px] tracking-[0.2em]">DESIGNED &amp; DEVELOPED BY ZLITCH</p>
        </div>
        <div className="mt-10 rounded-2xl bg-surface px-4">
          <button className="row" onClick={onPrivacy}>Privacy Policy</button>
          <button className="row" onClick={onNotices}>Third-party acknowledgements</button>
        </div>
      </div>
    </Page>
  )
}
