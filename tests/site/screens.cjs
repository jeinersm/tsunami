// Screenshot comparison (gold star plan F36). The browser suite photographs the last screen of every scenario on a
// phone, a tablet and a desktop, in light and dark (SCREENS=/folder node tests/site/smoke.cjs). CI does that for main
// and for the pull request on the same machine, then compares the two sets here, byte for byte. No pictures are kept
// in the repo: main is the approved look.
//
//   node tests/site/screens.cjs compare <main's folder> <new folder> <report folder>
//     fails if any picture differs, unless that exact set of changes is approved, and writes index.html with the
//     before, the after and the difference
//   node tests/site/screens.cjs approve <code>
//     approves the changes a failed comparison printed the code for; commit the file it writes. Any further change to
//     the screens gives a new code, so it needs approving again.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const APPROVED = path.join(__dirname, "approved-screens.txt");
// A Tuesday morning in San Francisco, away from month ends and daylight saving changes.
const FIXED_NOW = Date.parse("2027-01-12T10:00:00-08:00");
const SIZES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 820, height: 1180 },
  desktop: { width: 1440, height: 900 },
};

// The fixtures count days from today, so without this every picture would change every day.
function freezeClock() {
  const Real = Date;
  globalThis.Date = class extends Real {
    constructor(...args) {
      super(...(args.length ? args : [FIXED_NOW]));
    }
    static now() {
      return FIXED_NOW;
    }
  };
}

// Named after the scenario's first check, so adding a scenario doesn't rename the pictures after it.
const used = new Map();
function screenName(label) {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80).replace(
    /^-|-$/g,
    "",
  ) || "screen";
  const n = (used.get(slug) || 0) + 1;
  used.set(slug, n);
  return n === 1 ? slug : `${slug}-${n}`;
}

// scrolled: how far down the page to be, for a picture of what is on screen there instead of the whole page.
async function photograph(page, folder, name, { scrolled = null } = {}) {
  fs.mkdirSync(folder, { recursive: true });
  await page.mouse.move(0, 0);
  // A scenario can end while the page is still loading again. Wait for that, or it lands between two pictures.
  await page.waitForFunction(
    () => {
      const loading = window.__SLOW_READS || document.querySelector("#app.busy");
      window.__quietFrames = loading ? 0 : (window.__quietFrames || 0) + 1;
      return window.__quietFrames > 5;
    },
    null,
    { timeout: 5000 },
  ).catch(() => {});
  const before = page.viewportSize();
  let first = true;
  for (const [size, viewport] of Object.entries(SIZES)) {
    await page.setViewportSize(viewport);
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      // The header sticks to wherever the page is scrolled to.
      await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), scrolled || 0);
      const picture = () =>
        page.screenshot({
          fullPage: scrolled === null,
          animations: "disabled",
          // Toasts leave after 4 seconds, so whether one is still up is a matter of timing. The debug log names lines
          // of code, which move with any edit.
          style: "#toast,#debug-panel{visibility:hidden!important}",
        });
      // A table that scrolls sideways, opened a moment ago, was once photographed before the browser had drawn it. So
      // the first picture, and any with such a table, is taken until two in a row are the same.
      let shot = await picture();
      const again = first ||
        await page.evaluate(() => [...document.querySelectorAll(".scrollx")].some((x) => x.scrollLeft));
      for (let i = 0; again && i < 5; i++) {
        const next = await picture();
        if (next.equals(shot)) break;
        shot = next;
      }
      first = false;
      fs.writeFileSync(
        path.join(folder, `${name}.${size}.${colorScheme}.png`),
        shot,
      );
    }
  }
  await page.setViewportSize(before); // the scenario may go on, at its own size
}

const pictures = (folder) =>
  fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith(".png")).sort() : [];
const hash = (data) => crypto.createHash("sha256").update(data).digest("hex");

