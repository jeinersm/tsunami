// Screenshot comparison. The browser suite photographs the last screen of every scenario on a
// phone, a tablet and a desktop, in light and dark (SCREENS=/folder node tests/site/smoke.cjs). CI does that for main
// and for the pull request on the same machine, then compares the two sets here, byte for byte, and shows what changed
// on the pull request. A changed picture doesn't fail the check: whoever merges looks at the pictures. None are kept on
// main: how it looks is the approved look.
//
//   node tests/site/screens.cjs compare <main's folder> <new folder> <report folder>
//     lists every picture that differs and writes index.html with the before, the after and the difference
//   node tests/site/screens.cjs combine <folder>
//     makes one index.html of the reports in <folder>'s own folders, and prints the comment for the pull request, with
//     its pictures in <folder>/comment (screen-changes.cjs)
const fs = require("fs");
const path = require("path");
const { createHash } = require("crypto");
const { comment } = require("./screen-changes.cjs");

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

// What a page picks at random, such as the order of a quiz, comes out the same every time. Runs in the page.
function sameLuck() {
  let n = 0;
  Math.random = () => (n = (n * 16807 + 12345) % 2147483647) / 2147483647;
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

// What a person would call the page, for the comment on the pull request. Runs in the page.
function pageName() {
  const text = (selector) => {
    const el = [...document.querySelectorAll(selector)].find((x) => x.offsetParent);
    return el ? el.textContent.trim().replace(/\s+/g, " ").slice(0, 60) : "";
  };
  const nav = text(".primary-nav [aria-current=page]");
  const tab = nav === "Club" ? text("#app [aria-current=page]:not(.primary-nav *)") : "";
  const name = document.querySelector("#auth")
    ? "Sign-in page"
    : text(".page-title") || (location.hash.startsWith("#account") ? "Account" : tab ? "Club tools, " + tab : nav);
  const dialog = text("[role=dialog] h3, dialog h3");
  return [name || "A page", dialog && `with "${dialog}" open`].filter(Boolean).join(", ");
}

// In a picture of the whole page, what sticks to an edge of the screen would land in the middle, over the text, and
// wherever a page that is still scrolling happens to be. So the header stays at the top and the menu bar at the bottom.
const WHOLE_PAGE = `html{position:relative!important;min-height:100vh}
  header.top,.ci-foot{position:static!important}
  @media (max-width:560px){.primary-nav{position:absolute!important}}`;

// While a page loads, its picture of a pool moves by itself, even with Reduce Motion turned on from here, and the line
// under it changes every few seconds.
const LOADING = `.loads img{visibility:hidden}
  .loads>p{font-size:0!important}
  .loads>p::after{content:"A line about the pool";font-size:16px}`;

// The scenarios run without the app's web fonts, but the pictures have them: with a wider font a word can break in two
// that never does in the app. The page only accepts fonts from Google's address, so that is where these seem to be.
const FONTS = { "Inter": "inter", "Jost": "jost", "Playfair Display": "playfairdisplay" };
async function useFonts(page) {
  await page.route(
    "https://fonts.gstatic.com/pictures/*",
    (r) =>
      r.fulfill({
        contentType: "font/woff2",
        headers: { "access-control-allow-origin": "*" },
        path: path.join(__dirname, "fonts", new URL(r.request().url()).pathname.split("/").pop()),
      }),
  );
  await page.addStyleTag({
    content: Object.entries(FONTS).map(([family, file]) =>
      `@font-face{font-family:"${family}";font-weight:100 900;src:url(https://fonts.gstatic.com/pictures/${file}.woff2)}`
    ).join(""),
  });
  const loaded = await page.evaluate(
    async (families) =>
      (await Promise.all(families.map((f) => document.fonts.load(`600 16px "${f}"`)))).every((f) => f.length),
    Object.keys(FONTS),
  );
  if (!loaded) throw new Error("The fonts for the pictures didn't load.");
}

// What is behind an open dialog has its own pictures. Here it would show the same change again, dimmed.
const DIALOG_ONLY = "body>:not(#modal){visibility:hidden!important}";

// An exercise is drawn (exercise-art.js) when it comes near the screen and wiped when it's gone. A picture of the whole page
// needs all of them, and after the window changes size it was a matter of timing whether they were drawn again or stretched.
// So this remembers what the page watches, and drawAll has each one drawn at the size it has now. Both run in the page.
function rememberDrawings() {
  const Real = globalThis.IntersectionObserver, watched = new Map();
  let all = false;
  globalThis.IntersectionObserver = class extends Real {
    constructor(seen, options) {
      super(
        (list, me) =>
          seen(
            all ? list.map(({ target }) => ({ target, isIntersecting: true })) : list,
            me,
          ),
        options,
      );
      this.seen = seen;
    }
    observe(target) {
      watched.set(target, this.seen);
      super.observe(target);
    }
    unobserve(target) {
      watched.delete(target);
      super.unobserve(target);
    }
  };
  window.__drawAll = (on) => {
    all = on;
    for (const [target, seen] of on ? watched : []) {
      if (!target.isConnected) watched.delete(target);
      else if (target.getClientRects().length) {
        for (const isIntersecting of [false, true]) {
          seen([{ target, isIntersecting }]);
        }
      }
    }
  };
}
const drawAll = (page, on) => page.evaluate((yes) => window.__drawAll?.(yes), on);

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
  await useFonts(page);
  fs.writeFileSync(path.join(folder, `${name}.page.txt`), await page.evaluate(pageName));
  // An open dialog covers the screen, not the page, so then the picture is of the screen.
  const dialog = await page.locator("#modal .back").count() > 0, whole = scrolled === null && !dialog;
  const before = page.viewportSize();
  for (const [size, viewport] of Object.entries(SIZES)) {
    await page.setViewportSize(viewport);
    await drawAll(page, true);
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      // The header sticks to wherever the page is scrolled to. A long dialog scrolls by itself, and is shown from its top.
      await page.evaluate((top) => {
        scrollTo({ top, behavior: "instant" });
        for (const el of document.querySelectorAll("#modal *")) {
          if (el.scrollTop) el.scrollTo({ top: 0, behavior: "instant" });
        }
      }, scrolled || 0);
      const picture = () =>
        page.screenshot({
          fullPage: whole,
          animations: "disabled",
          // Toasts leave after 4 seconds, so whether one is still up is a matter of timing. The debug log names lines
          // of code, which move with any edit.
          style: "#toast,#debug-panel{visibility:hidden!important}" + LOADING +
            (whole ? WHOLE_PAGE : dialog ? DIALOG_ONLY : ""),
        });
      // Chromium sometimes takes the picture before it has drawn all of the page: a practice card came out blank, and
      // so did a table that scrolls sideways. A screen can also still be scrolling. So take it until two in a row match.
      let shot = await picture();
      for (let i = 0; i < 5; i++) {
        const next = await picture();
        if (next.equals(shot)) break;
        shot = next;
      }
      fs.writeFileSync(
        path.join(folder, `${name}.${size}.${colorScheme}.png`),
        shot,
      );
    }
  }
  await drawAll(page, false);
  await page.setViewportSize(before); // the scenario may go on, at its own size
}

