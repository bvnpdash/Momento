import { App } from '@capacitor/app'
import { useEffect, useRef } from 'react'
import { isDevice } from './bridge'

const stack: Array<() => void> = []
export function goBack() {
  const top = stack[stack.length - 1]
  if (top) top()
  return Boolean(top)
}
/** While active, Android's back button (or Escape) runs `fn`. The latest registration wins. */
export function useBack(active: boolean, fn: () => void) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!active) return
    const run = () => ref.current()
    stack.push(run)
    return () => void stack.splice(stack.lastIndexOf(run), 1)
  }, [active])
}
export function listenForBack() {
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) goBack() })
  if (isDevice) App.addListener('backButton', () => { if (!goBack()) App.minimizeApp() }).catch(() => {})
}
