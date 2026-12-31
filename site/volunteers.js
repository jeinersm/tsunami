// @ts-check
// Volunteer shifts: a member's own count on their Account page, and the club's record in Reports. An admin
// switches this on in Setup, Features.
import { similarNote } from "./search-words.js?v=__BUILD__";
import { logExport, rpc } from "./supabase-client.js?v=__BUILD__";
import { downloadCsv, explain, fill, h, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

const day = (d) => shortDate(Date.parse(d + "T12:00:00Z"));
const nothing = (text) => h("div", { class: "empty", text });

// Returns what draws the Account section.
export async function readMyShifts(act) {
  const mine = await rpc("my_volunteering");
  let expires = mine.abc_cert_expires || ""; // kept while the page redraws around a save
  return () => {
    const cert = h("input", {
      type: "date",
      value: expires,
      oninput: () => {
        expires = cert.value;
      },
    });
    return h(
      "section",
      { class: "panel", id: "volunteering" },
      h("h2", { text: "Volunteering" }),
      h("p", {
        text: plural(mine.this_quarter, "shift") + " this quarter, " + mine.shifts.length + " in " + mine.year,
      }),
      mine.shifts.length
        ? h(
          "div",
          { class: "list" },
          mine.shifts.map((s) =>
            h("div", { class: "li" }, h("div", {}, h("b", { text: s.what }), h("small", { text: day(s.done_on) })))
          ),
        )
        : null,
      h("label", { class: "f" }, "ABC certificate expires (optional)", cert),
      h("small", { class: "muted", text: "Needed to pour at a festival's alcohol booth." }),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save date",
          onclick: () => act(() => rpc("set_my_abc_certificate", { p_expires: expires || null }), "Date saved."),
        }),
      ),
    );
  };
}

export const readRecord = (from, to) =>
  rpc("coach_volunteer_record", { p_from: from, p_to: to }).then((r) => ({ ...r, from, to }));

// The shift being added, kept while the page redraws around a save, refused or not.
let adding = {};
const PERIODS = [["this_year", "This year"], ["last_12", "Last 12 months"], ["last_year", "Last year"]];
export function recordView(r, act, period, changePeriod) {
  const people = new Map();
  for (const s of r.shifts) people.set(s.user_id, { name: s.name, n: (people.get(s.user_id)?.n || 0) + 1 });
  const counts = [...people.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  let timer, search = 0;
  const who = h("input", { type: "search", autocomplete: "off", value: adding.who || "" });
  const results = h("div", { class: "list" });
  const on = h("input", {
    type: "date",
    value: adding.on ?? r.to,
    oninput: () => {
      adding.on = on.value;
    },
  });
  const what = h("input", {
    type: "text",
    maxLength: 200,
    placeholder: "Lookout booth",
    value: adding.what || "",
    oninput: () => {
      adding.what = what.value;
    },
  });
  const save = h("button", {
    class: "btn primary",
    text: "Add shift",
    disabled: !adding.user,
    onclick: () =>
      act(async () => {
        await rpc("coach_log_volunteer", { p_user: adding.user, p_on: on.value || null, p_what: what.value });
        adding = {};
      }, "Shift added."),
  });
  who.addEventListener("input", () => {
    adding.user = null;
    adding.who = who.value;
    save.disabled = true;
    clearTimeout(timer);
    const mine = ++search, query = who.value.trim();
    if (query.length < 2) return fill(results);
    timer = setTimeout(async () => {
      const found = await rpc("staff_find_players", { p_query: query }).catch(() => null);
      if (mine !== search) return;
      fill(
        results,
        found && similarNote(query, found),
        !found
          ? nothing("Couldn't search. Check your connection and try again.")
          : !found.length
          ? nothing("No one by that name.")
          : found.map((x) =>
            h("button", {
              class: "li pick",
              type: "button",
              text: (x.first_name + " " + x.last_name).trim(),
              onclick: (e) => {
                adding.user = x.id;
                who.value = adding.who = e.currentTarget.textContent;
                save.disabled = false;
                fill(results);
              },
            })
          ),
      );
    }, 250);
  });
  return [
    h(
      "section",
      { class: "panel", id: "volunteers" },
      h("h2", { text: "Volunteers" }),
      explain(
        "Finished shifts from " + day(r.from) + " through " + day(r.to) + ".",
        "The PDC or an admin records a shift from the event once it has started. Shifts worked elsewhere are added here.",
      ),
      h(
        "div",
        { class: "seg", role: "group", "aria-label": "Period" },
        PERIODS.map(([k, t]) => h("button", { text: t, "aria-pressed": period === k, onclick: () => changePeriod(k) })),
      ),
      counts.length
        ? h(
          "div",
          { class: "list" },
          counts.map((c) =>
            h("div", { class: "li" }, h("b", { text: c.name }), h("span", { text: plural(c.n, "shift") }))
          ),
        )
        : nothing("No shifts recorded yet."),
      h(
        "div",
        { class: "row" },
        h("button", {
          class: "btn",
          text: "Download record (CSV)",
          disabled: !r.shifts.length,
          onclick: () =>
            act(async () => {
              await logExport("volunteers", r);
              downloadCsv(
                "tsunami-volunteers-" + r.from + "-to-" + r.to + ".csv",
                ["Name", "Date", "Shift"],
                r.shifts.map((s) => [s.name, s.done_on, s.what]),
              );
            }),
        }),
      ),
      r.shifts.length
        ? h(
          "details",
          { class: "fold", "data-k": "every-shift" },
          h("summary", { text: "Every shift (" + r.shifts.length + ")" }),
          h(
            "div",
            { class: "list" },
            r.shifts.map((s) =>
              h(
                "div",
                { class: "li" },
                h("div", {}, h("b", { text: s.name }), h("small", { text: day(s.done_on) + " · " + s.what })),
                h("button", {
                  class: "btn sm",
                  text: "Remove",
                  "aria-label": "Remove " + s.name + ", " + s.what,
                  onclick: () => act(() => rpc("coach_unlog_volunteer", { p_id: s.id }), "Shift removed."),
                }),
              )
            ),
          ),
        )
        : null,
    ),
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "Add a shift" }),
      h("label", { class: "f" }, "Member", who),
      results,
      h(
        "div",
        { class: "grid2" },
        h("label", { class: "f" }, "Date", on),
        h("label", { class: "f" }, "What they did", what),
      ),
      h("div", { class: "row end" }, save),
    ),
    h(
      "section",
      { class: "panel" },
      h("h2", { text: "ABC certificates" }),
      r.certificates.length
        ? h(
          "div",
          { class: "list" },
          r.certificates.map((c) =>
            h("div", { class: "li" }, h("b", { text: c.name }), h("span", { text: "Expires " + day(c.expires_on) }))
          ),
        )
        : nothing("Members add their date on their Account page."),
    ),
  ];
}
