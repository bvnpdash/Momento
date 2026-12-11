"use client";

import { useState } from "react";
import type { ReactNode } from "react";

export class Spring {
  v = 0;
  constructor(public x: number, public t: number, public k: number, public c: number) {}
  to(t: number, k = this.k, c = this.c) { this.t = t; this.k = k; this.c = c; }
  step(dt: number) { const a = -this.k * (this.x - this.t) - this.c * this.v; this.v += a * dt; this.x += this.v * dt; }
  get still() { return Math.abs(this.x - this.t) < 0.01 && Math.abs(this.v) < 0.01; }
}

export type Tone = "dark" | "light";
export const FILL: Record<Tone, [number, number, number]> = { dark: [17, 17, 19], light: [236, 236, 239] };

export const VERT = "attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }";
/**
 * MOMENTO's four actions, in place of the source's Camera, Photo, Voice and File. `motion` names which of the source's
 * four hover animations each one plays; the glyphs carry the matching `data-part`s.
 */
export const ICONS: { label: string; motion: "camera" | "photo" | "voice" | "file"; glyph: ReactNode }[] = [
  {
    label: "New album",
    motion: "photo",
    glyph: <><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><circle data-part="sun" cx="9" cy="9.8" r="1.5" /><path data-part="hill" pathLength={1} d="m20.5 15.4-4.3-4.3a1.4 1.4 0 0 0-2 0L5.8 19.4" /></>,
  },
  {
    label: "Restore backup",
    motion: "file",
    glyph: <path data-part="clip" pathLength={1} d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4L4.5 8.8M4.5 4.2v4.6h4.6M12 8.5V12l2.8 1.8" />,
  },
  {
    label: "Free up space",
    motion: "camera",
    glyph: <><path data-part="body" d="M4 7c0-1.1 3.6-2 8-2s8 .9 8 2v10c0 1.1-3.6 2-8 2s-8-.9-8-2ZM4 7c0 1.1 3.6 2 8 2s8-.9 8-2" /><circle data-part="lens" cx="12" cy="14" r="2.2" /></>,
  },
  {
    label: "Recently deleted",
    motion: "voice",
    glyph: <><path data-part="head" d="M5 7h14M9.5 7V4.5h5V7" /><path d="m6.5 7 .9 12.5h9.2L17.5 7M10 11v5M14 11v5" /></>,
  },
];

/** Open state that a parent may hold instead (the video's screen opens and closes both together). */
export function useOpen(defaultOpen: boolean, open?: boolean, onOpenChange?: (open: boolean) => void) {
  const [inner, setInner] = useState(defaultOpen);
  const controlled = open !== undefined;
  return [controlled ? open : inner, (v: boolean) => (onOpenChange ? onOpenChange(v) : setInner(v)), controlled] as const;
}

/** An icon's animation plays once, to its end, however quickly the pointer moves on. */
export function play(el: HTMLElement) {
  if (el.hasAttribute("data-play")) return;
  el.setAttribute("data-play", "");
  setTimeout(() => el.removeAttribute("data-play"), 760);
}

export interface LiquidProps { tone?: Tone; defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; onAction?: (index: number) => void }
