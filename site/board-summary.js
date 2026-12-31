// @ts-check
// Reports, Board summary: one month on one page for a board meeting, to print or paste into an email.
// Figures come from admin_board_summary, which uses the Money report and practice costs, so the pages agree.
import { copyText } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h, money, plural, reportDayText } from "./view-helpers.js?v=__BUILD__";

export const readBoardSummary = (month) => rpc("admin_board_summary", { p_month: month });

const monthName = (day, options = {}) =>
  new Date(day + "T12:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
    ...options,
  });

// The month `back` months before the one `today` is in, as its first day.
export function monthBack(today, back) {
  const n = +today.slice(0, 4) * 12 + +today.slice(5, 7) - 1 - back;
  return Math.floor(n / 12) + "-" + String(n % 12 + 1).padStart(2, "0") + "-01";
}

// Whole dollars: the Money report has the cents.
const dollars = (cents) => money(Math.round(cents / 100) * 100);
const signed = (cents) => (cents <= -50 ? "−" : "") + dollars(Math.abs(cents));
const costOf = (m) => !m.costs.practices || m.costs.missing ? null : m.costs.cents;
const moneyIn = (m) => m.money.net_cents + m.money.coach_cents + m.money.outside_cents;
// Expenses and scholarship payouts recorded in the Money report.
const paidOut = (m) => m.money.outside_out_cents || 0;
const cash = (f) => (m) => m.money ? signed(f(m.money)) : "Not in the app";

// Every section's rows: a label, then how to write that figure for one month.
/** @returns {[string, [string, (m: any) => string][]][]} */
function sections(months) {
  const any = (key) => months.some((m) => m.money?.[key]);
  /** @type {[string, (m: any) => string][]} */
  const elsewhere = [];
  if (any("coach_cents")) elsewhere.push(["Paid to a coach", cash((x) => x.coach_cents)]);
  if (any("outside_cents")) elsewhere.push(["Paid outside the app", cash((x) => x.outside_cents)]);
  return [
    ["Attendance", [
      ["Practices", (m) => String(m.practices)],
      ["Average at a practice", (m) => m.practices ? (m.visits / m.practices).toFixed(1) : "None"],
      ["Different players", (m) => String(m.people)],
    ]],
    ["Money", [
      ["Paid in the app", cash((x) => x.gross_cents)],
      ["Refunds", cash((x) => -x.refunds_cents)],
      ["Stripe fees", cash((x) => -x.fees_cents)],
      ...elsewhere,
      ["Total after refunds and fees", (m) => m.money ? signed(moneyIn(m)) : "Not in the app"],
      ["Pool and coach costs", (m) => {
        if (!m.costs.practices) return "None";
        const cost = costOf(m);
        if (cost != null) return dollars(cost);
        return m.costs.missing === m.costs.practices
          ? "Missing"
          : "Missing for " + m.costs.missing + " of " + m.costs.practices;
      }],
      ...(any("outside_out_cents")
        ? [
          /** @type {[string, (m: any) => string]} */ (["Expenses and scholarships", (m) =>
            m.money ? signed(-paidOut(m)) : "Not in the app"]),
        ]
        : []),
      [
        "Left after costs",
        (m) => m.money && costOf(m) != null ? signed(moneyIn(m) - costOf(m) - paidOut(m)) : "Not known",
      ],
    ]],
    ["New players", [
      ["Came to their first practice", (m) => String(m.new_players)],
      ["Came back since", (m) => m.new_players ? m.came_again + " of " + m.new_players : "None"],
    ]],
  ];
}

