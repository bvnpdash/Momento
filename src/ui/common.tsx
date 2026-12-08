import { useEffect, useState, type ReactNode } from 'react'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { GlassButton, GlassSlideToConfirm } from '@/components/liquid-glass'
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from '@/components/liquid-glass/glass-dialog'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { useBack } from '@/lib/back'

export function IconButton({ label, onClick, children }: { label: string; onClick?: () => void; children: ReactNode }) {
  return <GlassButton aria-label={label} size="lg" className="w-12 !px-0" onClick={onClick}>{children}</GlassButton>
}

export function Empty({ title, text, icon, children }: { title: string; text: string; icon: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-10 py-20 text-center">
      <div className="mb-5 grid size-16 place-items-center rounded-2xl bg-surface text-muted">{icon}</div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1.5 max-w-72 text-sm text-muted">{text}</p>
      {children && <div className="mt-6 flex flex-col items-center gap-3">{children}</div>}
    </div>
  )
}

/** A full-screen page over the tabs, closed by its back button or Android's. */
export function Page({ title, onBack, actions, children }: { title: string; onBack: () => void; actions?: ReactNode; children: ReactNode }) {
  useBack(true, onBack)
  return (
    <section aria-label={title} className="screen fixed inset-0 z-20 flex flex-col bg-bg">
      <header className="flex items-center gap-3 px-3 pt-[calc(var(--top)+8px)] pb-2">
        <IconButton label="Back" onClick={onBack}><Back /></IconButton>
        <h1 className="min-w-0 flex-1 truncate text-xl font-semibold tracking-tight">{title}</h1>
        {actions}
      </header>
      <div className="min-h-0 flex-1">{children}</div>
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
            <button type="submit" className="min-h-11 flex-1 rounded-full bg-neutral-900 text-sm font-semibold text-white dark:bg-white dark:text-black">{action}</button>
          </GlassDialogFooter>
        </form>
      </GlassDialogContent>
    </GlassDialog>
  )
}

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useBack(true, onClose)
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/45" onClick={onClose}>
      <div role="dialog" aria-modal aria-label={title} className="sheet max-h-[75%] w-full overflow-y-auto rounded-t-3xl bg-raised px-5 pt-3 pb-[calc(var(--bottom)+20px)] text-fg" onClick={(e) => e.stopPropagation()}>
        <div aria-hidden className="mx-auto mb-3 h-1 w-9 rounded-full bg-muted/40" />
        <h2 className="mb-3 text-lg font-semibold">{title}</h2>
        {children}
      </div>
    </div>
  )
}
