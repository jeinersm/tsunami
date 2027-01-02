// @ts-check
// Coach Reports loaders, charts, tables, and exports. The shell selects the reports each staff role can access.
import { pacificToUtc } from "./practice-scheduling.js?v=__BUILD__";
import { allRows, client as sb, fn, logExport, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  downloadCsv,
  dropList,
  dt,
  explain,
  F,
  h,
  isoDay,
  loading,
  money,
  ms,
  plural,
  reportDayText,
  tm,
} from "./view-helpers.js?v=__BUILD__";

const REPORTS = [
  ["problems", "Problems", "Items to review and payment sync"],
  ["cases", "Player problems", "People who need help, and why people were stopped"],
  ["money", "Money", "Revenue and refunds"],
  ["treasurer", "Treasurer (501c3)", "Financial aid, deferred revenue and practice costs"],
  ["board", "Board summary", "One month of attendance, money and new players, to share with the board"],
  ["attendance", "Attendance", "Attendance by week and session"],
  ["members", "Members", "Renewals, birthdays, account credit and pauses"],
  ["feedback", "Questions and concerns", "Messages that members sent to the board"],
  ["volunteers", "Volunteers", "Finished shifts and ABC certificates"],
  ["activity", "Activity", "Who changed, opened or downloaded what"],
];
const SWITCHED = { volunteers: "volunteer_ledger", feedback: "member_feedback" };
const dollars = (c) => (c / 100).toFixed(2);

function monthMoneyStatus(checks, problems, now, failedAt) {
  if (!checks) return "Couldn't load the money checks.";
  if (
    problems.some((p) => p.kind === "job_failed" && p.message.includes('"money-check"')) ||
    (failedAt && !checks.some((c) => ms(c.ran_at) > failedAt))
  ) return "A recent money check failed.";
  if (!checks.length) return "The money check hasn't run yet.";

  const today = isoDay(now);
  const monthStart = pacificToUtc(today.slice(0, 7) + "-01", "00:00");
  const todayStart = pacificToUtc(today, "00:00");
  // A check compares the last `days` of payments and leaves the newest ten minutes for the next run.
  // The stored finish time minus the lookback is a conservative start for each run's coverage.
  const windows = checks.map((c) => {
    const ran = ms(c.ran_at);
    return { start: ran - c.days * 864e5, end: ran - 10 * 60e3, problems: c.problems };
  }).filter((c) => c.end > monthStart && c.start < c.end && c.end <= now)
    .sort((a, b) => a.start - b.start);
  if (windows.some((c) => c.problems > 0)) return "A money check found a problem this month.";

  let covered = monthStart;
  for (const c of windows) {
    if (c.start > covered || c.problems !== 0) continue;
    covered = Math.max(covered, c.end);
  }
  return !windows.length || covered < todayStart || covered === monthStart ||
      problems.some((p) => p.kind === "money_check_stale")
    ? "Money checks haven't covered the whole month so far."
    : "Every payment matched this month.";
}

