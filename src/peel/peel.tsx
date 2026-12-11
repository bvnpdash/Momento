"use client";

import { useEffect, useState } from "react";
import { Morph } from "../playful/kit";
import { useFilm } from "./films";
import styles from "./peel.module.css";

/**
 * A brand-new button with its protective film still on (see `useFilm`). It belongs inside `Films`. Pressed, it says
 * `done` for a moment; given `onPress` it does that instead and keeps its label.
 */
export function PeelButton({ label = "Save", done = "Saved", plain, tab = "right", onPress }: { label?: string; done?: string; plain?: boolean; tab?: "left" | "right"; onPress?: () => void }) {
  const button = useFilm<HTMLButtonElement>(tab);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 1600);
    return () => clearTimeout(timer);
  }, [saved]);

  // The button gives under a press, but not when the press took hold of the film instead.
  useEffect(() => {
    const btn = button.current!;
    const press = (e: PointerEvent) => { if (e.button === 0 && !e.defaultPrevented) btn.dataset.pressed = ""; };
    const lift = () => { delete btn.dataset.pressed; };
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== " ") || e.repeat) return;
      btn.dataset.pressed = "";
      setTimeout(lift, 120);
    };
    btn.addEventListener("pointerdown", press);
    btn.addEventListener("pointerup", lift);
    btn.addEventListener("pointerleave", lift);
    btn.addEventListener("pointercancel", lift);
    btn.addEventListener("keydown", key);
    return () => {
      delete btn.dataset.pressed;
      btn.removeEventListener("pointerdown", press);
      btn.removeEventListener("pointerup", lift);
      btn.removeEventListener("pointerleave", lift);
      btn.removeEventListener("pointercancel", lift);
      btn.removeEventListener("keydown", key);
    };
  }, [button]);

  return (
    <button ref={button} type="button" className={styles.button} data-plain={plain ? "" : undefined} aria-label={saved ? done : label} aria-haspopup={onPress ? "dialog" : undefined} onClick={onPress ?? (() => setSaved(true))}>
      <Morph text={saved ? done : label} align="center" />
    </button>
  );
}
