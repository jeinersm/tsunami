// Turns the pictures that differ into what the pull request's comment shows (screens.cjs combine): each change once,
// with the before and the after side by side and the change outlined. Uses only Node, so CI needs no install for it.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { createHash } = require("crypto");

// ---------- PNG files, as Chromium writes them: 8 bits, RGB or RGBA, not interlaced ----------
function readPng(file) {
  const png = fs.readFileSync(file);
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const channels = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || !channels || png[28]) {
    throw new Error("Can't read this kind of PNG: " + file);
  }
  const parts = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT") {
      parts.push(png.subarray(at + 8, at + 8 + length));
    }
    at += length + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)), size = width * channels;
  let above = Buffer.alloc(size);
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (size + 1)],
      line = raw.subarray(y * (size + 1) + 1, (y + 1) * (size + 1));
    for (let i = 0; i < size; i++) {
      const left = i < channels ? 0 : line[i - channels],
        up = above[i],
        corner = i < channels ? 0 : above[i - channels];
      if (filter === 1) line[i] += left;
      else if (filter === 2) line[i] += up;
      else if (filter === 3) line[i] += (left + up) >> 1;
      else if (filter === 4) {
        const guess = left + up - corner;
        const a = Math.abs(guess - left),
          b = Math.abs(guess - up),
          c = Math.abs(guess - corner);
        line[i] += a <= b && a <= c ? left : b <= c ? up : corner;
      }
    }
    for (let x = 0; x < width; x++) {
      line.copy(pixels, (y * width + x) * 3, x * channels, x * channels + 3);
    }
    above = line;
  }
  return { width, height, pixels };
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function writePng(file, { width, height, pixels }) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    pixels.copy(
      raw,
      y * (width * 3 + 1) + 1,
      y * width * 3,
      (y + 1) * width * 3,
    );
  }
  fs.writeFileSync(
    file,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

// ---------- what changed, row by row ----------
// One mark for each row of pixels, or null for a row of one color, which says nothing about what is on it.
function rowMarks({ width, height, pixels }) {
  return Array.from({ length: height }, (_, y) => {
    const row = pixels.subarray(y * width * 3, (y + 1) * width * 3);
    return row.subarray(3).equals(row.subarray(0, -3))
      ? null
      : createHash("md5").update(row).digest("latin1");
  });
}

// The runs of rows that the other picture doesn't have. Rows close together are one run.
function newRows(marks, others) {
  const known = new Set(others), runs = [];
  marks.forEach((mark, y) => {
    if (!mark || known.has(mark)) return;
    const last = runs.at(-1);
    if (last && y - last.to <= 40) last.to = y;
    else runs.push({ from: y, to: y });
  });
  return runs;
}

const count = (set, test) => {
  let n = 0;
  for (const x of set) if (test(x)) n++;
  return n;
};

// Screens with the same change, most screens first. Two screens belong together when they share enough changed rows: a
// change that is on several screens is seldom alone there, because what is under it moves.
// New screens have no before to tell what the change is, and a thin line can be all of it, so they have to look the same.
function group(screens) {
  let left = [...screens];
  const groups = [];
  while (left.length) {
    let best = null;
    for (const example of left) {
      const same = left.filter((s) => {
        const shared = count(s.rows, (r) => example.rows.has(r));
        if (s.kind === "new" && example.kind === "new") {
          return shared === s.rows.size && shared === example.rows.size;
        }
        return s === example ||
          (s.rows.size > 0 && shared >= Math.min(40, s.rows.size / 2));
      });
      // Of the screens that would do as the example, the one with the least else going on.
      if (
        !best || same.length > best.same.length ||
        (same.length === best.same.length &&
          example.rows.size < best.example.rows.size)
      ) best = { example, same };
    }
    groups.push({
      example: best.example,
      others: best.same.filter((s) => s !== best.example),
    });
    left = left.filter((s) => !best.same.includes(s));
  }
  return groups;
}

// ---------- the picture ----------
const RED = [209, 36, 47], GAP = 20;
const VISIBLE = { phone: 844, tablet: 1180, desktop: 900 };

// How much further down the other picture has what is at a row, by the nearest row that both have once: only above it
// (way -1), only below it (way 1) or on either side (way 0).
function matcher(marks, others) {
  const once = (list) => {
    const at = new Map();
    list.forEach((mark, y) => mark && at.set(mark, at.has(mark) ? -1 : y));
    return at;
  };
  const here = once(marks), there = once(others);
  return (row, way) => {
    for (let d = 0; d < marks.length; d++) {
      for (const y of way ? [row + d * way] : [row + d, row - d]) {
        const mark = marks[y],
          other = mark && here.get(mark) === y ? there.get(mark) : undefined;
        if (other >= 0) return other - y;
      }
    }
    return 0;
  };
}

// Where in those runs something can be seen to differ, as boxes. A row can differ because its text sits a fraction of a
// pixel further on, so a pixel counts only when the other picture has nothing like it there or right next to it. What is
// below a change has moved, so "there" goes by the rows above the run and by the rows below it.
function boxes(image, other, marks, others, runs) {
  const near = matcher(marks, others), { width } = image, found = [];
  for (const run of runs) {
    const shifts = new Set([near(run.from - 1, -1), near(run.to + 1, 1)]);
    const like = (x, y) => {
      const at = (y * width + x) * 3;
      for (const shift of shifts) {
        const top = Math.max(0, y + shift - 1),
          bottom = Math.min(other.height - 1, y + shift + 1);
        if (top > bottom) continue;
        // Between the lightest and the darkest around it: that is where a shifted edge of a letter ends up.
        const low = [255, 255, 255], high = [0, 0, 0];
        for (let row = top; row <= bottom; row++) {
          for (
            let to = Math.max(0, x - 1);
            to <= Math.min(width - 1, x + 1);
            to++
          ) {
            for (let c = 0; c < 3; c++) {
              const there = other.pixels[(row * width + to) * 3 + c];
              if (there < low[c]) low[c] = there;
              if (there > high[c]) high[c] = there;
            }
          }
        }
        if (
          [0, 1, 2].every((c) =>
            image.pixels[at + c] >= low[c] - 40 &&
            image.pixels[at + c] <= high[c] + 40
          )
        ) {
          return true;
        }
      }
      return false;
    };
    let box = null;
    for (let y = run.from; y <= run.to; y++) {
      for (let x = 0; x < width; x++) {
        if (like(x, y)) continue;
        if (!box || y - box.to > 40) {
          found.push(box = { from: y, to: y, left: x, right: x });
        }
        box.to = y;
        box.left = Math.min(box.left, x);
        box.right = Math.max(box.right, x);
      }
    }
  }
  return found;
}

// How far down to start, so that as much of the change as possible is in the picture.
function startAt(runs, height, tall) {
  const seen = (top) =>
    runs.reduce(
      (n, r) =>
        n + Math.max(0, Math.min(r.to, top + tall) - Math.max(r.from, top)),
      0,
    );
  let best = 0;
  for (const run of runs) {
    const top = Math.max(0, Math.min(run.from - 120, height - tall));
    if (seen(top) > seen(best) * 1.2) best = top;
  }
  return best;
}
// Where that is in the other picture: go by the nearest row that both have once.
function sameSpot(marks, others, top) {
  return Math.max(0, top + matcher(marks, others)(top, 0));
}

function cut(image, top, tall, runs) {
  const { width } = image, pixels = Buffer.alloc(width * tall * 3, 0xf0);
  image.pixels.copy(
    pixels,
    0,
    top * width * 3,
    Math.min(image.height, top + tall) * width * 3,
  );
  const line = Math.max(3, Math.round(width / 130));
  for (const run of runs) {
    const from = run.from - top - 10, to = run.to - top + 10;
    const left = Math.max(line, run.left - 10),
      right = Math.min(width - 1 - line, run.right + 10);
    for (let y = Math.max(0, from); y <= Math.min(tall - 1, to); y++) {
      const edge = y < from + line || y > to - line;
      for (let x = left; x <= right; x++) {
        if (edge || x < left + line || x > right - line) {
          pixels.set(RED, (y * width + x) * 3);
        }
      }
    }
  }
  for (let y = 0; y < tall; y++) { // a thin frame, so it is plain where the picture stops
    for (let x = 0; x < width; x++) {
      if (y < 2 || y >= tall - 2 || x < 2 || x >= width - 2) {
        pixels.fill(0xb8, (y * width + x) * 3, (y * width + x + 1) * 3);
      }
    }
  }
  return { width, height: tall, pixels };
}

function sideBySide(images) {
  const height = images[0].height,
    width = images.reduce((n, i) => n + i.width + GAP, -GAP);
  const pixels = Buffer.alloc(width * height * 3, 0xff);
  let left = 0;
  for (const image of images) {
    for (let y = 0; y < height; y++) {
      image.pixels.copy(
        pixels,
        (y * width + left) * 3,
        y * image.width * 3,
        (y + 1) * image.width * 3,
      );
    }
    left += image.width + GAP;
  }
  return { width, height, pixels };
}

function halve({ width, height, pixels }) {
  const w = width >> 1, h = height >> 1, out = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        const at = (y * 2 * width + x * 2) * 3 + c;
        out[(y * w + x) * 3 + c] =
          (pixels[at] + pixels[at + 3] + pixels[at + width * 3] +
            pixels[at + width * 3 + 3]) >> 2;
      }
    }
  }
  return { width: w, height: h, pixels: out };
}

