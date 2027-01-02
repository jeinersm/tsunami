// @ts-check
// Where people are going after a practice, on its card: coaches and players with a spot suggest places and tap "I'm
// in" on one. Everyone else sees where and how many before they sign up. An admin switches this on in Setup, Features (20270106013000_after_practice.sql). Loaded only while it is on.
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
    h("p", {
      class: "muted",
      text:
        "Everyone can see the place before they sign up. Only players with a spot, the Player Development Committee (PDC) " +
        "and app admins see the details. If it's at someone's home, put the address in Details.",
    }),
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
            if (
              !await ask(
                "Remove " + plan.place + "?",
                "Everyone who said they're in will stop seeing it.",
                "Remove place",
              )
            ) {
              return;
            }
            act(() => rpc("remove_after_practice", { p_plan: plan.id }), "Place removed.");
          },
        })
        : null,
      h("button", {
        class: "btn primary",
        text: plan ? "Save" : "Suggest",
        onclick: () => {
          if (!place.value.trim()) return place.focus();
          act(
            () =>
              rpc("save_after_practice", {
                p_practice: p.id,
                p_plan: plan?.id || null,
                p_place: place.value,
                p_details: details.value,
              }).then(close),
            plan ? "Place saved." : "Place added. You're in.",
          );
        },
      }),
    ),
  ]);
  place.focus();
}

const MOST = 6; // save_after_practice has the same limit.

function placeRow(p, plan, act) {
  const others = plan.names?.length ? "In: " + plan.names.join(", ") : plan.count ? plan.count + " in" : null;
  const label = plan.in ? "✓ I'm in" : "I'm in";
  return h(
    "div",
    { class: "after-place", "data-k": "after-place:" + plan.id },
    h(
      "div",
      {},
      h("b", { text: plan.place }),
      plan.details ? h("small", { text: plan.details }) : null,
      others ? h("small", { text: others }) : null,
    ),
    h(
      "div",
      { class: "row" },
      plan.can_join === false ? null : h("button", {
        class: "btn sm",
        "aria-pressed": String(plan.in),
        "aria-label": label + ": " + plan.place,
        text: label,
        onclick: () =>
          act(
            () => rpc("join_after_practice", { p_plan: plan.id, p_in: !plan.in }),
            plan.in ? "You're off the list." : "You're in.",
          ),
      }),
      plan.can_edit
        ? h("button", {
          class: "btn sm ghost",
          text: "Change",
          "aria-label": "Change " + plan.place,
          onclick: () => form(p, plan, act),
        })
        : null,
    ),
  );
}

const goingOut = (plans) => {
  const n = plans.reduce((sum, plan) => sum + plan.count, 0);
  return n ? ", " + n + " in" : "";
};

// Returns what draws the places on a practice's card, or with `row`, one line for its row in the list.
export async function readAfterPractice(act) {
  const all = await rpc("after_practice_feed");
  return (p, row = false) => {
    const plans = all[p.id] || [];
    if (row) {
      return plans.length
        ? h("small", {
          text: "After practice: " + (plans.length > 1 ? plans.length + " places" : plans[0].place) +
            goingOut(plans),
        })
        : null;
    }
    // From the day before, so the schedule isn't full of links.
    const soon = S.now > p.start - 24 * HOUR && S.now < p.end + 4 * HOUR;
    const going = isStaff() || S.mine[p.id]?.status === "confirmed";
    const canAdd = soon && going && !p.cancelled && !isEvent(p) && plans.length < MOST && !plans.some((a) => a.mine);
    if (!plans.length && !canAdd) return null;
    return h(
      "div",
      { class: "going after-plan", "data-k": "after:" + p.id },
      plans.length ? h("small", { text: "After practice" }) : null,
      plans.map((plan) => placeRow(p, plan, act)),
      plans.some((plan) => plan.can_join === false)
        ? h("small", { class: "muted", text: "Sign up to see the details and say you're in." })
        : null,
      canAdd
        ? h("button", {
          class: "link",
          text: plans.length ? "Suggest another place" : "Suggest a place for after practice",
          onclick: () => form(p, null, act),
        })
        : null,
    );
  };
}
