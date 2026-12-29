// @ts-check
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

export function cancelPractice(p, urgentOnly, { act, isAdmin, modal, what }) {
  const canClosePool = p.kind !== "event";
  const admin = typeof isAdmin === "function" ? isAdmin() : false;
  const note = h("textarea", { maxLength: 500, rows: 2 });
  const pin = h("input", { type: "checkbox", checked: urgentOnly });
  const submit = () => {
    close();
    if (canClosePool && (urgentOnly || pin.checked || note.value.trim())) {
      act(
        async () => {
          const r = await rpc("coach_crisis_cancel_practice", {
            p_practice: p.id,
            p_pivot_note: note.value.trim() || null,
            p_pin_until: pin.checked ? new Date(p.end).toISOString() : null,
            p_publish: pin.checked,
          });
          if (r.already || !r.refunds_queued || !admin) return r;
          try {
            const sent = await fn("send-refunds", Array.isArray(r.signup_ids) ? { signup_ids: r.signup_ids } : {});
            return { ...r, refunds_sent: sent };
          } catch {
            return { ...r, refunds_deferred: true };
          }
        },
        (r) => {
          if (r.already) return "This practice is already cancelled.";
          if (!r.refunds_queued) return "Pool closure sent to the notification queue.";
          if (r.refunds_sent) {
            const s = r.refunds_sent;
            const done = s.done || 0;
            const issues = (s.failed || 0) + (s.needs_review || 0);
            return "Pool closure sent. " + done + " refund" + (done === 1 ? "" : "s") + " sent." +
              (s.pending ? " " + s.pending + " awaiting Stripe." : "") +
              (issues ? " " + issues + " failed; check Practices or Reports." : "");
          }
          return "Pool closure sent. " + r.refunds_queued + " refund" + (r.refunds_queued === 1 ? "" : "s") +
            " queued and will go out within the hour.";
        },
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
      text: !admin && canClosePool
        ? "Everyone signed up is cancelled. Card payments are queued for a full refund within the hour and members get the practice back."
        : "Everyone signed up is cancelled. Card payments are refunded in full and members get the practice back.",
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
