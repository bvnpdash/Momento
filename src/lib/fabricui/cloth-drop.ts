/** Stand-in: the original cloth-drop module was not supplied. Only the pixel density is needed here. */
export const ClothDrop = {
  density(_w: number, _h: number): number {
    return Math.min(2, window.devicePixelRatio || 1)
  },
}