// What someone reading only this page needs to know about the figures.
function notes(r) {
  const [m, before] = r.months;
  return [
    r.finished ? null : "These figures go through " + reportDayText(m.through) + ", because " +
      new Date(m.month + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" }) + " isn't over.",
    r.teamup_through && r.teamup_through >= before.month && r.teamup_through < m.through
      ? "Attendance includes TeamUp practices through " + reportDayText(r.teamup_through) + ", the last day imported."
      : null,
    "Each payment counts in the month it was paid. A yearly membership counts in full that month. Payments made in TeamUp aren't in the app, so they aren't counted here.",
    m.money?.fees_unknown
      ? "Stripe's fee is missing for " + plural(m.money.fees_unknown, "payment") + ", so the total is a little high."
      : null,
  ].filter(Boolean);
}

const paidFor = (m) =>
  m.money?.categories.length
    ? "By type, after refunds and fees: " +
      m.money.categories.map((c) => c.name + " " + signed(c.net_cents)).join(", ") + "."
    : "";

export function boardSummaryText(r) {
  const [m, before, year] = r.months;
  const lines = ["SF Tsunami board summary, " + monthName(m.month)];
  for (const [title, rows] of sections(r.months)) {
    lines.push("", title);
    for (const [label, value] of rows) {
      lines.push(
        label + ": " + value(m) + " (" + monthName(before.month) + ": " + value(before) + ", " +
          monthName(year.month) + ": " + value(year) + ")",
      );
    }
    if (title === "Money" && paidFor(m)) lines.push(paidFor(m));
  }
  lines.push("", ...notes(r));
  if (r.good_thing) lines.push("", "One good thing", r.good_thing);
  return lines.join("\n");
}

function table(title, rows, months) {
  return h(
    "div",
    { class: "scrollx", tabindex: "0", role: "region", "aria-label": title },
    h(
      "table",
      { class: "mini board-table", "aria-label": title },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", { scope: "col" }, h("span", { class: "sr", text: "Figure" })),
          months.map((m) => h("th", { scope: "col", text: monthName(m.month, { month: "short" }) })),
        ),
      ),
      h(
        "tbody",
        {},
        rows.map(([label, value]) =>
          h("tr", {}, h("th", { scope: "row", text: label }), months.map((m) => h("td", { text: value(m) })))
        ),
      ),
    ),
  );
}

// What's typed but not saved, by month: the screen is drawn again on every refresh.
const typed = {};

export function boardSummaryView(r, month, today, changeMonth, act) {
  const m = r.months[0];
  const options = Array.from({ length: 13 }, (_, back) => monthBack(today, back));
  const words = h("textarea", {
    id: "good_thing",
    maxlength: 500,
    rows: 3,
    text: typed[month] ?? r.good_thing ?? "",
    oninput: (event) => typed[month] = event.target.value,
  });
  return [
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Board summary" }),
      h("p", {
        class: "sub",
        text: "Print or email one month of club figures for the board.",
      }),
      h(
        "label",
        { class: "f" },
        "Month",
        h(
          "select",
          { onchange: (event) => changeMonth(event.target.value) },
          options.map((value, back) =>
            h("option", { value, text: monthName(value) + (back ? "" : " so far"), selected: value === month })
          ),
        ),
      ),
      h("label", { class: "f" }, "One good thing that happened to the team, for the end of the page", words),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save",
          onclick: () =>
            act(async () => {
              await rpc("admin_save_good_thing", { p_month: month, p_text: words.value });
              delete typed[month];
            }, "Saved."),
        }),
      ),
    ),
    h(
      "section",
      { class: "panel print-page", id: "board-summary" },
      h("h2", { text: "SF Tsunami, " + monthName(m.month) }),
      sections(r.months).map(([title, rows]) => [
        h("h3", { text: title }),
        table(title, rows, r.months),
        title === "Money" && paidFor(m) ? h("p", { class: "muted", text: paidFor(m) }) : null,
      ]),
      notes(r).map((text) => h("p", { class: "muted", text })),
      r.good_thing ? [h("h3", { text: "One good thing" }), h("p", { class: "good-thing", text: r.good_thing })] : null,
      h(
        "div",
        { class: "row end no-print" },
        h("button", {
          class: "btn",
          text: "Copy as text",
          onclick: () => copyText(boardSummaryText(r), "Copied. Paste it into an email."),
        }),
        h("button", { class: "btn primary", text: "Print or save as PDF", onclick: () => window.print() }),
      ),
    ),
  ];
}
