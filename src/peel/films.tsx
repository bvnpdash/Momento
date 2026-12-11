"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { kit } from "../playful/kit";
import styles from "./peel.module.css";
import { Sheet } from "./sheet";

const Sheets = createContext<Sheet | null>(null);

/**
 * Whatever is inside can wear a protective film (`useFilm`). All of them are drawn on one page-wide canvas in front
 * of everything else. `zoom` draws them finer, for a page that is scaled up to be filmed. With `room` the canvas is
 * not the whole page but the nearest positioned box around it (a card, say): the films stay in there, and its
 * bottom edge is their floor.
 */
export function Films({ zoom = 1, room = false, children }: { zoom?: number; room?: boolean; children: ReactNode }) {
  const [sheet] = useState(() => new Sheet());
  const air = useRef<HTMLCanvasElement>(null);
  useEffect(() => sheet.mount(air.current!, zoom), [sheet, zoom]);
  return (
    <Sheets value={sheet}>
      {children}
      <canvas ref={air} className={room ? styles.room : kit.sheet} aria-hidden />
    </Sheets>
  );
}

/**
 * Puts a film on the element the returned ref is given to, cut to its size, with the pull tab at that end. Take
 * the tab and pull: the film peels off where it is pulled from, hangs from the pointer, and falls to the bottom of
 * the page when let go, where it can be picked up again. What is under it works the whole time, film or no film.
 */
export function useFilm<T extends HTMLElement>(tab: "left" | "right" = "right") {
  const ref = useRef<T>(null), sheet = useContext(Sheets);
  useEffect(() => {
    if (sheet && ref.current) return sheet.add(ref.current, tab);
  }, [sheet, tab]);
  return ref;
}
