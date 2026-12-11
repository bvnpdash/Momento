import { boxOf } from "../playful/kit";
import { Film } from "./film";
import { Painter } from "./paint";
import styles from "./peel.module.css";

type Item = { el: HTMLElement; tab: "left" | "right"; film: Film | null; w: number; h: number; fade: number; state: string };

/**
 * The air in front of the page: one page-wide canvas that every film is drawn on, and the hand that takes hold of
 * them. Anything on the page can be given a film (`add`); it is cut to that thing's size, follows it while it is
 * glued on, and is a loose thing in the room once it is off. Each element says how its film is doing in
 * `data-film`: "on", "part" or "off". While a film is in the hand the page's root has `data-film-held`.
 */
export class Sheet {
  private items: Item[] = [];
  private canvas: HTMLCanvasElement | null = null;
  private painter: Painter | null = null;
  private watch: ResizeObserver | null = null;
  private zoom = 1;
  private raf = 0;
  private then = 0;
  private until = 0;
  /** The film in the hand, and the pointer that has it. */
  private held: Item | null = null;
  private pointer = -1;
  private swallow = false;
  /** Where the hand came down. A tap goes through the film to what is under it; only a drag takes the film. */
  private from = { x: 0, y: 0 };

  /** Puts a film on an element, its pull tab at that end. Returns how to take it away again. */
  add(el: HTMLElement, tab: "left" | "right" = "right") {
    const item: Item = { el, tab, film: null, w: 0, h: 0, fade: 0, state: "" };
    this.items.push(item);
    this.watch?.observe(el);
    this.wake();
    return () => {
      this.items = this.items.filter(one => one !== item);
      this.watch?.unobserve(el);
      delete el.dataset.film;
      if (this.held === item) this.release();
      this.wake();
    };
  }

  /** Starts drawing on a canvas that covers the page. Returns how to stop. Without WebGL there are simply no films. */
  mount(canvas: HTMLCanvasElement, zoom = 1) {
    try { this.painter = new Painter(canvas); } catch { return () => {}; }
    this.canvas = canvas; this.zoom = zoom;
    this.watch = new ResizeObserver(() => this.wake(200));
    for (const item of this.items) this.watch.observe(item.el);
    window.addEventListener("pointerdown", this.down, true);
    window.addEventListener("pointermove", this.move, true);
    window.addEventListener("pointerup", this.up, true);
    window.addEventListener("pointercancel", this.up, true);
    window.addEventListener("click", this.click, true);
    window.addEventListener("dragstart", this.drag, true);
    window.addEventListener("touchmove", this.touch, { capture: true, passive: false });
    window.addEventListener("keydown", this.stir, true);
    window.addEventListener("keyup", this.stir, true);
    window.addEventListener("resize", this.stir);
    this.wake();
    return () => {
      cancelAnimationFrame(this.raf);
      this.raf = 0; this.then = 0;
      if (this.held) this.release();
      document.documentElement.classList.remove(styles.reach);
      this.watch?.disconnect();
      this.painter?.dispose();
      this.watch = null; this.painter = null; this.canvas = null;
      window.removeEventListener("pointerdown", this.down, true);
      window.removeEventListener("pointermove", this.move, true);
      window.removeEventListener("pointerup", this.up, true);
      window.removeEventListener("pointercancel", this.up, true);
      window.removeEventListener("click", this.click, true);
      window.removeEventListener("dragstart", this.drag, true);
      window.removeEventListener("touchmove", this.touch, true);
      window.removeEventListener("keydown", this.stir, true);
      window.removeEventListener("keyup", this.stir, true);
      window.removeEventListener("resize", this.stir);
    };
  }

  /** Makes sure frames are running, and keeps them running for a while when something under a film is about to move. */
  private wake(ms = 0) {
    this.until = Math.max(this.until, performance.now() + ms);
    if (!this.raf && this.painter) this.raf = requestAnimationFrame(this.frame);
  }
  /** A key or a press may move a button (it gives under the finger), and its film with it. */
  private stir = () => this.wake(700);

