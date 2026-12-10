export interface FolderOptions { open?: boolean; onOpenChange?: (open: boolean) => void }
export declare class Folder {
  static HZ: number
  static P: number
  static OPEN: number
  static LEAN: number
  static HOVER: number
  static TAB: number
  static TAB_H: number
  static SEAM: number
  static PAD: number
  static CELL: number
  static outline(W: number, H: number, i?: number): string
  static box(W: number, H: number, i: number, r: number): string
  constructor(root: HTMLElement, options?: FolderOptions)
  readonly isOpen: boolean
  toggle(): void
  setOpen(open: boolean, quiet?: boolean): void
  set(options?: { onOpenChange?: (open: boolean) => void }): void
  destroy(): void
}
