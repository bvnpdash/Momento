import { CAMERA, type Film } from "./film";

const f = (value: number) => value.toFixed(4);

const EYE = `const float CAMERA = ${f(CAMERA)};`;
/**
 * The film's outline, the same shape film.ts cuts, so its edge is drawn sharp whatever the grid is. Each film hands
 * its own measurements in (see `measure` below): SIZE is how big it is next to the tuned film, GRIP the same for its tab.
 */
const SHAPE = `
uniform float uShape[9];
#define HW uShape[0]
#define HH uShape[1]
#define TAB_MID uShape[2]
#define TAB_HW uShape[3]
#define TAB_HH uShape[4]
#define TAB_R uShape[5]
#define BLEND uShape[6]
#define SIZE uShape[7]
#define GRIP uShape[8]
float roundBox(vec2 p, vec2 size, float r) { vec2 q = abs(p) - size + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float bodySd(vec2 p) { return roundBox(p, vec2(HW, HH), HH); }
float filmSd(vec2 p) {
  float a = bodySd(p), b = roundBox(p - vec2(TAB_MID, 0.), vec2(TAB_HW, TAB_HH), TAB_R), h = max(BLEND - abs(a - b), 0.) / BLEND;
  return min(a, b) - h * h * BLEND * .25;
}`;
const measure = ({ shape }: Film) => new Float32Array([shape.hw, shape.hh, (shape.tab.from + shape.tab.to) / 2, (shape.tab.to - shape.tab.from) / 2, shape.tab.hh, shape.tab.r, shape.tab.blend, shape.size, shape.grip]);

const FILM_VERTEX = `#version 300 es
in vec3 aAt;
in vec3 aNormal;
in vec2 aRest;
in float aStick;
uniform vec2 uView;
out vec3 vAt;
out vec3 vNormal;
out vec2 vRest;
out float vStick;
${EYE}
void main() {
  vec2 mid = uView * .5;
  vec2 p = mid + (aAt.xy - mid) * (CAMERA / (CAMERA - aAt.z));
  gl_Position = vec4(p.x / uView.x * 2. - 1., 1. - p.y / uView.y * 2., 0., 1.);
  vAt = aAt; vNormal = aNormal; vRest = aRest; vStick = aStick;
}`;

const FILM_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vAt;
in vec3 vNormal;
in vec2 vRest;
in float vStick;
uniform vec2 uView;
uniform float uFade;
out vec4 color;
${EYE}
${SHAPE}
vec4 over(vec4 under, vec4 top) { return top + under * (1. - top.a); }

// The room the film mirrors: dim, lighter overhead, with a row of tall windows that slide over it as it moves or bends.
float room(vec3 ray, vec2 where) {
  float air = mix(.8, .42, smoothstep(-.7, .8, ray.y));
  float d = dot(where * (.0018 / SIZE) + ray.xy * .28, vec2(.92, .39));
  d = mod(d + .27, .54) - .27;
  float wide = smoothstep(.062, .018, abs(d + .05));
  float thin = smoothstep(.016, .004, abs(d - .1));
  return air + 1.25 * wide + .9 * thin;
}

void main() {
  float sd = filmSd(vRest);
  float soft = max(fwidth(sd), .001) * .7;
  float inside = smoothstep(soft, -soft, sd);
  if (inside < .003) discard;
  vec2 mid = uView * .5;
  vec3 eye = normalize(vec3(mid, CAMERA) - vAt);
  vec3 n = normalize(vNormal);
  float facing = dot(n, eye);
  float back = step(facing, 0.);
  n = facing < 0. ? -n : n;
  float stuck = clamp(vStick, 0., 1.);
  float onTab = smoothstep(-.5 * GRIP, 2. * GRIP, bodySd(vRest));

  // The plastic keeps a little of the light, more of the red than the blue.
  vec4 c = vec4(vec3(0., .29, .71) * .028, .028);
  // A milky veil: thin where the film is pressed on, thicker where air has got under it, thickest on the glue side.
  float veil = mix(mix(.06, .085, back), .045, stuck);
  c = over(c, vec4(vec3(veil), veil));
  // The tab is frosted, with three ridges to pinch.
  float frost = onTab * .6;
  c = over(c, vec4(vec3(.93, .94, .96) * frost, frost));
  vec2 g = (vRest - vec2(HW + 13.5 * GRIP, 0.)) / GRIP;
  float ridge = (1. - smoothstep(.45, 1.05, min(abs(g.x), abs(abs(g.x) - 3.6)))) * (1. - smoothstep(4., 4.9, abs(g.y))) * .3;
  c = over(c, vec4(vec3(.42, .44, .5) * ridge, ridge));
  // What it mirrors: a little head-on, everything at a glancing angle.
  float mirror = mix(.07, .045, stuck);
  mirror = min(.5, mirror + (1. - mirror) * pow(1. - abs(facing), 4.));
  vec3 ray = reflect(-eye, n);
  float light = room(ray, vAt.xy - mid);
  c = over(c, vec4(vec3(light) * mirror, mirror));
  // A soft lamp all round the eye: wherever the film curls, a band of it shines. It goes by how far the film is
  // turned from the page, not from the eye, so film lying flat stays plain wherever on the page it lies.
  float turn = length(n.xy);
  c.rgb += smoothstep(.15, .3, turn) * (1. - smoothstep(.38, .55, turn)) * .13;
  // Its cut edge catches the light.
  float rim = smoothstep(-1.7 * GRIP, -.3 * GRIP, sd) * .17;
  c = over(c, vec4(vec3(.52) * rim, rim));
  color = c * inside * uFade;
}`;

const SHADOW_VERTEX = `#version 300 es
in vec3 aAt;
in vec2 aRest;
in float aStick;
uniform vec2 uView;
out vec2 vRest;
out float vLift;
out float vStick;
void main() {
  // The light comes from above and a little to the left: the higher the film, the further its shadow falls.
  vec2 p = aAt.xy + vec2(.22, .46) * aAt.z;
  gl_Position = vec4(p.x / uView.x * 2. - 1., 1. - p.y / uView.y * 2., 0., 1.);
  vRest = aRest; vLift = aAt.z; vStick = aStick;
}`;

const SHADOW_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vRest;
in float vLift;
in float vStick;
uniform float uFade;
out vec4 color;
${SHAPE}
void main() {
  float sd = filmSd(vRest);
  float soft = max(fwidth(sd), .001);
  float inside = smoothstep(soft, -soft, sd);
  float onTab = smoothstep(-.5 * GRIP, 2. * GRIP, bodySd(vRest));
  float dark = (.022 * (1. - clamp(vStick, 0., 1.)) + .075 * smoothstep(0., 20. * SIZE, vLift)) * mix(1., 1.25, onTab);
  color = vec4(0., 0., 0., dark * inside * uFade);
}`;

