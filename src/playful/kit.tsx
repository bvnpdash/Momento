"use client";

import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { SNAP_CURVE, SNAP_MS } from "../registry/motion";
import styles from "./kit.module.css";

export { styles as kit };

export const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
export const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
export const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A small seeded generator, so a recording run twice throws the same pieces. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Loop {
  ctx: CanvasRenderingContext2D;
  /** The canvas's size in CSS pixels. */
  size(): { w: number; h: number };
  /** Makes sure frames are running; they stop on their own once `busy` says there is nothing left to move. */
  wake(): void;
  dispose(): void;
}

/**
 * A page-wide canvas that steps a simulation in fixed small steps and draws it, and sleeps when nothing moves.
 * `zoom` is how much the page around it is scaled up for filming, so it keeps that many more pixels.
 */
export function createLoop(canvas: HTMLCanvasElement, zoom: number, hooks: { step(dt: number): void; draw(ctx: CanvasRenderingContext2D, w: number, h: number): void; busy(): boolean; frame?(dt: number): void }): Loop {
  const ctx = canvas.getContext("2d")!;
  let raf = 0, last = 0, width = 0, height = 0, dpr = 1;
  const fit = () => {
    const w = canvas.offsetWidth, h = canvas.offsetHeight, ratio = Math.min(2, window.devicePixelRatio || 1) * zoom;
    if (w === width && h === height && ratio === dpr) return;
    width = w; height = h; dpr = ratio;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  };
  const frame = (now: number) => {
    raf = 0;
    fit();
    let dt = Math.min(0.1, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    hooks.frame?.(dt);
    while (dt > 1e-6) { const part = Math.min(dt, 1 / 120); hooks.step(part); dt -= part; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hooks.draw(ctx, width, height);
    if (hooks.busy()) raf = requestAnimationFrame(frame); else last = 0;
  };
  return {
    ctx,
    size: () => { fit(); return { w: width, h: height }; },
    wake: () => { if (!raf) raf = requestAnimationFrame(frame); },
    dispose: () => { cancelAnimationFrame(raf); raf = 0; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); },
  };
}

/** Where a point of an element is, in the canvas's own CSS pixels, whatever the page is scaled by. */
export function place(canvas: HTMLCanvasElement, el: Element, fx = 0.5, fy = 0.5) {
  const frame = canvas.getBoundingClientRect(), box = el.getBoundingClientRect(), k = canvas.offsetWidth / frame.width || 1;
  return { x: (box.left + box.width * fx - frame.left) * k, y: (box.top + box.height * fy - frame.top) * k };
}
/** An element's box in the canvas's own CSS pixels. */
export function boxOf(canvas: HTMLCanvasElement, el: Element) {
  const frame = canvas.getBoundingClientRect(), box = el.getBoundingClientRect(), k = canvas.offsetWidth / frame.width || 1;
  return { left: (box.left - frame.left) * k, top: (box.top - frame.top) * k, width: box.width * k, height: box.height * k };
}

/**
 * A word that changes letter by letter: the old letters blur away where they stood while the new ones grow in, one
 * after another. Every word stands in the same place against one edge, so a longer or shorter word moves nothing.
 */
export function Morph({ text, align = "end", className }: { text: string; align?: "start" | "center" | "end"; className?: string }) {
  const [words, setWords] = useState([{ id: 0, text }]);
  const last = words[words.length - 1];
  if (last.text !== text) setWords([...words, { id: last.id + 1, text }]);
  useEffect(() => {
    if (words.length < 2) return;
    const timer = setTimeout(() => setWords(all => all.filter(word => word.id >= last.id)), 320);
    return () => clearTimeout(timer);
  }, [words.length, last.id]);
  return (
    <span className={[styles.morph, className].filter(Boolean).join(" ")} style={{ justifyItems: align, "--k-snap": SNAP_CURVE, "--k-snap-ms": `${SNAP_MS}ms` } as CSSProperties} aria-hidden>
      {words.map(word => (
        <span key={word.id} className={styles.word} data-out={word !== last || undefined} data-new={word.id > 0 || undefined}>
          {[...word.text].map((letter, i) => <span key={i} className={styles.letter} style={{ "--i": i } as CSSProperties}>{letter === " " ? " " : letter}</span>)}
        </span>
      ))}
    </span>
  );
}

/** Digits that roll to a new value like a counter's wheels; each keeps its place counted from the right. */
export function Odometer({ value, prefix, className }: { value: number; prefix?: string; className?: string }) {
  const digits = String(value).split("");
  return (
    <span className={[styles.odometer, className].filter(Boolean).join(" ")} aria-hidden>
      {prefix && <span className={styles.prefix}>{prefix}</span>}
      {digits.map((d, i) => (
        <span key={digits.length - i} className={styles.wheel}>
          <span className={styles.strip} style={{ "--d": Number(d) } as CSSProperties}>
            {Array.from({ length: 10 }, (_, n) => <span key={n}>{n}</span>)}
          </span>
        </span>
      ))}
    </span>
  );
}
