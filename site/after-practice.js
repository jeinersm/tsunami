// @ts-check
// Where people are going after a practice, on its card: coaches and players with a spot post it, see it and join it. An
// admin switches this on in Setup, Features (20270106040000_after_practice.sql). Loaded only while it is on.
import { ask, isEvent, isStaff, modal, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const HOUR = 36e5;

function form(p, plan, act) {
  const place = h("input", { type: "text", maxLength: 80, value: plan?.place || "", autocomplete: "off" });
  const details = h("input", {
    type: "text",
    maxLength: 200,
    value: plan?.details || "",
    placeholder: "Address, or when to meet",
    autocomplete: "off",
  });
  const close = modal([
    h("h3", { text: "After practice" }),
    h("p", { class: "muted", text: "Coaches and players with a spot see this." }),
    h("label", { class: "f" }, "Where", place),
    h("label", { class: "f" }, "Details (optional)", details),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      plan
        ? h("button", {
          class: "btn ghost",
          text: "Remove",
          onclick: async () => {
            close();
            if (!await ask("Remove this plan?", "It goes away for everyone who said they're in.", "Remove plan")) {
              return;
            }
            act(() => rpc("remove_after_practice", { p_practice: p.id }), "Plan removed.");
          },
        })
        : null,
      h("button", {
        class: "btn primary",
        text: plan ? "Save" : "Post",
        onclick: () => {
          if (!place.value.trim()) return place.focus();
          close();
          act(
            () => rpc("save_after_practice", { p_practice: p.id, p_place: place.value, p_details: details.value }),
            plan ? "Plan saved." : "Posted. You're in.",
          );
        },
      }),
    ),
  ]);
  place.focus();
}

// Returns what draws the line on a practice's card.
export async function readAfterPractice(act) {
  const plans = await rpc("after_practice_feed");
  return (p) => {
    const plan = plans[p.id];
    if (!plan) {
      // From the day before, so the schedule isn't full of links.
      const soon = S.now > p.start - 24 * HOUR && S.now < p.end + 4 * HOUR;
      const mine = isStaff() || S.mine[p.id]?.status === "confirmed";
      if (!soon || !mine || p.cancelled || isEvent(p)) return null;
      return h(
        "div",
        { class: "going", "data-k": "after:" + p.id },
        h("button", {
          class: "link",
          text: "Post a plan for after practice",
          onclick: () => form(p, null, act),
        }),
      );
    }
    const others = plan.names?.length ? plan.names.join(", ") : plan.count ? plan.count + " in" : null;
    return h(
      "div",
      { class: "going after-plan", "data-k": "after:" + p.id },
      h(
        "div",
        {},
        h("b", { text: "After practice: " + plan.place }),
        plan.details ? h("small", { text: plan.details }) : null,
        others ? h("small", { text: plan.names?.length ? "In: " + others : others }) : null,
      ),
      h(
        "div",
        { class: "row" },
        h("button", {
          class: "btn sm",
          "aria-pressed": String(plan.in),
          text: plan.in ? "✓ I'm in" : "I'm in",
          onclick: () =>
            act(
              () => rpc("join_after_practice", { p_practice: p.id, p_in: !plan.in }),
              plan.in ? "You're off the list." : "You're in.",
            ),
        }),
        plan.can_edit
          ? h("button", {
            class: "btn sm ghost",
            text: "Change",
            "aria-label": "Change the plan for after practice",
            onclick: () => form(p, plan, act),
          })
          : null,
      ),
    );
  };
}