const pictures = (folder) =>
  fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith(".png")).sort() : [];

function compare(before, after, report) {
  const old = new Set(pictures(before)), now = new Set(pictures(after));
  if (!old.size || !now.size) {
    throw new Error(
      `No pictures to compare: ${old.size} before, ${now.size} after.`,
    );
  }
  // A test with a new name, or one that ends on a screen another test already showed, is no change to look at.
  const shown = (folder, names) =>
    new Set(
      [...names].map((f) => view(f) + createHash("sha256").update(fs.readFileSync(path.join(folder, f))).digest("hex")),
    );
  const view = (f) => f.split(".").slice(1).join(".") + " ";
  const was = shown(before, old), is = shown(after, now);
  const repeats = (folder, names, others, screen) =>
    [...names].filter((f) => f.startsWith(screen + ".")).every((f) =>
      [...shown(folder, [f])].every((x) => others.has(x))
    );
  const changes = [];
  for (const name of [...new Set([...old, ...now])].sort()) {
    const a = old.has(name) ? fs.readFileSync(path.join(before, name)) : null;
    const b = now.has(name) ? fs.readFileSync(path.join(after, name)) : null;
    if (a && b && a.equals(b)) continue;
    const screen = name.split(".")[0];
    if (!a && repeats(after, now, was, screen)) continue;
    if (!b && repeats(before, old, is, screen)) continue;
    for (const [side, picture] of [["before", a], ["after", b]]) {
      fs.mkdirSync(path.join(report, side), { recursive: true });
      if (picture) fs.writeFileSync(path.join(report, side, name), picture);
    }
    changes.push({
      name,
      kind: !a ? "new" : !b ? "gone" : "changed",
      page: [after, before].map((f) => path.join(f, screen + ".page.txt")).filter(fs.existsSync)
        .map((f) => fs.readFileSync(f, "utf8"))[0],
      folder: ".",
    });
  }
  fs.mkdirSync(report, { recursive: true });
  const total = new Set([...old, ...now]).size;
  fs.writeFileSync(
    path.join(report, "changes.json"),
    JSON.stringify({ total, changes }),
  );
  writeReport(changes, report);
  for (const c of changes) {
    console.log(`${c.kind.toUpperCase().padEnd(8)} ${c.name}`);
  }
  console.log(
    changes.length ? `\n${changes.length} of ${total} pictures differ from main.` : `All ${total} match.`,
  );
}

