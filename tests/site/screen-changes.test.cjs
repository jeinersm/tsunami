// The comment that shows a pull request's changed screens (screens.cjs and screen-changes.cjs).
// Run: node --test tests/site/screen-changes.test.cjs
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { readPng, writePng } = require("./screen-changes.cjs");
const screens = path.join(__dirname, "screens.cjs");

const WIDTH = 60;
// A page of rows, each with its own look. The same number always looks the same.
function page(rows) {
  const pixels = Buffer.alloc(WIDTH * rows.length * 3, 255);
  rows.forEach((n, y) => pixels.set([(n * 97) & 255, n >> 8, 7], (y * WIDTH + 5 + (n >> 10) * 5) * 3));
  return { width: WIDTH, height: rows.length, pixels };
}
const from = (start, length) => Array.from({ length }, (_, i) => start + i);

function run(before, after) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "screens-"));
  for (const [side, pages] of Object.entries({ before, after })) {
    fs.mkdirSync(`${dir}/${side}`);
    for (const [name, rows] of Object.entries(pages)) {
      writePng(`${dir}/${side}/${name}.phone.light.png`, page(rows));
      fs.writeFileSync(`${dir}/${side}/${name}.page.txt`, `Page ${name}`);
    }
  }
  let out = "";
  for (const args of [["compare", `${dir}/before`, `${dir}/after`, `${dir}/report/1`], ["combine", `${dir}/report`]]) {
    out = execFileSync("node", [screens, ...args], { encoding: "utf8" });
  }
  return { out, dir };
}

test("one change on several screens is shown once, with the change outlined", () => {
  const panel = from(5001, 100);
  const { out, dir } = run(
    { a: from(1, 300), b: from(1000, 400), other: from(2000, 300), same: from(3000, 50) },
    {
      a: [...from(1, 100), ...panel, ...from(101, 200)],
      b: [...from(1000, 50), ...panel, ...from(1050, 350)],
      other: [...from(2000, 299), 9999],
      same: from(3000, 50),
    },
  );
  assert.match(out, /^### 2 changes to look at/);
  assert.match(
    out,
    /\*\*Page a\.\*\* Before on the left, after on the right\. The same change shows on 1 more screen\./,
  );
  assert.match(out, /\*\*Page other\.\*\* Before on the left, after on the right\.\n/);
  assert(!out.includes("Page same"));
  const picture = readPng(`${dir}/report/comment/a.png`);
  assert.deepEqual([picture.width, picture.height], [WIDTH * 2 + 20, 400]);
  const red = (x, y) => [...picture.pixels.subarray((y * picture.width + x) * 3).subarray(0, 3)].join() === "209,36,47";
  assert(red(WIDTH + 20 + 25, 91), "the top of the outline, just above the new panel");
  assert(!from(0, 400).some((y) => red(25, y)), "no outline on the before");
  fs.rmSync(dir, { recursive: true });
});

test("a renamed test is not a change; a removed screen is said in words", () => {
  const { out, dir } = run(
    { old: from(1, 100), kept: from(500, 100), removed: from(900, 100) },
    { renamed: from(1, 100), kept: from(500, 100) },
  );
  assert.match(out, /^### 1 screen no longer pictured/);
  assert.match(out, /No longer pictured\*\*\n\n- "removed"/);
  assert(!out.includes("renamed"));
  fs.rmSync(dir, { recursive: true });
});

test("a screen pictured on another machine than on main is compared with its before, and left out when it's the same", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "screens-"));
  const put = (part, side, name, rows) => {
    fs.mkdirSync(`${dir}/${part}/${side}`, { recursive: true });
    writePng(`${dir}/${part}/${side}/${name}.phone.light.png`, page(rows));
    fs.writeFileSync(`${dir}/${part}/${side}/${name}.page.txt`, `Page ${name}`);
  };
  const changed = [...from(1000, 150), ...from(7000, 20), ...from(1150, 150)];
  put("one", "before", "moved", from(1, 300));
  put("one", "before", "moved and changed", from(1000, 300));
  put("two", "after", "moved", from(1, 300));
  put("two", "after", "moved and changed", changed);
  for (const part of ["one", "two"]) {
    for (const side of ["before", "after"]) put(part, side, "kept " + part, from(part === "one" ? 500 : 2000, 50));
    execFileSync("node", [screens, "compare", `${dir}/${part}/before`, `${dir}/${part}/after`, `${dir}/all/${part}`]);
  }
  const out = execFileSync("node", [screens, "combine", `${dir}/all`], { encoding: "utf8" });
  assert.match(out, /^### 1 change to look at/);
  assert.match(out, /\*\*Page moved and changed\.\*\* Before on the left, after on the right\./);
  assert(!out.includes("No longer pictured") && !out.includes("Page moved."));
  assert.equal(readPng(`${dir}/all/comment/moved and changed.png`).width, WIDTH * 2 + 20);
  const report = fs.readFileSync(`${dir}/all/index.html`, "utf8");
  for (const [, src] of report.matchAll(/src="([^"]+)"/g)) assert(fs.existsSync(`${dir}/all/${src}`), src);
  fs.rmSync(dir, { recursive: true });
});

