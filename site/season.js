// @ts-check
// The season recap (gold star plan F47): a picture of the player's own year, drawn on this phone, to share or save.
// Loaded when it is opened (practices-view.js). It shows only what my_season() returned, and no names.
import { modal, toast } from "./app-state.js?v=__BUILD__";
import { add, h, plural } from "./view-helpers.js?v=__BUILD__";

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
// One line of text, smaller if it would run off the picture.
function line(c, text, y, size, font, color) {
  let px = size;
  do c.font = "600 " + px + "px " + font; while (c.measureText(text).width > WIDE - 2 * EDGE && (px -= 2) > 24);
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

const loadLogo = () =>
  new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = "icons/logo-light.png";
  });

export async function seasonRecap(r) {
  const canvas = h("canvas", {
    class: "recap",
    width: WIDE,
    height: TALL,
    role: "img",
    "aria-label": "My " + r.season + " season: " +
      facts(r).map(([value, label]) => value + " (" + label + ")").join(", "),
  });
  const logo = await loadLogo();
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
  draw(canvas, r, logo);
  // Made before the tap: Safari opens its share sheet only straight from one.
  const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
  const file = blob ? new File([blob], "tsunami-" + r.season + ".png", { type: "image/png" }) : null;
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
  const extras = [];
  if (r.rank) extras.push("Your club attendance rank: #" + r.rank + " (only visible to you).");
  if (r.match?.name && r.match?.shared_days >= 2) {
    extras.push("Most shared practice days: " + r.match.name + " (" + plural(r.match.shared_days, "day") + ").");
  }
  const close = modal([
    h("h3", { text: "Your " + r.season + " season" }),
    canvas,
    extras.length ? h("div", { class: "msg info" }, extras.map((t) => h("p", { text: t }))) : null,
    h("p", { class: "muted", text: "The saved image only includes your practice stats." }),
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
