// @ts-check
// Pictures of the player's own practices, drawn on this phone, to share or save: the season recap, and a poster for every
// 100 practices. Loaded when one is opened (practices-view.js). They show only what my_season() returned, and the poster
// has the player's own name.
import { modal, toast } from "./app-state.js?v=__BUILD__";
import { add, F, h, plural } from "./view-helpers.js?v=__BUILD__";

const WIDE = 1080, TALL = 1350, EDGE = 96;
// The club's teals, the same in light and dark: the picture leaves the app.
const DEEP = "#1d3a2e", TEAL = "#436e5b", LIGHT = "#a3cdbd", WHITE = "#ffffff";
const TITLE = 'Inter, system-ui, "Segoe UI", sans-serif';
const NUMBER = 'Georgia, "Times New Roman", serif';

const facts = (r) =>
  [
    [String(r.practices), r.practices === 1 ? "practice" : "practices"],
    r.pool ? [r.pool, "favorite pool, " + plural(r.pool_practices, "time")] : null,
    r.streak > 1 ? [plural(r.streak, "week") + " in a row", "longest streak"] : null,
  ].filter(Boolean);

function waves(c, y, height, color) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(0, y);
  for (let x = 0; x < WIDE; x += 180) {
    c.quadraticCurveTo(x + 45, y - height, x + 90, y);
    c.quadraticCurveTo(x + 135, y + height, x + 180, y);
  }
  c.lineTo(WIDE, TALL);
  c.lineTo(0, TALL);
  c.fill();
}
// Sets the font, smaller if the text would run past the room there is.
function fit(c, text, size, font, room) {
  let px = size;
  do c.font = "600 " + px + "px " + font; while (c.measureText(text).width > room && (px -= 2) > 24);
}
// One line of text.
function line(c, text, y, size, font, color) {
  fit(c, text, size, font, WIDE - 2 * EDGE);
  c.fillStyle = color;
  c.fillText(text, EDGE, y, WIDE - 2 * EDGE);
}
function draw(canvas, r, logo) {
  const c = canvas.getContext("2d");
  c.fillStyle = TEAL;
  c.fillRect(0, 0, WIDE, TALL);
  waves(c, 1230, 34, DEEP);
  if (logo) c.drawImage(logo, WIDE - EDGE - 158, 76, 158, 121);
  line(c, "SF TSUNAMI", 130, 40, TITLE, LIGHT);
  line(c, "MY " + r.season + " SEASON", 290, 104, TITLE, WHITE);
  const [count, ...rest] = facts(r);
  line(c, count[0], 620, 320, '"Playfair Display", ' + NUMBER, WHITE);
  line(c, count[1], 700, 56, TITLE, LIGHT);
  rest.forEach(([value, label], i) => {
    line(c, value, 860 + i * 180, 68, TITLE, WHITE);
    line(c, label, 920 + i * 180, 40, TITLE, LIGHT);
  });
  line(c, "tsunamipolo.org", 1310, 36, TITLE, LIGHT);
}

const loadImage = (src) =>
  new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = src;
  });

async function loadFonts() {
  // Canvas text doesn't wait for a web font. Ensure the font stylesheet is active before loading faces; without one
  // (offline, say) the picture uses the phone's own.
  const fontLink = /** @type {HTMLLinkElement | null} */ (document.getElementById("fonts"));
  const fontsReady = (async () => {
    if (fontLink && fontLink.media !== "all") {
      fontLink.media = "all";
      if (!fontLink.sheet) {
        await new Promise((done) => {
          fontLink.addEventListener("load", done, { once: true });
          fontLink.addEventListener("error", done, { once: true });
        });
      }
    }
    await Promise.all(['600 40px "Inter"', '600 40px "Playfair Display"'].map((f) => document.fonts.load(f)));
    await document.fonts.ready;
  })().catch(() => {});
  await Promise.race([fontsReady, new Promise((done) => setTimeout(done, 2500))]);
}
// Shows a finished picture with one button, to share it or, where that isn't possible, to save it.
async function pictureDialog(canvas, title, name, ...notes) {
  // Made before the tap: Safari opens its share sheet only straight from one.
  const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
  const file = blob ? new File([blob], name + ".png", { type: "image/png" }) : null;
  const canShare = !!(file && navigator.canShare?.({ files: [file] }));
  const save = () => {
    if (!file) {
      toast("Couldn't build the image on this device. Take a screenshot instead.", true);
      return;
    }
    const url = URL.createObjectURL(file);
    const a = h("a", { href: url, download: file.name });
    add(document.body, a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const share = async () => {
    if (!file) return;
    try {
      await navigator.share({ files: [file] });
    } catch (e) {
      if (e?.name !== "AbortError") toast("Couldn't open sharing. Try again, or take a screenshot.", true);
    }
  };
  const close = modal([
    h("h3", { text: title }),
    canvas,
    ...notes,
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: canShare ? "Share image" : "Save image",
        onclick: canShare ? share : save,
      }),
    ),
  ]);
}

