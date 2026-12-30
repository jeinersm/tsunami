// @ts-check
// Coach tools, Club records: who can vote and the member register, and the dates the club keeps up (safety meetings,
// insurance, coach certifications). Every rule is in the database (20261229020000_club_records.sql).
import { logExport, rpc } from "./supabase-client.js?v=__BUILD__";
import { downloadCsv, explain, fill, h, loading, shortDate } from "./view-helpers.js?v=__BUILD__";

export async function readCoachClub({ readSettings, readStaff, featureOn }) {
  const settings = await readSettings();
  const [voting, deadlines, staff] = await Promise.all([
    featureOn("voting_standing", settings) ? rpc("coach_voting_members") : null,
    featureOn("compliance_tracker", settings) ? rpc("coach_compliance") : null,
    featureOn("compliance_tracker", settings) ? readStaff() : [],
  ]);
  return { settings, club: { voting, deadlines, staff } };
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
const MISSING = { usa_water_polo: "USA Water Polo", code_of_conduct: "Code of conduct" };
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

  function votingPanel(v) {
    const groups = { can: v.members.filter((m) => m.can_vote), not: v.members.filter((m) => !m.can_vote) };
    return h(
      "section",
      { class: "panel", id: "voting" },
      h("h2", { text: "Voting members" }),
      explain(
        "Members who can vote at the annual meeting.",
        "Voting members have current dues, a valid USA Water Polo membership, and the current code of conduct. This follows section 2.1 of the bylaws. Paid and Complimentary memberships both count as dues, and so does a paused one. The quorum for the annual meeting is " +
          v.quorum_pct +
          "% of voting members, rounded up. The register lists everyone with current dues: name, postal address, membership class, and voting standing (section 11.2).",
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
        h("button", {
          class: "btn",
          text: "Download member register (CSV)",
          onclick: () => act(() => logExport("member_register").then(() => register(v))),
        }),
      ),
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
        "Due dates for safety meetings, insurance and coach certifications. The next one due is first.",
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
      const { voting, deadlines, staff } = data;
      if (!voting && !deadlines) {
        return [h("div", { class: "empty", text: "Club records are off. Turn them on in Setup, under Features." })];
      }
      return [
        deadlines ? deadlinesPanel(deadlines, staff) : null,
        voting ? votingPanel(voting) : null,
      ].filter(Boolean);
    },
  };
}
