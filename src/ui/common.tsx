import { useEffect, useState, type ReactNode } from 'react'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { GlassSlideToConfirm } from '@/components/liquid-glass'
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '@/components/liquid-glass/glass-dialog'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { useBack } from '@/lib/back'
import { Glass, GlassKey } from '@/glass/Glass'
import { Ambient } from '@/glass/Ambient'
import { useStore } from '@/lib/store'

export function IconButton({ label, onClick, children }: { label: string; onClick?: () => void; children: ReactNode }) {
  return <GlassKey label={label} round onClick={onClick}>{children}</GlassKey>
}

export function Empty({ title, text, icon, children }: { title: string; text: string; icon: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-10 py-20 text-center">
      <div className="relative mb-6">
        <span aria-hidden className="panel absolute -top-3 -right-4 size-14 rounded-[22px]" />
        <Glass material="layered" className="orb !rounded-[34px]">{icon}</Glass>
      </div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1.5 max-w-72 text-sm text-muted">{text}</p>
      {children && <div className="mt-6 flex flex-col items-center gap-3">{children}</div>}
    </div>
  )
}

/**
 * A full-screen page over the tabs, closed by its back button or Android's. The header floats, and
 * content scrolls under it (`--page-top` is the room it needs at rest).
 */
export function Page({ title, onBack, actions, children }: { title: string; onBack: () => void; actions?: ReactNode; children: ReactNode }) {
  useBack(true, onBack)
  const latest = useStore((s) => s.items.find((i) => !i.trashed && !s.meta.hidden.includes(i.id)))
  return (
    <section aria-label={title} className="screen page fixed inset-0 z-20 isolate bg-bg">
      <Ambient item={latest} />
      <div className="h-full">{children}</div>
      <div aria-hidden className="edge-top" />
      <header className="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-2 px-3 pt-[calc(var(--top)+8px)] [&>*]:pointer-events-auto">
        <IconButton label="Back" onClick={onBack}><Back /></IconButton>
        <Glass material="crystal" className="flex min-h-12 min-w-0 items-center rounded-full px-5"><h1 className="truncate text-[17px] font-semibold tracking-tight">{title}</h1></Glass>
        <div className="!pointer-events-none ml-auto flex gap-2 [&>*]:pointer-events-auto">{actions}</div>
      </header>
    </section>
  )
}
import { Back } from './icons'

/** `slide` swaps the confirm button for a slider, so a destructive action can't be triggered by a stray tap. */
export function Confirm({ open, title, text, action, slide, onClose, onConfirm }: { open: boolean; title: string; text?: string; action: string; slide?: boolean; onClose: () => void; onConfirm: () => void }) {
  useBack(open, onClose)
  return (
    <GlassDialog alert open={open} onOpenChange={(o: boolean) => { if (!o) onClose() }}>
      <GlassDialogContent>
        <GlassDialogTitle>{title}</GlassDialogTitle>
        {text && <GlassDialogDescription>{text}</GlassDialogDescription>}
        {slide && <div className="px-1 pt-3"><GlassSlideToConfirm size="lg" fillClassName="bg-red-600 text-white" successLabel="Deleting" resetAfter={0} onConfirm={onConfirm}>{`Slide to ${action.toLowerCase()}`}</GlassSlideToConfirm></div>}
        <GlassDialogFooter>
          <GlassDialogClose>Cancel</GlassDialogClose>
          {!slide && <GlassDialogClose variant="solid" onClick={onConfirm}>{action}</GlassDialogClose>}
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}

type PromptProps = { open: boolean; title: string; label: string; action: string; initial?: string; secret?: boolean; description?: string; onClose: () => void; onSubmit: (value: string) => string | void | Promise<string | void> }
/** One text field in a glass dialog. `onSubmit` returns a message to keep it open. */
export function Prompt({ open, title, label, action, initial = '', secret, description, onClose, onSubmit }: PromptProps) {
  const [value, setValue] = useState(initial)
  const [error, setError] = useState('')
  useEffect(() => { if (open) { setValue(initial); setError('') } }, [open, title])
  useBack(open, onClose)
  return (
    <GlassDialog open={open} onOpenChange={(o: boolean) => { if (!o) onClose() }}>
      <GlassDialogContent>
        <GlassDialogTitle>{title}</GlassDialogTitle>
        {description && <GlassDialogDescription>{description}</GlassDialogDescription>}
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (!value.trim()) return setError('Enter a value.')
            const message = await onSubmit(value.trim())
            if (message) { setError(message); setValue(secret ? '' : value) }
          }}
        >
          <Field>
            <FieldLabel className="sr-only">{label}</FieldLabel>
            <GlassInput value={value} onValueChange={(v: string) => { setValue(v); setError('') }} placeholder={label} {...(secret ? { type: 'password', inputMode: 'numeric' as const, autoComplete: 'off' } : { autoComplete: 'off' })} />
          </Field>
          <p role="alert" className="min-h-5 pt-1 text-center text-xs text-red-600 dark:text-red-400">{error}</p>
          <GlassDialogFooter>
            <GlassDialogClose type="button">Cancel</GlassDialogClose>
            <button type="submit" data-press="" className="min-h-12 flex-1 rounded-full bg-neutral-900 text-sm font-semibold text-white dark:bg-white dark:text-black">{action}</button>
          </GlassDialogFooter>
        </form>
      </GlassDialogContent>
    </GlassDialog>
  )
}

export { Sheet } from '@/glass/Sheet'