// A scenario that moves to another file or machine is "gone" on the one that pictured main and "new" on the one that
// pictured the pull request. This puts the two together again, and leaves out the pictures that are the same.
function joinMoved(changes, folder) {
  const side = (c, which) => path.join(folder, c.folder, which, c.name);
  const gone = new Map(changes.filter((c) => c.kind === "gone").map((c) => [c.name, c])), moved = new Set();
  const joined = changes.map((c) => {
    const from = c.kind === "new" && gone.get(c.name);
    if (!from) return c;
    moved.add(from);
    if (fs.readFileSync(side(from, "before")).equals(fs.readFileSync(side(c, "after")))) return null;
    fs.mkdirSync(path.dirname(side(c, "before")), { recursive: true });
    fs.copyFileSync(side(from, "before"), side(c, "before"));
    return { ...c, kind: "changed" };
  });
  return joined.filter((c) => c && !moved.has(c));
}

// The reports of the machines that shared the work, as one.
function combine(folder) {
  const parts = fs.readdirSync(folder).filter((d) => fs.existsSync(path.join(folder, d, "changes.json"))).sort()
    .map((d) => ({
      folder: d,
      ...JSON.parse(
        fs.readFileSync(path.join(folder, d, "changes.json"), "utf8"),
      ),
    }));
  if (!parts.length) throw new Error("No reports in " + folder);
  const changes = joinMoved(parts.flatMap((part) => part.changes.map((c) => ({ ...c, folder: part.folder }))), folder);
  writeReport(changes, folder);
  console.log(comment(changes, folder));
}

function writeReport(changes, report) {
  const sections = changes.map(({ name, kind, folder }) => {
    const img = (side) => `<img loading="lazy" src="${folder}/${side}/${name}" alt="${side}">`;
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
</style><h1>${changes.length} changed pictures</h1>${sections.join("\n")}</html>
`,
  );
}

module.exports = { FIXED_NOW, freezeClock, photograph, rememberDrawings, sameLuck, screenName };

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "compare" && args.length === 3) compare(...args);
  else if (command === "combine" && args.length === 1) combine(...args);
  else {
    console.error(
      "Usage: screens.cjs compare <before> <after> <report> | screens.cjs combine <folder>",
    );
    process.exit(2);
  }
}
