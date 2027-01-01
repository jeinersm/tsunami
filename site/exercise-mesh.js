// @ts-check
// Solid shapes for the drawings on Train at home, and the renderer that turns them into a cartoon: two soft tones, a
// clean dark line around everything, and a depth for every pixel, so a hand in front of a leg is always in front of it.
// exercise-players.js builds the players out of these shapes, and exercise-art.js puts them on the page.
import { cross, dot, minus, plus, size, times, unit } from "./exercise-figure.js?v=__BUILD__";

/** @typedef {import("./exercise-figure.js").V} V */
/** @typedef {import("./exercise-figure.js").Frame} Frame */
/** @typedef {import("./exercise-figure.js").Camera} Camera */
/** One circle of a tube: where, how wide along the first direction and the second, and its color.
 * n is the first direction, for a flat one that turns.
 * @typedef {{ at: V, a: number, b?: number, color: string, n?: V, bare?: boolean }} Ring A bare one has no outline. */

const { sin, cos, sqrt, min, max, abs, PI } = Math;
const MOST = 60000, WIDE = 10;
/** What's painted on a shape, dot by dot: hair in strands, leopard, zebra or glitter. round is how many spots or strands go
 * around it, in fives so the two ends meet, and long is how long each one is.
 * @typedef {{ kind: "hair" | "leopard" | "zebra" | "glitter" | "knit", round: number, long: number, from?: number }} Print */
const KINDS = { hair: 1, leopard: 2, zebra: 3, glitter: 4, knit: 5 };
/** Cosines and sines around a circle, once for each number of sides. @type {Map<number, Float64Array>} */
const circles = new Map();
/** @param {number} sides */
function circleOf(sides) {
  const had = circles.get(sides);
  if (had) return had;
  const list = new Float64Array(2 * sides);
  for (let i = 0; i < sides; i++) {
    list[2 * i] = cos(i / sides * 2 * PI);
    list[2 * i + 1] = sin(i / sides * 2 * PI);
  }
  circles.set(sides, list);
  return list;
}
/** How thick the dark line is, next to a player who is 100 tall. */
export const LINE = 0.72;

/** More circles between these, on a smooth curve. @param {Ring[]} rings @param {number} fine @returns {Ring[]} */
function between(rings, fine) {
  /** @type {Ring[]} */ const list = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const [p, q, s, t] = [rings[max(0, i - 1)], rings[i], rings[i + 1], rings[min(rings.length - 1, i + 2)]];
    for (let j = 0; j < fine; j++) {
      const x = j / fine, a = x * x, b = a * x;
      const on = (/** @type {number} */ k, /** @type {number} */ l, /** @type {number} */ m, /** @type {number} */ n) =>
        0.5 * (2 * l + (m - k) * x + (2 * k - 5 * l + 4 * m - n) * a + (3 * l - k - 3 * m + n) * b);
      const wide = (/** @type {Ring} */ v) => v.b ?? v.a;
      list.push({
        at: /** @type {V} */ ([0, 1, 2].map((d) => on(p.at[d], q.at[d], s.at[d], t.at[d]))),
        a: max(0.05, on(p.a, q.a, s.a, t.a)),
        b: max(0.05, on(wide(p), wide(q), wide(s), wide(t))),
        color: q.color,
        n: q.n && s.n && unit(plus(times(q.n, 1 - x), times(s.n, dot(q.n, s.n) < 0 ? -x : x))),
      });
    }
  }
  return [...list, rings[rings.length - 1]];
}

/** How thick the line is at each point of a sheet: 1, and 0 in a hollow, where it would poke out. It changes slowly, so
 * the line doesn't crumple. @param {(i: number, j: number) => V} get @param {(i: number, j: number) => V} out
 * @param {number} rows @param {number} wide @param {boolean} loop @param {number} folds how fast it gets thinner */
function shallow(get, out, rows, wide, loop, folds) {
  let thin = new Float32Array((rows + 1) * wide);
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j < wide; j++) {
      const p = get(i, j), n = unit(out(i, j));
      let least = 1;
      for (const [e, f] of [[0, 1], [0, 3], [1, 0], [3, 0], [6, 0]]) {
        const a = get(max(0, i - e), j - f), b = get(min(rows, i + e), j + f);
        // How far the points around it stand out.
        least = min(least, 1 - dot(minus(times(plus(a, b), 0.5), p), n) / size(minus(a, b)) * folds);
      }
      thin[i * wide + j] = max(0, least);
    }
  }
  // The thinnest nearby, then the average nearby.
  for (const least of [true, false, false]) {
    for (const down of [true, false]) {
      thin = thin.map((_, at) => {
        const i = Math.floor(at / wide), j = at % wide;
        let low = 1, sum = 0;
        for (let d = -2; d <= 2; d++) {
          const col = loop ? (j + d + wide) % wide : max(0, min(wide - 1, j + d));
          const t = thin[down ? max(0, min(rows, i + d)) * wide + j : i * wide + col];
          low = min(low, t), sum += t;
        }
        return least ? low : sum / 5;
      });
    }
  }
  return thin;
}