export function createCoachReports(
  { act, ask, modal, render, refresh, toast, stripeMode, kindName, invalidate, isCurrent, featureOn },
) {
  let selectedView = "problems",
    period = "this_year",
    subject = null,
    subjectName = "",
    sensitive = false,
    treasurer,
    board,
    boardMonth = null,
    radar,
    volunteers,
    feedback,
    cases,
    offStripe,
    failedMoneyCheckAt = 0;

  function reset() {
    selectedView = "problems";
    period = "this_year";
    boardMonth = null;
    subject = null;
    subjectName = "";
    sensitive = false;
    failedMoneyCheckAt = 0;
  }

  function reload() {
    invalidate();
    render();
    refresh();
  }

  function showActivity(id, name) {
    selectedView = "activity";
    subject = id;
    subjectName = name;
    sensitive = false;
    invalidate();
  }

  function showProblems() {
    selectedView = "problems";
    invalidate();
  }

  const stripeObjUrl = (id) =>
    "https://dashboard.stripe.com/" + (stripeMode === "live" ? "" : "test/") +
    (/^evt_/.test(id)
      ? "events/"
      : /^in_/.test(id)
      ? "invoices/"
      : /^cus_/.test(id)
      ? "customers/"
      : /^sub_/.test(id)
      ? "subscriptions/"
      : "payments/") +
    id;
  function moneyRange(now) {
    const today = isoDay(now), y = +today.slice(0, 4), m = +today.slice(5, 7);
    if (period === "last_year") return [(y - 1) + "-01-01", (y - 1) + "-12-31"];
    if (period === "last_12") {
      const back = m - 11, yy = back < 1 ? y - 1 : y, mm = back < 1 ? back + 12 : back;
      return [yy + "-" + String(mm).padStart(2, "0") + "-01", today];
    }
    return [y + "-01-01", today];
  }
  async function read(now, view = selectedView) {
    if (view === "money") {
      const [from, to] = moneyRange(now);
      const outside = featureOn("off_stripe_ledger")
        ? import("./off-stripe.js?v=__BUILD__").then((m) => (offStripe = m).readOffStripe(from, to))
        : null;
      return { from, to, report: await rpc("coach_money_report", { p_from: from, p_to: to }), outside: await outside };
    }
    if (view === "volunteers") {
      volunteers ||= await import("./volunteers.js?v=__BUILD__");
      return volunteers.readRecord(...moneyRange(now));
    }
    if (view === "feedback") {
      feedback ||= await import("./feedback.js?v=__BUILD__");
      return { rows: await feedback.readFeedback() };
    }
    if (view === "cases") {
      cases ||= await import("./player-problems.js?v=__BUILD__");
      return cases.readPlayerProblems();
    }
    if (view === "treasurer") {
      treasurer ||= await import("./treasurer-reports.js?v=__BUILD__");
      return treasurer.readTreasurer(...moneyRange(now));
    }
    if (view === "board") {
      board ||= await import("./board-summary.js?v=__BUILD__");
      const today = isoDay(now), month = boardMonth || board.monthBack(today, 1);
      return { today, month, summary: await board.readBoardSummary(month) };
    }
    if (view === "attendance") {
      radar ||= await import("./checkin-radar.js?v=__BUILD__").catch(() => null);
      const [weeks, slots, sessions, quiet] = await Promise.all([
        rpc("coach_attendance_weeks", { p_weeks: 26 }),
        rpc("coach_attendance_slots", { p_days: 90 }),
        rpc("coach_attendance_sessions", { p_weeks: 26 }),
        radar?.readRadar(),
      ]);
      return { weeks: weeks || [], slots: slots || [], sessions: sessions || [], quiet };
    }
    if (view === "members") {
      const [renewals, birthdays, balances, pauses] = await Promise.all([
        rpc("coach_renewals", { p_days: 30 }),
        rpc("coach_birthdays", { p_days: 14 }),
        rpc("coach_credit_balances"),
        rpc("coach_pauses", { p_user: null }),
      ]);
      return { renewals: renewals || [], birthdays: birthdays || [], balances: balances || [], pauses: pauses || [] };
    }
    if (view === "activity") {
      const rows = await rpc("coach_activity", {
        p_user: subject,
        p_before: null,
        p_limit: 100,
        p_sensitive: sensitive,
      });
      return { rows, more: rows.length === 100 };
    }
    const [problems, checks, packHolds, appErrors, waiting, messages] = await Promise.all([
      rpc("coach_problems"),
      rpc("coach_money_checks", { p_limit: 100 }).catch(() => null),
      rpc("coach_pack_checkout_holds").catch(() => null),
      rpc("coach_app_errors"),
      rpc("admin_problem_cases").catch(() => null),
      featureOn("member_feedback") ? rpc("admin_feedback").catch(() => null) : null,
    ]);
    return {
      problems: problems || [],
      checks,
      checkAsOf: now,
      packHolds,
      // Reports from players are cases now, with the people who asked for help.
      appErrors: (appErrors || []).filter((e) => e.kind !== "note"),
      waiting: (waiting || []).filter((c) => !c.closed_at).length,
      unread: (messages || []).filter((f) => !f.done_on).length,
    };
  }
  function view(report) {
    const list = h(
      "div",
      { class: "reports", role: "group", "aria-label": "Report" },
      dropList(
        "Report: " + REPORTS.find(([k]) => k === selectedView)[1],
        false,
        REPORTS.filter(([k]) => !SWITCHED[k] || featureOn(SWITCHED[k])).map(([k, t, about]) =>
          h(
            "button",
            {
              "aria-pressed": selectedView === k,
              onclick: () => {
                if (selectedView === k) return;
                selectedView = k;
                reload();
              },
            },
            h("b", { text: t }),
            h("small", { text: about }),
          )
        ),
      ),
    );
    const body = report ? sections[selectedView](report) : [loading("Loading…")];
    return [list, ...body];
  }
  // 032: renewals and endings in the next 30 days, birthdays in the next 14 (never the year), account credit, pauses.
  function membersReport(r) {
    const li = (name, line, right) =>
      h("div", { class: "li" }, h("div", {}, h("b", { text: name }), h("small", { text: line })), right || null);
    const total = r.balances.reduce((a, b) => a + b.balance_cents, 0);
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Renewals coming up" }),
        h("p", {
          class: "sub",
          text: "The next 30 days, and what each renewal will charge.",
        }),
        r.renewals.length
          ? h(
            "div",
            { class: "list" },
            r.renewals.map((x) =>
              li(
                x.name,
                (x.plan || "Membership") + " · " + (x.ends ? "ends " : "renews ") + reportDayText(x.renews_on) +
                  (x.ends ? "" : " · " + money(x.amount_cents)),
              )
            ),
          )
          : h("div", { class: "empty", text: "None in the next 30 days." }),
      ),
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Birthdays" }),
        h("p", { class: "sub", text: "In the next 14 days." }),
        r.birthdays.length
          ? h(
            "div",
            { class: "list" },
            r.birthdays.map((x) =>
              li(
                x.name,
                x.month_day + " · " +
                  (x.days === 0 ? "Today" : x.days === 1 ? "Tomorrow" : "in " + plural(x.days, "day")),
              )
            ),
          )
          : h("div", { class: "empty", text: "None in the next 14 days." }),
      ),
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Account credit" }),
        h("p", {
          class: "sub",
          text: r.balances.length
            ? "Who has credit to spend. Total " + money(total) + "."
            : "Credit players can spend on practices.",
        }),
        r.balances.length
          ? h("div", { class: "list" }, r.balances.map((x) => li(x.name, "", h("b", { text: money(x.balance_cents) }))))
          : h("div", { class: "empty", text: "Nobody has account credit." }),
      ),
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Pauses" }),
        explain(
          "Current and upcoming pauses, and any from the last 60 days.",
          "To change a pause, open the member on the Members page.",
        ),
        r.pauses.length
          ? h(
            "div",
            { class: "list" },
            r.pauses.map((z) =>
              li(
                z.name,
                reportDayText(z.starts_on) + " – " + reportDayText(z.ends_on) + " · " + plural(z.shift_days, "day") +
                  (z.note ? " · " + z.note : ""),
              )
            ),
          )
          : h("div", { class: "empty", text: "No pauses." }),
      ),
    ];
  }
  function appErrorsReport(errors) {
    return h(
      "section",
      { class: "panel", id: "app-errors" },
      h("h2", { text: "App errors" }),
      explain(
        "When part of the app breaks on someone's phone.",
        "The app sends these by itself, without a name. They're deleted after 90 days.",
      ),
      errors.length
        ? h(
          "div",
          { class: "list" },
          errors.map((e) =>
            h(
              "div",
              { class: "li problem" },
              h(
                "div",
                {},
                h("span", {
                  class: "chip bad",
                  text: "Error",
                }),
                h("p", { text: e.message }),
                h("small", {
                  text: [
                    dt(ms(e.last_at)),
                    plural(e.times, "time"),
                    e.browser,
                    e.screen === "#" ? null : e.screen,
                  ].filter(Boolean).join(" · "),
                }),
                h(
                  "details",
                  {},
                  h("summary", { "data-k": "app-error:" + e.id, text: "Technical details" }),
                  h("pre", {
                    text: [e.place, "version " + (e.build || "not published"), e.details].filter(Boolean).join("\n"),
                  }),
                ),
              ),
            )
          ),
        )
        : h("div", { class: "empty", text: "No errors." }),
    );
  }
  function problemsReport({ problems: ps, checks, checkAsOf, packHolds, appErrors, waiting, unread }) {
    return [
      waiting
        ? h(
          "div",
          { class: "banner bad", id: "cases-waiting" },
          h("span", { text: plural(waiting, "player problem") + " to look at" }),
          h("button", {
            class: "btn sm",
            text: "Open",
            onclick: () => {
              selectedView = "cases";
              reload();
            },
          }),
        )
        : null,
      unread
        ? h(
          "div",
          { class: "banner info", id: "feedback-waiting" },
          h("span", { text: plural(unread, "message") + " from members for the board" }),
          h("button", {
            class: "btn sm",
            text: "Read",
            onclick: () => {
              selectedView = "feedback";
              reload();
            },
          }),
        )
        : null,
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Problems" }),
        explain(
          "Problems that someone needs to fix.",
          "These include payments that don't match Stripe, refunds that failed, and automatic jobs that stopped running.",
        ),
        ps.length
          ? h(
            "div",
            { class: "list" },
            ps.map((x) =>
              h(
                "div",
                { class: "li problem" },
                h(
                  "div",
                  {},
                  h("span", {
                    class: "chip " + (x.level === "bad" ? "bad" : "warn"),
                    text: x.level === "bad" ? "Needs review" : "Heads up",
                  }),
                  h("p", { text: x.message }),
                ),
                x.stripe_id
                  ? h(
                    "div",
                    { class: "row" },
                    h("a", {
                      class: "btn sm ghost",
                      href: stripeObjUrl(x.payment_intent || x.stripe_id),
                      target: "_blank",
                      rel: "noopener",
                      text: "Open in Stripe",
                    }),
                    h("button", { class: "btn sm", text: "Mark reviewed", onclick: () => reviewProblem(x) }),
                  )
                  : null,
              )
            ),
          )
          : packHolds?.length
          ? null
          : h("div", { class: "empty", text: "Nothing to review." }),
      ),
      packHolds === null || packHolds?.length ? packCheckoutReport(packHolds) : null,
      appErrorsReport(appErrors || []),
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Money check" }),
        explain(
          "Checks every night that the payments in the app match Stripe.",
          "Each check covers the last 3 days of charges and refunds. It also saves Stripe's fees for the treasurer.",
        ),
        h("p", { text: monthMoneyStatus(checks, ps, checkAsOf, failedMoneyCheckAt) }),
        checks?.length
          ? h(
            "div",
            { class: "list" },
            checks.slice(0, 5).map((c) =>
              h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", { text: dt(ms(c.ran_at)) }),
                  h("small", {
                    text: (c.ran_by_name === "nightly" ? "Nightly" : "Run by " + c.ran_by_name) + " · " +
                      plural(c.charges_checked, "charge") + " over " + plural(c.days, "day") +
                      (c.other_apps ? " · " + c.other_apps + " from other apps, like TeamUp" : ""),
                  }),
                ),
                h("span", {
                  class: "chip " + (c.problems ? "bad" : "good"),
                  text: c.problems ? plural(c.problems, "problem") : "All matched",
                }),
              )
            ),
          )
          : null,
        h(
          "div",
          { class: "row end" },
          h("button", {
            class: "btn primary",
            text: "Run the check now (last 30 days)",
            onclick: () => runMoneyCheck(30),
          }),
        ),
      ),
    ];
  }
  function packCheckoutReport(holds) {
    const content = holds === null
      ? h(
        "div",
        { class: "row" },
        h("p", { text: "Couldn't load the bootcamp checkout holds. Reload the page to try again." }),
        h("button", { class: "btn sm", text: "Retry", onclick: reload }),
      )
      : h(
        "div",
        { class: "list" },
        holds.map((hold) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: hold.name + " · " + hold.bootcamp }),
              h("small", { text: dt(ms(hold.held_since)) + " · " + money(hold.credit_cents) + " credit held" }),
            ),
            h("button", { class: "btn sm", text: "Review checkout", onclick: () => reviewPackHold(hold) }),
          )
        ),
      );
    return h("section", { class: "panel" }, h("h2", { text: "Bootcamp checkout holds" }), content);
  }

  function reviewPackHold(hold) {
    const review = (stripeCase) => {
      close();
      const body = stripeCase
        ? { purchase_id: hold.id, reservation_id: hold.reservation_id, stripe_case: stripeCase }
        : { purchase_id: hold.id };
      act(async () => {
        await fn("reconcile-pack-checkout", body);
        invalidate();
      }, "Checkout hold released. The player can try again.");
    };
    const release = h("button", {
      class: "btn",
      text: "Record confirmation and release",
      disabled: true,
      onclick: () => review(caseInput.value.trim()),
    });
    const caseInput = h("input", {
      maxlength: 100,
      oninput: (event) => {
        release.disabled = !/^[A-Za-z0-9_-]{6,100}$/.test(event.target.value.trim());
      },
    });
    const close = modal([
      h("h3", { text: "Review bootcamp checkout" }),
      h("p", {
        text:
          "Check Stripe for this purchase. If the player never paid, this ends the checkout, releases the hold and gives back any credit set aside for it.",
      }),
      h("p", {}, "Purchase ID ", h("code", { text: hold.id })),
      hold.reservation_id
        ? h("p", {}, "Stripe request key ", h("code", { text: "booking-checkout-" + hold.reservation_id }))
        : null,
      hold.session_id ? h("p", {}, "Stripe session ", h("code", { text: hold.session_id })) : null,
      hold.stripe_customer_id
        ? h("a", {
          href: stripeObjUrl(hold.stripe_customer_id),
          target: "_blank",
          rel: "noopener",
          text: "Open customer in Stripe",
        })
        : null,
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", { class: "btn primary", text: "Check Stripe", onclick: () => review() }),
      ),
      hold.can_record_absence
        ? h(
          "div",
          {},
          h("p", {
            text:
              "Use this only after Stripe support tells you they have no checkout with this reference. Finding nothing in your own search isn't enough. Enter their case ID to release the hold.",
          }),
          h("label", { class: "f" }, "Stripe support case ID", caseInput),
          h("div", { class: "row end" }, release),
        )
        : null,
    ]);
  }

  function runMoneyCheck(days) {
    act(
      async () => {
        try {
          const r = await fn("money-check", { days });
          failedMoneyCheckAt = 0;
          return r;
        } catch (error) {
          failedMoneyCheckAt = Date.now();
          throw error;
        } finally {
          invalidate();
        }
      },
      (r) =>
        "Checked " + plural(r.checked, "charge") +
        (r.problems.length ? ": " + plural(r.problems.length, "problem") + " to look at." : ": everything matches.") +
        (r.fees_updated ? " Saved " + plural(r.fees_updated, "fee") + "." : ""),
    );
  }
  function reviewProblem(x) {
    const v = { note: "" };
    const close = modal([
      h("h3", { text: "Mark reviewed" }),
      h("p", { text: x.message }),
      h(
        "label",
        { class: "f" },
        "What you found (for other admins)",
        h("input", {
          id: "review_note",
          placeholder: "For example: a TeamUp charge from before the switch",
          oninput: (e) => {
            v.note = e.target.value;
          },
        }),
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Cancel", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: "Mark reviewed",
          onclick: () => {
            act(
              async () => {
                await rpc("coach_review_money_problem", { p_stripe_id: x.stripe_id, p_note: v.note.trim() });
                invalidate();
              },
              "Marked. It won't be listed again.",
              { close },
            );
          },
        }),
      ),
    ]);
  }

  const PERIODS = [["this_year", "This year"], ["last_12", "Last 12 months"], ["last_year", "Last year"]];
  const DIRECT = "Paid to a coach"; // the database's name for a practice marked as paid in cash or Venmo
  const CATEGORIES = ["Practices", "Memberships", "Events", "Olympic Club", "Bootcamps", DIRECT, "Other"];
  const categoryName = (category) => category === DIRECT ? "Paid directly" : category;
  const monthName = (d) =>
    new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  function moneyReport(report) {
    const { from, to } = report;
    const rows = report.report || [];
    const sum = (k, f = () => true) => rows.filter(f).reduce((a, r) => a + r[k], 0);
    const stripe = (r) => r.category !== DIRECT;
    const months = [...new Set(rows.map((r) => r.month))].sort().reverse();
    const unknown = sum("fees_unknown");
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Money" }),
        explain(
          "App revenue by month and category.",
          "Net is what the club keeps after refunds and Stripe's fees.",
        ),
        h(
          "div",
          { class: "seg", role: "group", "aria-label": "Period" },
          PERIODS.map(([k, t]) =>
            h("button", {
              text: t,
              "aria-pressed": period === k,
              onclick: () => {
                period = k;
                reload();
              },
            })
          ),
        ),
        h(
          "div",
          { class: "stat four" },
          h("div", {}, h("b", { text: money(sum("gross_cents", stripe)) }), h("span", { text: "Paid in the app" })),
          h("div", {}, h("b", { text: money(sum("refunds_cents")) }), h("span", { text: "Refunded" })),
          h("div", {}, h("b", { text: money(sum("fees_cents")) }), h("span", { text: "Stripe fees" })),
          h("div", {}, h("b", { text: money(sum("net_cents", stripe)) }), h("span", { text: "Net" })),
        ),
        sum("gross_cents", (r) => !stripe(r))
          ? h("p", {
            class: "muted",
            text: "Plus " + money(sum("gross_cents", (r) => !stripe(r))) +
              " marked as paid directly (cash, Venmo), not through the app.",
          })
          : null,
        unknown
          ? h(
            "div",
            { class: "msg warn" },
            h("span", {
              text: plural(unknown, "payment") + " " + (unknown === 1 ? "doesn't" : "don't") +
                " have Stripe's fee yet, so the fees shown are a little low and the net a little high. ",
            }),
            h("button", {
              class: "linkish",
              text: "Fill them in (checks the last 90 days)",
              onclick: () => runMoneyCheck(90),
            }),
          )
          : null,
        h(
          "div",
          { class: "row wrap" },
          h("button", {
            class: "btn sm",
            disabled: !rows.length && !report.outside?.length,
            text: "Monthly totals (CSV)",
            onclick: () =>
              downloadCsv(
                "sf-tsunami-money-by-month-" + from + "-to-" + to + ".csv",
                ["Month", "What for", "Payments", "Paid", "Refunded", "Stripe fees", "Net"],
                rows.map((
                  r,
                ) => [
                  r.month.slice(0, 7),
                  categoryName(r.category),
                  r.payments,
                  dollars(r.gross_cents),
                  dollars(r.refunds_cents),
                  dollars(r.fees_cents),
                  dollars(r.net_cents),
                ]).concat(report.outside?.length ? offStripe.offStripeRows(report.outside) : []),
              ),
          }),
          h("button", {
            class: "btn sm",
            disabled: !rows.length,
            text: "Every payment (CSV)",
            onclick: () => downloadMoneyLines(report),
          }),
        ),
      ),
      report.outside ? offStripe.offStripePanel(report.outside, act) : null,
      ...(months.length
        ? months.map((mo) => {
          const mr = rows.filter((r) => r.month === mo).sort((a, b) =>
            CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)
          );
          return h(
            "section",
            { class: "panel" },
            h("h3", { text: monthName(mo) }),
            h(
              "div",
              { class: "list" },
              mr.map((r) =>
                h(
                  "div",
                  { class: "li fixed" },
                  h(
                    "div",
                    {},
                    h("b", { text: categoryName(r.category) }),
                    h("small", {
                      text: r.category === DIRECT ? plural(r.payments, "session") + " marked paid" : [
                        plural(r.payments, "payment") + " · " + money(r.gross_cents) + " paid",
                        r.refunds_cents > 0
                          ? money(r.refunds_cents) + " refunded"
                          : r.refunds_cents
                          ? money(-r.refunds_cents) + " back from failed refunds"
                          : "",
                        r.fees_cents ? money(r.fees_cents) + " fees" : "",
                      ].filter(Boolean).join(" · "),
                    }),
                  ),
                  h("b", { class: "num", text: money(r.net_cents) }),
                )
              ),
            ),
            h(
              "div",
              { class: "kv total" },
              h("span", { text: "Net through the app" }),
              h("b", { text: money(mr.filter(stripe).reduce((a, r) => a + r.net_cents, 0)) }),
            ),
          );
        })
        : [h("div", { class: "empty", text: "No payments in this period." })]),
    ];
  }
  async function downloadMoneyLines(report) {
    const { from, to } = report;
    try {
      const lines = await allRows(() =>
        sb.rpc("coach_money_lines", { p_from: from, p_to: to }).order("paid_at").order("stripe_id")
      );
      if (!isCurrent(report)) return;
      await logExport("payments", { from, to });
      downloadCsv(
        "sf-tsunami-payments-" + from + "-to-" + to + ".csv",
        ["Date", "Receipt", "Name", "What for", "Type", "Description", "Amount", "Stripe fee", "Stripe id"],
        lines.map((
          l,
        ) => [
          isoDay(ms(l.paid_at)),
          l.receipt_no,
          l.name,
          l.category,
          l.kind === "refund" ? "Refund" : l.kind === "membership" ? "Membership" : "Payment",
          l.description,
          dollars(l.amount_cents),
          l.fee_cents == null ? "" : dollars(l.fee_cents),
          l.stripe_id,
        ]),
      );
    } catch (e) {
      toast(e.message || "Couldn't download that. Check your connection and try again.", true);
    }
  }

  const SOURCES = { app: ["the app"], teamup: ["TeamUp"], both: ["the app", "TeamUp"] };
  function attendanceView(report) {
    // One bar per week: how many attended, sessions in the app or (before the switch) in TeamUp. The database counts a
    // session once, goalies included (TeamUp booked goalies as a class of their own), from migration 034.
    const weeks = report.weeks.map((r) => ({
      week: r.week,
      attended: r.attended || 0,
      sessions: r.sessions || 0,
      no_shows: r.no_shows || 0,
      late_cancels: r.late_cancels || 0,
      players: r.players || 0,
      spots: r.spots || 0,
      ofSpots: r.attended_of_spots || 0,
      waitlisted: r.waitlisted,
      sources: SOURCES[r.source] || [],
    })).sort((a, b) => (a.week < b.week ? -1 : 1));
    const last4 = weeks.slice(-5, -1).filter((w) => w.sessions); // the last 4 full weeks
    const sum = (f) => last4.reduce((a, w) => a + f(w), 0);
    const spots4 = sum((w) => w.spots);
    const filled = spots4 ? Math.round(100 * sum((w) => w.ofSpots) / spots4) : null;
    const wk = (d) =>
      new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    return [
      radar?.radarPanel(report.quiet, act, ask) || null,
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Attendance" }),
        explain(
          "How many players came each week for the last 26 weeks.",
          "Goalies and field players are counted together. Sessions before the switch come from TeamUp's history.",
        ),
        h(
          "div",
          { class: "stat" },
          h(
            "div",
            {},
            h("b", {
              text: last4.length ? String(Math.round(sum((w) => w.attended) / last4.length)) : "—",
            }),
            h("span", { text: "Attended per week (last 4 weeks)" }),
          ),
          h(
            "div",
            {},
            h("b", {
              text: last4.length ? (sum((w) => w.attended) / sum((w) => w.sessions)).toFixed(1) : "—",
            }),
            h("span", { text: "Average per session" }),
          ),
          h("div", {}, h("b", { text: filled == null ? "—" : filled + "%" }), h("span", { text: "Of spots filled" })),
        ),
        weekChart(weeks, wk),
        h(
          "details",
          {},
          h("summary", { text: "Week by week" }),
          h(
            "div",
            { class: "scrollx", tabindex: "0", role: "region", "aria-label": "Weeks, as a table" },
            h(
              "table",
              { class: "mini" },
              h(
                "thead",
                {},
                h(
                  "tr",
                  {},
                  ["Week of", "Sessions", "Attended", "No-shows", "Late cancels", "Waitlisted", "From"].map((t) =>
                    h("th", { scope: "col", text: t })
                  ),
                ),
              ),
              h(
                "tbody",
                {},
                weeks.slice().reverse().map((w) =>
                  h(
                    "tr",
                    {},
                    h("th", { scope: "row", text: wk(w.week) }),
                    [
                      w.sessions,
                      w.attended,
                      w.no_shows,
                      w.late_cancels,
                      w.waitlisted == null ? "—" : w.waitlisted,
                      w.sources.join(" and ") || "—",
                    ].map((v) => h("td", { text: String(v) })),
                  )
                ),
              ),
            ),
          ),
        ),
        sessionTable(report.sessions),
      ),
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "By time slot" }),
        explain(
          "How full each weekly session was over the last 90 days.",
          "For each session you see how many people come, how full it gets, and how many never got off the waitlist. Sessions before the switch come from TeamUp's history.",
        ),
        report.slots.length
          ? h(
            "div",
            { class: "list" },
            report.slots.map((x) =>
              h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", {
                    text: x.day_name + " " + x.start_time + " · " + x.place +
                      (x.kind !== "practice" ? " (" + kindName(x.kind) + ")" : ""),
                  }),
                  h("small", {
                    text: plural(x.sessions, "session") + " · " + x.avg_attended + " attended on average" +
                      (x.avg_spots != null ? ", of " + x.avg_spots + " spots" : "") +
                      (+x.avg_waitlisted ? " · " + x.avg_waitlisted + " left waiting" : "") +
                      (x.no_shows ? " · " + plural(x.no_shows, "no-show") : ""),
                  }),
                ),
                x.fill_pct == null ? null : h("span", {
                  class: "chip " + (x.fill_pct >= 90 ? "warn" : x.fill_pct >= 60 ? "good" : ""),
                  text: x.fill_pct + "% full",
                }),
              )
            ),
          )
          : h("div", { class: "empty", text: "No sessions in the last 90 days." }),
      ),
    ];
  }
  // Every session in the last 26 weeks, newest first, goalies counted with the field players.
  function sessionTable(rows = []) {
    if (!rows.length) return null;
    return h(
      "details",
      {},
      h("summary", { text: "Session by session (" + rows.length + ")" }),
      h(
        "div",
        { class: "scrollx", tabindex: "0", role: "region", "aria-label": "Sessions, as a table" },
        h(
          "table",
          { class: "mini" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["Session", "Where", "Attended", "Goalies", "No-shows", "Late cancels", "Spots", "From"].map((t) =>
                h("th", { scope: "col", text: t })
              ),
            ),
          ),
          h(
            "tbody",
            {},
            rows.map((x) =>
              h(
                "tr",
                {},
                h("th", {
                  scope: "row",
                  text: F(ms(x.starts_at), { weekday: "short", month: "short", day: "numeric" }) + " · " +
                    tm(ms(x.starts_at)) + (x.kind !== "practice" ? " (" + kindName(x.kind) + ")" : ""),
                }),
                [
                  x.place || "—",
                  x.came,
                  x.goalies,
                  x.no_shows,
                  x.late_cancels,
                  x.spots == null ? "—" : x.spots,
                  (SOURCES[x.source] || []).join(" and ") || "—",
                ].map((v) => h("td", { text: String(v) })),
              )
            ),
          ),
        ),
      ),
    );
  }
  // A column chart in plain HTML, so its text stays readable at any width. Each week's column is the hover target.
  function weekChart(weeks, wk) {
    const max = Math.max(1, ...weeks.map((w) => w.attended));
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => max / s <= 4) || 1000;
    const top = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = 0; v <= top; v += step) ticks.push(v);
    const tip = h("div", { class: "tip", role: "status", hidden: true });
    const say = (w, col) => {
      tip.textContent = "Week of " + wk(w.week) + ": " +
        (w.sessions
          ? plural(w.attended, "player") + " over " + plural(w.sessions, "session") +
            (w.sources.length ? " (" + w.sources.join(" and ") + ")" : "")
          : "no sessions");
      tip.hidden = false;
      const plot = col.parentNode, x = plot.offsetLeft + col.offsetLeft + col.offsetWidth / 2;
      tip.style.left = Math.min(Math.max(x, 115), plot.offsetLeft + plot.offsetWidth - 115) + "px";
    };
    const lastIdx = weeks.map((w) => !!w.sessions).lastIndexOf(true);
    const plot = h(
      "div",
      { class: "plot", role: "group", "aria-label": "Players who attended each week" },
      ticks.map((v) =>
        h(
          "div",
          { class: "grid", style: "bottom:" + (100 * v / top) + "%", "aria-hidden": "true" },
          h("span", { class: "ytick", text: String(v) }),
        )
      ),
      weeks.map((w, i) => {
        const col = h(
          "div",
          {
            class: "col",
            tabindex: "0",
            role: "img",
            "aria-label": "Week of " + wk(w.week) + ": " +
              (w.sessions ? plural(w.attended, "player") + " over " + plural(w.sessions, "session") : "no sessions"),
            onmouseenter: () => say(w, col),
            onfocus: () => say(w, col),
            onmouseleave: () => {
              tip.hidden = true;
            },
            onblur: () => {
              tip.hidden = true;
            },
          },
          i === lastIdx
            ? h("span", {
              class: "cap",
              style: "bottom:calc(" + (100 * w.attended / top) + "% + 2px)",
              text: String(w.attended),
              "aria-hidden": "true",
            })
            : null,
          h("div", { class: "bar", style: "height:" + (100 * w.attended / top) + "%" }),
        );
        return col;
      }),
    );
    const xl = h(
      "div",
      { class: "xl", "aria-hidden": "true" },
      weeks.map((w, i) => {
        const back = weeks.length - 1 - i;
        return h("span", { class: back % 8 === 4 ? "alt" : null, text: back % 4 === 0 ? wk(w.week) : "" });
      }),
    );
    return h("div", { class: "chart" }, plot, xl, tip);
  }

  function activityReport(report) {
    const rows = report.rows || [];
    const only = (r) => {
      subject = r.subject_user;
      subjectName = r.subject_name;
      reload();
    };
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Changes by the PDC and admins" }),
        explain(
          "What they changed, opened or downloaded.",
          "This covers changes to practices, players, refunds, credits and settings, and TeamUp imports. It also shows who opened the Money or Treasurer report, and who downloaded members' details or copied their emails. Players' own signups and cancellations aren't here. Entries are deleted after two years.",
        ),
        h(
          "div",
          { class: "seg", role: "group", "aria-label": "Show" },
          [false, true].map((k) =>
            h("button", {
              text: k ? "Money and downloads" : "Everything",
              "aria-pressed": sensitive === k,
              onclick: () => {
                sensitive = k;
                reload();
              },
            })
          ),
        ),
        subject
          ? h(
            "div",
            { class: "row" },
            h("span", { text: "Only changes for " + (subjectName || "one person") + "." }),
            h("button", {
              class: "fchip",
              text: "Show everyone",
              onclick: () => {
                subject = null;
                subjectName = "";
                reload();
              },
            }),
          )
          : null,
        rows.length
          ? h(
            "div",
            { class: "list" },
            rows.map((r) =>
              h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", { text: r.summary }),
                  h("small", { text: dt(ms(r.at)) + " · " + (r.actor_name || "The app") }),
                ),
                r.subject_user && !subject
                  ? h("button", {
                    class: "btn sm ghost",
                    text: "Only " + (r.subject_name || "them").split(" ")[0],
                    onclick: () => only(r),
                  })
                  : null,
              )
            ),
          )
          : h("div", { class: "empty", text: "Nothing yet." }),
        report.more
          ? h(
            "div",
            { class: "row end" },
            h("button", {
              class: "btn sm",
              text: "Show older",
              onclick: async (event) => {
                const button = event.currentTarget;
                button.disabled = true;
                try {
                  const more = await rpc("coach_activity", {
                    p_user: subject,
                    p_before: rows[rows.length - 1].id,
                    p_limit: 100,
                    p_sensitive: sensitive,
                  });
                  if (!isCurrent(report)) return;
                  report.rows = rows.concat(more);
                  report.more = more.length === 100;
                  render();
                } catch (e) {
                  if (isCurrent(report)) {
                    toast(e.message || "Couldn't load more. Check your connection and try again.", true);
                  }
                } finally {
                  button.disabled = false;
                }
              },
            }),
          )
          : null,
      ),
    ];
  }

  const sections = {
    treasurer: (report) =>
      treasurer.treasurerView(report, period, (next) => {
        period = next;
        reload();
      }, act),
    board: (report) =>
      board.boardSummaryView(report.summary, report.month, report.today, (next) => {
        boardMonth = next;
        reload();
      }, act),
    problems: problemsReport,
    money: moneyReport,
    attendance: attendanceView,
    members: membersReport,
    volunteers: (report) =>
      volunteers.recordView(report, act, period, (next) => {
        period = next;
        reload();
      }),
    cases: (report) => cases.playerProblemsReport(report, act),
    feedback: (report) => feedback.feedbackReport(report.rows || [], act),
    activity: activityReport,
  };
  return {
    read,
    view,
    attendanceView,
    showActivity,
    showProblems,
    reset,
    requestKey: () => [selectedView, period, subject, boardMonth],
  };
}
