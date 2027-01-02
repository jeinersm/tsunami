// @ts-check
// Club tools Payments, including failed renewals, outstanding charges, and refund dialogs.
import { findPeople } from "./coach-shared.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { allRows, client as sb, fn, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  explain,
  F,
  h,
  liveList,
  loading,
  money,
  ms,
  pacificDate,
  plural,
  redrawList,
  shortDate,
  upcomingTime,
} from "./view-helpers.js?v=__BUILD__";

export async function readCoachPayments() {
  let failedPaymentsError = false, coachOwedError = false;
  const [paymentsList, failedPayments, coachOwed] = await Promise.all([
    allRows(() =>
      sb.from("payment_list").select("*").order("created_at", { ascending: false }).order("id", { ascending: false })
    ),
    rpc("coach_failed_payments", { p_days: 90 }).catch(() => {
      failedPaymentsError = true;
      return [];
    }),
    rpc("coach_owed").catch(() => {
      coachOwedError = true;
      return [];
    }),
  ]);
  return {
    paymentsList,
    failedPayments: failedPayments || [],
    coachOwed: coachOwed || [],
    failedPaymentsError,
    coachOwedError,
  };
}

const PAY_STATUS = [["all", "All"], ["paid", "Paid"], ["partly_refunded", "Partially refunded"], [
  "refunded",
  "Refunded",
]];
const payKind = (x) =>
  x.kind === "membership" ? "Membership" : x.kind === "tournament" ? "Tournament" : x.practice_id ? "Signup" : x.kind;

