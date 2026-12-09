import { useEffect, useState } from 'react'
import { native } from '@/lib/bridge'
import { getState, setState } from '@/lib/store'
import { Prompt } from '@/ui/common'

export type LockMode = 'unlock' | 'change'
/** PIN setup, PIN entry and biometrics. `onDone` runs only after the person has proved who they are. */
export function Lock({ mode, onDone, onClose }: { mode: LockMode; onDone: () => void; onClose: () => void }) {
  const [step, setStep] = useState<'' | 'enter' | 'new' | 'repeat'>('')
  const [first, setFirst] = useState('')
  const pass = () => { setState({ unlocked: true }); if (mode === 'change') setStep('new'); else onDone() }
  useEffect(() => {
    native.pinStatus().then(async ({ hasPin, biometric }) => {
      if (!hasPin) return setStep('new')
      if (biometric && getState().meta.settings.biometric) {
        const { ok } = await native.biometricAuth().catch(() => ({ ok: false }))
        if (ok) return pass()
      }
      setStep('enter')
    }).catch(onClose)
  }, [])
  const titles = { enter: 'Enter PIN', new: 'Create a PIN', repeat: 'Repeat PIN' }
  return (
    <Prompt
      key={step}
      open={step !== ''}
      secret
      title={step ? titles[step] : ''}
      description={step === 'new' ? '4 to 12 digits. It cannot be recovered. It opens the private vault (encrypted) and Hidden (not encrypted).' : undefined}
      label="PIN"
      action="Continue"
      onClose={onClose}
      onSubmit={async (pin) => {
        if (!/^\d{4,12}$/.test(pin)) return 'Use 4 to 12 digits.'
        if (step === 'enter') {
          const { ok, waitSeconds } = await native.checkPin({ pin })
          if (!ok) return waitSeconds ? `Too many attempts. Try again in ${waitSeconds}s.` : 'Wrong PIN.'
          pass()
        } else if (step === 'new') { setFirst(pin); setStep('repeat') }
        else if (pin !== first) { setStep('new') }
        else { await native.setPin({ pin }); setState({ unlocked: true }); onDone() }
      }}
    />
  )
}