function draw({ before, after, size }, file) {
  const images = [before, after].filter(Boolean).map(readPng);
  const tall = Math.min(
    VISIBLE[size] * (images.length === 1 ? 1.5 : 1),
    Math.max(...images.map((i) => i.height)),
  );
  let picture;
  if (images.length === 1) picture = cut(images[0], 0, tall, []);
  else {
    const [old, now] = images.map(rowMarks);
    const added = boxes(images[1], images[0], now, old, newRows(now, old));
    const removed = added.length
      ? []
      : boxes(images[0], images[1], old, now, newRows(old, now));
    const [top, oldTop] = added.length
      ? ((y) => [y, sameSpot(now, old, y)])(
        startAt(added, images[1].height, tall),
      )
      : ((y) => [sameSpot(old, now, y), y])(
        startAt(removed, images[0].height, tall),
      );
    // A page that ends sooner is shown from its end up, not with a gap.
    const fit = (y, image) => Math.max(0, Math.min(y, image.height - tall));
    picture = sideBySide([
      cut(images[0], fit(oldTop, images[0]), tall, removed),
      cut(images[1], fit(top, images[1]), tall, added),
    ]);
  }
  writePng(file, picture.width > 1000 ? halve(picture) : picture);
}

// ---------- the comment ----------
// A test can get a new name in the same pull request that changes its screen. Then the old name is gone and the new one
// is new, but there is a before: the gone screen that has the most in common with it, if that is at least half.
function pairRenamed(screens) {
  const marks = (file) => new Set(rowMarks(readPng(file)).filter(Boolean));
  const gone = screens.filter((s) => s.kind === "gone"),
    fresh = screens.filter((s) => s.kind === "new");
  const pairs = [];
  for (const from of gone) {
    for (const to of fresh) {
      const i = to.views.indexOf(from.views[0]);
      if (i < 0) continue;
      const a = marks(from.files[0].before), b = marks(to.files[i].after);
      const alike = count(a, (r) => b.has(r)) /
        Math.max(1, Math.min(a.size, b.size));
      if (alike >= 0.5) pairs.push({ from, to, alike });
    }
  }
  for (const { from, to } of pairs.sort((a, b) => b.alike - a.alike)) {
    if (from.kind !== "gone" || to.kind !== "new") continue;
    from.kind = "renamed";
    to.kind = "changed";
    to.files.forEach((file, i) =>
      file.before = from.files[from.views.indexOf(to.views[i])]?.before ?? null
    );
  }
}

