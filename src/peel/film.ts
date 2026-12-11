/**
 * The protective film on a brand-new button: one thin sheet of plastic, simulated as a grid of points that keep their
 * distances and resist bending. It starts glued to the button's face, lets go point by point as it is pulled up, and
 * once it is off it is a loose thing in the room: it hangs from the hand, falls, lands on the floor and can be picked up.
 *
 * Everything is in the page's CSS pixels: x to the right, y down (the way things fall), z out of the page.
 */

/** How a film is cut: the face it covers, and which end of it the pull tab sticks out of. */
export type Cut = { w: number; h: number; tab?: "left" | "right" };
/** Everything here was tuned on a face this tall. A film for a face of another height is the same film, scaled. */
const TUNED = 84;
/** How far inside the face's edge the film is cut. */
const EDGE = 2.5;
/** How far in front of the page the eye is. Lifted film grows a little towards it. */
export const CAMERA = 1100;

/**
 * A film's outline, measured from its middle with the tab to the right: a pill (half its width and height) and the
 * tab, a tongue out of its end, from and to along x with its half height and corner. `size` is how big the film is
 * next to the tuned one; `grip` is the same for the tab, which does not get as small as the film does, so that it
 * can still be pinched. `side` is which way the tab really points on the page: 1 right, -1 left.
 */
export type Shape = { size: number; grip: number; hw: number; hh: number; tab: { from: number; to: number; hh: number; r: number; blend: number }; side: 1 | -1 };
export function shapeOf(cut: Cut): Shape {
  const size = cut.h / TUNED, grip = Math.max(size, 0.62), edge = EDGE * Math.max(size, 0.5), hw = cut.w / 2 - edge, hh = cut.h / 2 - edge;
  return { size, grip, hw, hh, tab: { from: hw - 14 * grip, to: hw + 24 * grip, hh: 10 * grip, r: 8 * grip, blend: 6 * grip }, side: cut.tab === "left" ? -1 : 1 };
}

