// @ts-check
// Club tools TeamUp import, account linking, and record review.
import { historyInto } from "./history-view.js?v=__BUILD__";
import { findPeople } from "./coach-shared.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { allRows, client as sb, logExport, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  downloadCsv,
  dt,
  explain,
  h,
  isoDay,
  kindsText,
  liveList,
  loading,
  money,
  ms,
  plural,
  redrawList,
  shortDate,
} from "./view-helpers.js?v=__BUILD__";

export async function readCoachTeamUp(runId) {
  const [summary, people, dupes, lastImport] = await Promise.all([
    rpc("coach_teamup_summary"),
    allRows(() => sb.rpc("coach_teamup_people").order("name").order("id")),
    rpc("coach_teamup_duplicates"),
    runId ? rpc("coach_teamup_import_status", { p_run: runId }).catch(() => ({ status: "unavailable" })) : null,
  ]);
  return { summary: summary || {}, people: people || [], dupes: dupes || [], lastImport };
}

// Which TeamUp report a file is, from its column names. The order is the order they are imported in.
/** @type {Array<[string, string, (hs: string[]) => boolean]>} */
const TU_KINDS = [
  ["customer_list", "Customer List", (hs) => hs.includes("Full Name") && hs.includes("Email")],
  // Straight after the Customer List, so sessions of people TeamUp had without an email land under the email given
  // here.
  [
    "emails",
    "Emails for people TeamUp had without one",
    (hs) => hs.includes("Name") && hs.includes("Email") && hs.length <= 4,
  ],
  // TeamUp renamed columns in Dec 2026 ("Membership Name", "Event Starts At", "Offering Type Name"); both layouts work.
  [
    "memberships",
    "Customer Memberships",
    (hs) =>
      (hs.includes("Membership") || hs.includes("Membership Name")) &&
      ["Type", "Start Date"].every((k) => hs.includes(k)),
  ],
  ["attendances", "All Attendances", (hs) =>
    ["Date", "Time", "Class Type"].every((k) => hs.includes(k)) ||
    ["Event Starts At", "Offering Type Name"].every((k) => hs.includes(k))],
  ["invoices", "Invoices", (hs) => ["Invoice date", "Total"].every((k) => hs.includes(k))],
  [
    "account_credits",
    "Account Credits",
    (hs) => ["Balance", "Email"].every((k) => hs.includes(k)) && !hs.includes("Invoice date"),
  ],
];
const tuKind = (hs) => {
  const k = TU_KINDS.find(([, , test]) => test(hs));
  return k ? k[0] : null;
};
const tuName = (k) => (TU_KINDS.find((x) => x[0] === k) || [k, k])[1];

/** @type {Array<[string, string, (x: any) => boolean]>} */
const TU_FILTERS = [
  ["look", "Needs review", (x) => x.flags.length > 0],
  ["all", "Everyone", () => true],
  ["connected", "Connected", (x) => !!x.linked_user],
  ["waiting", "Not connected yet", (x) => !x.linked_user && !!x.email],
  ["noemail", "No email", (x) => !x.email],
  [
    "owed",
    "Carrying something over",
    (x) => !!(x.entitlements && (x.entitlements.membership || (x.entitlements.credits || []).length)),
  ],
];
function tuCarry(e) {
  if (!e) return "";
  const parts = [];
  if (e.membership) {
    parts.push(
      e.membership.complimentary
        ? "Complimentary"
        : e.membership.plan + (e.membership.ends ? " until " + shortDate(ms(e.membership.ends)) : ""),
    );
  }
  for (const c of e.credits || []) parts.push(plural(c.count, "credit") + " for " + kindsText(c.kinds));
  if (e.credit_balance_cents) parts.push(money(e.credit_balance_cents) + " account credit");
  return parts.join(" · ");
}