/** An empty picture to add shapes to. */
export function maker() {
  const data = new Float32Array(MOST * WIDE), paint = new Uint32Array(data.buffer), index = new Uint16Array(MOST * 6);
  /** @type {Map<string, number>} */ const known = new Map();
  let count = 0, used = 0;
  // What's painted on the next points, and where on it they are.
  let kind = 0, across = 0, along = 0;
  /** @param {string} color */
  const pack = (color) => {
    let is = known.get(color);
    if (is === undefined) {
      const c = parseInt(color.slice(1), 16);
      known.set(color, is = (0xff000000 | (c & 255) << 16 | (c >> 8 & 255) << 8 | c >> 16) >>> 0);
    }
    return is;
  };
  /** @param {number} x @param {number} y @param {number} z @param {number} a @param {number} b @param {number} c
   * @param {number} line @param {number} color */
  function put(x, y, z, a, b, c, line, color) {
    const i = count++ * WIDE, k = 1 / (sqrt(a * a + b * b + c * c) || 1);
    data[i] = x, data[i + 1] = y, data[i + 2] = z;
    data[i + 3] = a * k, data[i + 4] = b * k, data[i + 5] = c * k;
    data[i + 6] = line;
    paint[i + 7] = (color & 0xffffff | (255 - kind) << 24) >>> 0;
    data[i + 8] = across, data[i + 9] = along;
  }
  /** Triangles between points in rows. @param {number} start @param {number} rows @param {number} cols @param {boolean} loop */
  function weave(start, rows, cols, loop) {
    for (let r = 0; r < rows - 1; r++) {
      for (let j = 0; j < (loop ? cols : cols - 1); j++) {
        const a = start + r * cols + j, b = start + r * cols + (j + 1) % cols;
        index[used++] = a, index[used++] = b, index[used++] = a + cols;
        index[used++] = b, index[used++] = b + cols, index[used++] = a + cols;
      }
    }
  }

  /** A tube through circles, closed and rounded at its ends. ref is the way the first direction of each circle points.
   * fine is how many circles to add between two, for a smooth curve through a few.
   * @param {Ring[]} list
   * @param {{ ref?: V, round?: [number, number], sides?: number, line?: number, fine?: number, print?: Print,
   *   tuck?: [number, number] }} [how] tuck is how much narrower the round ends are */
  function tube(
    list,
    { ref = [0.13, 0.31, 0.94], round = [1, 1], sides = 18, line = LINE, fine = 1, print, tuck = [0, 0] } = {},
  ) {
    const rings = fine > 1 ? between(list, fine) : list, start = count, last = rings.length - 1;
    // A print needs both of its ends, so the first point of a circle is there again at the end.
    const wide = print ? sides + 1 : sides;
    const turns = circleOf(sides);
    let rows = 0, ink = line;
    kind = print ? KINDS[print.kind] : 0, along = print?.from || 0;
    /** @type {V} */ let n = ref;
    /** @param {V} c @param {V} t @param {V} one @param {V} two @param {number} a @param {number} b @param {number} lean @param {number} color */
    const circle = (c, t, one, two, a, b, lean, color) => {
      for (let j = 0; j < wide; j++) {
        if (print) across = j / sides * print.round;
        const x = turns[2 * (j % sides)], y = turns[2 * (j % sides) + 1], long = 1 / sqrt((x / a) ** 2 + (y / b) ** 2);
        const nx = x / a * long, ny = y / b * long, s = sqrt(max(1e-6, 1 - lean * lean));
        put(
          c[0] + one[0] * x * a + two[0] * y * b,
          c[1] + one[1] * x * a + two[1] * y * b,
          c[2] + one[2] * x * a + two[2] * y * b,
          (one[0] * nx + two[0] * ny) * s + t[0] * lean,
          (one[1] * nx + two[1] * ny) * s + t[1] * lean,
          (one[2] * nx + two[2] * ny) * s + t[2] * lean,
          ink,
          color,
        );
      }
      rows++;
    };
    for (let i = 0; i <= last; i++) {
      const { at, a, b = a, color, bare } = rings[i], from = rings[max(0, i - 1)], to = rings[min(last, i + 1)];
      const step = minus(to.at, from.at),
        long = size(step),
        t = long > 1e-4 ? times(step, 1 / long) : /** @type {V} */ (cross(n, ref));
      if (print && i) along += size(minus(at, from.at)) / print.long;
      ink = bare ? 0 : line;
      const first = rings[i].n;
      if (first) n = dot(first, n) < 0 && i ? times(first, -1) : first;
      n = unit(minus(n, times(t, dot(n, t))));
      const m = cross(t, n),
        c = pack(color),
        // At an end it runs on into the round part.
        lean = i && i < last ? -(to.a - from.a) / (long || 1) : 0,
        slope = lean / sqrt(1 + lean * lean);
      const cap = (/** @type {number} */ way, /** @type {number} */ much) => {
        const list = way < 0 ? [90, 74, 58, 43, 28, 14] : [14, 28, 43, 58, 74, 90];
        const here = along;
        for (const d of list) {
          const q = d * PI / 180, k = max(cos(q) * (1 - tuck[way < 0 ? 0 : 1]), 0.002);
          if (print) along = here + way * sin(q) * min(a, b) * much / print.long;
          circle(plus(at, times(t, way * sin(q) * min(a, b) * much)), t, n, m, a * k, b * k, way * sin(q), c);
        }
        along = here;
      };
      if (!i) cap(-1, round[0]);
      if (i && rings[i - 1].color !== color) circle(at, t, n, m, a, b, slope, pack(rings[i - 1].color));
      circle(at, t, n, m, a, b, slope, c);
      if (i === last) cap(1, round[1]);
    }
    kind = 0;
    weave(start, rows, wide, !print);
  }

  /** An egg. The sizes are front to back, up and down, and side to side. glow is a second color, for the middle of a blush.
   * @param {V} at @param {Frame} o @param {number[]} sizes @param {string} color @param {number} [line] @param {number} [fine] */
  function egg(at, o, [a, b, c], color, line = LINE, fine = 14) {
    const start = count, rows = Math.ceil(fine * 0.72) + 1, paint1 = pack(color);
    for (let i = 0; i < rows; i++) {
      const p = i / (rows - 1) * PI, y = cos(p), s = max(sin(p), 1e-4);
      for (let j = 0; j < fine; j++) {
        const q = j / fine * 2 * PI, x = s * cos(q), z = s * sin(q);
        const X = x * a, Y = y * b, Z = z * c, A = x / a, B = y / b, C = z / c;
        put(
          at[0] + o.f[0] * X + o.u[0] * Y + o.r[0] * Z,
          at[1] + o.f[1] * X + o.u[1] * Y + o.r[1] * Z,
          at[2] + o.f[2] * X + o.u[2] * Y + o.r[2] * Z,
          o.f[0] * A + o.u[0] * B + o.r[0] * C,
          o.f[1] * A + o.u[1] * B + o.r[1] * C,
          o.f[2] * A + o.u[2] * B + o.r[2] * C,
          line,
          paint1,
        );
      }
    }
    weave(start, rows, fine, true);
  }

  /** Any smooth sheet: a function that gives the point at a row and a column. Columns times rows is the way out.
   * @param {(row: number, col: number) => V} spot both from 0 to 1 @param {number} rows @param {number} cols
   * @param {string | ((row: number, col: number) => string)} color
   * @param {{ loop?: boolean, line?: number, folds?: number, once?: { thin?: Float32Array }, print?: Print, hem?: boolean }} [how] With
   * folds, there's no line in a hollow, where it would poke out. Once keeps where those are, for the next picture. A hem has no line at its
   * ends, where it goes under something else. */
  function sheet(spot, rows, cols, color, { loop = true, line = LINE, folds = 0, once = {}, print, hem = false } = {}) {
    const start = count, wide = loop ? cols : cols + 1;
    /** @type {V[]} */ const all = [];
    for (let i = 0; i <= rows; i++) for (let j = 0; j < wide; j++) all.push(spot(i / rows, j / cols));
    const get = (/** @type {number} */ i, /** @type {number} */ j) =>
      all[i * wide + (loop ? (j + wide) % wide : max(0, min(wide - 1, j)))];
    const paintAt = (/** @type {number} */ i, /** @type {number} */ j) =>
      pack(typeof color === "string" ? color : color(i / rows, j / cols));
    /** Which way is out. Over folds it's measured wider, so the edge of a shadow stays smooth. @param {number} i @param {number} j @returns {V} */
    const out = (i, j, far = folds ? 2 : 1) => {
      let a = minus(get(i, j + far), get(i, j - far));
      const b = minus(get(min(rows, i + far), j), get(max(0, i - far), j));
      // At a point where all the columns meet, look one row further.
      if (a[0] * a[0] + a[1] * a[1] + a[2] * a[2] < 1e-7) {
        const e = i ? i - 1 : 1;
        a = minus(get(e, j + 1), get(e, j - 1));
      }
      return cross(a, b);
    };
    const thin = folds ? once.thin ||= shallow(get, out, rows, wide, loop, folds) : null;
    // Over folds the directions are averaged, so the edge of a shadow isn't ragged.
    /** @type {V[]} */ let outs = [];
    for (let i = 0; i <= rows; i++) for (let j = 0; j < wide; j++) outs.push(folds ? unit(out(i, j)) : out(i, j));
    for (let again = 0; folds && again < 2; again++) {
      const was = outs,
        w = (/** @type {number} */ i, /** @type {number} */ j) =>
          was[max(0, min(rows, i)) * wide + (loop ? (j + wide) % wide : max(0, min(wide - 1, j)))];
      outs = was.map((n, k) => {
        const i = Math.floor(k / wide),
          j = k % wide,
          a = w(i - 1, j),
          b = w(i + 1, j),
          c = w(i, j - 1),
          d = w(i, j + 1);
        return [
          2 * n[0] + a[0] + b[0] + c[0] + d[0],
          2 * n[1] + a[1] + b[1] + c[1] + d[1],
          2 * n[2] + a[2] + b[2] + c[2] + d[2],
        ];
      });
    }
    const many = print && loop ? wide + 1 : wide;
    kind = print ? KINDS[print.kind] : 0;
    let lines = 0;
    /** @param {number} i @param {number} from the row its colors come from */
    const row = (i, from) => {
      lines++;
      for (let e = 0; e < many; e++) {
        const j = e % wide, p = get(i, j), n = outs[i * wide + j];
        if (print) across = e / cols * print.round, along = i / rows * print.long + (print.from || 0);
        put(
          p[0],
          p[1],
          p[2],
          n[0],
          n[1],
          n[2],
          hem && (i < 2 || i > rows - 2) ? 0 : thin ? line * thin[i * wide + j] : line,
          paintAt(from, j),
        );
      }
    };
    for (let i = 0; i <= rows; i++) {
      // Where the color changes, the row is there twice, so the edge is sharp.
      if (i && typeof color !== "string" && color.length < 2 && paintAt(i, 0) !== paintAt(i - 1, 0)) row(i, i - 1);
      row(i, i);
    }
    kind = 0;
    weave(start, lines, many, loop && !print);
  }

  /** A flat shape with corners in order, seen from the side that the direction points to.
   * @param {V[]} points @param {V} way @param {string} color @param {number} [line] */
  function flat(points, way, color, line = 0) {
    const start = count, c = pack(color);
    for (const p of points) put(p[0], p[1], p[2], way[0], way[1], way[2], line, c);
    for (let i = 1; i < points.length - 1; i++) {
      index[used++] = start, index[used++] = start + i, index[used++] = start + i + 1;
    }
  }

  /** A box with soft edges. @param {V} a one corner @param {V} b the other @param {string} color @param {number} [soft] @param {number} [line] */
  function box(a, b, color, soft = 0.9, line = LINE) {
    // A ball pulled apart to the corners.
    const start = count, rows = 8, cols = 16, c = pack(color);
    const r = min(soft, abs(b[0] - a[0]) / 2, abs(b[1] - a[1]) / 2, abs(b[2] - a[2]) / 2);
    const [x0, x1, y0, y1, z0, z1] = [a[0] + r, b[0] - r, a[1] + r, b[1] - r, a[2] + r, b[2] - r];
    for (let i = 0; i < rows; i++) {
      const top = i < rows / 2, p = (top ? i / 3 : (i - 4) / 3 + 1) * PI / 2, y = cos(p), s = sin(p);
      for (let j = 0; j < cols; j++) {
        const side = Math.floor(j / 4), q = (side + (j % 4) / 3) * PI / 2, x = s * cos(q), z = s * sin(q);
        const right = side === 0 || side === 3, near = side < 2;
        put((right ? x1 : x0) + x * r, (top ? y1 : y0) + y * r, (near ? z1 : z0) + z * r, x, y, z, line, c);
      }
    }
    weave(start, rows, cols, true);
    // The top and the bottom.
    for (const [row, turn] of [[0, 1], [rows - 1, 0]]) {
      const four = [1, 5, 9, 13].map((j) => start + row * cols + j),
        [p, q, s, t] = turn ? [four[0], four[3], four[2], four[1]] : four;
      index[used++] = p, index[used++] = q, index[used++] = s;
      index[used++] = p, index[used++] = s, index[used++] = t;
    }
  }

  return {
    data,
    index,
    /** The two colors of a print. */
    inks: ["#000000", "#000000"],
    tube,
    egg,
    sheet,
    flat,
    box,
    /** How much has been added. */
    get used() {
      return used;
    },
    get count() {
      return count;
    },
    clear() {
      count = used = 0;
    },
  };
}
/** @typedef {ReturnType<typeof maker>} Maker */