const roundBox = (x: number, y: number, hw: number, hh: number, r: number) => {
  const qx = Math.abs(x) - hw + r, qy = Math.abs(y) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
/** How far a place on the film is outside the part that covers the face (negative inside). */
export const bodySd = (shape: Shape, x: number, y: number) => roundBox(x, y, shape.hw, shape.hh, shape.hh);
/** The same for the whole film, tab included. The painter draws the film's edge from this same shape. */
export const filmSd = (shape: Shape, x: number, y: number) => {
  const { tab } = shape, a = bodySd(shape, x, y), b = roundBox(x - (tab.from + tab.to) / 2, y, (tab.to - tab.from) / 2, tab.hh, tab.r);
  const h = Math.max(tab.blend - Math.abs(a - b), 0) / tab.blend;
  return Math.min(a, b) - h * h * tab.blend * 0.25;
};

/** The grid: this many rows, so that they land exactly on the film's long edges. */
const ROWS = 14;

/** One step of the simulation, and how many times the constraints are gone over in it. */
const STEP = 1 / 600;
const SWEEPS = 2;
const GRAVITY = 2400;
/** Air: strong against the film's face, weak along it, so it sails rather than drops like a stone. */
const AIR_FACE = 5;
const AIR_EDGE = 0.9;
const TOP_SPEED = 5200;
/**
 * Lengths from here on are for the tuned film; a film of another size has them scaled to it.
 *
 * The room is shallow: the page behind, and this far in front of it. There is more room while the film is being
 * peeled or held, so it can fold over itself; let go, it falls close to the page and so always lands facing the eye.
 * Loose film rides a hair above the page.
 */
const DEPTH = 46;
const DEPTH_LOOSE = 14;
const FLOAT = 0.6;
const WALL = 2;
const FLOOR_GRIP = 30;
/** The hand lifts what it holds this far off the page. */
const HOLD_Z = 30;
/**
 * Glue. A glued point lets go when the loose film next to it is bent up past RISE (the film peels once its fold is
 * tighter than a set curve, as real film does) or pulled tight past STRETCH (a tug along the surface). It gives
 * easily to a hand and holds harder against the film's own weight (RISE_ALONE), so a flap that is let go hangs
 * there unless most of the film is already off. TEAR is how fast it goes once that happens, GLUE how softly a
 * half-gone point is still held.
 */
const GLUE = 0.5;
const RISE = 1.2;
const RISE_ALONE = 2.6;
const STRETCH = 0.05;
const TEAR = 60;
/**
 * The film does not stretch, so the hand can only take its point as far as the glued part lets it. Pulling further
 * than that is a tug on the glue at the edge: past TUG pixels of it the glue there starts to go, faster the harder
 * the pull, and the hand follows as the film comes free.
 */
const TUG = 5;
/** Glue that is nearly gone holds only softly; once the film has come this far off its place there, it has let go. */
const PARTED = 3;
const HAND_SPEED = 4200;
/** How easily the film bends: 0 would be a rigid plate. */
const BEND = 0.05;

/** Cuts the film out of the grid: its points, triangles, and what holds them together. */
function cut(shape: Shape) {
  const { hw, hh, tab } = shape, gap = hh / ((ROWS - 1) / 2), cols = Math.ceil((tab.to + hw) / gap) + 4;
  const gridX = (i: number) => -hw + (i - 1) * gap, gridY = (j: number) => (j - (ROWS - 1) / 2) * gap;
  const sd = new Float32Array(cols * ROWS), id = new Int32Array(cols * ROWS).fill(-1);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < cols; i++) sd[j * cols + i] = filmSd(shape, gridX(i), gridY(j));
  const quads: number[] = [];
  for (let j = 0; j < ROWS - 1; j++) for (let i = 0; i < cols - 1; i++) {
    const n = j * cols + i;
    if (Math.min(sd[n], sd[n + 1], sd[n + cols], sd[n + cols + 1]) >= 0.5) continue;
    quads.push(i, j);
    id[n] = id[n + 1] = id[n + cols] = id[n + cols + 1] = 0;
  }
  let count = 0;
  for (let n = 0; n < id.length; n++) if (id[n] === 0) id[n] = count++;
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= cols || j >= ROWS ? -1 : id[j * cols + i]);

  const rest = new Float32Array(count * 2), solid = new Uint8Array(count), stick = new Float32Array(count);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < cols; i++) {
    const n = at(i, j);
    if (n < 0) continue;
    const x = gridX(i), y = gridY(j);
    rest[n * 2] = x; rest[n * 2 + 1] = y;
    solid[n] = sd[j * cols + i] <= 1.5 ? 1 : 0;
    // Everything is glued down but the tab.
    stick[n] = bodySd(shape, x, y) > 0.5 && x > hw - gap && Math.abs(y) < tab.hh + gap * 1.5 ? 0 : 1;
  }

  const faces: number[] = [];
  for (let q = 0; q < quads.length; q += 2) {
    const i = quads[q], j = quads[q + 1], a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
    if ((i + j) & 1) faces.push(a, b, c, b, d, c); else faces.push(a, b, d, a, d, c);
  }
  // A film with its tab to the left is this one seen in a mirror: its triangles go round the other way, so that they still face the eye.
  if (shape.side < 0) for (let f = 0; f < faces.length; f += 3) { const b = faces[f + 1]; faces[f + 1] = faces[f + 2]; faces[f + 2] = b; }

  // Links keep two points a set distance apart. Tethers only stop them getting further apart: they keep the sheet
  // from stretching over long runs without stopping it folding.
  const links: number[] = [], lengths: number[] = [], tether: number[] = [];
  const link = (a: number, b: number, far: boolean) => {
    if (a < 0 || b < 0) return;
    links.push(a, b);
    lengths.push(Math.hypot(rest[a * 2] - rest[b * 2], rest[a * 2 + 1] - rest[b * 2 + 1]));
    tether.push(far ? 1 : 0);
  };
  const folds: number[] = [];
  const fold = (a: number, b: number, c: number) => { if (a >= 0 && b >= 0 && c >= 0) folds.push(a, b, c); };
  const near: number[][] = Array.from({ length: count }, () => []);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < cols; i++) {
    const n = at(i, j);
    if (n < 0) continue;
    link(n, at(i + 1, j), false); link(n, at(i, j + 1), false);
    link(n, at(i + 1, j + 1), false); link(at(i + 1, j), at(i, j + 1), false);
    for (const span of [3, 9]) { link(n, at(i + span, j), true); link(n, at(i, j + span), true); }
    link(n, at(i + 4, j + 4), true); link(at(i + 4, j), at(i, j + 4), true);
    fold(at(i - 1, j), n, at(i + 1, j)); fold(at(i, j - 1), n, at(i, j + 1));
    fold(at(i - 1, j - 1), n, at(i + 1, j + 1)); fold(at(i + 1, j - 1), n, at(i - 1, j + 1));
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const m = at(i + di, j + dj);
      if (m >= 0 && m !== n) near[n].push(m);
    }
  }
  return { gap, count, rest, solid, stick, faces: new Uint16Array(faces), links: new Int32Array(links), lengths: new Float64Array(lengths), tether: new Uint8Array(tether), folds: new Int32Array(folds), near };
}

