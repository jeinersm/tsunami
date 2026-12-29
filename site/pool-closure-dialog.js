// @ts-check
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

export function cancelPractice(p, urgentOnly, { act, modal, what }) {
  const canClosePool = p.kind !== "event";
  const note = h("textarea", { maxLength: 500, rows: 2 });
  const pin = h("input", { type: "checkbox", checked: urgentOnly });
  const submit = () => {
    close();
    if (canClosePool && (urgentOnly || pin.checked || note.value.trim())) {
      act(
        () =>
          rpc("coach_crisis_cancel_practice", {
            p_practice: p.id,
            p_pivot_note: note.value.trim() || null,
            p_pin_until: pin.checked ? new Date(p.end).toISOString() : null,
            p_publish: pin.checked,
          }),
        (r) => r.already ? "This practice is already cancelled." : "Pool closure sent to the notification queue.",
      );
      return;
    }
    act(
      () => fn("cancel-practice", { practice_id: p.id }),
      (r) =>
        "Cancelled. " + r.refunded + " refund" + (r.refunded === 1 ? "" : "s") + " sent." +
        (r.pending ? " " + r.pending + " awaiting Stripe." : "") +
        (r.failed && r.failed.length ? " " + r.failed.length + " failed; check Practices or Reports." : ""),
    );
  };
  const close = modal([
    h("h3", { text: urgentOnly ? "Report a pool closure?" : "Cancel this " + what(p) + "?" }),
    h("p", {
      text: "Everyone signed up is cancelled. Card payments are refunded in full and members get the practice back.",
    }),
    canClosePool ? h("label", { class: "f" }, "Urgent pool closure / pivot note", note) : null,
    canClosePool ? h("label", { class: "row" }, pin, "Pin the pool closure banner until practice ends") : null,
    canClosePool
      ? h("p", { class: "muted", text: "A pinned note is public. Booked and waitlisted players are notified." })
      : null,
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Keep", onclick: () => close() }),
      h("button", {
        class: "btn danger",
        text: urgentOnly ? "Cancel and alert" : "Cancel " + what(p),
        onclick: submit,
      }),
    ),
  ]);
}