const WHOLE_VERTEX = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  vUv = p * .5 + .5;
  gl_Position = vec4(p, 0., 1.);
}`;

const BLUR_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uFrom;
uniform vec2 uStep;
out vec4 color;
void main() {
  vec4 sum = texture(uFrom, vUv) * .227027;
  sum += (texture(uFrom, vUv + uStep * 1.384615) + texture(uFrom, vUv - uStep * 1.384615)) * .316216;
  sum += (texture(uFrom, vUv + uStep * 3.230769) + texture(uFrom, vUv - uStep * 3.230769)) * .070270;
  color = sum;
}`;

const SHOW_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uFrom;
out vec4 color;
void main() { color = vec4(0., 0., 0., texture(uFrom, vUv).a); }`;

/** A film to draw, and how far it has faded in. */
export type Layer = { film: Film; fade: number };
/** What the painter keeps for one film: its buffers, its measurements, and room to sort its triangles in. */
type Mesh = { rows: WebGLVertexArrayObject; buffers: WebGLBuffer[]; shape: Float32Array; places: Float32Array; order: Uint16Array; depth: Float32Array; sorted: Uint16Array; seen: number };

/** Draws the films and the soft shadows they throw on the page, on one page-wide canvas in front of everything. */
export class Painter {
  private gl: WebGL2RenderingContext;
  private film: WebGLProgram;
  private shadow: WebGLProgram;
  private blur: WebGLProgram;
  private show: WebGLProgram;
  private none: WebGLVertexArrayObject;
  private meshes = new Map<Film, Mesh>();
  private targets: { frame: WebGLFramebuffer; texture: WebGLTexture }[] = [];
  private width = 0;
  private height = 0;
  private turn = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) throw new Error("no webgl2");
    this.gl = gl;
    this.film = this.program(FILM_VERTEX, FILM_FRAGMENT);
    this.shadow = this.program(SHADOW_VERTEX, SHADOW_FRAGMENT);
    this.blur = this.program(WHOLE_VERTEX, BLUR_FRAGMENT);
    this.show = this.program(WHOLE_VERTEX, SHOW_FRAGMENT);
    this.none = gl.createVertexArray()!;
    for (let i = 0; i < 2; i++) {
      const texture = gl.createTexture()!, frame = gl.createFramebuffer()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.targets.push({ frame, texture });
    }
  }

  private program(vertex: string, fragment: string) {
    const gl = this.gl, program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(shader)}`);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    ["aAt", "aNormal", "aRest", "aStick"].forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(program)}`);
    return program;
  }

  /** A film's buffers: where its points are, which way they face, where they are on the film, how stuck they are. */
  private load(film: Film) {
    const gl = this.gl, rows = gl.createVertexArray()!, buffers: WebGLBuffer[] = [];
    gl.bindVertexArray(rows);
    [3, 3, 2, 1].forEach((size, i) => {
      const buffer = gl.createBuffer()!;
      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      if (i === 2) gl.bufferData(gl.ARRAY_BUFFER, film.rest, gl.STATIC_DRAW); else gl.bufferData(gl.ARRAY_BUFFER, film.count * size * 4, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0);
    });
    const index = gl.createBuffer()!;
    buffers.push(index);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, film.faces.byteLength, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
    const triangles = film.faces.length / 3;
    const mesh: Mesh = { rows, buffers, shape: measure(film), places: new Float32Array(film.count * 3), order: new Uint16Array(triangles).map((_, i) => i), depth: new Float32Array(triangles), sorted: new Uint16Array(film.faces.length), seen: 0 };
    this.meshes.set(film, mesh);
    return mesh;
  }
  private unload(mesh: Mesh) {
    for (const buffer of mesh.buffers) this.gl.deleteBuffer(buffer);
    this.gl.deleteVertexArray(mesh.rows);
  }

  /**
   * Draws the films, the last one in front. `w` and `h` are the canvas in CSS pixels, `ratio` how many real pixels
   * each gets. A film that is no longer among them is forgotten.
   */
  draw(layers: readonly Layer[], w: number, h: number, ratio: number) {
    const gl = this.gl, canvas = this.canvas;
    if (gl.isContextLost() || w === 0 || h === 0) return;
    const width = Math.round(w * ratio), height = Math.round(h * ratio);
    // The shadows are drawn at half size and blurred there.
    const sw = Math.max(1, Math.round(width / 2)), sh = Math.max(1, Math.round(height / 2));
    if (width !== this.width || height !== this.height) {
      this.width = canvas.width = width; this.height = canvas.height = height;
      for (const target of this.targets) {
        gl.bindTexture(gl.TEXTURE_2D, target.texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, sw, sh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      }
    }

    this.turn++;
    const drawn = layers.map(({ film, fade }) => {
      const mesh = this.meshes.get(film) ?? this.load(film), { at, faces } = film, { places, order, depth, sorted } = mesh;
      mesh.seen = this.turn;
      // Far triangles first, so film folded over itself is seen through the right way round.
      for (let i = 0; i < places.length; i++) places[i] = at[i];
      for (let t = 0; t < depth.length; t++) depth[t] = at[faces[t * 3] * 3 + 2] + at[faces[t * 3 + 1] * 3 + 2] + at[faces[t * 3 + 2] * 3 + 2];
      order.sort((a, b) => depth[a] - depth[b]);
      for (let t = 0; t < order.length; t++) { const from = order[t] * 3; sorted[t * 3] = faces[from]; sorted[t * 3 + 1] = faces[from + 1]; sorted[t * 3 + 2] = faces[from + 2]; }
      gl.bindVertexArray(mesh.rows);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[0]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, places);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[1]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, film.normal);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffers[3]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, film.pressed);
      gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, sorted);
      return { mesh, fade };
    });
    for (const [film, mesh] of this.meshes) if (mesh.seen !== this.turn) { this.unload(mesh); this.meshes.delete(film); }
    /** Every film in turn, with the program that is in use. */
    const each = (program: WebGLProgram) => {
      gl.uniform2f(gl.getUniformLocation(program, "uView"), w, h);
      const shape = gl.getUniformLocation(program, "uShape"), fade = gl.getUniformLocation(program, "uFade");
      for (const one of drawn) {
        gl.bindVertexArray(one.mesh.rows);
        gl.uniform1fv(shape, one.mesh.shape);
        gl.uniform1f(fade, one.fade);
        gl.drawElements(gl.TRIANGLES, one.mesh.sorted.length, gl.UNSIGNED_SHORT, 0);
      }
    };

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[0].frame);
    gl.viewport(0, 0, sw, sh);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.shadow);
    each(this.shadow);

    gl.bindVertexArray(this.none);
    gl.disable(gl.BLEND);
    gl.useProgram(this.blur);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(this.blur, "uFrom"), 0);
    const step = gl.getUniformLocation(this.blur, "uStep");
    // Twice across and twice down, the second time wider.
    for (let pass = 0; pass < 4; pass++) {
      const from = this.targets[pass % 2], to = this.targets[(pass + 1) % 2], reach = (pass < 2 ? 1 : 2) * (ratio / 2);
      gl.bindFramebuffer(gl.FRAMEBUFFER, to.frame);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.uniform2f(step, pass % 2 ? 0 : reach / sw, pass % 2 ? reach / sh : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.useProgram(this.show);
    gl.bindTexture(gl.TEXTURE_2D, this.targets[0].texture);
    gl.uniform1i(gl.getUniformLocation(this.show, "uFrom"), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.useProgram(this.film);
    each(this.film);
    gl.bindVertexArray(null);
  }

  /** Frees what was made. The context itself is left alone: the same canvas may be given a new painter. */
  dispose() {
    const gl = this.gl;
    for (const mesh of this.meshes.values()) this.unload(mesh);
    this.meshes.clear();
    for (const target of this.targets) { gl.deleteFramebuffer(target.frame); gl.deleteTexture(target.texture); }
    gl.deleteVertexArray(this.none);
    for (const program of [this.film, this.shadow, this.blur, this.show]) gl.deleteProgram(program);
  }
}
