// @ts-check
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { dt, fill, h, loading, money, ms } from "./view-helpers.js?v=__BUILD__";

export function showPoolClosureChecklist(p, { act, modal }) {
  const body = h("div", { "aria-live": "polite" });
  const step = (title, status) => h("li", {}, h("b", { text: title }), h("p", { class: "muted", text: status }));
  function draw(r) {
    const called = h("input", {
      type: "checkbox",
      checked: !!r.pool_called_at,
      disabled: !!r.pool_called_at,
      onchange: () => {
        act(async () => {
          called.disabled = true;
          try {
            draw(await rpc("staff_mark_pool_called", { p_practice: p.id }));
            body.querySelector("[tabindex='-1']")?.focus();
          } catch (error) {
            called.checked = false;
            throw error;
          } finally {
            called.disabled = false;
          }
        }, "Pool call recorded.");
      },
    });
    const told = r.players_to_tell == null
      ? "Delivery records aren't available for this cancellation."
      : r.players_to_tell === 0
      ? "No players to notify."
      : (r.players_told || 0) + " of " + r.players_to_tell + " notified." +
        ((r.players_told || 0) < r.players_to_tell ? " Contact the rest yourself." : "");
    const refunds = r.refunds_needed === 0
      ? "No card refunds needed."
      : r.refunds_sent + " of " + r.refunds_needed + " complete." +
        (r.refunds_due_cents > 0 ? " " + money(r.refunds_due_cents) + " still due." : "");
    fill(
      body,
      h(
        "ol",
        { class: "plain" },
        h(
          "li",
          {},
          h("label", { class: "check" }, called, "Pool called"),
          h("p", {
            class: "muted",
            tabindex: "-1",
            text: r.pool_called_at
              ? (r.pool_called_by || "A staff member") + " recorded this on " + dt(ms(r.pool_called_at)) + "."
              : "Waiting for someone to call the pool.",
          }),
        ),
        step("Players told", told),
        step("Refunds sent", refunds),
      ),
    );
  }
  const load = async () => {
    fill(body, loading("Loading the pool closure checklist…"));
    try {
      draw(await rpc("staff_pool_closure_checklist", { p_practice: p.id }));
    } catch {
      fill(body, h("p", { role: "alert", text: "Couldn't load the pool closure checklist." }));
    }
  };
  const close = modal([
    h("h3", { text: "Pool closure checklist" }),
    body,
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn", text: "Refresh checklist", onclick: load }),
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
    ),
  ]);
  load();
}

export function cancelPractice(p, urgentOnly, { act, isAdmin, modal, what }) {
  const canClosePool = p.kind !== "event";
  const admin = typeof isAdmin === "function" ? isAdmin() : false;
  const note = h("textarea", { maxLength: 500, rows: 2 });
  const pin = h("input", { type: "checkbox", checked: urgentOnly });
  const submit = () => {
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
          showPoolClosureChecklist(p, { act, modal });
          if (r.already) return "This practice is already canceled.";
          if (!r.refunds_queued) return "Practice canceled. Everyone signed up is being told.";
          if (r.refunds_sent) {
            const s = r.refunds_sent;
            const done = s.done || 0;
            const issues = (s.failed || 0) + (s.needs_review || 0);
            return "Pool closure sent. " + done + " refund" + (done === 1 ? "" : "s") + " sent." +
              (s.pending ? " " + s.pending + " waiting on Stripe." : "") +
              (issues ? " " + issues + " failed. Check Practices or Reports." : "");
          }
          return "Pool closure sent. " + r.refunds_queued + " refund" + (r.refunds_queued === 1 ? "" : "s") +
            " will go out within the hour.";
        },
        { close },
      );
      return;
    }
    act(
      () => fn("cancel-practice", { practice_id: p.id }),
      (r) => {
        if (canClosePool) showPoolClosureChecklist(p, { act, modal });
        return "Canceled. " + r.refunded + " refund" + (r.refunded === 1 ? "" : "s") + " sent." +
          (r.pending ? " " + r.pending + " waiting on Stripe." : "") +
          (r.failed && r.failed.length ? " " + r.failed.length + " failed. Check Practices or Reports." : "");
      },
      { close },
    );
  };
  const close = modal([
    h("h3", { text: urgentOnly ? "Report a pool closure?" : "Cancel this " + what(p) + "?" }),
    h("p", {
      text: !admin && canClosePool
        ? "This takes everyone off the list. Card payments are refunded in full within the hour, and members get the practice back."
        : "This takes everyone off the list. Card payments are refunded in full, and members get the practice back.",
    }),
    canClosePool ? h("label", { class: "f" }, "Note about the closure, or where to go instead", note) : null,
    canClosePool
      ? h("label", { class: "check" }, pin, "Show the note at the top of Practices until practice ends")
      : null,
    canClosePool
      ? h("p", {
        class: "muted",
        text:
          "Everyone who opens the app can see that note. Players with a spot or on the waitlist get a notification or an email.",
      })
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