export function createCoachTeamUp({
  act,
  ask,
  modal,
  render,
  toast,
  setBusy,
  isBusy,
  invalidateTeamUp,
  finishUpload,
  readMembers,
  currentUser,
}) {
  const initialView = () => ({ filter: "look", query: "", report: null });
  let ui = initialView();

  const stalled = "The TeamUp import is stuck. Your files are uploaded and waiting. Ask an admin before trying again.";
  const importMessage = (result) =>
    result.worker_stalled ? stalled : result.failure ||
      (result.status === "unavailable"
        ? "Could not check the last TeamUp import."
        : "TeamUp import status: " + result.status);
  const uploadKey = () => "tsunami-teamup-run:" + currentUser();
  const latestRun = () => {
    try {
      return localStorage.getItem(uploadKey());
    } catch (_) {
      return null;
    }
  };
  const keepRun = (id) => {
    try {
      localStorage.setItem(uploadKey(), id);
    } catch (_) { /* storage is optional */ }
  };
  function checkImport() {
    const state = ui, id = latestRun();
    if (!id) return;
    act(async () => {
      const result = await rpc("coach_teamup_import_status", { p_run: id });
      if (state !== ui) return;
      if (result.published) {
        state.report = { files: result.files, sync: result.sync };
        invalidateTeamUp();
      }
      toast(importMessage(result), result.worker_stalled || result.status === "failed");
    });
  }

  async function teamupUpload(files) {
    if (isBusy()) return;
    setBusy(true);
    const state = ui;
    const status = document.getElementById("tu_status");
    const say = (t) => {
      if (status) status.textContent = t;
    };
    let runId = null;
    let publishStarted = false;
    const reportResult = (published) => {
      const report = (published.files || []).map((r) => ({
        kind: r.kind,
        file: r.file,
        rows: r.rows,
        matched: r.matched || 0,
        unmatched: r.unmatched || [],
        ambiguous: r.ambiguous || [],
        review: r.review || [],
        held: r.held || 0,
        other_people: r.other_people || 0,
      }));
      state.report = { files: report, sync: published.sync };
      say("");
      toast("Imported " + report.map((r) => r.rows + " " + tuName(r.kind)).join(", ") + ".");
    };
    const awaitPublication = async () => {
      const first = await rpc("coach_teamup_import_publish", { p_run: runId }).catch((error) => {
        if (error.code === "P0001") return { status: "rejected", failure: error.message };
        throw error;
      });
      if (first.status === "rejected") return first;
      if (first.published) return first;
      const deadline = Date.now() + 120000;
      say("Waiting for the import to start. Your current TeamUp data stays until every report is ready…");
      while (Date.now() < deadline) {
        const progress = await rpc("coach_teamup_import_status", { p_run: runId });
        if (progress.status === "published") return progress;
        if (progress.status === "failed") return progress;
        if (progress.worker_stalled) throw new Error(stalled);
        say("Still importing. Your current TeamUp data hasn't changed yet…");
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      throw new Error("The import is still waiting. Tap Check import status before trying again.");
    };
    try {
      // The CSV reader loads only when someone uploads, so opening Club tools fetches one file fewer.
      const { parseCsv } = await import("./csv.js?v=__BUILD__");
      const parsed = [];
      for (const file of files) {
        const { head, rows } = parseCsv(await file.text());
        const kind = tuKind(head);
        if (!kind) {
          toast(file.name + " doesn't look like a TeamUp export. Nothing was imported.", true);
          return;
        }
        if (parsed.some((p) => p.kind === kind)) {
          toast("Choose only one " + tuName(kind) + " report at a time. Nothing was imported.", true);
          return;
        }
        parsed.push({ file, kind, rows, columns: head });
      }
      if (state !== ui) return;
      parsed.sort((a, b) => TU_KINDS.findIndex((x) => x[0] === a.kind) - TU_KINDS.findIndex((x) => x[0] === b.kind));
      const manifest = parsed.map(({ file, kind, rows, columns }) => ({
        kind,
        file: file.name,
        columns,
        row_count: rows.length,
        chunk_count: Math.ceil(rows.length / 500),
      }));
      runId = await rpc("coach_teamup_import_begin", { p_files: manifest });
      if (state !== ui) return;
      keepRun(runId);
      for (const { file, kind, rows } of parsed) {
        for (let i = 0, chunk = 0; i < rows.length; i += 500, chunk++) {
          say("Uploading " + tuName(kind) + ": " + i + " of " + rows.length + " rows…");
          await rpc("coach_teamup_import_chunk", {
            p_run: runId,
            p_kind: kind,
            p_chunk: chunk,
            p_rows: rows.slice(i, i + 500),
            p_file: file.name,
          });
        }
      }
      const summary = manifest.map((file) => tuName(file.kind) + " (" + file.row_count + " rows)").join(", ");
      const empty = manifest.some((file) => file.row_count === 0);
      const confirmed = await ask(
        "Import these TeamUp reports?",
        summary + ". " +
          (empty ? "One of these reports is empty, so importing it deletes the rows you have for it now. " : "") +
          "They replace the last upload of each report.",
        "Import reports",
        true,
      );
      if (state !== ui) return;
      if (!confirmed) {
        await rpc("coach_teamup_import_fail", {
          p_run: runId,
          p_error: "Import canceled. No reports changed.",
        });
        return;
      }
      say("Checking and importing the reports…");
      publishStarted = true;
      const result = await awaitPublication();
      if (result.published || result.status === "published") reportResult(result);
      else {
        if (result.status === "rejected") {
          await rpc("coach_teamup_import_fail", { p_run: runId, p_error: result.failure }).catch(() => {});
        }
        say("");
        toast(result.failure || "The TeamUp import failed. Check the TeamUp summary before trying again.", true);
      }
    } catch (e) {
      if (runId) {
        if (!publishStarted) {
          await rpc("coach_teamup_import_fail", { p_run: runId, p_error: e.message || "Import failed." }).catch(
            () => {},
          );
          say("");
          toast((e.message || "Import failed.") + " Your current TeamUp data hasn't changed.", true);
          return;
        }
        try {
          const progress = await rpc("coach_teamup_import_status", { p_run: runId });
          if (progress.status === "published") {
            reportResult(progress);
          } else if (progress.status === "queued" || progress.status === "publishing") {
            say("");
            toast(
              progress.worker_stalled
                ? stalled
                : "The import is still waiting. Tap Check import status before trying again.",
              true,
            );
          } else if (progress.status === "failed") {
            say("");
            toast(
              progress.failure || e.message ||
                "The TeamUp import failed. Check the TeamUp summary before trying again.",
              true,
            );
          } else {
            await rpc("coach_teamup_import_fail", { p_run: runId, p_error: e.message || "Import failed." }).catch(
              () => {},
            );
            say("");
            toast((e.message || "Import failed.") + " Your current TeamUp data hasn't changed.", true);
          }
        } catch (_) {
          say("");
          toast("Couldn't check whether the import finished. Check the TeamUp summary before trying again.", true);
        }
        return;
      }
      say("");
      toast((e.message || "Import failed.") + " Nothing was imported.", true);
    } finally {
      await finishUpload();
    }
  }
  function tuFinish() {
    const state = ui;
    act(
      async () => {
        const r = await rpc("coach_teamup_sync");
        state.report = { files: [], sync: r };
        invalidateTeamUp();
        return r;
      },
      (r) =>
        "Done. " + plural(r.newly_connected, "person").replace("persons", "people") + " newly connected, " +
        plural(r.registrations_matched, "booking") + " matched to sessions.",
    );
  }
  function tuRows(people) {
    const f = (TU_FILTERS.find((x) => x[0] === ui.filter) || TU_FILTERS[0])[2];
    const qy = ui.query.trim().toLowerCase();
    const { found: list, note } = findPeople(
      people.filter(f),
      qy,
      (x) =>
        !qy ||
        [x.name, x.email, x.phone, x.linked_name, x.linked_email, ...(x.other_names || []), ...(x.also_emails || [])]
          .some((v) => v && String(v).toLowerCase().includes(qy)),
      (x) => [x.name, x.linked_name].filter(Boolean).join(" "),
      () => redrawList("tulist", () => tuRows(people)),
    );
    if (!list.length) {
      return h("div", {
        class: "empty",
        text: people.length ? "Nobody matches. Try part of a name or email." : "Nothing imported yet.",
      });
    }
    return [
      note,
      h("small", { class: "muted", text: plural(list.length, "person").replace("persons", "people") }),
      h(
        "div",
        { class: "list" },
        list.slice(0, 300).map((x) =>
          h(
            "button",
            { class: "li member", onclick: () => tuPerson(x, people) },
            h(
              "div",
              {},
              h("b", { text: x.name || "(no name)" }),
              h("small", { text: [x.email || "no email", tuCarry(x.entitlements)].filter(Boolean).join(" · ") }),
            ),
            h(
              "div",
              { class: "stats" },
              x.linked_user
                ? h("span", { class: "chip good", text: "Connected" })
                : h("span", { class: "chip", text: "Not connected" }),
              x.flags.map((fl) => h("span", { class: "chip warn", text: fl })),
            ),
          )
        ),
      ),
      list.length > 300
        ? h("small", { class: "muted", text: "Showing the first 300. Search to narrow it down." })
        : null,
    ].filter(Boolean);
  }
  async function downloadHandoff() {
    try {
      const rows = (await rpc("coach_renewal_handoff")) || [];
      const sorted = [...rows].sort((a, b) =>
        Number(b.needs_attention) - Number(a.needs_attention) || String(a.name).localeCompare(String(b.name))
      );
      await logExport("renewal_handoff");
      downloadCsv(
        "sf-tsunami-renewal-handoff-" + isoDay(Date.now()) + ".csv",
        [
          "Needs attention",
          "Name",
          "Email",
          "TeamUp membership",
          "TeamUp next charge",
          "Covered until",
          "Account here",
          "Membership here",
          "Status here",
          "Paid here until",
          "Renews here",
          "Next charge by",
          "What to do",
        ],
        sorted.map((
          r,
        ) => [
          r.needs_attention ? "Yes" : "",
          r.name,
          r.email,
          r.teamup_membership,
          r.teamup_next_charge || "",
          r.covered_until || "",
          r.connected ? "Yes" : "No",
          r.tsunami_plan || "",
          r.tsunami_status || "",
          r.tsunami_until || "",
          r.tsunami_renews ? "Yes" : "",
          r.billing_owner,
          r.action,
        ]),
      );
      toast(
        plural(rows.length, "member") + " in the renewal handoff" +
          (rows.some((r) => r.needs_attention)
            ? ", " + rows.filter((r) => r.needs_attention).length + " needing attention."
            : "."),
      );
    } catch (e) {
      toast(e.message || "Couldn't download that. Check your connection and try again.", true);
    }
  }
  function view(data) {
    if (!data) return [loading("Loading TeamUp import…")];
    const sm = data.summary, imports = sm.imports || [];
    const rep = data.lastImport?.published ? data.lastImport : ui.report;
    const draw = () => tuRows(data.people);
    const unmatched = sm.unmatched_registrations || [];
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Bring over TeamUp" }),
        h(
          "ol",
          { class: "steps" },
          h("li", {
            text:
              "In TeamUp, download these reports as CSV: Customer List, Customer Memberships, All Attendances, Invoices and Account Credits. Add the list of emails for people TeamUp had without one, if you have it.",
          }),
          h("li", {
            text:
              "Choose them all here at once. Each file replaces your last upload of the same report, so you can upload again any time before switch-over day.",
          }),
          h("li", {
            text:
              "When someone signs up with the same email, the app connects their TeamUp history, membership, packs and future bookings.",
          }),
        ),
        h(
          "label",
          { class: "btn primary upload" + (isBusy() ? " disabled" : "") },
          "Choose TeamUp files…",
          h("input", {
            type: "file",
            id: "tu_files",
            accept: ".csv,text/csv",
            multiple: true,
            onchange: (e) => {
              const fs = [...e.target.files];
              e.target.blur();
              if (fs.length) teamupUpload(fs);
            },
          }),
        ),
        h("p", {
          class: "muted",
          id: "tu_status",
          "aria-live": "polite",
          text: data.lastImport ? importMessage(data.lastImport) : "",
        }),
        latestRun()
          ? h("button", { class: "btn sm", text: "Check import status", disabled: isBusy(), onclick: checkImport })
          : null,
        explain(
          "Cancel billing in TeamUp on switch-over day, or members are charged twice.",
          "TeamUp keeps charging members until you cancel it there. Only admins can see the data you import here.",
        ),
        rep
          ? h(
            "div",
            { class: "banner ok" },
            h("b", { text: "Import finished" }),
            rep.files.map((r) =>
              h("span", {
                text: tuName(r.kind) + ": " + r.rows.toLocaleString("en-US") + (r.rows === 1 ? " row" : " rows") +
                  (r.kind === "emails"
                    ? " · " + r.matched + " matched" +
                      (r.unmatched.length ? ", " + r.unmatched.length + " not found" : "") +
                      (r.ambiguous.length ? ", " + r.ambiguous.length + " match more than one person" : "") +
                      ((r.review || []).length
                        ? ", " + r.review.length + " already used by another TeamUp person (see Possible duplicates)"
                        : "")
                    : "") +
                  (r.held
                    ? " · " + plural(r.held, "row") +
                      " for people with no email left out: give them an email below, then upload " + tuName(r.kind) +
                      " again"
                    : "") +
                  (r.other_people
                    ? " · " + plural(r.other_people, "row") +
                      " left out: nobody here has that name with that email address. No membership ends because of it."
                    : ""),
              })
            ),
            rep.sync
              ? h("span", {
                text: plural(rep.sync.registrations_matched, "future booking") + " matched to sessions · " +
                  plural(rep.sync.newly_connected, "account") + " newly connected · " + rep.sync.brought_up_to_date +
                  " connected people brought up to date.",
              })
              : null,
            rep.files.filter((r) => r.unmatched.length || r.ambiguous.length).map((r) =>
              h(
                "details",
                {},
                h("summary", { text: "Emails that didn't match anyone" }),
                h("div", { class: "list" }, [
                  ...r.unmatched.map((u) =>
                    h("small", {
                      text: (u.name || "(no name)") + " · " + u.email + " · no one by that name without an email",
                    })
                  ),
                  ...r.ambiguous.map((u) =>
                    h("small", {
                      text: (u.name || "(no name)") + " · " + u.email + " · " + u.people +
                        " people have that name; set it manually below",
                    })
                  ),
                ]),
              )
            ),
          )
          : null,
        h(
          "div",
          { class: "stat" },
          h("div", {}, h("b", { text: String(sm.people || 0) }), h("span", { text: "People" })),
          h("div", {}, h("b", { text: String(sm.connected || 0) }), h("span", { text: "Connected" })),
          h("div", {}, h("b", { text: String(sm.without_email || 0) }), h("span", { text: "No email" })),
          h("div", {}, h("b", { text: String(sm.future_registrations || 0) }), h("span", { text: "Future bookings" })),
        ),
        imports.length
          ? h(
            "table",
            { class: "mini" },
            h("tr", {}, h("th", { text: "Report" }), h("th", { text: "Rows" }), h("th", { text: "Uploaded" })),
            imports.map((i) =>
              h(
                "tr",
                {},
                h("td", { text: tuName(i.kind) + (i.file ? " (" + i.file + ")" : "") }),
                h("td", { text: Number(i.rows).toLocaleString("en-US") }),
                h("td", { text: i.at ? dt(ms(i.at)) : "" }),
              )
            ),
          )
          : null,
        unmatched.length
          ? h(
            "div",
            { class: "msg warn" },
            h("b", { text: plural(unmatched.length, "future TeamUp booking") + " with no matching session here" }),
            "Add the session (same day and start time), then tap Finish import again.",
            h(
              "details",
              {},
              h("summary", { text: "Show them" }),
              h(
                "div",
                { class: "list" },
                unmatched.map((u) =>
                  h("small", {
                    text: dt(ms(u.starts_at)) + " · " + (u.class_type || "") + (u.venue ? " · " + u.venue : "") +
                      " · " + u.name,
                  })
                ),
              ),
            ),
          )
          : null,
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn", disabled: !imports.length, text: "Finish import again", onclick: tuFinish }),
        ),
      ),
      tuDupesPanel(data.dupes),
      h(
        "section",
        { class: "panel", id: "tu_handoff" },
        h("h2", { text: "Renewal handoff" }),
        explain(
          "Everyone whose TeamUp membership still has to be stopped.",
          "For each person you see when TeamUp would charge them next, how long they're covered here, and whether TeamUp or this app should take their next payment. Stop each renewal in TeamUp before the switch, so nobody pays twice. Rows that need attention come first.",
        ),
        h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn sm",
            disabled: !imports.length,
            text: "Download renewal handoff (CSV)",
            onclick: downloadHandoff,
          }),
        ),
      ),
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "People from TeamUp" }),
        h(
          "label",
          { class: "f" },
          "Search",
          h("input", {
            type: "search",
            id: "tu_search",
            value: ui.query,
            placeholder: "Name, email or phone",
            oninput: (e) => {
              ui.query = e.target.value;
              redrawList("tulist", draw);
            },
          }),
        ),
        h(
          "div",
          { class: "filters", role: "group", "aria-label": "Show" },
          TU_FILTERS.map(([k, t]) =>
            h("button", {
              class: "fchip",
              "aria-pressed": ui.filter === k,
              text: t,
              onclick: () => {
                ui.filter = k;
                render();
              },
            })
          ),
        ),
        liveList("tulist", draw),
      ),
    ];
  }
  // Two TeamUp records that may be one person. Nothing is merged until a coach presses Merge (James, Dec 16).
  const tuWho = (x) => (x.name || "(no name)") + (x.email ? " (" + x.email + ")" : " (no email)");
  function tuMerge(a, b) {
    return ask(
      "Merge these two TeamUp records?",
      tuWho(a) + " and " + tuWho(b) +
        " become one record with both sets of sessions, payments and memberships. Later uploads, and signing up with either email, go to that record. This can't be undone here.",
      "Merge",
    )
      .then((yes) => {
        if (!yes) return;
        invalidateTeamUp();
        act(
          () => rpc("coach_teamup_merge", { p_a: a.id, p_b: b.id }),
          (r) => "Merged into one record: " + (r.name || "") + (r.email ? " (" + r.email + ")" : "") + ".",
        );
      });
  }
  function tuDupesPanel(d) {
    if (!d.length) return null;
    const range = (x) =>
      x.first_session && x.last_session
        ? shortDate(ms(x.first_session)) + " to " + shortDate(ms(x.last_session))
        : x.last_session
        ? "last " + shortDate(ms(x.last_session))
        : "";
    const side = (x) =>
      h(
        "div",
        { class: "dside" },
        h("b", { text: x.name || "(no name)" }),
        h("small", { text: [x.email || "no email", ...(x.also_emails || [])].join(", ") }),
        h("small", { text: [plural(x.sessions || 0, "session"), range(x)].filter(Boolean).join(" · ") }),
        (x.active_memberships || []).length
          ? h("small", { text: "Active in TeamUp: " + x.active_memberships.join(", ") })
          : null,
        x.linked ? h("small", { text: "Connected to " + (x.linked_name || "an account") }) : null,
      );
    return h(
      "section",
      { class: "panel", id: "tu_dupes" },
      h("h2", { text: "Possible duplicates" }),
      explain(
        "TeamUp records that may be the same person.",
        "Same person? Merge puts their sessions, payments and memberships in one record. Later uploads and sign-ups with either email go to that record. Different people? Choose Not the same person, and each keeps their own. While TeamUp is copied, a spot here that TeamUp doesn't list for that person goes a few minutes later.",
      ),
      h(
        "div",
        { class: "list" },
        d.slice(0, 100).map((p) =>
          h(
            "div",
            { class: "li dupe" },
            h("div", { class: "dpair" }, side(p.a), side(p.b)),
            h(
              "div",
              { class: "stats" },
              (p.matches || []).map((m) => h("span", { class: "chip good", text: m })),
              (p.differences || []).map((m) => h("span", { class: "chip warn", text: m })),
            ),
            h(
              "div",
              { class: "row end" },
              h("button", {
                class: "btn sm ghost",
                text: "Not the same person",
                onclick: async () => {
                  const yes = await ask(
                    "Are these two people?",
                    tuWho(p.a) + " and " + tuWho(p.b) +
                      " each keep their own record. If TeamUp is being copied, a spot here goes if TeamUp doesn't list that person for it.",
                    "Two people",
                  );
                  if (!yes) return;
                  invalidateTeamUp();
                  act(
                    () => rpc("coach_teamup_not_same", { p_a: p.a.id, p_b: p.b.id }),
                    "Noted. They won't be suggested again.",
                  );
                },
              }),
              p.can_merge
                ? h("button", { class: "btn sm", text: "Merge", onclick: () => tuMerge(p.a, p.b) })
                : h("small", { class: "muted", text: "Connected to two different accounts. Disconnect one first." }),
            ),
          )
        ),
      ),
      d.length > 100 ? h("small", { class: "muted", text: "Showing the first 100 of " + d.length + "." }) : null,
    );
  }
  async function tuPerson(x, people) {
    const members = await readMembers();
    if (!members) return;
    const e = x.entitlements || {};
    const v = { email: x.email || "", account: x.linked_email || "", other: "" };
    const line = (k, val) => h("div", { class: "kv" }, h("span", { text: k }), h("b", { text: val || "—" }));
    const hist = h("div", {});
    const close = modal([
      h("h3", { text: x.name || "TeamUp person" }),
      x.flags.length ? h("div", { class: "banner" }, x.flags.map((fl) => h("span", { text: "• " + fl }))) : null,
      h(
        "div",
        { class: "kvs" },
        line("Email in TeamUp", x.email),
        line("Other emails (merged)", (x.also_emails || []).join(", ")),
        line("Other names", (x.other_names || []).join(", ")),
        line("Phone", x.phone),
        line("Birthday", x.birthday_left_out ? "Left out (TeamUp had them under 18)" : x.birthday),
        line(
          "USA Water Polo",
          x.usaw_number ? x.usaw_number + (x.odd_usaw ? " (looks wrong; they fix it when confirming)" : "") : "",
        ),
        line("Sessions in TeamUp", String(x.events_count || 0)),
        line("Last seen", x.last_seen ? shortDate(ms(x.last_seen)) : ""),
        line("Carries over", tuCarry(e) || "Nothing"),
        line(
          "Notes",
          [
            ...(e.notes || []),
            ...(e.skipped || []).map((k) => k.membership + ": not carried over, " + k.reason),
            x.notes,
          ].filter(Boolean).join("; "),
        ),
        line(
          "Connected to",
          x.linked_user
            ? (x.linked_name || "") + " · " + (x.linked_email || "") +
              (x.linked_by_coach ? " (by an admin)" : " (automatically)")
            : x.no_auto_link
            ? "Nobody (an admin disconnected them)"
            : "Nobody yet",
        ),
      ),
      h(
        "details",
        {
          class: "mhist",
          ontoggle: (ev) => {
            if (ev.target.open && !hist.childNodes.length) {
              historyInto(hist, () => rpc("coach_teamup_history", { p_customer: x.id }));
            }
          },
        },
        h("summary", { text: "TeamUp history" }),
        hist,
      ),
      !x.linked_user
        ? h(
          "div",
          {},
          h("h4", { text: x.email ? "Connect manually" : "Give them an email" }),
          h("p", {
            class: "muted",
            text: x.email
              ? "Use this when they signed up with a different email. Their details fill in any blanks on their account, and what they are owed carries over."
              : "TeamUp had no email for them. Add the email they use, and they are connected as soon as they sign up with it (or now, if they already have).",
          }),
          x.email
            ? h(
              "label",
              { class: "f" },
              "Their account's email",
              h("input", {
                type: "email",
                id: "tu_account",
                list: "tu_accounts",
                oninput: (ev) => {
                  v.account = ev.target.value;
                },
              }),
            )
            : h(
              "label",
              { class: "f" },
              "Email",
              h("input", {
                type: "email",
                id: "tu_email",
                oninput: (ev) => {
                  v.email = ev.target.value;
                },
              }),
            ),
          h(
            "datalist",
            { id: "tu_accounts" },
            members.map((m) => h("option", { value: m.email, text: (m.first_name + " " + m.last_name).trim() })),
          ),
          h(
            "div",
            { class: "row end" },
            h("button", {
              class: "btn primary",
              text: x.email ? "Connect" : "Save email",
              onclick: () => {
                if (x.email) {
                  const m = members.find((mm) => (mm.email || "").toLowerCase() === v.account.trim().toLowerCase());
                  if (!m) {
                    showProblem("No account with that email yet. They need to sign up first.", "tu_account");
                    return;
                  }
                  const has = people.find((o) => o.linked_user === m.id && o.id !== x.id);
                  const go = () => {
                    close();
                    invalidateTeamUp();
                    act(
                      () => rpc("coach_teamup_link", { p_customer: x.id, p_user: m.id }),
                      "Connected. They confirm their details next time they open the app.",
                    );
                  };
                  if (!has) {
                    go();
                    return;
                  }
                  ask(
                    "Combine with their other TeamUp record?",
                    "That account already has TeamUp history from " + tuWho(has) + ". Connecting " + tuWho(x) +
                      " too merges the two records into one. Only do this if they are the same person.",
                    "Merge and connect",
                  )
                    .then((yes) => {
                      if (yes) go();
                    });
                } else {
                  if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) {
                    showProblem("Enter an email.", "tu_email");
                    return;
                  }
                  invalidateTeamUp();
                  act(
                    () => rpc("coach_teamup_set_email", { p_customer: x.id, p_email: v.email.trim() }),
                    "Email saved.",
                    { close },
                  );
                }
              },
            }),
          ),
        )
        : null,
      h(
        "details",
        { class: "tu-merge" },
        h("summary", { text: "Same person as another TeamUp record?" }),
        h("p", {
          class: "muted",
          text: "Pick the other record to merge them. Suggested pairs are under Possible duplicates.",
        }),
        h(
          "label",
          { class: "f" },
          "Other record (name or email)",
          h("input", {
            type: "search",
            id: "tu_merge_with",
            list: "tu_people_list",
            oninput: (ev) => {
              v.other = ev.target.value;
            },
          }),
        ),
        h(
          "datalist",
          { id: "tu_people_list" },
          people.filter((o) => o.id !== x.id).map((o) => h("option", { value: tuWho(o) })),
        ),
        h(
          "div",
          { class: "row end" },
          h("button", {
            class: "btn sm",
            text: "Merge…",
            onclick: () => {
              const o = people.find((p) => p.id !== x.id && tuWho(p) === (v.other || "").trim());
              if (!o) {
                showProblem("Pick a record from the list.", "tu_merge_with");
                return;
              }
              if (o.linked_user && x.linked_user && o.linked_user !== x.linked_user) {
                showProblem("They're connected to two different accounts. Disconnect one first.", "tu_merge_with");
                return;
              }
              close();
              tuMerge(x, o);
            },
          }),
        ),
      ),
      h(
        "div",
        { class: "row between" },
        x.linked_user
          ? h("button", {
            class: "btn ghost",
            text: "Disconnect",
            onclick: async () => {
              if (
                !(await ask(
                  "Disconnect " + (x.name || "them") + "?",
                  "Their TeamUp history no longer shows on that account and they aren't connected again automatically. The membership, unused credits and future bookings that came from TeamUp are taken back from that account.",
                  "Disconnect",
                  true,
                ))
              ) return;
              close();
              invalidateTeamUp();
              act(() => rpc("coach_teamup_unlink", { p_customer: x.id }), "Disconnected.");
            },
          })
          : h("span"),
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      ),
    ]);
  }

  return {
    view,
    latestRun,
    reset: () => {
      ui = initialView();
    },
  };
}