  private frame = (now: number) => {
    this.raf = 0;
    const canvas = this.canvas, painter = this.painter;
    if (!canvas || !painter) return;
    const dt = this.then ? Math.min(0.05, (now - this.then) / 1000) : 1 / 60;
    this.then = now;
    const w = canvas.offsetWidth, h = canvas.offsetHeight;
    let busy = now < this.until;
    for (const item of this.items) {
      const fw = item.el.offsetWidth, fh = item.el.offsetHeight;
      if (fw === 0 || fh === 0) continue;
      // A film is cut to the face it covers. If the face changes size while the film is still whole (its font
      // arriving, say), the film is cut again; once it has been pulled at, it stays as it is.
      if (!item.film || (item.film.whole && (fw !== item.w || fh !== item.h))) { item.film = new Film({ w: fw, h: fh, tab: item.tab }); item.w = fw; item.h = fh; }
      const film = item.film, box = boxOf(canvas, item.el);
      film.room(w, h);
      film.seat(box.left + box.width / 2, box.top + box.height / 2, box.width / item.w);
      if (film.frame(dt)) busy = true;
      item.fade = Math.min(1, item.fade + dt / 0.22);
      if (item.fade < 1) busy = true;
      const state = film.glued === 0 ? "off" : film.glued < film.sticky ? "part" : "on";
      if (state !== item.state) item.el.dataset.film = item.state = state;
    }
    const layers = [];
    for (const item of this.items) if (item.film) layers.push({ film: item.film, fade: item.fade });
    painter.draw(layers, w, h, Math.min(2, window.devicePixelRatio || 1) * this.zoom);
    if (busy) this.raf = requestAnimationFrame(this.frame); else this.then = 0;
  };

  /** The pointer in the canvas's own CSS pixels, whatever the page is scaled by. */
  private point(e: PointerEvent) {
    const canvas = this.canvas!, r = canvas.getBoundingClientRect(), k = canvas.offsetWidth / r.width || 1;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k };
  }
  /** The film to take hold of at a place, and the point of it: the one in front first. */
  private find(x: number, y: number) {
    for (let n = this.items.length - 1; n >= 0; n--) {
      const item = this.items[n], at = item.film ? item.film.pick(x, y) : -1;
      if (at >= 0) return { item, at };
    }
    return null;
  }

  /** A popup is open in front of these films: they are out of reach until it closes. */
  private covered() {
    const modal = document.querySelector("dialog:modal");
    return modal !== null && !modal.contains(this.canvas);
  }

  private down = (e: PointerEvent) => {
    this.wake(700);
    if (e.button !== 0 || this.held || this.covered()) return;
    const p = this.point(e), found = this.find(p.x, p.y);
    if (!found) return;
    // The film is in front of everything: taking hold of it is not a press on what is behind it.
    e.preventDefault();
    found.item.film!.grab(found.at, p.x, p.y);
    this.held = found.item; this.pointer = e.pointerId; this.swallow = false;
    this.from = { x: e.clientX, y: e.clientY };
    // What is in the hand is in front of the other films.
    this.items = [...this.items.filter(one => one !== found.item), found.item];
    const root = document.documentElement;
    root.classList.remove(styles.reach);
    root.classList.add(styles.holding);
    root.dataset.filmHeld = "";
  };
  private move = (e: PointerEvent) => {
    if (!this.canvas) return;
    const p = this.point(e);
    if (this.held) {
      if (this.pointer !== e.pointerId) return;
      if (!this.swallow && Math.hypot(e.clientX - this.from.x, e.clientY - this.from.y) > 6) {
        this.swallow = true;
        try { document.documentElement.setPointerCapture(e.pointerId); } catch {}
      }
      this.held.film!.aim(p.x, p.y); this.wake();
    }
    else if (e.pointerType === "mouse" && !this.covered()) document.documentElement.classList.toggle(styles.reach, this.find(p.x, p.y) !== null);
  };
  private up = (e: PointerEvent) => {
    this.wake(700);
    if (!this.held || this.pointer !== e.pointerId) return;
    this.release();
    setTimeout(() => { this.swallow = false; }, 0);
  };
  private release() {
    this.held?.film?.drop();
    this.held = null; this.pointer = -1;
    const root = document.documentElement;
    root.classList.remove(styles.holding);
    delete root.dataset.filmHeld;
    this.wake();
  }
  /** Letting go of a film over a button is not a click on the button. */
  private click = (e: MouseEvent) => {
    if (!this.swallow) return;
    this.swallow = false;
    e.preventDefault(); e.stopPropagation();
  };
  /** A finger that has a film does not scroll the page with it. */
  private touch = (e: TouchEvent) => { if (this.held && e.cancelable) e.preventDefault(); };
  /** Nor does the hand drag a link away with the film. */
  private drag = (e: DragEvent) => { if (this.held) e.preventDefault(); };
}