function compare(before, after, report) {
  const old = new Set(pictures(before)), now = new Set(pictures(after));
  if (!old.size || !now.size) {
    throw new Error(
      `No pictures to compare: ${old.size} before, ${now.size} after.`,
    );
  }
  const changes = [];
  for (const name of [...new Set([...old, ...now])].sort()) {
    const a = old.has(name) ? fs.readFileSync(path.join(before, name)) : null;
    const b = now.has(name) ? fs.readFileSync(path.join(after, name)) : null;
    if (a && b && a.equals(b)) continue;
    changes.push({
      name,
      kind: !a ? "new" : !b ? "gone" : "changed",
      hash: b ? hash(b) : "gone",
    });
  }
  if (!changes.length) {
    console.log(`All ${now.size} pictures match.`);
    return true;
  }
  const code = hash(changes.map((c) => c.name + " " + c.hash).join("\n")).slice(
    0,
    16,
  );
  writeReport(changes, before, after, report, code);
  for (const c of changes) {
    console.log(`${c.kind.toUpperCase().padEnd(8)} ${c.name} ${c.hash.slice(0, 8)}`);
  }
  const approved = fs.existsSync(APPROVED) &&
    fs.readFileSync(APPROVED, "utf8").trim() === code;
  console.log(
    `\n${changes.length} of ${new Set([...old, ...now]).size} pictures differ from main.`,
  );
  console.log(
    approved
      ? `Approved: ${code}`
      : `Look at them in the report. If every change is meant, approve them and commit:\n\n` +
        `  node tests/site/screens.cjs approve ${code}\n`,
  );
  return approved;
}

function writeReport(changes, before, after, report, code) {
  for (const side of ["before", "after"]) {
    fs.mkdirSync(path.join(report, side), { recursive: true });
  }
  const sections = changes.map(({ name, kind }) => {
    if (kind !== "new") {
      fs.copyFileSync(
        path.join(before, name),
        path.join(report, "before", name),
      );
    }
    if (kind !== "gone") {
      fs.copyFileSync(path.join(after, name), path.join(report, "after", name));
    }
    const img = (side) => `<img loading="lazy" src="${side}/${name}" alt="${side}">`;
    const figure = (title, body) => `<figure><figcaption>${title}</figcaption>${body}</figure>`;
    return `<section><h2>${name.replace(/\.png$/, "")} (${kind})</h2><div class="row">` +
      (kind === "new" ? "" : figure("Before", img("before"))) +
      (kind === "gone" ? "" : figure("After", img("after"))) +
      (kind === "changed"
        ? figure(
          "Difference (black is unchanged)",
          `<div class="diff">${img("before")}${img("after")}</div>`,
        )
        : "") +
      "</div></section>";
  });
  fs.writeFileSync(
    path.join(report, "index.html"),
    `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Screen changes</title><style>
body{font:16px/1.4 system-ui;margin:24px}h2{font-size:16px}.row{display:flex;gap:16px;align-items:flex-start}
figure{margin:0;flex:1;min-width:0}img{max-width:100%;display:block;outline:1px solid #ccc}
.diff{position:relative;isolation:isolate}.diff img+img{position:absolute;top:0;left:0;mix-blend-mode:difference}
</style><h1>${changes.length} changed pictures</h1><p>Approval code: <code>${code}</code></p>${
      sections.join("\n")
    }</html>
`,
  );
}

module.exports = { FIXED_NOW, freezeClock, photograph, screenName };

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "compare" && args.length === 3) {
    process.exit(compare(...args) ? 0 : 1);
  }
  if (command === "approve" && /^[0-9a-f]{16}$/.test(args[0] || "")) {
    fs.writeFileSync(APPROVED, args[0] + "\n");
    console.log(`Approved ${args[0]}. Commit tests/site/approved-screens.txt.`);
  } else {
    console.error(
      "Usage: screens.cjs compare <before> <after> <report> | screens.cjs approve <code>",
    );
    process.exit(2);
  }
}
