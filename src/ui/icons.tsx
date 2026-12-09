const I = (d: string) => function Icon({ filled }: { filled?: boolean }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
}
export const Search = I('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4')
export const Gear = I('M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4')
export const Photos = I('M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 16l5-5 6 6M14 14l2-2 4 4M15.5 8.5h.01')
export const Albums = I('M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM6 5h12M8 2.500h8')
export const Heart = I('M12 20s-8-4.7-8-10.600C4 6.400 6.200 4.500 8.600 4.500c1.600 0 2.800.9 3.4 2 .6-1.100 1.800-2 3.400-2C17.8 4.500 20 6.400 20 9.400 20 15.300 12 20 12 20z')
export const Back = I('M15 5l-7 7 7 7')
export const Share = I('M12 15V4M8 7l4-4 4 4M6 12v8h12v-8')
export const More = function More() {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg>
}
export const Trash = I('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13')
export const Close = I('M6 6l12 12M18 6L6 18')
export const Plus = I('M12 5v14M5 12h14')
export const AddTo = I('M4 6h10M4 12h8M4 18h8M18 12v8M14 16h8')
export const EyeOff = I('M3 3l18 18M10.600 6.100A10 10 0 0 1 21 12a14 14 0 0 1-2 2.800M6.500 7.500A14 14 0 0 0 3 12c2 4 5.500 6 9 6a9 9 0 0 0 4-.9M10 10a3 3 0 0 0 4 4')
export const Play = I('M8 5l11 7-11 7z')
export const Pause = I('M8 5v14M16 5v14')
export const Check = I('M5 12.500l4.500 4.500L19 7.500')
export const Lock = I('M6 11h12v9H6zM8.500 11V8a3.5 3.5 0 0 1 7 0v3')
export const Volume = I('M4 9v6h4l5 4V5L8 9zM17 9a4 4 0 0 1 0 6')
export const Mute = I('M4 9v6h4l5 4V5L8 9zM17 9.500l5 5M22 9.500l-5 5')
export const Calendar = I('M4 6h16v14H4zM4 10h16M8 3v5M16 3v5')
export const Pencil = I('M4 20l1-4L16 5l3 3L8 19zM14 7l3 3')
export const Info = I('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 7.500h.01')
export const Edit = I('M4 6h8M16 6h4M4 12h4M12 12h8M4 18h10M18 18h2M14 4v4M8 10v4M16 16v4')
export const Storage = I('M4 7c0-1.100 3.600-2 8-2s8 .9 8 2-3.600 2-8 2-8-.9-8-2zM4 7v5c0 1.100 3.600 2 8 2s8-.9 8-2V7M4 12v5c0 1.100 3.600 2 8 2s8-.9 8-2v-5')
export const Rotate = I('M4 12a8 8 0 1 0 3-6.200M4 4v4h4')
export const Flip = I('M12 3v18M8 7L3 17h5zM16 7l5 10h-5z')
