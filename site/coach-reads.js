// @ts-check
// "Read by a Tsunami coach" on starter plans, sets, drills, scrimmage rules and at-home content, and the button a coach
// marks them with. The database keeps a fingerprint of the text a coach read (20270106234000_coach_reads.sql), so the
// mark goes away when the text changes.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

/** @param {unknown} content the text a coach reads */
export function fingerprint(content) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (const c of JSON.stringify(content)) {
    a = Math.imul(a ^ c.charCodeAt(0), 0x01000193);
    b = Math.imul(b ^ c.charCodeAt(0), 0x5bd1e995);
  }
  return (a >>> 0).toString(36).padStart(7, "0") + (b >>> 0).toString(36).padStart(7, "0");
}

/** Shows the mark for one item, or nothing. The coach's button is left out where players are reading a plan.
 * @typedef {(item: string, title: string, content: unknown, opts?: { button?: boolean }) => Element | null} Mark */
/** @returns {Promise<Mark>} */
export async function readMarks(act) {
  // The sets and the at-home program work with no signal, so they don't wait long for this.
  const data = await Promise.race([
    rpc("coach_read_marks").catch(() => null),
    new Promise((done) => setTimeout(done, 1500, null)),
  ]);
  if (!data) return () => null;
  return (item, title, content, { button = true } = {}) => {
    const now = fingerprint(content), read = () => data.reads[item] === now;
    if (!read() && !(data.can_mark && button)) return null;
    const el = h("div", { class: "coach-read" });
    const set = (value) =>
      act(async () => {
        await rpc("coach_set_read", { p_item: item, p_title: title, p_fingerprint: value });
        data.reads[item] = value;
        draw();
        el.querySelector("button")?.focus({ preventScroll: true });
      }, value ? "Players now see that a coach has read this." : "Mark taken away.");
    function draw() {
      fill(
        el,
        read() ? h("span", { text: "✓ Read by a Tsunami coach" }) : null,
        data.can_mark && button
          ? h("button", {
            class: "btn sm",
            text: read() ? "Undo" : "Mark as read by a coach",
            "aria-label": (read() ? "Undo read by a coach: " : "Mark as read by a coach: ") + title,
            onclick: () => set(read() ? null : now),
          })
          : null,
      );
    }
    draw();
    return el;
  };
}