// ---- Drawing them --------------------------------------------------------------------------------------------------

const VERTEX = `
attribute vec3 p; attribute vec3 n; attribute float line; attribute vec4 c; attribute vec2 on;
uniform vec3 right, up, to; uniform vec4 place, room; uniform vec2 page; uniform float mode, lift;
varying vec3 way; varying vec3 tint; varying vec2 spot; varying vec3 print;
void main() {
  vec3 q = p;
  if (mode == 1.0) q += n * line;
  if (mode == 2.0) q = vec3(clamp(p.x + p.y * 0.1, room.x, room.y), 0.0, clamp(p.z - p.y * 0.1, room.z, room.w));
  float near = dot(q, to) - place.w, w = 1.0 - near / 620.0;
  float x = place.x * w + dot(q, right) * place.z, y = place.y * w - (dot(q, up) - lift) * place.z;
  gl_Position = vec4(x / page.x * 2.0 - w, w - y / page.y * 2.0, -(near - mode * 0.8) / 600.0, w);
  spot = vec2(x, y) / w;
  way = vec3(dot(n, right), dot(n, up), dot(n, to));
  tint = c.rgb;
  print = vec3(on, (1.0 - c.a) * 255.0);
}`;
const FRAGMENT = `
precision highp float;
uniform float mode; uniform vec3 inks[2];
varying vec3 way; varying vec3 tint; varying vec2 spot; varying vec3 print;
float dice(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// Smooth noise that starts over after this many across.
float cloud(vec2 p, float wrap) {
  vec2 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  float a = mod(i.x, wrap), b = mod(i.x + 1.0, wrap);
  return mix(mix(dice(vec2(a, i.y)), dice(vec2(b, i.y)), f.x), mix(dice(vec2(a, i.y + 1.0)), dice(vec2(b, i.y + 1.0)), f.x), f.y);
}
vec3 leopard(vec2 p, vec3 base) {
  vec2 i = floor(p);
  float dark = 0.0, mid = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 e = i + vec2(float(x), float(y)), k = vec2(mod(e.x, 5.0), e.y);
      float a = dice(k), b = dice(k + 7.3), s = dice(k + 3.1);
      vec2 d = p - e - vec2(0.5) - vec2(a - 0.5, b - 0.5) * 0.5;
      float turn = atan(d.y, d.x), far = length(d * vec2(1.0, 0.86 + 0.3 * s)) / (0.3 + 0.1 * s);
      far += 0.1 * sin(turn * 3.0 + a * 6.0);
      // A broken ring, with a softer color in the middle.
      float gap = smoothstep(0.5, 0.75, cos(turn * 2.0 + b * 6.3) * 0.6 + cos(turn + s * 6.3) * 0.4);
      dark = max(dark, smoothstep(1.06, 0.97, far) * smoothstep(0.5, 0.6, far) * (1.0 - gap));
      mid = max(mid, smoothstep(0.66, 0.56, far));
    }
  }
  return mix(mix(base, inks[1], mid), inks[0], dark);
}
vec3 zebra(vec2 p, vec3 base) {
  float turn = p.x / 5.0, dark = 0.0;
  float s = p.y + 0.16 * sin(6.2832 * turn + 0.8) + 0.1 * sin(12.566 * turn);
  for (int k = 0; k < 2; k++) {
    // Two sets of stripes, pointed at both ends, that come in from either side.
    float q = s + float(k) * 0.5, i = floor(q), from = float(k) * 0.5 + (dice(vec2(i, float(k))) - 0.5) * 0.12;
    float off = abs(fract(turn - from + 0.5) - 0.5), wide = 0.27 * smoothstep(0.34, 0.06, off);
    dark = max(dark, smoothstep(wide + 0.02, wide - 0.02, abs(fract(q) - 0.5)) * step(0.02, wide));
  }
  return mix(base, inks[0], dark);
}
void main() {
  if (mode == 2.0) {
    // The shadow fades out before the edge of the picture.
    vec2 edge = smoothstep(vec2(0.0), vec2(14.0), min(spot, vec2(200.0, 160.0) - spot));
    gl_FragColor = vec4(0.09, 0.23, 0.225, 1.0) * 0.26 * edge.x * edge.y;
    return;
  }
  if (mode == 3.0) { gl_FragColor = vec4(tint, 1.0); return; }
  if (mode == 1.0) { gl_FragColor = vec4(mix(tint * 0.32, vec3(0.105, 0.125, 0.25), 0.72), 1.0); return; }
  vec3 v = normalize(way), base = tint;
  float d = dot(v, vec3(-0.43, 0.68, 0.594)), kind = floor(print.z + 0.5), shine = 0.16;
  if (kind == 1.0) {
    float fine = 0.6 * cloud(vec2(print.x, print.y * 0.5), 5.0) + 0.4 * cloud(vec2(print.x * 3.0, print.y * 0.7), 15.0);
    base *= mix(vec3(1.0), vec3(0.84, 0.72, 0.6), smoothstep(0.5, 0.72, fine));
    base = mix(base, vec3(1.0, 0.97, 0.86), 0.4 * smoothstep(0.46, 0.26, fine));
    d += (0.5 - fine) * 0.24, shine = 0.42;
  }
  if (kind == 2.0) base = leopard(print.xy, tint);
  if (kind == 3.0) base = zebra(print.xy, tint);
  if (kind == 4.0) {
    vec2 i = floor(print.xy);
    float a = dice(i), far = length(print.xy - i - 0.5);
    base = mix(base, a > 0.5 ? vec3(1.0) : base * 0.72, (a > 0.86 ? 0.75 : 0.22) * smoothstep(0.5, 0.3, far));
  }
  // Ribs up and down, and a little light on each.
  if (kind == 5.0) {
    float rib = abs(fract(print.x) - 0.5) * 2.0;
    base *= mix(0.74, 1.0, smoothstep(0.02, 0.5, rib));
    d += 0.1 * (rib - 0.5);
  }
  float lit = smoothstep(-0.06, 0.2, d), top = smoothstep(0.72, 1.0, d);
  vec3 low = base * mix(vec3(0.60, 0.53, 0.74), vec3(0.72, 0.66, 0.82), smoothstep(-0.9, -0.1, d)) + vec3(0.02, 0.015, 0.05);
  // The shaded side of hair stays warm.
  if (kind == 1.0) low = base * vec3(0.82, 0.66, 0.58);
  vec3 col = mix(low, base, lit);
  col = mix(col, vec3(1.0, 0.985, 0.95), top * shine);
  gl_FragColor = vec4(col, 1.0);
}`;

