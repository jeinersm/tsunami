// @ts-check
import { F, fill, h, money, ms, shortDate, tm } from "./view-helpers.js?v=__BUILD__";

// A person's whole history (020): every session booked here and, before the switch, in TeamUp, and every payment in
// both. Players see their own on the Account page; coaches see anyone's in Members. One block, so both read the same.
const HSTATUS = { came: "good", booked: "blue", "no-show": "warn", "late cancel": "warn", "awaiting payment": "warn" };
// What each status code reads as. The codes stay the database's own; "came" reads as "Attended" (035).
const HLABEL = {
  came: "Attended",
  booked: "Signed up",
  "no-show": "No-show",
  "late cancel": "Late cancel",
  cancelled: "Canceled",
  "awaiting payment": "Awaiting payment",
  waitlist: "Waitlist",
};
const PAID_WITH = {
  membership: "Membership",
  stripe: "Card",
  manual: "Paid the club directly",
  free: "Free",
  comp: "Complimentary",
  credit: "Credit",
  teamup: "Signed up in TeamUp",
};
const HFILTERS = [["all", "All"], ["came", "Attended"], ["cancels", "Cancels"], ["no-show", "No-shows"], [
  "booked",
  "Upcoming",
]];
const hdt = (msv) => F(msv, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + " · " + tm(msv);
const histMatch = (f, x) =>
  f === "all" || (f === "cancels" ? x.status === "cancelled" || x.status === "late cancel" : x.status === f);
// `more` adds something under a session, such as the player's own team.
export function sessionsBlock(hist, st, redraw, more = (_session) => null) {
  const t = hist.totals || {};
  const rows = (hist.sessions || []).filter((x) => histMatch(st.filter, x));
  const stat = (n, label) => h("div", {}, h("b", { text: n }), h("span", { text: label }));
  return [
    h(
      "div",
      { class: "stat four" },
      stat(String(t.came || 0), "Attended"),
      stat(t.first_came ? F(ms(t.first_came), { month: "short", year: "numeric" }) : "—", "Since"),
      stat(String(t.late_cancels || 0), "Late cancels"),
      stat(String(t.no_shows || 0), "No-shows"),
    ),
    h(
      "div",
      { class: "seg", role: "group", "aria-label": "Filter sessions" },
      HFILTERS.map(([k, l]) =>
        h("button", {
          text: l,
          "aria-pressed": st.filter === k,
          onclick: () => {
            st.filter = k;
            st.shown = 25;
            redraw();
          },
        })
      ),
    ),
    rows.length
      ? h(
        "div",
        { class: "list" },
        rows.slice(0, st.shown).map((x) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: x.what }),
              h("small", {
                text: [
                  hdt(ms(x.starts_at)),
                  x.venue,
                  x.role === "goalie" ? "Goalie" : null,
                  PAID_WITH[x.paid_with] || x.paid_with,
                ].filter(Boolean).join(" · "),
              }),
              more(x),
            ),
            h(
              "span",
              { class: "row" },
              x.source === "teamup" ? h("span", { class: "chip", text: "TeamUp" }) : null,
              x.refund_status === "pending" ? h("span", { class: "chip warn", text: "Refund pending" }) : null,
              x.refund_status === "failed"
                ? h("span", { class: "chip warn", text: "Refund failed · contact the club" })
                : null,
              h("span", { class: "chip " + (HSTATUS[x.status] || ""), text: HLABEL[x.status] || x.status }),
            ),
          )
        ),
      )
      : h("div", {
        class: "empty",
        text: hist.sessions?.length
          ? "Nothing here yet. Try another filter."
          : "No practices yet. They'll show up here after the first one.",
      }),
    rows.length > st.shown
      ? h("button", {
        class: "link",
        text: "Show more (" + (rows.length - st.shown) + " more)",
        onclick: () => {
          st.shown += 50;
          redraw();
        },
      })
      : null,
  ].filter(Boolean);
}
export function payRow(x) {
  // A refund that failed after Stripe accepted it has a second line, which takes the first one back.
  const refund = x.kind === "refund", failed = x.status === "failed", undone = refund && x.amount_cents > 0;
  return h(
    "div",
    { class: "li" },
    h(
      "div",
      {},
      h("b", { text: x.description || (x.kind === "membership" ? "Membership" : refund ? "Refund" : "Practice") }),
      h("small", { text: x.at ? shortDate(ms(x.at)) : "" }),
    ),
    h(
      "div",
      { class: "row wrap" },
      x.source === "teamup" ? h("span", { class: "chip", text: "TeamUp" }) : null,
      h("b", { text: (x.amount_cents < 0 ? "−" : "") + money(Math.abs(x.amount_cents)) }),
      h("span", {
        class: "chip " + (undone || (failed && !refund) ? "warn" : refund ? "blue" : "good"),
        text: undone ? "Refund failed" : refund ? "Refunded" : failed ? "Failed" : "Paid",
      }),
      x.refunded_cents > 0 ? h("span", { class: "chip blue", text: money(x.refunded_cents) + " refunded" }) : null,
      x.receipt_url ? h("a", { href: x.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" }) : null,
    ),
  );
}
export function teamupMemberships(hist) {
  const ms_ = hist.teamup_memberships || [];
  return ms_.length
    ? h(
      "details",
      {},
      h("summary", { text: "TeamUp memberships (" + ms_.length + ")" }),
      h(
        "div",
        { class: "list" },
        ms_.map((m) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: m.membership }),
              h("small", {
                text: [
                  m.start_date ? "From " + shortDate(Date.parse(m.start_date + "T12:00:00Z")) : null,
                  m.expiration_date ? "until " + shortDate(Date.parse(m.expiration_date + "T12:00:00Z")) : null,
                ].filter(Boolean).join(" "),
              }),
            ),
            h("span", { class: "chip", text: m.status || "" }),
          )
        ),
      ),
    )
    : null;
}
// Credit entries shown in both the player’s Account and the Coach member detail.
const CREDIT_REASON = {
  added: "Added by Tsunami",
  removed: "Removed by Tsunami",
  refund: "Refund as credit",
  used: "Used",
  returned: "Returned",
};
const signedMoney = (c) => (c < 0 ? "−" : "+") + money(Math.abs(c));
export function creditEntries(c) {
  return h(
    "div",
    { class: "list" },
    c.entries.map((e) =>
      h(
        "div",
        { class: "li" },
        h(
          "div",
          {},
          h("b", { text: e.note || CREDIT_REASON[e.reason] || e.reason }),
          h("small", { text: [shortDate(ms(e.created_at)), CREDIT_REASON[e.reason]].filter(Boolean).join(" · ") }),
        ),
        h("b", { class: e.cents < 0 ? "neg" : "pos", text: signedMoney(e.cents) }),
      )
    ),
  );
}

