// @ts-check
// Coach Setup: the agreements players accept, pools, and who the coaches and admins are.
import { showProblem } from "./problems.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h, ms, requiredAgreement, shortDate } from "./view-helpers.js?v=__BUILD__";

const AGREEMENT_KINDS = [
  ["code_of_conduct", "Code of conduct"],
  ["privacy", "Privacy policy"],
  [
    "usa_water_polo",
    "USA Water Polo membership",
  ],
  ["payment", "Payment agreement"],
  ["waiver", "Waiver"],
  ["team_culture_pledge", "Team culture pledge"],
];

export function createSetupClub({ act, modal, pname, typed }) {
  function agreementsAdminPanel(agreements, settings) {
    let payFrom = typed.payFrom ?? settings.payment_agreement_all_from ?? "";
    const form = (kind, a, fix) => {
      const usaw = kind === "usa_water_polo", waiver = kind === "waiver";
      const statements = (a && a.statements) || [], trial = (a && a.trial_statements) || [];
      const v = {
        title: a ? a.title : AGREEMENT_KINDS.find((k) => k[0] === kind)[1],
        body: a ? a.body || "" : "",
        url: a ? a.url || "" : "",
        statements: statements.join("\n"),
        trial: trial.join("\n"),
        askAgain: true,
      };
      // Statements are what the player ticks one by one; a fix never changes them (acceptances count them), a new
      // version can. The USA Water Polo agreement has a list for members and one for players on a trial; each player
      // ticks only theirs.
      const shown = (
        label,
        list,
      ) => (list.length ? h("div", { class: "f" }, label, h("ul", {}, list.map((st) => h("li", { text: st })))) : null);
      const box = (label, id, key) =>
        h(
          "label",
          { class: "f" },
          label,
          h("textarea", {
            id,
            rows: 4,
            text: v[key],
            oninput: (e) => {
              v[key] = e.target.value;
            },
          }),
        );
      const statementsFields = fix
        ? (statements.length || trial.length
          ? [
            shown(usaw ? "Statements for members" : "Statements to check", statements),
            shown("Statements for players on a trial", trial),
            h("small", { class: "muted", text: "To change the statements, publish a new version." }),
          ]
          : [])
        : [
          box(
            usaw ? "Statements for members, one per line" : "Statements to check, one per line",
            "ag_statements",
            "statements",
          ),
          usaw ? box("Statements for players on a trial, one per line", "ag_trial_statements", "trial") : null,
          usaw
            ? h("small", {
              class: "muted",
              text: "If you fill this in, players first choose whether they have a membership or a trial.",
            })
            : null,
        ];
      // A new version asks everyone again unless the coach unticks this; then agreements to earlier versions keep
      // counting.
      const askAgain = !fix && a
        ? h(
          "label",
          { class: "check" },
          h("input", {
            id: "ag_ask_again",
            type: "checkbox",
            checked: true,
            onchange: (e) => {
              v.askAgain = e.target.checked;
            },
          }),
          h("span", { text: "Ask everyone who agreed to an earlier version to agree again" }),
        )
        : null;
      const lines = (x) => x.split("\n").map((y) => y.trim()).filter(Boolean);
      const close = modal([
        h("h3", { text: fix ? "Fix " + v.title : (a ? "New version of " : "Publish ") + v.title }),
        h("p", {
          class: "muted",
          text: fix
            ? "For typos and small fixes. Players won't be asked to agree again."
            : !requiredAgreement({ kind })
            ? "Optional: players see it on their Account page and can sign up without agreeing."
            : waiver
            ? "Have a lawyer approve the text before you publish it. Everyone then signs before their next signup."
            : "Players are asked to agree to the new version before their next signup.",
        }),
        h(
          "label",
          { class: "f" },
          "Title",
          h("input", {
            id: "ag_title",
            value: v.title,
            oninput: (e) => {
              v.title = e.target.value;
            },
          }),
        ),
        h(
          "label",
          { class: "f" },
          "Text",
          h("textarea", {
            id: "ag_body",
            rows: 10,
            text: v.body,
            oninput: (e) => {
              v.body = e.target.value;
            },
          }),
        ),
        waiver ? null : h(
          "label",
          { class: "f" },
          "Or a link to it",
          h("input", {
            id: "ag_url",
            type: "url",
            value: v.url,
            placeholder: "https://tsunamipolo.org/…",
            oninput: (e) => {
              v.url = e.target.value;
            },
          }),
        ),
        ...statementsFields,
        askAgain,
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
          h("button", {
            class: "btn primary",
            text: fix ? "Save" : "Publish",
            // It closes once saved, so a refused save keeps the text.
            onclick: () => {
              act(
                () =>
                  (fix
                    ? rpc("coach_edit_agreement", { p_agreement: a.id, p_title: v.title, p_body: v.body, p_url: v.url })
                    : rpc("coach_publish_agreement", {
                      p_kind: kind,
                      p_title: v.title,
                      p_body: v.body,
                      p_url: v.url,
                      p_statements: lines(v.statements),
                      p_trial_statements: usaw ? lines(v.trial) : [],
                      p_ask_again: v.askAgain,
                    })).then(close),
                fix
                  ? "Saved."
                  : !requiredAgreement({ kind })
                  ? "Published. Players see it on their Account page."
                  : v.askAgain
                  ? "Published. Players are asked to agree next time."
                  : "Published. Earlier agreements still count. New players agree to this version.",
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Agreements" }),
      explain(
        "Players agree to these before they can sign up.",
        "They do it on their Account page. Each agreement records the version and date. The privacy policy and the team culture pledge are optional.",
      ),
      h(
        "div",
        { class: "list" },
        AGREEMENT_KINDS.map(([kind, t]) => {
          const a = agreements.find((x) => x.kind === kind);
          return h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: a ? a.title + " · version " + a.version : t }),
              h("small", {
                text: a
                  ? "Published " + shortDate(ms(a.published_at)) +
                    (a.body || a.url || (a.statements && a.statements.length)
                      ? ""
                      : " · no text yet: add it before launch") +
                    (a.counts_from && a.counts_from < a.version
                      ? " · agreements to version " + a.counts_from + " on still count"
                      : "")
                  : "Not used yet",
              }),
            ),
            h(
              "span",
              { class: "row" },
              // The database keeps the payment agreement's and the waiver's words as players agreed to them: only a new
              // version changes them.
              a && kind !== "payment" && kind !== "waiver"
                ? h("button", {
                  class: "btn sm",
                  text: "Fix text",
                  "aria-label": "Fix text: " + a.title,
                  onclick: () => form(kind, a, true),
                })
                : null,
              a && kind === "waiver"
                ? h("button", {
                  class: "btn sm",
                  text: "Download signatures",
                  onclick: () =>
                    act(
                      () => import("./waiver.js?v=__BUILD__").then((m) => m.downloadSignatures()),
                      "Downloaded. Keep the file private.",
                    ),
                })
                : null,
              h("button", {
                class: "btn sm",
                text: a ? "New version" : "Publish",
                "aria-label": a ? "New version: " + a.title : "Publish " + t,
                onclick: () => form(kind, a, false),
              }),
            ),
          );
        }),
      ),
      h(
        "label",
        { class: "f" },
        "Current players must accept the payment agreement from (blank = they can choose)",
        h("input", {
          id: "s_pay_from",
          type: "date",
          value: payFrom,
          oninput: (e) => {
            payFrom = typed.payFrom = e.target.value;
          },
        }),
      ),
      explain(
        "New players must always accept it before they book again.",
        "Current players are people who had an account before the payment agreement, or who came over from TeamUp. If someone from TeamUp is asked to accept it, open their page in Members and set them as not a new player.",
      ),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save payment agreement day",
          onclick: () =>
            act(async () => {
              await q(sb.from("settings").update({ payment_agreement_all_from: payFrom || null }).eq("id", 1));
              delete typed.payFrom;
            }, "Saved."),
        }),
      ),
    );
  }
  function coachesPanel(profiles, waiting) {
    const staff = Object.values(profiles).filter((p) => p.role === "admin" || p.role === "coach")
      .sort((a, b) => (a.role === b.role ? pname(a.id).localeCompare(pname(b.id)) : a.role === "admin" ? -1 : 1));
    const level = (r) => (r === "admin" ? "Admin" : "PDC");
    // Staff added by email before they have an account: the database applies the level once they confirm that email.
    const addStaff = () => {
      const v = { email: "", role: "coach" };
      const close = modal([
        h("h3", { text: "Add staff by email" }),
        h("p", {
          class: "muted",
          text:
            "Use the email they'll sign up with. They get this access once they sign up and confirm that email. If they already have an account, they get it now.",
        }),
        h(
          "label",
          { class: "f" },
          "Email",
          h("input", {
            type: "email",
            autocomplete: "off",
            oninput: (e) => {
              v.email = e.target.value;
            },
          }),
        ),
        h(
          "label",
          { class: "f" },
          "Access",
          h(
            "select",
            {
              onchange: (e) => {
                v.role = e.target.value;
              },
            },
            h("option", { value: "coach", text: "PDC: rosters, check-in and attendance", selected: true }),
            h("option", { value: "admin", text: "Admin: everything, including payments and settings" }),
          ),
        ),
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
          h("button", {
            class: "btn primary",
            text: "Add",
            onclick: () => {
              const email = v.email.trim().toLowerCase();
              if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
                showProblem("Enter an email address.", "Email");
                return;
              }
              act(
                () => rpc("coach_invite_staff", { p_email: email, p_role: v.role }),
                (r) =>
                  r === "applied"
                    ? "Done. They see their tools after a refresh and two-step sign-in."
                    : "Added. " + email + " gets " + (v.role === "admin" ? "admin" : "PDC") + " access" +
                      " after signing up and confirming that email.",
                { close },
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Who has access" }),
      staff.length
        ? h(
          "div",
          { class: "list" },
          staff.map((c) =>
            h(
              "div",
              { class: "li" },
              h("div", {}, h("b", { text: pname(c.id) }), h("small", { text: c.email })),
              h("span", { class: "chip blue", text: level(c.role) }),
            )
          ),
        )
        : null,
      waiting.length ? h("h3", { text: "Waiting to sign up" }) : null,
      waiting.length
        ? h(
          "div",
          { class: "list" },
          waiting.map((w) =>
            h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: w.email }),
                h("small", {
                  text: level(w.role) + " once they sign up and confirm this email" +
                    (w.invited_by_name ? " · added by " + w.invited_by_name : ""),
                }),
              ),
              h("button", {
                class: "btn sm",
                text: "Cancel",
                "aria-label": "Cancel staff access waiting for " + w.email,
                onclick: () => act(() => rpc("coach_cancel_staff_invite", { p_email: w.email }), "Canceled."),
              }),
            )
          ),
        )
        : null,
      explain(
        "Admins can do everything. The PDC manages rosters and check-in.",
        "PDC access is for the Player Development Committee. They see rosters with phone, emergency contact and medical notes. They can check people in and see attendance, run tournaments and report a pool closure, but they can't see payments or change practices. To change someone's access, open them on the Members page. You can add staff by email before they have an account.",
      ),
      h("div", { class: "row" }, h("button", { class: "btn", text: "Add staff by email", onclick: addStaff })),
    );
  }
  function venuesPanel(venues) {
    const edit = (ve) => {
      const v = { name: ve ? ve.name : "", address: ve ? ve.address : "", deck_notes: ve?.deck_notes || "" };
      const close = modal([
        h("h3", { text: ve ? "Edit pool" : "Add pool" }),
        h(
          "label",
          { class: "f" },
          "Name",
          h("input", {
            value: v.name,
            oninput: (e) => {
              v.name = e.target.value;
            },
          }),
        ),
        h(
          "label",
          { class: "f" },
          "Address",
          h("input", {
            value: v.address,
            oninput: (e) => {
              v.address = e.target.value;
            },
          }),
        ),
        h(
          "label",
          { class: "f" },
          "Pool notes for players with a spot (optional)",
          h("textarea", {
            maxlength: 300,
            placeholder: "Meet in the lobby at 6:45. Use the locker rooms to change.",
            text: v.deck_notes,
            oninput: (e) => {
              v.deck_notes = e.target.value;
            },
          }),
        ),
        h(
          "div",
          { class: "row end" },
          ve
            ? h("button", {
              class: "btn ghost",
              text: "Delete",
              onclick: () => {
                close();
                act(() => q(sb.from("venues").delete().eq("id", ve.id)), "Pool removed.");
              },
            })
            : null,
          h("button", {
            class: "btn primary",
            text: "Save",
            onclick: () => {
              act(
                () => q(ve ? sb.from("venues").update(v).eq("id", ve.id) : sb.from("venues").insert(v)).then(close),
                "Pool saved.",
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Pools" }),
      venues.length
        ? h(
          "div",
          { class: "list" },
          venues.map((ve) =>
            h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: ve.name }),
                h("small", { text: ve.address }),
                ve.deck_notes ? h("small", { text: ve.deck_notes }) : null,
              ),
              h("button", {
                class: "btn sm",
                text: "Edit",
                "aria-label": "Edit pool " + ve.name,
                onclick: () => edit(ve),
              }),
            )
          ),
        )
        : null,
      h("div", { class: "row" }, h("button", { class: "btn", text: "Add pool", onclick: () => edit(null) })),
    );
  }

  return { agreementsAdminPanel, venuesPanel, coachesPanel };
}