test("a renamed test whose screen also changed still has its before", () => {
  const { out, dir } = run(
    { "old name": from(1, 100), kept: from(500, 100) },
    { "new name": [...from(1, 40), ...from(700, 20), ...from(41, 60)], kept: from(500, 100) },
  );
  assert.match(out, /^### 1 change to look at/);
  assert.match(out, /\*\*Page new name\.\*\* Before on the left, after on the right\./);
  assert(!out.includes("No longer pictured"));
  assert.equal(readPng(`${dir}/report/comment/new name.png`).width, WIDTH * 2 + 20);
  fs.rmSync(dir, { recursive: true });
});

test("new screens are shown apart when even a thin line differs, and once when they look the same", () => {
  const plain = from(1, 300), striped = [...from(1, 40), 8000, 8001, ...from(43, 258)];
  const { out, dir } = run(
    { kept: from(900, 100) },
    { "a before june": plain, "b in june": striped, "c late june": striped, "d in july": plain, kept: from(900, 100) },
  );
  assert.match(out, /^### 2 changes to look at/);
  assert.match(out, /\*\*Page a before june\.\*\* .* The same picture shows on 1 more screen\./);
  assert.match(out, /\*\*Page b in june\.\*\* .* The same picture shows on 1 more screen\./);
  fs.rmSync(dir, { recursive: true });
});

test("the outline goes around what changed, not across the screen or around a shift too small to see", () => {
  const draw = (words) => {
    const image = { width: 200, height: 300, pixels: Buffer.alloc(200 * 300 * 3, 255) };
    // A thin mark at the left of every row, so the rows can be told apart.
    for (let y = 0; y < 300; y++) image.pixels.set([y & 255, y >> 8, 7], y * 200 * 3);
    for (const [left, top, wide, tall] of words) {
      for (let y = top; y < top + tall; y++) image.pixels.fill(0, (y * 200 + left) * 3, (y * 200 + left + wide) * 3);
    }
    return image;
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "screens-"));
  fs.mkdirSync(`${dir}/before`);
  fs.mkdirSync(`${dir}/after`);
  // The word at the top is one pixel further right. The one at the bottom is new.
  writePng(`${dir}/before/a.phone.light.png`, draw([[50, 40, 60, 10]]));
  writePng(`${dir}/after/a.phone.light.png`, draw([[51, 40, 60, 10], [120, 200, 30, 10]]));
  for (const args of [["compare", `${dir}/before`, `${dir}/after`, `${dir}/report/1`], ["combine", `${dir}/report`]]) {
    execFileSync("node", [screens, ...args]);
  }
  const picture = readPng(`${dir}/report/comment/a.png`), red = [];
  for (let y = 0; y < picture.height; y++) {
    for (let x = 0; x < picture.width; x++) {
      const at = (y * picture.width + x) * 3;
      if ([...picture.pixels.subarray(at, at + 3)].join() === "209,36,47") red.push([x - 220, y]);
    }
  }
  const [xs, ys] = [0, 1].map((i) => red.map((at) => at[i]));
  const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  assert.deepEqual(box, [110, 159, 190, 219]);
  fs.rmSync(dir, { recursive: true });
});