// Coaches: a member's whole history (Members), or a TeamUp person's (TeamUp tab), loaded when they open it. Both come
// back in the same shape (020, 021), with no limit on how many sessions.
export function historyInto(box, load) {
  fill(box, h("small", { text: "Loading…" }));
  load().then((hist) => {
    const st = { filter: "all", shown: 25 }, pay = { shown: 25 };
    const t = hist.totals || {}, pays = hist.payments || [];
    const draw = () =>
      fill(
        box,
        ...sessionsBlock(hist, st, draw),
        h("h4", { text: "Payments" }),
        h("p", {
          class: "muted",
          text: money(t.paid_cents || 0) + " paid · " + money(t.refunded_cents || 0) + " refunded" +
            (pays.some((x) => x.source === "teamup") ? " (here and in TeamUp)" : ""),
        }),
        pays.length
          ? h("div", { class: "list" }, pays.slice(0, pay.shown).map(payRow))
          : h("div", { class: "empty", text: "No payments yet." }),
        ...(pays.length > pay.shown
          ? [
            h("button", {
              class: "link",
              text: "Show more payments (" + (pays.length - pay.shown) + " more)",
              onclick: () => {
                pay.shown += 50;
                draw();
              },
            }),
          ]
          : []),
        ...[teamupMemberships(hist)].filter(Boolean),
      );
    draw();
  }).catch((er) => fill(box, h("small", { text: er.message })));
}
