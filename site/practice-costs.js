// @ts-check
// Reports, Treasurer: what each practice took in and cost, and how many people it needs to break even.
// A cost nobody entered says it's missing. It never counts as $0.
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { downloadCsv, h, money, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

const WHAT = { pool: "Pool", coach: "Coaches" };
const PER = { hour: "per hour", practice: "per practice" };
const dayOf = (day) => shortDate(Date.parse(day + "T20:00:00Z"));
const dollars = (cents) => (cents / 100).toFixed(2);
const signedMoney = (cents) => (cents < 0 ? "−" : "") + money(Math.abs(cents));
const sum = (rows, f) => rows.reduce((a, x) => a + f(x), 0);

export const readPracticeCosts = (from, to) => rpc("admin_practice_costs", { p_start: from, p_end: to });

const moneyIn = (p) => p.paid_cents + p.members_cents;
const cost = (p) => p.pool_cents == null || p.coach_cents == null ? null : p.pool_cents + p.coach_cents;
function missing(p) {
  if (p.pool_cents == null && p.coach_cents == null) return "Pool and coaches missing";
  return p.pool_cents == null ? "Pool missing" : p.coach_cents == null ? "Coaches missing" : "";
}

// One line per pool. Its cost, difference and break-even need every practice there to have both costs.
function byPool(practices) {
  const groups = new Map();
  for (const p of practices) groups.set(p.pool, [...(groups.get(p.pool) || []), p]);
  return [...groups].sort(([a], [b]) => a < b ? -1 : 1).map(([pool, list]) => {
    const without = list.filter((p) => cost(p) == null).length;
    const total = without ? null : sum(list, cost);
    const known = !without && list.every((p) => p.needed != null);
    return {
      pool,
      held: list.length,
      people: sum(list, (p) => p.people),
      money: sum(list, moneyIn),
      cost: total,
      needed: known ? Math.ceil(sum(list, (p) => p.needed) / list.length) : null,
      missing: !without ? "" : without === list.length ? "Missing" : "Missing for " + without + " of " + list.length,
    };
  });
}

// Rows for the Treasurer CSV: report, from, through, item, count, estimated count, average attendance, amount.
export function practiceCostRows(r, from, to) {
  return byPool(r.practices).flatMap((g) => {
    const row = (
      item,
      count,
      average,
      amount,
    ) => ["Practice costs", from, to, g.pool + item, count, "", average, amount];
    return [
      row(" practices", g.held, "", ""),
      row(" people", g.people, (g.people / g.held).toFixed(1), ""),
      row(" money in", "", "", dollars(g.money)),
      row(
        g.cost == null ? " cost (" + g.missing.toLowerCase() + ")" : " cost",
        "",
        "",
        g.cost == null ? "" : dollars(g.cost),
      ),
      row(" people needed per practice to break even", g.needed ?? "", "", ""),
    ];
  });
}

function table(label, headers, rows) {
  return h(
    "div",
    { class: "scrollx", tabindex: "0", role: "region", "aria-label": label },
    h(
      "table",
      { class: "mini", "aria-label": label },
      h("thead", {}, h("tr", {}, headers.map((text) => h("th", { scope: "col", text })))),
      h(
        "tbody",
        {},
        rows.map(([first, ...rest]) =>
          h("tr", {}, h("th", { scope: "row", text: first }), rest.map((text) => h("td", { text })))
        ),
      ),
    ),
  );
}

// What's typed in the form. The screen is drawn again on every save, and a refused one must not reset the choices.
const typed = {};

function costForm(r, from, act) {
  const choose = (options) => h("select", {}, options.map(([value, text]) => h("option", { value, text })));
  const pool = choose(r.pools.map((name) => [name, name]));
  const what = choose(Object.entries(WHAT)), per = choose(Object.entries(PER));
  const amount = h("input", { type: "number", min: 0, step: 0.01, inputmode: "decimal" });
  const starts = h("input", { type: "date", value: from });
  for (const [key, input] of Object.entries({ pool, what, amount, per, starts })) {
    if (typed[key] != null) input.value = typed[key];
    input.addEventListener("input", () => typed[key] = input.value);
  }
  const field = (label, input) => h("label", { class: "f" }, label, input);
  return h(
    "details",
    { "data-k": "add-practice-cost" },
    h("summary", { text: "Add a cost" }),
    h("div", { class: "grid2" }, field("Pool", pool), field("Cost of", what)),
    h("div", { class: "grid2" }, field("Amount ($)", amount), field("Charged", per)),
    field("First day it applies", starts),
    h("p", { class: "muted", text: "Enter 0 if it's free. When a price changes, add the new one with its first day." }),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: "Save cost",
        onclick: () =>
          act(async () => {
            await rpc("admin_save_practice_cost", {
              p_pool: pool.value,
              p_what: what.value,
              p_cents: amount.value.trim() === "" ? null : Math.round(Number(amount.value) * 100),
              p_per: per.value,
              p_starts_on: starts.value || null,
            });
            typed.amount = "";
          }, "Cost saved."),
      }),
    ),
  );
}

