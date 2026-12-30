// @ts-check
import { GRANT_REASONS } from "./coach-members.js?v=__BUILD__";
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { downloadCsv, h, money } from "./view-helpers.js?v=__BUILD__";

export async function readTreasurer(from, to) {
  const range = { p_start: from, p_end: to };
  const [summary, deferred, pools, grants] = await Promise.all([
    rpc("admin_treasurer_summary", range),
    rpc("admin_deferred_revenue", { p_as_of: to }),
    rpc("admin_pool_permit_roi", range),
    rpc("admin_grants_by_reason", range),
  ]);
  return { from, to, summary, deferred, pools, grants };
}

const price = (cents) => cents == null ? "Unavailable" : money(cents);
const currency = (cents) => cents == null ? "" : (cents / 100).toFixed(2);
function metrics(s) {
  return [
    ["Gross charges", s.gross_cents, true],
    ["Refunds", s.refunds_cents, true],
    ["Direct payments to coaches", s.manual_cents, true],
    ["Recorded Stripe fees", s.recorded_stripe_fees_cents, true],
    ["Estimated fees on charges missing fees", s.estimated_missing_fees_cents, true],
    ["Charges missing recorded fees", s.charges_without_fee],
    ["Net after refunds and fees (includes estimates)", s.net_app_cents, true],
    ["Stripe account bank payouts" + (s.payouts_live === false ? " (test mode)" : ""), s.bank_payout_cents, true],
    ["Complimentary players", s.complimentary_players],
    ["Complimentary practice visits", s.complimentary_visits],
    ["Complimentary value at posted drop-in price", s.complimentary_value_cents, true],
  ];
}

const GRANT_SOURCES = {
  complimentary: "Complimentary practices",
  credits: "Credits from coaches",
  practice_discounts: "Drop-in discounts",
  membership_discounts: "Membership discounts",
};
const grantLabel = (g) =>
  (GRANT_REASONS.find(([key]) => key === g.reason)?.[1] || "No reason set") + ": " + GRANT_SOURCES[g.source];

function table(title, headers, rows) {
  const grid = h(
    "table",
    { class: "mini", "aria-label": title },
    h("thead", {}, h("tr", {}, headers.map((label) => h("th", { scope: "col", text: label })))),
    h(
      "tbody",
      {},
      rows.map(([label, ...values]) =>
        h("tr", {}, h("th", { scope: "row", text: label }), values.map((value) => h("td", { text: value })))
      ),
    ),
  );
  return h(
    "section",
    { class: "panel" },
    h("h2", { text: title }),
    headers.length === 2
      ? grid
      : h("div", { class: "scrollx", tabindex: "0", role: "region", "aria-label": title }, grid),
  );
}

export function treasurerView(r, period, changePeriod, act) {
  const download = () =>
    downloadCsv("tsunami-treasurer-" + r.from + "-" + r.to + ".csv", [
      "Report",
      "From",
      "Through",
      "Item",
      "Count",
      "Estimated count",
      "Average attendance",
      "Amount (USD)",
    ], [
      ...metrics(r.summary).map((
        [label, value, cash],
      ) => ["Financial summary", r.from, r.to, label, cash ? "" : value, "", "", cash ? currency(value) : ""]),
      ...r.deferred.map((
        d,
      ) => [
        "Deferred revenue",
        "",
        r.to,
        d.plan,
        d.memberships,
        d.estimated_memberships,
        "",
        currency(d.deferred_cents),
      ]),
      ...r.grants.map((
        g,
      ) => ["Aid and discounts", r.from, r.to, grantLabel(g), g.uses, "", "", currency(g.value_cents)]),
      ...r.pools.flatMap((p) => [
        ["Pool permits", r.from, r.to, p.pool + " practices", p.practices_held, "", "", ""],
        [
          "Pool permits",
          r.from,
          r.to,
          p.pool + " check-ins",
          p.checkins,
          "",
          p.average_attendance,
          currency(p.revenue_cents),
        ],
      ]),
    ]);
  const periodLabels = [["this_year", "This year"], ["last_year", "Last year"], ["last_12", "Last 12 months"]];
  return [
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Treasurer (501c3)" }),
      h(
        "div",
        { class: "row between" },
        h(
          "label",
          { class: "f" },
          "Reporting period",
          h("select", {
            onchange: (event) => changePeriod(event.target.value),
          }, periodLabels.map(([value, text]) => h("option", { value, text, selected: value === period }))),
        ),
        h("button", { class: "btn primary", text: "Download CSV", onclick: download }),
      ),
      h("p", { class: "muted", text: r.from + " through " + r.to }),
      h("button", {
        class: "btn",
        text: "Sync Stripe payouts",
        onclick: () =>
          act(() => fn("money-check", { payout_from: r.from, payout_to: r.to }), "Stripe bank payouts synced."),
      }),
      h("p", {
        class: "muted",
        text:
          "Payouts cover the Stripe account by arrival date. Missing processing fees use the observed rate for this period when available.",
      }),
    ),
    table(
      "Financial summary",
      ["Metric", "Total"],
      metrics(r.summary).map(([label, value, cash]) => [label, cash ? price(value) : value]),
    ),
    table(
      "Deferred revenue as of " + r.to,
      ["Plan", "Memberships", "From TeamUp", "Deferred"],
      r.deferred.map((d) => [d.plan, d.memberships, d.estimated_memberships, price(d.deferred_cents)]),
    ),
    h("p", {
      class: "muted",
      text:
        "Paid terms that cross December 31, prorated by remaining days. Each payment keeps the dates it paid for, so past figures stay the same when a membership changes. Memberships paid for in TeamUp use the plan price.",
    }),
    table(
      "Aid and discounts by reason",
      ["Reason", "Players", "Times used", "Value"],
      r.grants.map((g) => [grantLabel(g), g.players, g.uses, price(g.value_cents)]),
    ),
    h("p", {
      class: "muted",
      text: r.grants.length
        ? "Free practices and credits are valued at each practice's drop-in price. The reason is the one set when the aid was used, so changing it later leaves past reports alone."
        : "No aid or discounts in this period.",
    }),
    table("Pool permit ROI", [
      "Indoor pool",
      "Practices held",
      "Check-ins",
      "Average attendance",
      "Net practice payments",
    ], r.pools.map((p) => [p.pool, p.practices_held, p.checkins, p.average_attendance, price(p.revenue_cents)])),
  ];
}
