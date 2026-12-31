// Tap sizes, measured at the end of every scenario in the browser suite: everything a thumb has to
// hit is at least 44 by 44 pixels. Links inside a sentence are left out, as in WCAG 2.2 (2.5.8).
const LEAST = 44;
// The team picker fits 2 to 4 teams of players on a phone, side by side, so it keeps to WCAG's floor instead.
// The caps in the play editor stand as close together as the players do.
const DENSE = ".team-panel, .editor-pool", DENSE_LEAST = 24;

const small = new Map(); // what is too small -> a scenario that shows it

const measure = (page) =>
  page.evaluate(({ LEAST, DENSE, DENSE_LEAST }) => {
    const found = [];
    const words = (el) => (el.textContent || "").replace(/\s+/g, " ").trim();
    for (
      const el of document.querySelectorAll(
        "a[href], button, input, select, textarea, summary, [role=button]",
      )
    ) {
      if (
        el.closest("#debug-panel, .sr") || !el.getClientRects().length
      ) continue;
      // The part of a sentence that is a link: its line is as tall as the text around it.
      if (
        el.matches("a, .linkish") &&
        [...el.parentElement.childNodes].some((n) =>
          n.nodeType === 3 && n.nodeValue.trim()
        )
      ) {
        continue;
      }
      // A tick box or file picker is worked by the label around it.
      const target = el.matches("input") && el.closest("label") || el;
      const r = target.getBoundingClientRect(),
        least = el.closest(DENSE) ? DENSE_LEAST : LEAST;
      if (r.width >= least - 0.5 && r.height >= least - 0.5) continue;
      found.push(
        el.tagName.toLowerCase() + [...target.classList].map((c) =>
          "." + c
        ).join("") + (el.id ? "#" + el.id : "") +
          " in " +
          (el.parentElement.className ||
            el.parentElement.tagName.toLowerCase()) +
          ` ${Math.round(r.width)}x${Math.round(r.height)} "${
            (el.getAttribute("aria-label") || words(target)).slice(0, 30)
          }"`,
      );
    }
    return found;
  }, { LEAST, DENSE, DENSE_LEAST });

async function checkTaps(page, scenario) {
  for (const what of await measure(page)) {
    const kind = what.replace(/ ".*/, "").replace(/#\S+/, "").replace(
      /\d+x/,
      "x",
    );
    if (!small.has(kind)) small.set(kind, what + " (" + scenario + ")");
  }
}
module.exports = { checkTaps, smallTaps: small };
