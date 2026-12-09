import { useEffect, useState } from 'react'
import { Page } from '@/ui/common'

/** Shows the bundled third-party notices. Their licence texts must ship with the app, so the files stay in public/. */
export function AcknowledgementsScreen({ onBack }: { onBack: () => void }) {
  const [text, setText] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => { fetch('./THIRD_PARTY_NOTICES.txt').then((r) => (r.ok ? r.text() : Promise.reject())).then(setText).catch(() => setFailed(true)) }, [])
  return (
    <Page title="Acknowledgements" onBack={onBack}>
      <div className="scroller h-full overflow-y-auto px-5 pb-[calc(var(--bottom)+32px)]" style={{ userSelect: 'text' }}>
        <p className="text-sm text-muted">MOMENTO is built with the open-source software below. Thank you to its authors.</p>
        {failed ? <p className="mt-4 text-sm">The notices could not be loaded.</p> : <pre className="mt-4 text-[11px] leading-relaxed whitespace-pre-wrap text-muted">{text}</pre>}
      </div>
    </Page>
  )
}