export function practiceCostsPanel(r, from, to, act) {
  const without = r.practices.filter((p) => cost(p) == null).length;
  const rateText = (x) => WHAT[x.what] + " · " + money(x.cents) + " " + PER[x.per];
  const eachPractice = () =>
    downloadCsv(
      "tsunami-practice-costs-" + from + "-" + to + ".csv",
      [
        "Date",
        "Pool",
        "People",
        "Members",
        "Paid for this practice (USD)",
        "Members' share (USD)",
        "Pool cost (USD)",
        "Coach cost (USD)",
        "Difference (USD)",
        "People needed to break even",
      ],
      r.practices.map((p) => [
        p.day,
        p.pool,
        p.people,
        p.members,
        dollars(p.paid_cents),
        dollars(p.members_cents),
        p.pool_cents == null ? "missing" : dollars(p.pool_cents),
        p.coach_cents == null ? "missing" : dollars(p.coach_cents),
        cost(p) == null ? "" : dollars(moneyIn(p) - cost(p)),
        p.needed ?? "",
      ]),
    );
  return h(
    "section",
    { class: "panel", id: "practice-costs" },
    h("h2", { text: "What practices cost" }),
    without
      ? h("p", {
        class: "banner",
        text: "Pool or coach cost missing for " + without + " of " + plural(r.practices.length, "practice") +
          ". Add it below to see what those practices need to break even.",
      })
      : null,
    r.practices.length
      ? [
        table(
          "What practices cost",
          [
            "Pool",
            "Practices",
            "Average people",
            "Money in",
            "Cost",
            "Difference",
            "People to break even",
          ],
          byPool(r.practices).map((g) => [
            g.pool,
            g.held,
            (g.people / g.held).toFixed(1),
            money(g.money),
            g.cost == null ? g.missing : money(g.cost),
            g.cost == null ? "Unknown" : signedMoney(g.money - g.cost),
            g.needed == null ? "Unknown" : g.needed + " per practice",
          ]),
        ),
        h(
          "details",
          { "data-k": "each-practice-cost" },
          h("summary", { text: "Each practice" }),
          table(
            "Each practice",
            [
              "Date",
              "Pool",
              "People",
              "Paid for it",
              "Members' share",
              "Cost",
              "Difference",
              "To break even",
            ],
            r.practices.map((p) => [
              dayOf(p.day),
              p.pool,
              p.people,
              money(p.paid_cents),
              money(p.members_cents),
              missing(p) || money(cost(p)),
              cost(p) == null ? "Unknown" : signedMoney(moneyIn(p) - cost(p)),
              p.needed ?? "Unknown",
            ]),
          ),
          h("button", { class: "btn", text: "Each practice (CSV)", onclick: eachPractice }),
        ),
      ]
      : h("div", { class: "empty", text: "No practices in this period." }),
    h(
      "details",
      { class: "more-info", "data-k": "how:practice-costs" },
      h("summary", { text: "How this is worked out" }),
      h("p", {
        text:
          "Money in is what players paid for the practice after refunds and card fees, plus a share of members' dues. Each month's dues are split evenly across every time a member came to practice that month, so this month's figures change until the month ends.",
      }),
      h("p", {
        text:
          "People to break even is the cost divided by what the average person brought in that month, counting people who came free. Canceled practices, events, Olympic Club, account credit and anything booked and paid only in TeamUp aren't included.",
      }),
      r.undated_memberships
        ? h("p", {
          text: plural(r.undated_memberships, "older membership payment") +
            " without known dates can't be shared out, so the members' share is low for that time.",
        })
        : null,
    ),
    h("h3", { text: "Costs" }),
    r.rates.length
      ? h(
        "div",
        { class: "list" },
        r.rates.map((x) =>
          h(
            "div",
            { class: "li" },
            h("div", {}, h("b", { text: x.pool }), h("small", { text: rateText(x) + " · from " + dayOf(x.starts_on) })),
            h("button", {
              class: "btn sm",
              text: "Remove",
              "aria-label": "Remove " + x.pool + ", " + rateText(x) + " from " + dayOf(x.starts_on),
              onclick: () => act(() => rpc("admin_remove_practice_cost", { p_id: x.id }), "Cost removed."),
            }),
          )
        ),
      )
      : h("div", { class: "empty", text: "No costs entered yet." }),
    r.pools.length ? costForm(r, from, act) : null,
  );
}