const VIEWS = 6; // three sizes, light and dark
const SHOWN = 5;

// changes: { name: "screen.size.colors.png", kind, folder, page }, with the pictures in root/folder/before and after.
// Writes the pictures to root/comment and returns the Markdown, where PICTURES stands for their address.
function comment(changes, root) {
  if (!changes.length) return "### No screens changed";
  const screens = new Map();
  for (const { name, kind, folder, page } of changes) {
    const [id, size, colors] = name.split(".");
    if (!screens.has(id)) {
      screens.set(id, { id, kind, page, views: [], files: [] });
    }
    const screen = screens.get(id);
    const side = (s) => path.join(root, folder, s, name);
    screen.views.push(`${size} ${colors}`);
    screen.files.push({
      size,
      before: kind === "new" ? null : side("before"),
      after: kind === "gone" ? null : side("after"),
    });
    if (kind === "changed") screen.kind = "changed";
  }
  pairRenamed([...screens.values()]);
  const gone = [...screens.values()].filter((s) => s.kind === "gone");
  const seen = [...screens.values()].filter((s) =>
    !["gone", "renamed"].includes(s.kind)
  );
  for (const screen of seen) {
    const phone = screen.views.indexOf("phone light");
    screen.view = screen.files[Math.max(0, phone)];
    const [old, now] = [screen.view.before, screen.view.after].map((f) =>
      f ? rowMarks(readPng(f)).filter(Boolean) : []
    );
    const had = new Set(old), has = new Set(now);
    screen.rows = new Set([
      ...now.filter((r) => !had.has(r)),
      ...old.filter((r) => !has.has(r)).map((r) => "-" + r),
    ]);
  }
  fs.mkdirSync(path.join(root, "comment"), { recursive: true });
  for (const screen of seen) {
    draw(screen.view, path.join(root, "comment", screen.id + ".png"));
  }

  const groups = group(seen),
    plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const lines = [
    groups.length
      ? `### ${plural(groups.length, "change")} to look at`
      : `### ${plural(gone.length, "screen")} no longer pictured`,
  ];
  for (const { example, others } of groups.slice(0, SHOWN)) {
    const more = others.length
      ? ` ${
        example.kind === "new" ? "The same picture" : "The same change"
      } shows on ${plural(others.length, "more screen")}.`
      : "";
    const what = example.kind === "new"
      ? "Pictured for the first time, so there is no before."
      : "Before on the left, after on the right.";
    lines.push(
      `**${example.page || "A screen"}.** ${what}${more}`,
      `![${what}](PICTURES/${example.id}.png)`,
    );
  }
  if (groups.length > SHOWN) {
    lines.push(`**And ${groups.length - SHOWN} more**, in the list below.`);
  }
  const row = (s) =>
    `- [${s.page || "A screen"}](PICTURES/${s.id}.png), from the test "${
      s.id.replaceAll("-", " ")
    }"` +
    (s.views.length < VIEWS ? ` (only ${s.views.join(", ")})` : "");
  const list = groups.map(({ example, others }, i) =>
    `**Change ${i + 1}**\n\n${[example, ...others].map(row).join("\n")}`
  );
  if (gone.length) {
    list.push(
      `**No longer pictured**\n\n${
        gone.map((s) => `- "${s.id.replaceAll("-", " ")}"`).join("\n")
      }`,
    );
  }
  const summary = [
    seen.length &&
    (seen.length === 1 ? "Details" : `All ${seen.length} screens`),
    gone.length && `${gone.length} no longer pictured`,
  ]
    .filter(Boolean).join(", ");
  lines.push(
    `<details><summary>${summary}</summary>\n\n${
      list.join("\n\n")
    }\n\nREPORT\n</details>`,
  );
  return lines.join("\n\n");
}

module.exports = { comment, group, readPng, writePng };