export class Film {
  readonly shape: Shape;
  readonly count: number;
  /** Where each point is: x, y, z. */
  readonly at: Float64Array;
  /** Where each point is on the film itself, from its middle, with the tab to the right. */
  readonly rest: Float32Array;
  /** How much glue is left under each point: 1 stuck, 0 loose. */
  readonly stick: Float32Array;
  /** The same, evened out over each point's neighbours: how pressed-on the film looks there, without the grid showing. */
  readonly pressed: Float32Array;
  /** Which way the film faces at each point. */
  readonly normal: Float32Array;
  readonly faces: Uint16Array;
  /** How many points were glued when new, and how many still hold. */
  readonly sticky: number;
  glued: number;

  private was: Float64Array;
  private speed: Float64Array;
  /** Glued points with glued points all round them do not move at all. */
  private fixed: Uint8Array;
  private solid: Uint8Array;
  private landed: Uint8Array;
  private near: number[][];
  private links: Int32Array;
  private lengths: Float64Array;
  private tether: Uint8Array;
  private folds: Int32Array;
  private seen: Float32Array;
  /** The button's face: its middle, and how much it is scaled (it shrinks a little while pressed). */
  private cx = 0;
  private cy = 0;
  private scale = 1;
  private placed = false;
  private w = 0;
  private h = 0;
  /** The hand: the point it holds (-1 for none), where the pointer is, and where the hold has got to. */
  private held = -1;
  private px = 0;
  private py = 0;
  private hx = 0;
  private hy = 0;
  private hz = 0;
  /** How far from the pointer the held point was when it was taken: it slides under the pointer from there. */
  private ox = 0;
  private oy = 0;
  /** Where the hand really has its point: it follows the pointer as far as the film allows. */
  private ax = 0;
  private ay = 0;
  private az = 0;
  /** How hard each glued point is being tugged by the hand, in pixels of pull past the film's reach. */
  private tug: Float32Array;
  /** The grid's step, and the lengths above at this film's size. */
  private gap: number;
  private size: number;
  private deep: number;
  private clock = 0;
  private still = 0;
  private turn = 0;

