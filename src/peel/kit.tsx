/* The parts of the kit that the peel button uses. */
import { useEffect, useState, type CSSProperties } from 'react'
import styles from './kit.module.css'

export { styles as kit }

/* The source imported these two from a file that was not included; a short overshooting snap. */
const SNAP_CURVE = 'cubic-bezier(.3, 1.4, .5, 1)'
const SNAP_MS = 360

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
