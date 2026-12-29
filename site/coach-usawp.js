// @ts-check
// Coach tools USA Water Polo import: upload the membership export, check uncertain matches card by card, then Apply.
// The browser only reads the CSV and shows what the database returns (20261221120000_usawp_import.sql): matching, what
// gets filled in and every answer live in the database.
import { parseCsv } from "./csv.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { countWord, explain, h, loading, ms, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

// runId: the upload this browser is working on, if any. Its preview is shown only while it can still be applied;
// stale says it can't any more (applied, replaced by a newer upload, or gone), so the browser can forget it.
// previewFailed: the preview could not be read this time (a network problem); the upload is kept for the next try.
export async function readCoachUsawp(runId) {
  let gone = false, failed = false;
  const [last, answers, preview] = await Promise.all([
    rpc("coach_usawp_last"),
    rpc("coach_usawp_answers"),
    runId
      ? rpc("coach_usawp_preview", { p_run: runId }).catch((e) => {
        if (/That import was not found/.test(e.message || "")) gone = true;
        else failed = true;
        return null;
      })
      : null,
  ]);
  const staged = preview?.run?.status === "staged";
  return {
    last,
    answers: answers || [],
    preview: staged ? preview : null,
    stale: gone || (!!preview && !staged),
    previewFailed: failed,
  };
}

const FIELDS = {
  usaw_number: "number",
  usaw_expires: "expiration",
  birthday: "birthday",
  pronouns: "pronouns",
  usaw_status: "membership status",
};
const REASONS = {
  first_name_differs: "First name differs",
  name_only: "Same name, no birthday to compare",
  birthday_differs: "Birthday differs",
  number_differs: "A different member number is on record",
  several: "More than one possible match",
  shared_record: "Someone else in this file matches the same person",
};
const KINDS = { account: "Account", teamup: "TeamUp" };
const day = (d) => (d ? shortDate(Date.parse(d + "T12:00:00Z")) : "");
const fullName = (x) => [x.first_name, x.last_name].filter(Boolean).join(" ") || "(no name)";
const people = (n) => plural(n, "person").replace("persons", "people");
const count = (n, one, many) => n + " " + (n === 1 ? one : many);
const filling = (list) => (list || []).map((f) => FIELDS[f] || f).join(", ");
// The export's columns, except Gender: it is never sent, stored or shown.
const withoutGender = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !/^gender( \(\d+\))?$/i.test(k)));