  constructor(face: Cut) {
    const shape = shapeOf(face), mesh = cut(shape);
    this.shape = shape; this.gap = mesh.gap; this.size = shape.size; this.deep = DEPTH * shape.size;
    this.count = mesh.count;
    this.rest = mesh.rest; this.stick = mesh.stick; this.faces = mesh.faces;
    this.solid = mesh.solid; this.near = mesh.near;
    this.links = mesh.links; this.lengths = mesh.lengths; this.tether = mesh.tether; this.folds = mesh.folds;
    this.at = new Float64Array(this.count * 3);
    this.was = new Float64Array(this.count * 3);
    this.speed = new Float64Array(this.count * 3);
    this.normal = new Float32Array(this.count * 3);
    this.pressed = Float32Array.from(this.stick);
    this.seen = new Float32Array(this.count * 2);
    this.fixed = new Uint8Array(this.count);
    this.landed = new Uint8Array(this.count);
    this.tug = new Float32Array(this.count);
    let sticky = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.stick[i] === 1) sticky++;
      this.fixed[i] = this.stick[i] === 1 && this.near[i].every(n => this.stick[n] === 1) ? 1 : 0;
      this.normal[i * 3 + 2] = 1;
    }
    this.sticky = this.glued = sticky;
  }

  /** The room the loose film lives in: the page, with its bottom edge for a floor. */
  room(w: number, h: number) {
    if (w !== this.w || h !== this.h) this.still = 0;
    this.w = w; this.h = h;
  }

  /** Nothing of it has come off yet, and nobody has hold of it. */
  get whole() { return this.glued === this.sticky && this.held < 0; }

  /** Where the button's face is now. Glued points go with it. */
  seat(cx: number, cy: number, scale: number) {
    if (!this.placed) {
      this.placed = true;
      for (let i = 0; i < this.count; i++) {
        const a = i * 3;
        this.at[a] = this.was[a] = cx + this.rest[i * 2] * scale * this.shape.side;
        this.at[a + 1] = this.was[a + 1] = cy + this.rest[i * 2 + 1] * scale;
        this.at[a + 2] = this.was[a + 2] = this.stick[i] > 0 ? 0 : FLOAT;
      }
    } else if (this.glued > 0 && (Math.abs(cx - this.cx) > 1e-3 || Math.abs(cy - this.cy) > 1e-3 || Math.abs(scale - this.scale) > 1e-5)) {
      this.still = 0;
    }
    this.cx = cx; this.cy = cy; this.scale = scale;
  }

  /**
   * The point of the film to take hold of at a place on the screen, or -1 when there is nothing there to hold:
   * film that is still glued down cannot be gripped, only the tab and whatever has already come up.
   */
  pick(sx: number, sy: number) {
    const { at, seen, faces, rest, stick, count } = this, mx = this.w / 2, my = this.h / 2;
    for (let i = 0; i < count; i++) {
      const k = CAMERA / (CAMERA - at[i * 3 + 2]);
      seen[i * 2] = mx + (at[i * 3] - mx) * k; seen[i * 2 + 1] = my + (at[i * 3 + 1] - my) * k;
    }
    let best = -1, top = -Infinity;
    for (let f = 0; f < faces.length; f += 3) {
      const a = faces[f], b = faces[f + 1], c = faces[f + 2];
      const ax = seen[a * 2], ay = seen[a * 2 + 1], bx = seen[b * 2] - ax, by = seen[b * 2 + 1] - ay, cx = seen[c * 2] - ax, cy = seen[c * 2 + 1] - ay;
      const area = bx * cy - by * cx;
      if (Math.abs(area) < 1e-6) continue;
      const u = ((sx - ax) * cy - (sy - ay) * cx) / area, v = (bx * (sy - ay) - by * (sx - ax)) / area, t = 1 - u - v;
      if (u < 0 || v < 0 || t < 0) continue;
      if (filmSd(this.shape, rest[a * 2] * t + rest[b * 2] * u + rest[c * 2] * v, rest[a * 2 + 1] * t + rest[b * 2 + 1] * u + rest[c * 2 + 1] * v) > 1) continue;
      const z = at[a * 3 + 2] * t + at[b * 3 + 2] * u + at[c * 3 + 2] * v;
      if (z <= top) continue;
      top = z;
      // Of this triangle's loose corners, the one nearest the pointer.
      best = -1;
      let most = -1;
      if (stick[a] === 0 && t > most) { most = t; best = a; }
      if (stick[b] === 0 && u > most) { most = u; best = b; }
      if (stick[c] === 0 && v > most) { best = c; }
    }
    if (top > -Infinity) return best;
    // A near miss still catches the film: the tab is small.
    let close = 12 * 12;
    for (let i = 0; i < count; i++) {
      if (stick[i] !== 0 || !this.solid[i]) continue;
      const d = (seen[i * 2] - sx) ** 2 + (seen[i * 2 + 1] - sy) ** 2;
      if (d < close) { close = d; best = i; }
    }
    return best;
  }

  /** Takes hold of a point, with the pointer where it is on the screen. */
  grab(point: number, sx: number, sy: number) {
    const z = this.at[point * 3 + 2], k = CAMERA / (CAMERA - z);
    this.held = point;
    this.px = this.hx = sx; this.py = this.hy = sy;
    this.ox = this.w / 2 + (this.at[point * 3] - this.w / 2) * k - sx; this.oy = this.h / 2 + (this.at[point * 3 + 1] - this.h / 2) * k - sy;
    this.hz = z;
    this.ax = this.at[point * 3]; this.ay = this.at[point * 3 + 1]; this.az = z;
    this.still = 0;
  }
  /** The pointer moved while holding. */
  aim(sx: number, sy: number) {
    this.px = Math.min(this.w, Math.max(0, sx)); this.py = Math.min(this.h, Math.max(0, sy));
    this.still = 0;
  }
  /** Lets go: the film keeps whatever speed the hand gave it. */
  drop() { this.held = -1; this.still = 0; }
  get holding() { return this.held >= 0; }

  /** Moves the film on by a frame's worth of time. Says whether it is still moving. */
  frame(dt: number) {
    if (!this.placed || (this.still >= 0.5 && this.held < 0)) return false;
    this.clock += dt;
    let steps = 0;
    while (this.clock >= STEP && steps < 30) { this.step(STEP); this.clock -= STEP; steps++; }
    if (steps === 30) this.clock = 0;
    this.face();
    if (this.still >= 0.5 && this.held < 0) { this.speed.fill(0); return false; }
    return true;
  }

  private step(dt: number) {
    const { at, was, speed, normal, stick, fixed, rest, solid, landed, count, cx, cy, scale, size, gap } = this;
    // Across the page the film may be turned round, tab to the left.
    const across = scale * this.shape.side;
    const face = 1 - Math.exp(-AIR_FACE * dt), edge = Math.exp(-AIR_EDGE * dt);
    for (let i = 0, a = 0; i < count; i++, a += 3) {
      landed[i] = 0;
      if (fixed[i]) {
        at[a] = was[a] = cx + rest[i * 2] * across; at[a + 1] = was[a + 1] = cy + rest[i * 2 + 1] * scale; at[a + 2] = was[a + 2] = 0;
        speed[a] = speed[a + 1] = speed[a + 2] = 0;
        continue;
      }
      let vx = speed[a], vy = speed[a + 1] + GRAVITY * dt, vz = speed[a + 2];
      const nx = normal[a], ny = normal[a + 1], nz = normal[a + 2], push = (vx * nx + vy * ny + vz * nz) * face;
      vx = (vx - nx * push) * edge; vy = (vy - ny * push) * edge; vz = (vz - nz * push) * edge;
      const fast = Math.hypot(vx, vy, vz);
      if (fast > TOP_SPEED) { const k = TOP_SPEED / fast; vx *= k; vy *= k; vz *= k; }
      was[a] = at[a]; was[a + 1] = at[a + 1]; was[a + 2] = at[a + 2];
      at[a] += vx * dt; at[a + 1] += vy * dt; at[a + 2] += vz * dt;
    }

    // Where the hand wants its point: under the pointer, lifted off the page.
    if (this.held >= 0) {
      const follow = 1 - Math.exp(-dt / 0.012);
      this.hx += (this.px - this.hx) * follow; this.hy += (this.py - this.hy) * follow;
      this.hz += (HOLD_Z * size - this.hz) * (1 - Math.exp(-dt / 0.07));
      const settle = Math.exp(-dt / 0.08);
      this.ox *= settle; this.oy *= settle;
      const k = (CAMERA - this.hz) / CAMERA;
      let tx = this.w / 2 + (this.hx + this.ox - this.w / 2) * k, ty = this.h / 2 + (this.hy + this.oy - this.h / 2) * k, tz = this.hz;
      // And how far it can get: no further from any glued point than the film between them is long.
      if (this.glued > 0) {
        const wx = tx, wy = ty, wz = tz, hr = this.held * 2, tug = this.tug;
        tug.fill(0);
        for (let pass = 0; pass < 2; pass++) for (let i = 0; i < count; i++) {
          const s = stick[i];
          if (s === 0) continue;
          // Glue that is going gives the film a little more rope, so the hand glides from one row to the next.
          const reach = Math.hypot(rest[i * 2] - rest[hr], rest[i * 2 + 1] - rest[hr + 1]) + 0.5 * size + (1 - s) * gap * 1.5;
          const gx = cx + rest[i * 2] * across, gy = cy + rest[i * 2 + 1] * scale, d = Math.hypot(tx - gx, ty - gy, tz);
          if (d <= reach) continue;
          const back = reach / d;
          tx = gx + (tx - gx) * back; ty = gy + (ty - gy) * back; tz *= back;
          tug[i] = 1;
        }
        const over = Math.hypot(tx - wx, ty - wy, tz - wz);
        for (let i = 0; i < count; i++) tug[i] *= over;
      }
      const dx = tx - this.ax, dy = ty - this.ay, dz = tz - this.az, d = Math.hypot(dx, dy, dz);
      if (d > 1e-9) {
        const go = Math.min(d * (1 - Math.exp(-dt / 0.02)), HAND_SPEED * dt) / d;
        this.ax += dx * go; this.ay += dy * go; this.az += dz * go;
      }
    }

    const floor = this.h - WALL, right = this.w - WALL, mx = this.w / 2, my = this.h / 2;
    this.deep += ((this.held >= 0 || this.glued > 0 ? DEPTH : DEPTH_LOOSE) * size - this.deep) * (1 - Math.exp(-dt / 0.18));
    const deep = this.deep;
    for (let sweep = 0; sweep < SWEEPS; sweep++) {
      // The hand has its point, whatever the rest of the film thinks.
      if (this.held >= 0) { const a = this.held * 3; at[a] = this.ax; at[a + 1] = this.ay; at[a + 2] = this.az; }
      // Glue pulls the points at the edge of the glued part back to their places, less as it gives out.
      if (this.glued > 0) for (let i = 0, a = 0; i < count; i++, a += 3) {
        const s = stick[i];
        if (s === 0 || fixed[i]) continue;
        const k = 1 / (1 + GLUE / (s * s));
        at[a] += (cx + rest[i * 2] * across - at[a]) * k; at[a + 1] += (cy + rest[i * 2 + 1] * scale - at[a + 1]) * k; at[a + 2] -= at[a + 2] * k;
      }
      this.keep((this.turn++ & 1) === 1);
      this.flatten();
      for (let i = 0, a = 0; i < count; i++, a += 3) {
        if (fixed[i] || i === this.held) continue;
        const low = stick[i] > 0 ? 0 : FLOAT;
        if (at[a + 2] < low) at[a + 2] = low; else if (at[a + 2] > deep) at[a + 2] = deep;
        if (!solid[i]) continue;
        // The room's sides are the edges of the page as the eye sees them, so nothing near the eye hangs off the page.
        const k = 1 - at[a + 2] / CAMERA, lowest = my + (floor - my) * k;
        if (at[a] < mx + (WALL - mx) * k) at[a] = mx + (WALL - mx) * k; else if (at[a] > mx + (right - mx) * k) at[a] = mx + (right - mx) * k;
        if (at[a + 1] > lowest) { at[a + 1] = lowest; landed[i] = 1; } else if (at[a + 1] < my + (WALL - my) * k) at[a + 1] = my + (WALL - my) * k;
      }
    }

    const grip = Math.exp(-FLOOR_GRIP * dt);
    let fastest = 0;
    for (let i = 0, a = 0; i < count; i++, a += 3) {
      if (fixed[i]) continue;
      let vx = (at[a] - was[a]) / dt;
      const vy = (at[a + 1] - was[a + 1]) / dt;
      let vz = (at[a + 2] - was[a + 2]) / dt;
      if (landed[i]) { vx *= grip; vz *= grip; }
      speed[a] = vx; speed[a + 1] = vy; speed[a + 2] = vz;
      const v = vx * vx + vy * vy + vz * vz;
      if (v > fastest) fastest = v;
    }
    this.still = fastest < 36 ? this.still + dt : 0;

    // Glue lets go where the looser film beside it is bent up or pulled tight too far; the points next to it are the edge now.
    // A smaller film weighs as much for its size as a big one does, so against its own weight its glue has to hold
    // harder than its size alone would say, or the smallest flap would drag the rest off.
    const rises = this.held >= 0 ? RISE * size : RISE_ALONE * size ** 0.75, tugs = TUG * size, tugged = this.held >= 0 ? this.tug : null;
    if (this.glued > 0) for (let i = 0, a = 0; i < count; i++, a += 3) {
      const s = stick[i], tug = tugged ? tugged[i] / tugs : 0;
      if (s === 0 || (fixed[i] && tug <= 1)) continue;
      let pull = 0;
      for (const n of this.near[i]) {
        if (stick[n] >= s) continue;
        const b = n * 3, apart = Math.hypot(rest[n * 2] - rest[i * 2], rest[n * 2 + 1] - rest[i * 2 + 1]);
        const rise = ((at[b + 2] - at[a + 2]) * gap) / apart, tight = Math.hypot(at[b] - at[a], at[b + 1] - at[a + 1], at[b + 2] - at[a + 2]) / apart - 1;
        const p = Math.max(0, rise) / rises + Math.max(0, tight) / STRETCH;
        if (p > pull) pull = p;
      }
      pull += tug;
      const parted = Math.hypot(at[a] - cx - rest[i * 2] * across, at[a + 1] - cy - rest[i * 2 + 1] * scale, at[a + 2]) / (PARTED * size);
      if (parted > pull) pull = parted;
      if (pull <= 1) continue;
      const left = s - TEAR * (pull - 1) * dt;
      if (s === 1) for (const n of this.near[i]) fixed[n] = 0;
      if (left <= 0) { stick[i] = 0; this.glued--; } else stick[i] = left;
    }
  }

  /** Keeps linked points their distance apart, going over the links forwards or backwards. */
  private keep(backwards: boolean) {
    const { at, links, lengths, tether, fixed, held } = this, total = lengths.length;
    for (let n = 0; n < total; n++) {
      const c = backwards ? total - 1 - n : n, i = links[c * 2], j = links[c * 2 + 1], wi = fixed[i] || i === held ? 0 : 1, wj = fixed[j] || j === held ? 0 : 1;
      if (wi + wj === 0) continue;
      const a = i * 3, b = j * 3, dx = at[b] - at[a], dy = at[b + 1] - at[a + 1], dz = at[b + 2] - at[a + 2], d = Math.hypot(dx, dy, dz);
      if (d < 1e-9 || (tether[c] && d <= lengths[c])) continue;
      const k = (d - lengths[c]) / (d * (wi + wj));
      at[a] += dx * k * wi; at[a + 1] += dy * k * wi; at[a + 2] += dz * k * wi;
      at[b] -= dx * k * wj; at[b + 1] -= dy * k * wj; at[b + 2] -= dz * k * wj;
    }
  }

  /** Bending: each point is drawn towards the middle of the two either side of it, in four directions. */
  private flatten() {
    const { at, folds, fixed, held } = this;
    for (let n = 0; n < folds.length; n += 3) {
      const i = folds[n], j = folds[n + 1], l = folds[n + 2], wi = fixed[i] || i === held ? 0 : 1, wj = fixed[j] || j === held ? 0 : 1, wl = fixed[l] || l === held ? 0 : 1;
      if (wi + wj + wl === 0) continue;
      const a = i * 3, b = j * 3, c = l * 3, k = 1 / (wj + (wi + wl) * 0.25 + BEND);
      const dx = (at[b] - (at[a] + at[c]) * 0.5) * k, dy = (at[b + 1] - (at[a + 1] + at[c + 1]) * 0.5) * k, dz = (at[b + 2] - (at[a + 2] + at[c + 2]) * 0.5) * k;
      at[b] -= dx * wj; at[b + 1] -= dy * wj; at[b + 2] -= dz * wj;
      at[a] += dx * wi * 0.5; at[a + 1] += dy * wi * 0.5; at[a + 2] += dz * wi * 0.5;
      at[c] += dx * wl * 0.5; at[c + 1] += dy * wl * 0.5; at[c + 2] += dz * wl * 0.5;
    }
  }

  /** Works out which way the film faces at each point, for the air and for the light, and how pressed-on it looks. */
  private face() {
    const { at, normal, faces, count, stick, pressed, near } = this;
    for (let i = 0; i < count; i++) {
      let sum = stick[i] * 2;
      for (const n of near[i]) sum += stick[n];
      pressed[i] = sum / (near[i].length + 2);
    }
    normal.fill(0);
    for (let f = 0; f < faces.length; f += 3) {
      const i = faces[f] * 3, j = faces[f + 1] * 3, l = faces[f + 2] * 3;
      const ux = at[j] - at[i], uy = at[j + 1] - at[i + 1], uz = at[j + 2] - at[i + 2], vx = at[l] - at[i], vy = at[l + 1] - at[i + 1], vz = at[l + 2] - at[i + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      normal[i] += nx; normal[i + 1] += ny; normal[i + 2] += nz;
      normal[j] += nx; normal[j + 1] += ny; normal[j + 2] += nz;
      normal[l] += nx; normal[l + 1] += ny; normal[l + 2] += nz;
    }
    for (let a = 0; a < count * 3; a += 3) {
      const d = Math.hypot(normal[a], normal[a + 1], normal[a + 2]) || 1;
      normal[a] /= d; normal[a + 1] /= d; normal[a + 2] /= d;
    }
  }
}
