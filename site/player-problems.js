// @ts-check
// Club tools, Reports, Player problems: everyone who asked for help, reported a problem, or had a renewal declined or a
// refund sent back, and which admin is on it. Below that, why people were stopped. The rules are in the database
// (admin_problem_cases).
import { featureOn, modal } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { dt, explain, h, ms, plural } from "./view-helpers.js?v=__BUILD__";

const KINDS = {
  help: ["Asked for help", "bad"],
  renewal: ["Payment declined", "bad"],
  refund: ["Refund sent back", "bad"],
  note: ["Reported", "warn"],
};
// What an admin can do about it, in the words of the screens it's done on.
const NEXT = {
  renewal: "They got an email asking them to update their card. Stripe usually tries again by itself.",
  refund: "Open Payments and refund it again, to the card or as account credit.",
};
const DAYS = 30;

export const readPlayerProblems = async () => {
  const [cases, refusals, sent] = await Promise.all([
    rpc("admin_problem_cases"),
    rpc("admin_refusals", { p_days: DAYS }).catch(() => null),
    featureOn("cases_to_claude") ? rpc("admin_cases_sent").catch(() => []) : [],
  ]);
  for (const c of cases || []) c.sent = (sent || []).find((s) => s.case_id === c.id);
  return { cases: cases || [], refusals };
};

function closeCase(c, act) {
  const text = h("input", { id: "case_outcome", maxLength: 500, placeholder: "For example: opened a spot for them" });
  const close = modal([
    h("h3", { text: "Close case " + c.id }),
    h("label", { class: "f" }, "What was done (for other admins)", text),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Cancel", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Close case",
        onclick: () => {
          act(
            () => rpc("admin_update_case", { p_case: c.id, p_step: "close", p_outcome: text.value }),
            "Closed.",
            { close },
          );
        },
      }),
    ),
  ]);
}

function caseRow(c, act) {
  const [chip, tone] = KINDS[c.kind];
  const step = (p_step, done) => () =>
    act(() => rpc("admin_update_case", { p_case: c.id, p_step, p_outcome: "" }), done);
  const details = [c.screen, c.browser, c.build && "version " + c.build, c.details].filter(Boolean).join("\n");
  const button = (text, onclick, primary) =>
    h("button", { class: "btn sm" + (primary ? " primary" : ""), text, onclick });
  return h(
    "div",
    { class: "li problem", "data-k": "case:" + c.id },
    h(
      "div",
      {},
      h("span", { class: "chip " + (c.closed_at ? "" : tone), text: chip }),
      h("b", { text: " " + (c.name || (c.kind === "help" ? "Not signed in" : "No name")) }),
      c.what_happened ? h("p", { text: c.what_happened }) : null,
      c.message ? h("p", { text: (c.kind === "help" ? "They wrote: " : "") + c.message }) : null,
      c.contact ? h("p", { text: "Reach them at " + c.contact }) : null,
      !c.closed_at && NEXT[c.kind] ? h("p", { class: "sub", text: NEXT[c.kind] }) : null,
      h("small", {
        text: [
          "Case " + c.id,
          dt(ms(c.last_at)),
          c.times > 1 ? plural(c.times, "time") : null,
          c.practice,
          c.closed_at
            ? "Closed " + dt(ms(c.closed_at)) + (c.closed_by_name ? " by " + c.closed_by_name : "")
            : c.handled_by_name
            ? (c.mine ? "You're" : c.handled_by_name + " is") + " on it"
            : "Nobody is on it yet",
        ].filter(Boolean).join(" · "),
      }),
      c.outcome ? h("p", { text: "What was done: " + c.outcome }) : null,
      c.sent
        ? h(
          "details",
          {},
          h("summary", {
            "data-k": "case-sent:" + c.id,
            text: c.sent.failed ? "Claude didn't get this case" : "What Claude got",
          }),
          h("pre", { text: c.sent.words }),
        )
        : null,
      details
        ? h(
          "details",
          {},
          h("summary", { "data-k": "case-details:" + c.id, text: "Technical details" }),
          h("pre", { text: details }),
        )
        : null,
    ),
    h(
      "div",
      { class: "row" },
      c.email && !c.closed_at
        ? h("a", { class: "btn sm ghost", href: "mailto:" + c.email, text: "Email " + c.name })
        : null,
      c.phone && !c.closed_at
        ? h("a", { class: "btn sm ghost", href: "tel:" + c.phone.replace(/[^\d+]/g, ""), text: "Call " + c.name })
        : null,
      c.closed_at
        ? button("Reopen", step("reopen", "Open again."))
        : c.mine
        ? button("I'm not on it", step("leave", "Saved."))
        : button("I'm on it", step("take", "Saved. Other admins can see you're on it.")),
      c.closed_at ? null : button("Close case", () => closeCase(c, act)),
    ),
  );
}

export function playerProblemsReport({ cases, refusals }, act) {
  const open = cases.filter((c) => !c.closed_at), closed = cases.filter((c) => c.closed_at);
  return [
    h(
      "section",
      { class: "panel", id: "player-problems" },
      h("h2", { text: "Player problems" }),
      explain(
        "People who got stuck, and who is helping them.",
        "A case opens when someone taps Get help or Report a problem, when a membership payment is declined, and when a bank sends a refund back. Admins get an email within five minutes. Closed cases are deleted after 90 days.",
      ),
      open.length
        ? h("div", { class: "list" }, open.map((c) => caseRow(c, act)))
        : h("div", { class: "empty", text: "Nobody is waiting for help." }),
      closed.length
        ? h(
          "details",
          {},
          h("summary", { "data-k": "cases-closed", text: plural(closed.length, "closed case") }),
          h("div", { class: "list" }, closed.map((c) => caseRow(c, act))),
        )
        : null,
    ),
    h(
      "section",
      { class: "panel", id: "refusals" },
      h("h2", { text: "Why people were stopped" }),
      explain(
        "What the app said when it turned someone away.",
        `The last ${DAYS} days of joining, booking and paying, most often first. It counts how often each message was shown, not who saw it.`,
      ),
      refusals === null ? h("p", { text: "Couldn't load these. Reload the page to try again." }) : refusals.length
        ? h(
          "div",
          { class: "list" },
          refusals.map((r) =>
            h(
              "div",
              { class: "li fixed" },
              h("p", { text: r.message }),
              h("b", { class: "num", text: String(r.times) }),
            )
          ),
        )
        : h("div", { class: "empty", text: "Nobody has been turned away." }),
    ),
  ];
}