/** @type {any} */ let engine;
function start() {
  const canvas = document.createElement("canvas");
  /** @type {WebGLRenderingContext | null} */
  const gl = canvas.getContext("webgl", { antialias: true, stencil: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return null;
  const program = /** @type {WebGLProgram} */ (gl.createProgram());
  for (
    const [kind, text]
      of /** @type {[number, string][]} */ ([[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]])
  ) {
    const shader = /** @type {WebGLShader} */ (gl.createShader(kind));
    gl.shaderSource(shader, text), gl.compileShader(shader), gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  // The graphics card can be taken away. The next picture starts over.
  canvas.addEventListener("webglcontextlost", () => engine = undefined);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  for (
    const [name, many, at]
      of /** @type {[string, number, number][]} */ ([["p", 3, 0], ["n", 3, 12], ["line", 1, 24], ["c", 4, 28], [
        "on",
        2,
        32,
      ]])
  ) {
    const place = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(place);
    gl.vertexAttribPointer(place, many, many === 4 ? gl.UNSIGNED_BYTE : gl.FLOAT, many === 4, WIDE * 4, at);
  }
  /** @type {Record<string, WebGLUniformLocation | null>} */ const u = {};
  for (const name of ["right", "up", "to", "place", "room", "page", "mode", "lift", "inks"]) {
    u[name] = gl.getUniformLocation(program, name);
  }
  return { canvas, gl, u };
}

/** The circle behind the player. @param {CanvasRenderingContext2D} ink @param {string} sun */
function sunny(ink, sun) {
  const { width, height } = ink.canvas;
  ink.clearRect(0, 0, width, height);
  ink.fillStyle = sun;
  ink.beginPath(), ink.arc(width / 2, height * 82 / 160, height * 68 / 160, 0, 2 * PI), ink.fill();
  ink.imageSmoothingQuality = "high";
}

/** @type {{ picture: ImageData, dots: Uint32Array, depth: Float32Array, canvas: HTMLCanvasElement } | undefined} */ let board;
/** The same picture without the graphics card, dot by dot, for a browser that has WebGL turned off, such as an iPhone in
 * Lockdown Mode. @param {HTMLCanvasElement} page @param {Maker} m @param {Camera} cam @param {number} back @param {number} plain
 * @param {string} sun @param {number[]} room */
function byHand(page, m, cam, back, plain, sun, room) {
  const W = 600, H = 480, k = W / 200, { data, index, count, used } = m, paint = new Uint32Array(data.buffer);
  if (!board) {
    const canvas = document.createElement("canvas");
    canvas.width = W, canvas.height = H;
    const picture = new ImageData(W, H);
    board = { canvas, picture, dots: new Uint32Array(picture.data.buffer), depth: new Float32Array(W * H) };
  }
  const { picture, dots, depth, canvas } = board, { right, up, to } = cam, at = new Float32Array(count * 9);
  dots.fill(0), depth.fill(-1e9);
  const spot = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, /** @type {number} */ i) => {
    const near = x * to[0] + y * to[1] + z * to[2] - cam.middle, q = cam.scale * 620 / (620 - near);
    at[i] = (cam.x + (x * right[0] + y * right[1] + z * right[2]) * q) * k;
    at[i + 1] = (cam.y - (x * up[0] + y * up[1] + z * up[2] - cam.lift) * q) * k;
    at[i + 2] = near;
  };
  for (let v = 0; v < count; v++) {
    const d = v * WIDE, x = data[d], y = data[d + 1], z = data[d + 2], line = data[d + 6];
    spot(x, y, z, v * 9), spot(x + data[d + 3] * line, y + data[d + 4] * line, z + data[d + 5] * line, v * 9 + 3);
    spot(min(room[1], max(room[0], x + y * 0.1)), 0, min(room[3], max(room[2], z - y * 0.1)), v * 9 + 6);
  }
  const shine = (/** @type {number} */ v) => {
    const a = data[v * WIDE + 3], b = data[v * WIDE + 4], c = data[v * WIDE + 5];
    return -0.43 * (a * right[0] + b * right[1] + c * right[2]) + 0.68 * (a * up[0] + b * up[1] + c * up[2]) +
      0.594 * (a * to[0] + b * to[1] + c * to[2]);
  };
  const ramp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => {
    const t = min(1, max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // mode is the same as in the shader: 0 the shapes, 1 the lines, 2 the shadow and 3 what's behind.
  const pass = (/** @type {number} */ mode, /** @type {number} */ from, /** @type {number} */ until) => {
    const off = mode === 1 ? 3 : mode === 2 ? 6 : 0;
    for (let i = from; i < until; i += 3) {
      const a = index[i], b = index[i + 1], c = index[i + 2], A = a * 9 + off, B = b * 9 + off, C = c * 9 + off;
      const ax = at[A], ay = at[A + 1], bx = at[B], by = at[B + 1], cx = at[C], cy = at[C + 1];
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      // Down is more on the page, so what faces the camera turns the other way.
      if (!area || mode === 0 && area > 0 || mode === 1 && area < 0) continue;
      const x0 = max(0, Math.ceil(min(ax, bx, cx) - 0.5)), x1 = min(W - 1, Math.floor(max(ax, bx, cx) - 0.5));
      const y0 = max(0, Math.ceil(min(ay, by, cy) - 0.5)), y1 = min(H - 1, Math.floor(max(ay, by, cy) - 0.5));
      if (x1 < x0 || y1 < y0) continue;
      const p = paint[a * WIDE + 7], R = p & 255, G = p >> 8 & 255, L = p >> 16 & 255;
      const [da, db, dc] = mode ? [0, 0, 0] : [shine(a), shine(b), shine(c)];
      const flat = mode === 1
        ? (0xff000000 | (R * 0.09 + 19.3) | (G * 0.09 + 23) << 8 | (L * 0.09 + 45.9) << 16) >>> 0
        : p;
      const az = at[A + 2] - (mode ? 0.8 : 0), bz = at[B + 2] - (mode ? 0.8 : 0), cz = at[C + 2] - (mode ? 0.8 : 0);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const u = ((cx - bx) * (py - by) - (cy - by) * (px - bx)) / area;
          const v = ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) / area, w = 1 - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          const o = y * W + x;
          if (mode === 3) {
            dots[o] = flat;
            continue;
          }
          if (mode === 2) {
            if (depth[o] === -1e8) continue;
            depth[o] = -1e8;
            const q = 0.26 * ramp(0, 42, min(x, W - x)) * ramp(0, 42, min(y, H - y)), old = dots[o], s = old >>> 24;
            const alpha = q * 255 + s * (1 - q),
              mixed = (/** @type {number} */ e, /** @type {number} */ f) =>
                (e * q * 255 + f * s * (1 - q)) / (alpha || 1);
            dots[o] = (alpha << 24 | mixed(57, old >> 16 & 255) << 16 | mixed(59, old >> 8 & 255) << 8 |
              mixed(23, old & 255)) >>> 0;
            continue;
          }
          const z = az * u + bz * v + cz * w;
          if (z <= depth[o]) continue;
          depth[o] = z;
          if (mode === 1) dots[o] = flat;
          else {
            const d = da * u + db * v + dc * w,
              lit = ramp(-0.06, 0.2, d),
              dim = ramp(-0.9, -0.1, d),
              top = ramp(0.72, 1, d) * 0.16;
            const tone = (
              /** @type {number} */ e,
              /** @type {number} */ low,
              /** @type {number} */ high,
              /** @type {number} */ add,
              /** @type {number} */ sky,
            ) => {
              const s = e * (low + (high - low) * dim) + add, q = s + (e - s) * lit;
              return min(255, q + (sky - q) * top);
            };
            dots[o] = (0xff000000 | tone(L, 0.74, 0.82, 12.7, 242) << 16 | tone(G, 0.53, 0.66, 3.8, 251) << 8 |
              tone(R, 0.6, 0.72, 5.1, 255)) >>> 0;
          }
        }
      }
    }
  };
  pass(3, 0, back), pass(2, plain, used), pass(0, back, used), pass(1, back, used);
  const ink = /** @type {CanvasRenderingContext2D} */ (page.getContext("2d"));
  /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d")).putImageData(picture, 0, 0);
  sunny(ink, sun), ink.drawImage(canvas, 0, 0, page.width, page.height);
}

/** Draws a picture on a canvas. Everything up to back is flat and behind the rest, and everything up to plain has no shadow.
 * room is where the shadow on the floor has to stop, at the walls: the least and most x, and the least and most z.
 * @param {HTMLCanvasElement} page @param {Maker} m @param {Camera} cam @param {number} back @param {number} plain
 * @param {string} sun @param {number[]} room */
export function show(page, m, cam, back, plain, sun, room) {
  if (engine === undefined) engine = start();
  if (!engine) return byHand(page, m, cam, back, plain, sun, room);
  const { canvas, gl, u } = engine,
    { width, height } = page,
    ink = /** @type {CanvasRenderingContext2D} */ (page.getContext("2d"));
  const more = (globalThis.devicePixelRatio || 1) < 1.5 ? 2 : 1, w = width * more, h = height * more;
  if (canvas.width < w || canvas.height < h) canvas.width = max(canvas.width, w), canvas.height = max(canvas.height, h);
  gl.viewport(0, 0, w, h);
  gl.enable(gl.SCISSOR_TEST), gl.scissor(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0), gl.depthMask(true), gl.stencilMask(255);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
  gl.bufferData(gl.ARRAY_BUFFER, m.data.subarray(0, m.count * WIDE), gl.DYNAMIC_DRAW);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.index.subarray(0, m.used), gl.DYNAMIC_DRAW);
  gl.uniform3fv(u.right, cam.right), gl.uniform3fv(u.up, cam.up), gl.uniform3fv(u.to, cam.to);
  gl.uniform4f(u.place, cam.x, cam.y, cam.scale, cam.middle), gl.uniform1f(u.lift, cam.lift);
  gl.uniform2f(u.page, 200, 160), gl.uniform4fv(u.room, room);
  gl.uniform3fv(u.inks, m.inks.flatMap((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255)));
  const draw = (/** @type {number} */ mode, /** @type {number} */ from, /** @type {number} */ to) => {
    gl.uniform1f(u.mode, mode);
    if (to > from) gl.drawElements(gl.TRIANGLES, to - from, gl.UNSIGNED_SHORT, from * 2);
  };
  gl.disable(gl.DEPTH_TEST), gl.disable(gl.CULL_FACE), gl.disable(gl.STENCIL_TEST), gl.disable(gl.BLEND);
  draw(3, 0, back);
  // The shadow on the floor, once at each spot.
  gl.enable(gl.STENCIL_TEST), gl.stencilFunc(gl.EQUAL, 0, 255), gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
  gl.enable(gl.BLEND), gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  draw(2, plain, m.used);
  gl.disable(gl.STENCIL_TEST), gl.disable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST), gl.depthFunc(gl.LEQUAL), gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK), draw(0, back, m.used);
  gl.cullFace(gl.FRONT), draw(1, back, m.used);
  sunny(ink, sun);
  ink.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, width, height);
}
