import { Haptics, ImpactStyle } from '@capacitor/haptics'
export const tap = () => void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
