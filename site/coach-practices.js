// @ts-check
// The admin Coach Practices overview. The shell supplies shared practice queries and navigation.
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { COHORTS, F, h, money, plural, range } from "./view-helpers.js?v=__BUILD__";

export async function loadCoachPractices(
  current,
  { readPractices, readSettings, readVenues, readTiers, readCoachSignups },
) {
  const [practices, settings, venues, tiers] = await Promise.all([
    readPractices(),
    readSettings(),
    readVenues(),
    readTiers(),
  ]);
  if (!current()) return {};
  const ids = practices.map((p) => p.id);
  const [coachSignups, refundIssues] = await Promise.all([
    readCoachSignups(ids, "practice_id, status"),
    rpc("coach_refunds_due"),
  ]);
  return { practices, settings, venues, tiers, coachSignups, refundIssues };
}

function sendRefundsNow(act) {
  act(() => fn("send-refunds", {}), (r) =>
    plural(r.done, "refund") + " sent." +
    (r.pending ? " " + r.pending + " awaiting Stripe." : "") +
    (r.needs_review ? " " + r.needs_review + " failed; check Reports." : "") +
    (r.failed
      ? " " + r.failed + " didn't go through; " + (r.failed === 1 ? "it" : "they") + " will be tried again."
      : ""));
}
export function renderCoachPractices({ practices, coachSignups, refundIssues, now }, {
  act,
  stripeUrl,
  practiceForm,
  practiceScheduleDialog,
  openRoster,
  modal,
  toast,
}) {
  const issues = refundIssues.map((r) =>
    h(
      "div",
      { class: "li" },
      h(
        "div",
        {},
        h("b", { text: r.player }),
        h("small", {
          text: (r.pending ? "Refund pending at Stripe" : r.failed ? "Refund failed" : "Refund not sent yet") + " · " +
            money(r.amount_cents) + " · " + F(new Date(r.starts_at), { month: "short", day: "numeric" }) + " " +
            r.title,
        }),
      ),
      h("a", {
        class: "btn sm",
        href: stripeUrl(r.payment_intent),
        target: "_blank",
        rel: "noopener",
        text: "See in Stripe",
        "aria-label": "See in Stripe: " + r.player + ", " + money(r.amount_cents),
      }),
    )
  );
  const holds = coachSignups.filter((s) => s.status === "pending");
  const isPast = (p) => p.end < now;
  const openFocus = () =>
    import("./coach-focus.js?v=__BUILD__").then((m) => m.openFocus({ act, modal, now }))
      .catch(() => toast("Couldn't open the monthly focus. Try again.", true));
  const up = practices.filter((p) => !isPast(p)), past = practices.filter(isPast).reverse();
  const count = (p, st = "confirmed") => coachSignups.filter((s) => s.practice_id === p.id && s.status === st).length;
  const nameOf = (p) =>
    (p.kind !== "practice"
      ? (p.name || (p.kind === "olympic_club" ? "Olympic Club" : p.kind === "bootcamp" ? "Bootcamp" : p.title)) + " · "
      : "") + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + range(p);
  const row = (p) =>
    h(
      "div",
      { class: "li" },
      h(
        "div",
        {},
        h("b", { text: nameOf(p) }),
        h("small", {
          text: [
            p.title,
            p.cohort ? COHORTS[p.cohort] + " day" : "",
            p.fee ? money(p.fee) : "free",
            plural(count(p), "player"),
            count(p, "pending") ? count(p, "pending") + " paying" : "",
            count(p, "waitlist") ? count(p, "waitlist") + " waiting" : "",
            p.cancelled ? "canceled" : "",
            p.kind === "event" && p.eligibility !== "everyone"
              ? (p.eligibility === "invite" ? "invite only" : "tiers only")
              : "",
          ].filter(Boolean).join(" · "),
        }),
      ),
      h(
        "span",
        { class: "row" },
        h("a", {
          class: "btn sm",
          href: "#practices",
          text: "Roster",
          "aria-label": "Roster: " + nameOf(p),
          onclick: () => openRoster(p.id),
        }),
        h("button", {
          class: "btn sm",
          text: "Edit",
          "aria-label": "Edit " + nameOf(p),
          onclick: () => practiceForm(p),
        }),
      ),
    );
  return [
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Needs attention" }),
      issues.length
        ? h("div", { class: "list" }, issues)
        : h("div", { class: "empty", text: "Nothing waiting. Refunds that haven't gone through show up here." }),
      holds.length
        ? h("p", {
          class: "muted",
          text: plural(holds.length, "spot") + (holds.length === 1 ? " is" : " are") +
            " held while players pay. Unpaid holds are released automatically.",
        })
        : null,
      issues.length
        ? h("p", { class: "muted", text: "These are tried again every hour. Refunding in Stripe records it here too." })
        : null,
      issues.length
        ? h(
          "div",
          { class: "row end" },
          h("button", { class: "btn primary", text: "Send refunds now", onclick: () => sendRefundsNow(act) }),
        )
        : null,
    ),
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Practices and events" }),
      h(
        "div",
        { class: "row wrap" },
        h("button", {
          class: issues.length ? "btn" : "btn primary",
          text: "Add practice",
          onclick: () => practiceForm(null, "practice"),
        }),
        h("button", { class: "btn", text: "Add multiple practices", onclick: () => practiceScheduleDialog(false) }),
        h("button", { class: "btn", text: "Bulk edit practices", onclick: () => practiceScheduleDialog(true) }),
        h("button", { class: "btn", text: "Add Olympic Club", onclick: () => practiceForm(null, "olympic_club") }),
        h("button", { class: "btn", text: "Add bootcamp", onclick: () => practiceForm(null, "bootcamp") }),
        h("button", { class: "btn", text: "Add event or tournament", onclick: () => practiceForm(null, "event") }),
        h("button", { class: "btn", text: "Monthly focus", onclick: openFocus }),
      ),
      up.length
        ? h("div", { class: "list" }, up.map(row))
        : h("div", { class: "empty", text: "Nothing scheduled. Add a practice to get started." }),
      past.length
        ? h(
          "details",
          {},
          h("summary", { text: "Last 3 weeks (" + past.length + ")" }),
          h("div", { class: "list" }, past.map(row)),
        )
        : null,
    ),
  ];
}