export function createCoachUsawp({ act, ask, isBusy, currentUser }) {
  // error: the database's last refusal; note: why the upload this browser was working on is no longer shown.
  const initialView = () => ({ result: null, error: null, note: null });
  let ui = initialView();
  const runKey = () => "tsunami-usawp-run:" + currentUser();
  const latestRun = () => {
    try {
      return localStorage.getItem(runKey());
    } catch (_) {
      return null;
    }
  };
  const keepRun = (id) => {
    try {
      if (id) localStorage.setItem(runKey(), id);
      else localStorage.removeItem(runKey());
    } catch (_) { /* storage is optional */ }
  };

  function upload(file) {
    if (isBusy()) return;
    const state = ui;
    act(async () => {
      let rows;
      try {
        rows = parseCsv(await file.text()).rows.map(withoutGender);
      } catch (e) {
        throw new Error((e.message || "Couldn't read the file.") + " Nothing was changed.");
      }
      const preview = await rpc("coach_usawp_stage", { p_file: file.name, p_rows: rows });
      if (state !== ui) return false;
      keepRun(preview.run.id);
      Object.assign(ui, { result: null, error: null, note: null });
      return true;
    }, (shown) => shown && "Preview ready. Nothing changes until you press Apply.");
  }

  // Answers are saved as they are clicked; with several candidates, "Not the same" and "Decide later" cover them all.
  function answer(run, x, candidates, value) {
    const state = ui;
    act(async () => {
      try {
        for (const c of candidates) {
          await rpc("coach_usawp_answer", {
            p_run: run.id,
            p_person: x.person,
            p_kind: c.kind,
            p_id: c.id,
            p_answer: value,
          });
        }
        if (state === ui) ui.error = null;
      } catch (e) {
        if (state === ui) ui.error = e.message || "Couldn't save that answer. Try again.";
        throw e;
      }
    });
  }

  async function apply(preview) {
    const marked = preview.review.filter((x) => x.answer === "same").length;
    const yes = await ask(
      "Apply this import?",
      "This fills in details for " + people(preview.counts.fill) + " under Will fill in" +
        (marked ? " and " + plural(marked, "card") + " marked Same person" : "") +
        ", and updates membership statuses. It can't be undone here.",
      "Apply",
    );
    if (!yes) return;
    const state = ui;
    act(async () => {
      try {
        const summary = await rpc("coach_usawp_apply", { p_run: preview.run.id });
        if (state !== ui) return false;
        keepRun(null);
        ui.result = summary;
        ui.error = null;
        return true;
      } catch (e) {
        if (state === ui) ui.error = e.message || "Couldn't apply the import. Try again.";
        throw e;
      }
    }, (shown) => shown && "Import applied.");
  }

  function undo(a) {
    act(() => rpc("coach_usawp_undo", { p_answer: a.id }), "Forgotten. Details already filled in stay.");
  }

  const exportSide = (x) =>
    h(
      "div",
      { class: "dside" },
      h("b", {
        text: "USA Water Polo: " +
          [
            fullName(x),
            x.birthday ? "born " + day(x.birthday) : "no birthday",
            (x.numbers || []).map((n) => "#" + n).join(", "),
            x.expires ? "expires " + day(x.expires) : "no expiration",
          ].filter(Boolean).join(" · "),
      }),
      x.status ? h("small", { text: "Membership: " + x.status }) : null,
    );
  // The kept person's memberships when USA Water Polo has two (or more) for one person, newest expiry first.
  const twoMemberships = (
    x,
  ) => (x.memberships?.length
    ? h(
      "div",
      { class: "dside" },
      h("b", {
        text: countWord(x.memberships.length).replace(/^./, (a) => a.toUpperCase()) + " USA Water Polo memberships",
      }),
      x.memberships.map((m) =>
        h("small", {
          text: [
            m.number ? "#" + m.number : "no number",
            m.birthday ? "born " + day(m.birthday) : "no birthday",
            m.expires ? "expires " + day(m.expires) : "no expiration",
          ].join(" · "),
        })
      ),
      h("small", { text: "Apply fills in the newer one and asks the player which is theirs." }),
    )
    : null);
  const recordSide = (c, run, x, several) =>
    h(
      "div",
      { class: "dside" },
      h("b", {
        text: KINDS[c.kind] + ": " +
          [
            (c.name || "(no name)") + matchedLegalName(c),
            c.birthday ? "born " + day(c.birthday) : "no birthday",
            c.usaw_number ? "#" + c.usaw_number : "no number",
            c.usaw_expires ? "expires " + day(c.usaw_expires) : null,
          ].filter(Boolean).join(" · "),
      }),
      h("small", { text: c.would_fill?.length ? "Would fill in: " + filling(c.would_fill) : "Nothing to fill in" }),
      several
        ? h(
          "div",
          { class: "row" },
          answerButton(
            "Same person",
            c.answer === "same",
            () => answer(run, x, [c], "same"),
            "Same person as " + (c.name || "(no name)") + " (" + KINDS[c.kind] + ")",
          ),
        )
        : null,
    );
  const answerButton = (text, on, go, label) =>
    h("button", {
      class: "btn sm",
      "aria-pressed": on ? "true" : "false",
      "aria-label": label,
      text,
      disabled: isBusy(),
      onclick: go,
    });

  function card(run, x) {
    const cands = x.candidates || [], several = cands.length > 1;
    const status = x.answer === "same"
      ? "Answer: same person. Filled in when you press Apply."
      : x.answer === "not_same"
      ? "Answer: not the same. They won't be suggested again."
      : "Not answered yet. It stays for the next import unless you answer.";
    return h(
      "div",
      { class: "li dupe uw-card", "data-k": "uw-" + x.person },
      h("b", { text: REASONS[x.reason] || "Check this match" }),
      x.conflict
        ? h("div", {
          class: "msg warn",
          text:
            "This row and another in the file point at the same player or share a member number, so neither is filled. Fix the record manually, or leave them for the next import.",
        })
        : null,
      h(
        "div",
        { class: "dpair" },
        h("div", { class: "dside" }, exportSide(x), twoMemberships(x)),
        h("div", { class: "dside" }, cands.map((c) => recordSide(c, run, x, several))),
      ),
      h("small", { class: "muted", text: status }),
      h(
        "div",
        { class: "row end" },
        several ? null : answerButton("Same person", x.answer === "same", () => answer(run, x, cands, "same")),
        answerButton("Not the same", x.answer === "not_same", () => answer(run, x, cands, "not_same")),
        h("button", {
          class: "btn sm ghost",
          text: "Decide later",
          disabled: isBusy(),
          onclick: () => answer(run, x, cands, "later"),
        }),
      ),
    );
  }

  const matchedLegalName = (c) => c.legal_name_match ? " (matched legal / USA Water Polo name)" : "";
  const target = (x) =>
    (x.candidates || []).map((c) => KINDS[c.kind] + ": " + (c.name || "(no name)") + matchedLegalName(c)).join(", ");
  const group = (title, list, line, extra) =>
    h(
      "details",
      {},
      h("summary", { text: title + " (" + list.length + ")" }),
      list.length
        ? h(
          "div",
          { class: "list" },
          list.slice(0, 600).map((x) =>
            extra && x.memberships?.length
              ? h("div", {}, h("small", { text: line(x) }), extra(x))
              : h("small", { text: line(x) })
          ),
        )
        : h("small", { class: "muted", text: "Nobody." }),
    );

  function previewPanel(p) {
    const c = p.counts, run = p.run;
    return h(
      "section",
      { class: "panel", id: "uw_preview" },
      h("h2", { text: "Preview of " + (run.file_name || "the export") }),
      h("p", { class: "muted", text: "Nothing changes until you press Apply." }),
      group("Will fill in", p.fill, (x) =>
        fullName(x) + " → " + target(x) + " · " + filling(
          x.candidates?.find((k) => k.answer !== "not_same")?.would_fill,
        ) +
        (x.conflict ? " · skipped: clashes with another row" : ""), twoMemberships),
      h("h3", { text: "Needs your check (" + p.review.length + ")" }),
      p.review.length
        ? h(
          "div",
          { class: "list" },
          p.review.map((x) => card(run, x)),
        )
        : h("small", { class: "muted", text: "Nothing to check." }),
      group(
        "Nothing to change",
        p.no_change,
        (x) => fullName(x) + " → " + target(x) + (x.reason === "number_differs" ? " (number differs)" : ""),
        twoMemberships,
      ),
      group(
        "No match",
        p.none,
        (x) =>
          fullName(x) + " · " + (x.numbers || []).map((n) => "#" + n).join(", ") + (x.status ? " · " + x.status : ""),
      ),
      group("Membership needs action", p.needs_action, (x) => fullName(x) + " · " + x.status),
      h(
        "div",
        { class: "list" },
        h("small", { text: "No member number (skipped): " + (c.no_number || 0) }),
        c.no_name ? h("small", { text: "No name (skipped): " + c.no_name }) : null,
        c.two_memberships
          ? h("small", {
            text: people(c.two_memberships) +
              ([p.fill, p.review, p.no_change, p.none].flat().some((x) => x?.memberships?.length > 2)
                ? " with more than one USA Water Polo membership, shown as one."
                : " with two USA Water Polo memberships, shown as one."),
          })
          : null,
        c.bad_dates
          ? h("small", {
            text: people(c.bad_dates) + (c.bad_dates === 1 ? " has" : " have") +
              " a date that couldn't be read. That date is left out; check the file if it matters.",
          })
          : null,
        c.conflicts
          ? h("div", {
            class: "msg warn",
            text: "Skipped at Apply: " + people(c.conflicts) +
              " in a clash with another row in the file (the same player, or a shared member number).",
          })
          : null,
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn primary", text: "Apply", disabled: isBusy(), onclick: () => apply(p) }),
      ),
      h("small", {
        class: "muted",
        text: "Apply fills in everything under Will fill in, plus every card marked Same person.",
      }),
    );
  }

  function resultBanner(r) {
    const by = r.by_field || {};
    const parts = [
      by.usaw_number ? count(by.usaw_number, "member number", "member numbers") : null,
      by.usaw_expires ? count(by.usaw_expires, "expiration date", "expiration dates") : null,
      by.birthday ? count(by.birthday, "birthday", "birthdays") : null,
      by.pronouns ? "pronouns for " + people(by.pronouns) : null,
      by.usaw_status ? count(by.usaw_status, "membership status", "membership statuses") : null,
    ].filter(Boolean);
    return h(
      "div",
      { class: "banner ok", id: "uw_result", role: "status" },
      h("b", { text: "Import applied" }),
      h("span", {
        text: "Filled in details for " + people(r.filled || 0) + (parts.length ? ": " + parts.join(", ") : "") + ".",
      }),
      h("span", {
        text: [
          plural(r.confirmed || 0, "card") + " confirmed",
          r.skipped_review ? plural(r.skipped_review, "card") + " left for the next import" : null,
          r.asked ? "asked " + plural(r.asked, "player") + " to choose their membership" : null,
          r.conflicts ? people(r.conflicts) + " skipped: clashed with another row" : null,
        ].filter(Boolean).join(" · ") + ".",
      }),
    );
  }

  function lastLine(l) {
    if (!l) return "No import yet.";
    const s = l.summary || {};
    return [
      "Last import: " + shortDate(ms(l.applied_at)) + (l.applied_by ? " by " + l.applied_by : ""),
      plural(s.rows || 0, "row"),
      (s.filled || 0) + " filled in",
      (s.confirmed || 0) + " confirmed on cards",
    ].join(" · ");
  }

  function answersPanel(list) {
    return h(
      "details",
      { id: "uw_answers" },
      h("summary", { text: "Remembered answers (" + list.length + ")" }),
      h("p", {
        class: "muted",
        text: "Each answer is used again at every import. Undo forgets it; details already filled in stay.",
      }),
      list.length
        ? h(
          "div",
          { class: "list" },
          list.slice(0, 200).map((a) =>
            h(
              "div",
              { class: "li" },
              h("small", {
                text: [
                  a.name || "(no name)",
                  KINDS[a.kind],
                  "#" + a.member_number,
                  a.answer === "same" ? "Same person" : "Not the same",
                  [a.answered_by, a.answered_at ? shortDate(ms(a.answered_at)) : null].filter(Boolean).join(", "),
                ].filter(Boolean).join(" · "),
              }),
              h("button", {
                class: "btn sm ghost",
                text: "Undo",
                "aria-label": "Undo: " + (a.name || "") + " #" + a.member_number,
                disabled: isBusy(),
                onclick: () => undo(a),
              }),
            )
          ),
        )
        : h("small", { class: "muted", text: "None yet." }),
      list.length > 200
        ? h("small", { class: "muted", text: "Showing the 200 most recent of " + list.length + "." })
        : null,
    );
  }

  function view(data) {
    if (!data) return [loading("Loading USA Water Polo import…")];
    if (data.stale && latestRun()) {
      keepRun(null);
      ui.note =
        "The upload you were working on can't be applied anymore: it was applied, or someone uploaded a newer one." +
        " Your answers on cards are kept. Choose the export again for a fresh preview.";
    }
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "USA Water Polo memberships" }),
        h("p", { class: "muted", id: "uw_last", "aria-live": "polite", text: lastLine(data.last) }),
        explain(
          "Upload the USA Water Polo membership CSV to preview changes before applying.",
          "Download the membership status report from USA Water Polo as CSV and choose it here. It fills in missing member numbers, expiration dates, birthdays, and pronouns, and keeps expiration dates current. You see what would change before anything is saved.",
        ),
        h(
          "label",
          { class: "btn upload" + (latestRun() ? "" : " primary") + (isBusy() ? " disabled" : "") },
          "Choose the export (CSV)…",
          h("input", {
            type: "file",
            id: "uw_file",
            accept: ".csv,text/csv",
            onchange: (e) => {
              const f = e.target.files[0];
              e.target.value = "";
              e.target.blur();
              if (f) upload(f);
            },
          }),
        ),
        // Kept here, outside the preview: a refused Apply or answer can take the preview away with it.
        ui.error ? h("div", { class: "banner bad", id: "uw_error", role: "alert", text: ui.error }) : null,
        ui.note ? h("div", { class: "msg warn", id: "uw_note", role: "status", text: ui.note }) : null,
        data.previewFailed
          ? h("div", {
            class: "msg warn",
            text: "Couldn't load the preview of your upload. Reload the page to try again.",
          })
          : null,
        ui.result ? resultBanner(ui.result) : null,
        answersPanel(data.answers),
      ),
      data.preview ? previewPanel(data.preview) : null,
    ].filter(Boolean);
  }

  return {
    view,
    latestRun,
    reset: () => {
      ui = initialView();
    },
  };
}
