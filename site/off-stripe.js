// @ts-check
// Reports, Money: what the club took in and paid out outside Stripe, so the Treasurer's yearly totals are in one place.
// An admin switches this on in Setup, Features.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h, isoDay, money, shortDate } from "./view-helpers.js?v=__BUILD__";

const SOURCES = { zeffy: "Zeffy", venmo: "Venmo", paypal: "PayPal", cash: "Cash", check: "Check" };
const CATEGORIES = {
  fundraising: "Fundraising",
  swag: "Swag",
  wtw_external: "Wet the West, outside the app",
  scholarship_payout: "Scholarship payout",
  expense: "Expense",
};
const paidOut = (o) => o.category === "scholarship_payout" || o.category === "expense";
const signed = (o) => paidOut(o) ? -o.amount_cents : o.amount_cents;

export const readOffStripe = (from, to) => rpc("coach_off_stripe", { p_from: from, p_to: to });

// Rows for the monthly totals file: the same columns, one row for each month, category and source.
export function offStripeRows(entries) {
  const groups = new Map();
  for (const o of entries) {
    const key = [o.on_date.slice(0, 7), o.category, o.source].join("|");
    const g = groups.get(key) || { n: 0, cents: 0 };
    groups.set(key, { n: g.n + 1, cents: g.cents + signed(o) });
  }
  const dollars = (c) => (c / 100).toFixed(2);
  return [...groups].sort(([a], [b]) => a < b ? -1 : 1).map(([key, g]) => {
    const [month, category, source] = key.split("|");
    const total = dollars(g.cents);
    return [month, "Outside Stripe: " + CATEGORIES[category] + " (" + SOURCES[source] + ")", g.n, total, "", "", total];
  });
}

// What's typed but not saved: the screen is drawn again on every save, refused or not.
const typed = {};

export function offStripePanel(entries, act) {
  const total = (f) => entries.filter(f).reduce((a, o) => a + o.amount_cents, 0);
  const choose = (names) => h("select", {}, Object.entries(names).map(([value, text]) => h("option", { value, text })));
  const on = h("input", { type: "date", value: isoDay(Date.now()) });
  const source = choose(SOURCES), category = choose(CATEGORIES);
  const amount = h("input", { type: "number", min: 0.01, step: 0.01, inputmode: "decimal" });
  const note = h("input", { type: "text", maxLength: 200 });
  for (const [key, input] of Object.entries({ on, source, category, amount, note })) {
    if (typed[key] != null) input.value = typed[key];
    input.addEventListener("input", () => typed[key] = input.value);
  }
  const field = (label, input) => h("label", { class: "f" }, label, input);
  return h(
    "section",
    { class: "panel", id: "off-stripe" },
    h("h2", { text: "Outside Stripe" }),
    h("p", {
      class: "sub",
      text: money(total((o) => !paidOut(o))) + " in, " + money(total(paidOut)) +
        " out. The monthly totals file includes these.",
    }),
    entries.length
      ? h(
        "div",
        { class: "list" },
        entries.map((o) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: (paidOut(o) ? "−" : "") + money(o.amount_cents) + " · " + CATEGORIES[o.category] }),
              h("small", {
                text: [shortDate(Date.parse(o.on_date + "T12:00:00Z")), SOURCES[o.source], o.note].filter(Boolean)
                  .join(" · "),
              }),
            ),
            h("button", {
              class: "btn sm",
              text: "Remove",
              "aria-label": "Remove " + money(o.amount_cents) + " " + CATEGORIES[o.category],
              onclick: () => act(() => rpc("coach_remove_off_stripe", { p_id: o.id }), "Entry removed."),
            }),
          )
        ),
      )
      : h("div", { class: "empty", text: "Nothing recorded for this period." }),
    h(
      "details",
      { "data-k": "add-off-stripe" },
      h("summary", { text: "Add an entry" }),
      h("div", { class: "grid2" }, field("Date", on), field("Amount ($)", amount)),
      h("div", { class: "grid2" }, field("Paid by", source), field("What for", category)),
      field("Note (optional)", note),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save entry",
          onclick: () =>
            act(async () => {
              await rpc("coach_add_off_stripe", {
                p_on: on.value || null,
                p_source: source.value,
                p_category: category.value,
                p_amount_cents: amount.value.trim() === "" ? null : Math.round(Number(amount.value) * 100),
                p_note: note.value,
              });
              for (const key of Object.keys(typed)) delete typed[key];
            }, "Entry saved."),
        }),
      ),
    ),
  );
}