export function createCoachPayments({ act, modal, render, toast, owedButtons, invalidatePayments, invalidateMembers }) {
  let query = "", filter = "all", practiceDate = "";
  const refundRequests = new Map();

  function reset() {
    query = "";
    filter = "all";
    practiceDate = "";
    refundRequests.clear();
  }

  function payRows(paymentsList) {
    if (paymentsList === null) return loading("Loading payments…");
    const search = query.trim().toLowerCase().replace(/^#/, "");
    const { found: list, note } = findPeople(
      paymentsList.filter((x) =>
        (filter === "all" || x.status === filter) &&
        (!practiceDate || (x.practice_starts_at && pacificDate(ms(x.practice_starts_at)) === practiceDate))
      ),
      search,
      (x) =>
        !search ||
        [x.name, x.email, x.description, x.practice_title, String(x.receipt_no)].some((v) =>
          v && String(v).toLowerCase().includes(search)
        ),
      (x) => x.name,
      () => redrawList("paylist", () => payRows(paymentsList)),
    );
    const got = list.reduce((a, x) => a + x.amount_cents, 0), back = list.reduce((a, x) => a + x.refunded_cents, 0);
    return [
      note,
      h(
        "div",
        { class: "totals" },
        h("span", {}, "Collected ", h("b", { text: money(got) })),
        h("span", {}, "Refunded ", h("b", { text: money(back) })),
        h("span", {}, "Net ", h("b", { text: money(got - back) })),
        h("small", { class: "muted", text: plural(list.length, "payment") }),
      ),
      list.length
        ? h(
          "div",
          { class: "list" },
          list.map((x) => {
            const back = x.refunded_cents + (x.credit_refunded_cents || 0), left = x.amount_cents - back;
            const chip = x.status === "refunded"
              ? ["Refunded", "bad"]
              : x.status === "partly_refunded"
              ? ["Refunded " + money(back), "warn"]
              : ["Paid", "good"];
            return h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: "#" + x.receipt_no + " · " + (x.name || x.email) + " · " + money(x.amount_cents) }),
                h("small", {
                  text: [
                    shortDate(ms(x.created_at)),
                    payKind(x),
                    x.practice_starts_at
                      ? (x.practice_title || "") + " " + F(ms(x.practice_starts_at), { month: "short", day: "numeric" })
                      : x.description,
                  ].filter(Boolean).join(" · "),
                }),
              ),
              h(
                "span",
                { class: "row" },
                h("span", { class: "chip " + chip[1], text: chip[0] }),
                x.receipt_url
                  ? h("a", { class: "btn sm", href: x.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" })
                  : null,
                left > 0
                  ? h("button", {
                    class: "btn sm",
                    text: "Refund",
                    onclick: () => x.kind === "pack" ? packRefundDialog({ payment: x.id, row: x }) : refundDialog(x),
                  })
                  : null,
              ),
            );
          }),
        )
        : h("div", {
          class: "empty",
          text: paymentsList.length ? "No payments match. Try another filter." : "No payments yet.",
        }),
    ];
  }
  // Membership renewals that failed: Stripe retries them for a week or two, then cancels the membership.
  function failedPaymentsPanel(rows, now) {
    if (!rows.length) return null;
    const date = (x) => F(ms(x), { month: "short", day: "numeric" });
    const state = (f) =>
      f.status === "paid"
        ? h("span", { class: "chip good", text: "Paid " + date(f.resolved_at) })
        : f.status === "gave_up"
        ? h("span", { class: "chip bad", text: "Retries ended " + date(f.resolved_at) + " · membership ended" })
        : h("span", {
          class: "chip warn",
          text: f.next_attempt_at
            ? "Retrying · next try " + date(f.next_attempt_at)
            : "Not retrying · they need to pay in Manage billing",
        });
    const retrying = rows.filter((f) => f.status === "retrying").length;
    return h(
      "section",
      { class: "panel", id: "failed-payments" },
      h("h2", { text: "Failed membership payments" }),
      explain(
        retrying
          ? plural(retrying, "membership") + " still being retried by Stripe."
          : "Stripe has stopped retrying these.",
        "Stripe retries a failed renewal for a week or two, then cancels the membership. The membership stops covering practices a day after the payment fails, and starts again when a payment goes through. The member gets an email with a link to update their card.",
      ),
      h(
        "div",
        { class: "list" },
        rows.map((f) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", {
                text: (f.name || f.email || "Unknown member") + " · " + (f.plan || "Membership") + " · " +
                  money(f.amount_cents),
              }),
              h("small", {
                text: "Failed " + date(f.first_failed_at) +
                  (f.attempts > 1 ? " · " + plural(f.attempts, "attempt") + ", last " + date(f.last_failed_at) : "") +
                  (f.status === "retrying"
                    ? (f.covered_until && ms(f.covered_until) > now
                      ? " · covered until " + upcomingTime(ms(f.covered_until), now)
                      : " · not covering practices")
                    : "") +
                  (f.reason ? " · " + f.reason : "") + (f.email && f.name ? " · " + f.email : ""),
              }),
            ),
            state(f),
          )
        ),
      ),
    );
  }
  function owedPanel(rows) {
    if (!rows.length) return null;
    const total = rows.reduce((a, o) => a + o.amount_cents, 0);
    return h(
      "section",
      { class: "panel", id: "owed" },
      h("h2", { text: "Still owed" }),
      explain(
        plural(rows.length, "player") + (rows.length === 1 ? " owes " : " owe ") + money(total) + ".",
        "They were added after a session. They see a Pay button in the app, and can't sign up for more until it's paid or waived.",
      ),
      h(
        "div",
        { class: "list" },
        rows.map((o) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: (o.name || o.email) + " · " + money(o.amount_cents) }),
              h("small", {
                text: o.label + (o.added_by_name ? " · added by " + o.added_by_name : "") + " · " +
                  F(ms(o.owed_since), { month: "short", day: "numeric" }) + (o.card_ok ? " · card on file" : ""),
              }),
            ),
            h("div", { class: "btns" }, owedButtons(o.signup_id, o.card_ok, o.name || o.email)),
          )
        ),
      ),
    );
  }
  function view({
    paymentsList,
    failedPayments = [],
    coachOwed = [],
    failedPaymentsError = false,
    coachOwedError = false,
    now,
  }) {
    const draw = () => payRows(paymentsList);
    const missing = [coachOwedError && "owed charges", failedPaymentsError && "failed renewals"].filter(Boolean);
    return [
      missing.length
        ? h(
          "div",
          { class: "banner", role: "alert" },
          h("b", { text: "Couldn't load " + missing.join(" or ") + "." }),
          h("button", {
            class: "btn sm ghost",
            type: "button",
            text: "Retry",
            onclick: () => {
              invalidatePayments();
              render();
            },
          }),
        )
        : null,
      owedPanel(coachOwed),
      failedPaymentsPanel(failedPayments, now),
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Payments" }),
        h(
          "div",
          { class: "grid2" },
          h(
            "label",
            { class: "f" },
            "Search",
            h("input", {
              type: "search",
              id: "pay_search",
              value: query,
              placeholder: "Name, email or receipt #",
              oninput: (e) => {
                query = e.target.value;
                redrawList("paylist", draw);
              },
            }),
          ),
          h(
            "label",
            { class: "f" },
            "Practice date",
            h("input", {
              type: "date",
              id: "pay_date",
              value: practiceDate,
              onchange: (e) => {
                practiceDate = e.target.value;
                redrawList("paylist", draw);
              },
            }),
          ),
        ),
        h(
          "div",
          { class: "filters", role: "group", "aria-label": "Status" },
          PAY_STATUS.map(([k, t]) =>
            h("button", {
              class: "fchip",
              "aria-pressed": filter === k,
              text: t,
              onclick: () => {
                filter = k;
                render();
              },
            })
          ),
          practiceDate
            ? h("button", {
              class: "fchip",
              text: "Clear date",
              onclick: () => {
                practiceDate = "";
                render();
              },
            })
            : null,
        ),
        liveList("paylist", draw),
        h("p", { class: "muted", text: "Refunds made in the Stripe dashboard show up here too." }),
      ),
    ];
  }
  function refundDialog(x, left = x.amount_cents - x.refunded_cents - (x.credit_refunded_cents || 0)) {
    const v = { amount: String(left / 100), note: "" };
    const close = modal([
      h("h3", { text: "Refund #" + x.receipt_no }),
      h("p", {
        text: (x.name || x.email) + " paid " + money(x.amount_cents) +
          (x.refunded_cents ? ", " + money(x.refunded_cents) + " already refunded" : "") +
          (x.credit_refunded_cents ? ", " + money(x.credit_refunded_cents) + " refunded as account credit" : "") + ".",
      }),
      h(
        "label",
        { class: "f" },
        "Amount to refund ($, up to " + money(left) + ")",
        h("input", {
          type: "number",
          id: "r_amount",
          min: "0.5",
          step: "0.01",
          max: String(left / 100),
          value: v.amount,
          oninput: (e) => {
            v.amount = e.target.value;
          },
        }),
      ),
      h(
        "label",
        { class: "f" },
        "Note for refunds as credit (optional; they see it)",
        h("input", {
          id: "r_note",
          maxLength: 500,
          oninput: (e) => {
            v.note = e.target.value;
          },
        }),
      ),
      x.practice_id
        ? h("p", {
          class: "muted",
          text:
            "This refunds the money and keeps them on the practice. To take them off, use Remove on the practice instead, which refunds them by your refund rules.",
        })
        : null,
      x.kind === "pack"
        ? h("p", {
          class: "muted",
          text: "The card refund for this pack failed, so " + money(left) +
            " is still owed. The sessions are already off their account.",
        })
        : null,
      x.kind === "membership"
        ? h("p", {
          class: "muted",
          text:
            "This refunds the money but doesn't end the membership. They can cancel a Monthly or Quarterly one under Manage billing. You can end an Annual one from their page in Members.",
        })
        : null,
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn",
          text: "Refund as credit",
          onclick: () => {
            // 029: account credit instead of the card. Nothing goes to Stripe; it pays for their next bookings.
            const cents = Math.round(+v.amount * 100);
            if (!(cents > 0) || cents > left) {
              showProblem("Enter an amount up to " + money(left) + ".", "r_amount");
              return;
            }
            act(
              async () => {
                const r = await rpc("coach_refund_as_credit", {
                  p_payment: x.id,
                  p_cents: cents,
                  p_note: v.note.trim(),
                });
                invalidatePayments();
                return r;
              },
              () => "Refunded " + money(cents) + " as account credit.",
              { close, closeIfUnsure: true },
            );
          },
        }),
        h("button", {
          class: "btn primary",
          text: "Refund",
          onclick: () => {
            const cents = Math.round(+v.amount * 100);
            if (!(cents > 0) || cents > left) {
              showProblem("Enter an amount up to " + money(left) + ".", "r_amount");
              return;
            }
            act(
              async () => {
                const key = x.id + ":" + cents;
                const requestId = refundRequests.get(key) || crypto.randomUUID();
                refundRequests.set(key, requestId);
                let retry = false;
                try {
                  return await fn("refund-payment", { payment_id: x.id, amount_cents: cents, request_id: requestId });
                } catch (error) {
                  retry = error.lost || error.extra?.retry_same_request;
                  throw error;
                } finally {
                  if (!retry && refundRequests.get(key) === requestId) refundRequests.delete(key);
                  invalidatePayments();
                }
              },
              (r) =>
                r && r.pending
                  ? "Refund of " + money((r && r.amount) || cents) + " accepted by Stripe and still processing."
                  : "Refunded " + money((r && r.amount) || cents) + ". Stripe emails the receipt.",
              { close, closeIfUnsure: true },
            );
          },
        }),
      ),
    ]);
  }
  // 031: a bootcamp pack is refunded pro-rata. The database works out the unused sessions' share of what they paid, and
  // those sessions come off their account; the admin only picks card or account credit.
  async function packRefundDialog(ref) {
    let q;
    try {
      q = await rpc("coach_pack_refund_quote", { p_credit: ref.credit || null, p_payment: ref.payment || null });
    } catch (e) {
      toast(e.message, true);
      return;
    }
    // Already refunded, but Stripe could not get the card's share to them: what is left is an amount, not sessions.
    if (ref.row && q.failed_cents > 0) {
      refundDialog(ref.row, q.failed_cents);
      return;
    }
    const gone = (r) => {
      invalidatePayments();
      invalidateMembers();
      return r;
    };
    const what = (card, credit, back) =>
      [card ? money(card) + back + " to their card" : "", credit ? money(credit) + back + " as account credit" : ""]
        .filter(Boolean).join(" and ");
    const done = (r) =>
      "Refunded " + what(r.card_cents, r.credit_cents, "") + ". " + plural(r.sessions, "unused session") +
      " taken back.";
    const close = modal([
      h("h3", { text: "Refund " + (q.label || "the bootcamp pack") }),
      q.problem ? h("p", { text: q.problem }) : [
        h("p", {
          text: q.name + " has " + q.unused + " of " + q.sessions +
            " sessions unused (not used or booked). A refund gives back that share of what they paid, and those sessions come off their account.",
        }),
        h("p", { text: "Refund: " + what(q.card_cents, q.credit_cents, " back") + "." }),
        q.pending
          ? h("p", { class: "muted", text: "A card refund is in progress. Retry to check its status." })
          : q.card_cents
          ? h("p", {
            class: "muted",
            text: "Or refund all " + money(q.card_cents + q.credit_cents) + " as account credit.",
          })
          : null,
      ],
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        q.problem || q.pending ? null : h("button", {
          class: q.card_cents ? "btn" : "btn primary",
          text: "Refund as credit",
          onclick: () => {
            close();
            act(async () => gone(await rpc("coach_refund_pack_as_credit", { p_purchase: q.purchase_id })), done);
          },
        }),
        q.problem || (!q.pending && !q.card_cents) ? null : h("button", {
          class: "btn primary",
          text: q.pending ? "Retry refund" : "Refund",
          onclick: () => {
            close();
            act(async () => gone(await fn("refund-payment", { pack_purchase_id: q.purchase_id })), done);
          },
        }),
      ),
    ]);
  }

  return { view, packRefundDialog, reset };
}
