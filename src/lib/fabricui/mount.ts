/** Creates an engine for an element and tears it down again. */
export function mount<T extends { destroy(): void }>(make: () => T): { instance: T; dispose: () => void } {
  const instance = make()
  return { instance, dispose: () => instance.destroy() }
}