export async function seasonRecap(r) {
  const canvas = h("canvas", {
    class: "recap",
    width: WIDE,
    height: TALL,
    role: "img",
    "aria-label": "My " + r.season + " season: " +
      facts(r).map(([value, label]) => value + " (" + label + ")").join(", "),
  });
  const logo = await loadImage("icons/logo-light.png");
  await loadFonts();
  draw(canvas, r, logo);
  const extras = [];
  if (r.rank) extras.push("Your club attendance rank: #" + r.rank + " (only visible to you).");
  if (r.match?.name && r.match?.shared_days >= 2) {
    extras.push("Most shared practice days: " + r.match.name + " (" + plural(r.match.shared_days, "day") + ").");
  }
  await pictureDialog(
    canvas,
    "Your " + r.season + " season",
    "tsunami-" + r.season,
    extras.length ? h("div", { class: "msg info" }, extras.map((t) => h("p", { text: t }))) : null,
    h("p", { class: "muted", text: "The saved image only includes your practice stats." }),
  );
}

// The poster for 100, 200, 300 practices (hundred_for in the database). For someone who was coming when the records
// start, it says since when it counts instead of naming a first practice.
const GOLD = "#f7dc93", FOAM = "#e6f0eb";
const monthOf = (day, options) => F(Date.parse(day + "T12:00:00Z"), { ...options, month: "long", year: "numeric" });
export async function hundredPoster(r, name) {
  const under = "practices" + (r.since ? " since " + monthOf(r.first_on) : "");
  const rows = [
    r.since ? null : ["First practice", monthOf(r.first_on, { day: "numeric" })],
    r.hours ? ["Hours in the water", (r.about ? "About " : "") + r.hours.toLocaleString("en-US")] : null,
    r.pool ? ["Favorite pool", r.pool] : null,
  ].filter(Boolean);
  const canvas = h("canvas", {
    class: "recap",
    width: WIDE,
    height: TALL,
    role: "img",
    "aria-label": r.practices + " " + under + ". " + rows.map(([label, value]) => label + ": " + value).join(". ") +
      ". " + name,
  });
  const narwhal = await loadImage("seasonal/narwhal-crown.svg");
  await loadFonts();
  const c = canvas.getContext("2d"), middle = WIDE / 2, wide = WIDE - 2 * EDGE;
  const centered = (text, y, size, font, color) => {
    c.textAlign = "center";
    fit(c, text, size, font, wide);
    c.fillStyle = color;
    c.fillText(text, middle, y, wide);
  };
  c.fillStyle = DEEP;
  c.fillRect(0, 0, WIDE, TALL);
  centered("SF TSUNAMI WATER POLO", 112, 40, TITLE, LIGHT);
  centered(String(r.practices), 430, 370, '"Playfair Display", ' + NUMBER, GOLD);
  centered(under, 520, 64, TITLE, WHITE);
  c.fillStyle = FOAM;
  c.fillRect(0, 580, WIDE, 330);
  if (narwhal) c.drawImage(narwhal, middle - 272, 605, 544, 280);
  rows.forEach(([label, value], i) => {
    const y = 980 + i * 66;
    c.textAlign = "left";
    fit(c, label, 42, TITLE, wide);
    c.fillStyle = LIGHT;
    c.fillText(label, EDGE, y);
    const room = wide - c.measureText(label).width - 40;
    c.textAlign = "right";
    fit(c, value, 42, TITLE, room);
    c.fillStyle = WHITE;
    c.fillText(value, WIDE - EDGE, y, room);
  });
  centered(name, 1224, 60, '"Playfair Display", ' + NUMBER, WHITE);
  centered("tsunamipolo.org", 1304, 34, TITLE, LIGHT);
  await pictureDialog(canvas, "Your " + r.practices + " practices", "tsunami-" + r.practices + "-practices");
}
