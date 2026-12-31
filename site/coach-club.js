// @ts-check
// Coach tools, Club records: who can vote, the member register and voting lists saved for a meeting, and the dates the
// club keeps up (safety meetings, insurance, coach certifications). Every rule is in the database
// (20261229020000_club_records.sql, 20270104030000_voting_lists.sql).
import { fieldError } from "./problems.js?v=__BUILD__";
import { client as sb, logExport, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { downloadCsv, explain, fill, h, loading, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

export async function readCoachClub({ readSettings, readStaff, featureOn }) {
  const settings = await readSettings();
  const [voting, lists, deadlines, staff] = await Promise.all([
    featureOn("voting_standing", settings) ? rpc("coach_voting_members") : null,
    featureOn("voting_standing", settings) ? rpc("coach_voting_lists") : [],
    featureOn("compliance_tracker", settings) ? rpc("coach_compliance") : null,
    featureOn("compliance_tracker", settings) ? readStaff() : [],
  ]);
  return { settings, club: { voting, lists, deadlines, staff } };
}

// person: whose certification it is; day: what the date in the form means.
const KINDS = [
  { key: "pool_safety_meeting", name: "Pool safety meeting (every 90 days)", day: "Date of the last meeting" },
  { key: "usawp_club", name: "USA Water Polo club renewal" },
  { key: "insurance", name: "Certificate of insurance", label: "Pool or district (optional)" },
  { key: "coach_level_1", name: "USA Water Polo Level 1", person: true, optional: true },
  { key: "cpr", name: "CPR certification", person: true },
  { key: "safesport", name: "SafeSport training", person: true },
  { key: "background_check", name: "Background check", person: true },
  { key: "other", name: "Something else", label: "Name" },
];
const STATUS = { overdue: ["Overdue", "bad"], soon: ["Due soon", "warn"], ok: ["Up to date", "good"] };
const MISSING = {
  usa_water_polo: "USA Water Polo",
  code_of_conduct: "Code of conduct",
  paused: "Membership is paused",
  complimentary: "Complimentary membership",
};
const day = (d) => shortDate(Date.parse(d + "T12:00:00Z"));

export function createCoachClub({ act, ask, modal, render }) {
  let show = "can";

  function register({ members, as_of }) {
    downloadCsv(
      "tsunami-member-register-" + as_of + ".csv",
      [
        "Name",
        "Address",
        "Address line 2",
        "City",
        "State",
        "ZIP",
        "Country",
        "Membership class",
        "Voting standing",
        "Missing",
      ],
      members.map((m) => [
        m.name,
        m.address_line1,
        m.address_line2,
        m.city,
        m.region,
        m.postcode,
        m.country,
        m.membership,
        m.can_vote ? "Can vote" : "Can't vote yet",
        m.missing.map((x) => MISSING[x]).join(", "),
      ]),
    );
  }

  // The rules in words, for the panel's explanation.
  function rulesText(v) {
    const { needs_usawp, needs_code, paused_counts, comp_counts } = v.rules;
    const needs = [
      "current dues",
      needs_usawp && "a valid USA Water Polo membership",
      needs_code &&
      "the current code of conduct",
    ].filter(Boolean);
    const list = needs.length < 3 ? needs.join(" and ") : needs.slice(0, 2).join(", ") + ", and " + needs[2];
    return "Voting members have " + list + ". A Complimentary membership " +
      (comp_counts ? "counts" : "doesn't count") +
      " as dues for voting, and a paused one " + (paused_counts ? "does" : "doesn't") +
      ". The quorum for a meeting is " + v.quorum_pct + "% of voting members, rounded up.";
  }

  function rulesForm(v) {
    const now = { ...v.rules, quorum_pct: String(v.quorum_pct), notice_days: String(v.rules.notice_days) };
    const tick = (key, text) =>
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          checked: now[key],
          onchange: (e) => {
            now[key] = e.target.checked;
          },
        }),
        h("span", { text }),
      );
    const number = (key, text, min, max) =>
      h(
        "label",
        { class: "f" },
        text,
        h("input", {
          id: "cl_" + key,
          type: "number",
          min,
          max,
          value: now[key],
          oninput: (e) => {
            now[key] = e.target.value;
          },
        }),
      );
    const close = modal([
      h("h3", { text: "Who can vote" }),
      h("p", { class: "muted", text: "A voter always needs current dues. Lists you already saved don't change." }),
      tick("needs_usawp", "Needs a valid USA Water Polo membership"),
      tick("needs_code", "Needs to have accepted the current code of conduct"),
      tick("paused_counts", "Members with a paused membership can vote"),
      tick("comp_counts", "Members with a Complimentary membership can vote"),
      number("quorum_pct", "Quorum (% of voting members)", 1, 100),
      number("notice_days", "Notice before a meeting (days)", 0, 90),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: "Save",
          onclick: () =>
            act(async () => {
              const quorum = now.quorum_pct === "" ? NaN : +now.quorum_pct;
              const notice = now.notice_days === "" ? NaN : +now.notice_days;
              if (!Number.isInteger(quorum) || quorum < 1 || quorum > 100) {
                throw fieldError("Enter a quorum from 1% to 100%.", "cl_quorum_pct");
              }
              if (!Number.isInteger(notice) || notice < 0 || notice > 90) {
                throw fieldError("Enter 0 to 90 days of notice.", "cl_notice_days");
              }
              await q(
                sb.from("settings").update({
                  voting_needs_usawp: now.needs_usawp,
                  voting_needs_code: now.needs_code,
                  voting_paused_counts: now.paused_counts,
                  voting_comp_counts: now.comp_counts,
                  voting_quorum_pct: quorum,
                  voting_notice_days: notice,
                }).eq("id", 1),
              );
              close();
            }, "Voting rules saved."),
        }),
      ),
    ]);
  }

  function saveListForm(v) {
    const now = { meeting: "Annual meeting", held_on: "", note: "" };
    const notice = h("p", { class: "muted" });
    const input = (text, key, attrs) =>
      h(
        "label",
        { class: "f" },
        text,
        h("input", {
          id: "cl_" + key,
          value: now[key],
          oninput: (e) => {
            now[key] = e.target.value;
            draw();
          },
          ...attrs,
        }),
      );
    const draw = () => {
      const by = now.held_on && new Date(Date.parse(now.held_on + "T12:00:00Z") - v.rules.notice_days * 864e5);
      notice.textContent = by && v.rules.notice_days
        ? "Tell members about this meeting by " + day(by.toISOString().slice(0, 10)) + "."
        : "";
    };
    const close = modal([
      h("h3", { text: "Save the voting list" }),
      h("p", {
        text: "This keeps who can vote today: " + plural(v.voters, "voter") + ", with " + v.quorum +
          " needed for a quorum. It doesn't change when memberships do.",
      }),
      input("Meeting", "meeting", { maxLength: 80 }),
      input("Day of the meeting", "held_on", { type: "date", min: v.as_of }),
      notice,
      input("Note, such as proxies (optional)", "note", { maxLength: 500 }),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: "Save list",
          onclick: () =>
            act(async () => {
              await rpc("coach_save_voting_list", {
                p_meeting: now.meeting,
                p_held_on: now.held_on || null,
                p_note: now.note,
              });
              close();
            }, "Voting list saved."),
        }),
      ),
    ]);
  }

  const downloadList = (l) =>
    downloadCsv(
      "tsunami-voting-list-" + l.held_on + ".csv",
      ["Name", "Membership class", "Voting standing", "Missing"],
      l.members.map((m) => [
        m.name,
        m.membership + (m.paused ? " (paused)" : ""),
        m.can_vote ? "Can vote" : "Can't vote",
        m.missing.map((x) => MISSING[x]).join(", "),
      ]),
    );

  function savedLists(lists) {
    return [
      h("h3", { text: "Saved voting lists" }),
      h(
        "div",
        { class: "list" },
        lists.map((l) => {
          const title = l.meeting + ", " + day(l.held_on);
          return h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: title }),
              h("small", {
                text: [
                  plural(l.voters, "voter"),
                  l.quorum + " needed for a quorum (" + l.quorum_pct + "%)",
                  "saved " + shortDate(l.saved_at) + (l.saved_by ? " by " + l.saved_by : ""),
                  l.rules.notice_days ? "notice due " + day(l.notice_by) : "",
                  l.note,
                ].filter(Boolean).join(" · "),
              }),
            ),
            h(
              "div",
              { class: "row" },
              h("button", {
                class: "btn sm",
                text: "Download",
                "aria-label": "Download the voting list for " + title,
                onclick: () =>
                  act(() => rpc("coach_log_voting_list_download", { p_id: l.id }).then(() => downloadList(l))),
              }),
              h("button", {
                class: "btn sm ghost",
                text: "Remove",
                "aria-label": "Remove the voting list for " + title,
                onclick: async () => {
                  const sure = "The saved list for " + title + " is deleted. You can't get it back.";
                  if (!await ask("Remove this voting list?", sure, "Remove", true)) return;
                  act(() => rpc("coach_remove_voting_list", { p_id: l.id }), "Voting list removed.");
                },
              }),
            ),
          );
        }),
      ),
    ];
  }

  function votingPanel(v, lists) {
    const groups = { can: v.members.filter((m) => m.can_vote), not: v.members.filter((m) => !m.can_vote) };
    return h(
      "section",
      { class: "panel", id: "voting" },
      h("h2", { text: "Voting members" }),
      explain(
        "Members who can vote at a club meeting.",
        rulesText(v) +
          " You can change these rules here. The register lists name, postal address, membership class and voting status for everyone with current dues (bylaws, section 11.2). The vote itself happens outside the app.",
      ),
      h("div", { class: "kv" }, h("span", { text: "Can vote today" }), h("b", { text: v.voters })),
      h("div", { class: "kv" }, h("span", { text: "Needed for a quorum" }), h("b", { text: v.quorum })),
      h(
        "div",
        { class: "filters", role: "group", "aria-label": "Show" },
        [["can", "Can vote"], ["not", "Can't vote yet"]].map(([key, text]) =>
          h("button", {
            class: "fchip",
            "aria-pressed": show === key,
            text: text + " (" + groups[key].length + ")",
            onclick: () => {
              show = key;
              render();
            },
          })
        ),
      ),
      groups[show].length
        ? h(
          "div",
          { class: "list" },
          groups[show].map((m) =>
            h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: m.name }),
                h("small", {
                  text: [m.membership, m.paused ? "paused" : "", m.usawp_type ? "USA Water Polo " + m.usawp_type : ""]
                    .filter(Boolean).join(" · "),
                }),
              ),
              m.missing.length
                ? h(
                  "div",
                  { class: "stats" },
                  m.missing.map((x) => h("span", { class: "chip warn", text: MISSING[x] })),
                )
                : null,
            )
          ),
        )
        : h("div", {
          class: "empty",
          text: show === "can" ? "Nobody can vote yet." : "Everyone with current dues can vote.",
        }),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Change who can vote", onclick: () => rulesForm(v) }),
        h("button", {
          class: "btn",
          text: "Download member register (CSV)",
          onclick: () => act(() => logExport("member_register").then(() => register(v))),
        }),
        h("button", { class: "btn", text: "Save list for a meeting", onclick: () => saveListForm(v) }),
      ),
      lists.length ? savedLists(lists) : null,
    );
  }

  function deadlineForm(item, staff) {
    const v = {
      kind: item?.kind || KINDS[0].key,
      person: item?.person_id || "",
      label: item?.label || "",
      date: item?.held_on || item?.due_on || "",
      note: item?.note || "",
    };
    const people = staff.map((s) => [s.id, (s.first_name + " " + s.last_name).trim() || s.email]);
    if (item?.person_id && !people.some(([id]) => id === item.person_id)) people.push([item.person_id, item.name]);
    const input = (text, key, attrs) =>
      h(
        "label",
        { class: "f" },
        text,
        h("input", {
          id: "cl_" + key,
          value: v[key],
          oninput: (e) => {
            v[key] = e.target.value;
          },
          ...attrs,
        }),
      );
    const select = (text, key, options, onchange) =>
      h(
        "label",
        { class: "f" },
        text,
        h("select", {
          id: "cl_" + key,
          onchange: (e) => {
            v[key] = e.target.value;
            onchange?.();
          },
        }, options.map(([value, name]) => h("option", { value, text: name, selected: value === v[key] }))),
      );
    const fields = h("fieldset", { class: "multi" });
    const draw = () => {
      const k = KINDS.find((x) => x.key === v.kind);
      fill(
        fields,
        k.person ? select("Whose certification", "person", [["", "Choose a person"], ...people]) : null,
        k.label ? input(k.label, "label", { maxLength: 80 }) : null,
        input(k.day || "Expiration date" + (k.optional ? " (if it has one)" : ""), "date", { type: "date" }),
        input("Note (optional)", "note", { maxLength: 500 }),
      );
    };
    draw();
    const close = modal([
      h("h3", { text: item ? "Edit " + item.title : "Add a deadline" }),
      item ? null : select("What to track", "kind", KINDS.map((k) => [k.key, k.name]), draw),
      fields,
      h(
        "div",
        { class: "row end" },
        item
          ? h("button", {
            class: "btn danger",
            text: "Remove",
            onclick: async () => {
              close();
              if (!await ask("Remove this deadline?", item.title + " leaves Club records.", "Remove", true)) return;
              act(() => rpc("coach_remove_compliance", { p_id: item.id }), "Deadline removed.");
            },
          })
          : null,
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: "Save",
          onclick: () =>
            act(async () => {
              const k = KINDS.find((x) => x.key === v.kind);
              await rpc("coach_save_compliance", {
                p_id: item?.id || null,
                p_kind: v.kind,
                p_person: k.person ? v.person || null : null,
                p_label: k.label ? v.label : "",
                p_date: v.date || null,
                p_note: v.note,
              });
              close();
            }, "Deadline saved."),
        }),
      ),
    ]);
  }

  function deadlinesPanel(items, staff) {
    return h(
      "section",
      { class: "panel", id: "deadlines" },
      h("h2", { text: "Club deadlines" }),
      explain(
        "Due dates for safety meetings, insurance and coach certifications.",
        "Pool safety meetings are due every 90 days, and the warning starts on day 75. For everything else, the warning starts 30 days before it expires. Warnings also show in Reports, under Problems. Only admins see this page.",
      ),
      items.length
        ? h(
          "div",
          { class: "list" },
          items.map((i) => {
            const [text, tone] = STATUS[i.status];
            const due = !i.due_on
              ? "No expiration date"
              : i.held_on
              ? "Last held " + day(i.held_on) + " · next due " + day(i.due_on)
              : (i.status === "overdue" ? "Expired " : "Expires ") + day(i.due_on);
            return h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: i.title + (i.name ? " · " + i.name : "") }),
                h("small", { text: due + (i.note ? " · " + i.note : "") }),
              ),
              h(
                "div",
                { class: "row" },
                h("span", { class: "chip " + tone, text }),
                h("button", {
                  class: "btn sm ghost",
                  text: "Edit",
                  "aria-label": "Edit " + i.title + (i.name ? " for " + i.name : ""),
                  onclick: () => deadlineForm(i, staff),
                }),
              ),
            );
          }),
        )
        : h("div", { class: "empty", text: "No deadlines yet." }),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn", text: "Add a deadline", onclick: () => deadlineForm(null, staff) }),
      ),
    );
  }

  return {
    view(data) {
      if (!data) return [loading("Loading club records…")];
      const { voting, lists, deadlines, staff } = data;
      if (!voting && !deadlines) {
        return [h("div", { class: "empty", text: "Club records are off. Turn them on in Setup, under Features." })];
      }
      return [
        deadlines ? deadlinesPanel(deadlines, staff) : null,
        voting ? votingPanel(voting, lists) : null,
      ].filter(Boolean);
    },
  };
}
