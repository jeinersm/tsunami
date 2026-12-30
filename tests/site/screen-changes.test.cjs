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
  rows.forEach((n, y) => pixels.set([n & 255, n >> 8, 7], (y * WIDTH + 5) * 3));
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
  const panel = from(5000, 100);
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
  assert(red(WIDTH + 20 + 30, 91), "the top of the outline, just above the new panel");
  assert(!from(0, 400).some((y) => red(30, y)), "no outline on the before");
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
