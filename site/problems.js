// @ts-check
// Errors, shown where they happen. A form error goes under its field and is tied to it for screen
// readers; anything else goes beside the button that was tapped, on the same card, panel or dialog. It stays there,
// through redraws, until the next try from that place, Dismiss, or another page. Toasts only confirm.
import { add, h } from "./view-helpers.js?v=__BUILD__";

const CONTROL = "button, a, summary, input, select, textarea";
const KEYED = "[id], [data-k]";
const app = () => document.getElementById("app");
const words = (el) => (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
const keyOf = (el) => (el.dataset.k ? "k:" + el.dataset.k : "#" + el.id);

/* ---------- where it happened ---------- */
// The last thing tapped, described so it can be found again after a redraw or once its dialog has closed: the dialog,
// or the keyed boxes around it from the inside out, and the control's words.
let tapped = null;
const openers = new WeakMap(); // dialog -> where the tap that opened it was
function describe(el) {
  const control = el.closest(CONTROL), sheet = el.closest(".sheet");
  if (sheet) return { sheet, control, keys: [] };
  if (!app()?.contains(el)) return null;
  const keys = [];
  for (let box = el.closest(KEYED); box && box !== app(); box = box.parentElement?.closest(KEYED)) {
    if (!box.matches(CONTROL)) keys.push(keyOf(box));
  }
  return { sheet: null, control, words: control && words(control), keys };
}
for (const type of ["click", "change"]) {
  addEventListener(type, (e) => {
    if (e.target instanceof Element) tapped = describe(e.target);
  }, true);
}
// A dialog that closes before its work fails hands the error to whatever opened it.
export const dialogOpened = (sheet) => openers.set(sheet, tapped);
function stillThere(place) {
  while (place?.sheet && !place.sheet.isConnected) place = openers.get(place.sheet) || null;
  return place;
}
export const whereTapped = () => stillThere(tapped);

/* ---------- showing it ---------- */
// An error that knows its field: `field` is the input's id, its aria-label, or the words of its label.
export const fieldError = (message, field) => Object.assign(new Error(message), { field });

let shown = []; // { place, field, node, input }
let count = 0;
const samePlace = (a, b) => (a?.sheet || null) === (b?.sheet || null) && (a?.keys[0] || "") === (b?.keys[0] || "");

// `help` opens "Get help" for someone this stopped.
export function showProblem(message, field, place = whereTapped(), help = null) {
  place = stillThere(place);
  clearProblems(place);
  const problem = { place, field, input: null };
  problem.node = h(
    "div",
    { class: "fault banner bad", id: "fault-" + ++count, role: "alert" },
    h("span", { text: message }),
    help && h("button", { type: "button", class: "help", text: "Get help", onclick: help }),
    place?.sheet || field ? null : h("button", {
      type: "button",
      "aria-label": "Dismiss",
      text: "×",
      onclick: () => forget(problem),
    }),
  );
  shown.push(problem);
  put(problem);
  problem.node.scrollIntoView({ block: "nearest" });
  if (place?.sheet) problem.input?.focus();
}
function forget(problem) {
  shown = shown.filter((x) => x !== problem);
  problem.node.remove();
  untie(problem);
}
// With a place, what is shown there, and what lost its own place and moved to the top; without one, everything.
export function clearProblems(...at) {
  if (at.length) at[0] = stillThere(at[0]);
  for (const x of shown) if (!at.length || x.lost || samePlace(x.place, at[0])) forget(x);
}
// After the page is redrawn: put each one back, without announcing it again.
export function keepProblems() {
  for (const x of shown) {
    if (x.place?.sheet) continue;
    x.node.removeAttribute("role");
    put(x);
  }
}

function untie({ input, node }) {
  if (input?.getAttribute("aria-describedby") !== node.id) return;
  input.removeAttribute("aria-describedby");
  input.removeAttribute("aria-invalid");
}
const labelWords = (input) => {
  const label = input.closest("label");
  return label && [...label.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)?.data.trim();
};
// The whole row a control sits in, so the message goes under it and never becomes another column.
function rowOf(el, box) {
  let row = el.closest("label") || el;
  while (row.parentElement && row.parentElement !== box) {
    const style = getComputedStyle(row.parentElement);
    const across = style.display.endsWith("flex")
      ? style.flexDirection.startsWith("row")
      : style.display.endsWith("grid") && style.gridTemplateColumns.split(" ").length > 1;
    if (!across) break;
    row = row.parentElement;
  }
  return row;
}
const under = (row, node) => {
  row.parentNode.insertBefore(node, row.nextSibling);
};
function put(problem) {
  const { place, field, node } = problem, root = place?.sheet || app();
  untie(problem);
  problem.input = null;
  problem.lost = false;
  node.remove();
  const boxes = (place?.keys || []).map((k) => [...root.querySelectorAll(KEYED)].find((el) => keyOf(el) === k))
    .filter(Boolean);
  const scopes = boxes.length ? boxes : [root];
  const seen = (el) => el.getClientRects().length > 0;
  if (field) {
    for (const box of scopes) {
      const input = [...box.querySelectorAll("input, select, textarea")].find((el) =>
        seen(el) && (el.id === field || el.getAttribute("aria-label") === field || labelWords(el) === field)
      );
      if (!input) continue;
      problem.input = input;
      input.setAttribute("aria-describedby", node.id);
      input.setAttribute("aria-invalid", "true");
      return under(rowOf(input, box), node);
    }
  }
  for (const box of scopes) {
    const control = place?.control && box.contains(place.control)
      ? place.control
      : place?.words && [...box.querySelectorAll(CONTROL)].find((el) => seen(el) && words(el) === place.words);
    if (control && seen(control)) {
      const row = rowOf(control, box);
      if (row.matches(".row.end")) row.parentNode.insertBefore(node, row);
      else under(row, node);
      return;
    }
  }
  // The button is gone (the card changed): the end of its box, or the top of the page if that went too.
  const box = boxes.find(seen);
  if (box) add(box, node);
  else {
    problem.lost = !!place && !place.sheet;
    root.insertBefore(node, root.firstChild);
  }
}
