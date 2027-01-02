// @ts-check
// A new player's first spot: their name, phone and emergency contact hold it. The rest waits until before they get in
// the water, and check-in stops them until it's done (20270106230000_first_spot.sql). Loaded when tapped
// (practice-card.js).
import { label, modal, S } from "./app-state.js?v=__BUILD__";
import { claim } from "./booking.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { whichMembership } from "./usawp-trial.js?v=__BUILD__";
import { F, h, range } from "./view-helpers.js?v=__BUILD__";

const FIELDS = /** @type {const} */ ([
  ["first_name", "First name", "text", "given-name"],
  ["last_name", "Last name", "text", "family-name"],
  ["phone", "Phone", "tel", "tel"],
  ["emergency_name", "Emergency contact", "text", "off"],
  ["emergency_phone", "Emergency contact phone", "tel", "off"],
]);

/** @param {any} p @param {string[] | null} [offered] what they can pick, when TeamUp decides */
export function firstSpotForm(p, offered) {
  const roles = offered || (p.goalieCap ? ["field", "goalie"] : ["field"]);
  const me = S.me || {}, values = {};
  const input = ([key, text, type, autocomplete]) =>
    h(
      "label",
      { class: "f" },
      text,
      h("input", {
        type,
        id: "fs_" + key,
        autocomplete,
        value: values[key] = me[key] || "",
        oninput: (e) => {
          values[key] = e.target.value;
        },
      }),
    );
  const [first, last, phone, contact, contactPhone] = FIELDS.map(input);
  const role = h(
    "select",
    { id: "fs_role" },
    roles.map((r) => h("option", { value: r, text: r === "goalie" ? "Goalie" : "Field" })),
  );
  const close = modal([
    h("h3", { text: "Hold your first spot" }),
    h("p", {
      text: label(p) + ", " + F(p.start, { weekday: "long", month: "long", day: "numeric" }) + ", " + range(p),
    }),
    h("div", { class: "grid2" }, first, last),
    phone,
    contact,
    contactPhone,
    h("p", { class: "muted", text: "We call your emergency contact if you need help at the pool." }),
    roles.includes("goalie") ? h("label", { class: "f" }, "Where you'd like to play", role) : null,
    h("p", {
      text:
        "Before you get in the water, you'll finish your account and need a current USA Water Polo membership. You can " +
        "do both after you hold your spot. You need to be 18 or older to play.",
    }),
    whichMembership(),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Not now", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Hold my spot",
        onclick: () => {
          const save = async () => {
            await rpc("save_first_spot", { p: { ...values } });
            close();
          };
          if (S.teamup?.behind) S.teamup.book(p.id, role.value, true, save);
          else claim(p, role.value, true, save);
        },
      }),
    ),
  ]);
}
