// @ts-check
// Practice editor and scheduling dialogs. Saved schedules still go through Supabase and its database rules.
import { showProblem } from "./problems.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  add,
  COHORTS,
  F,
  fill,
  h,
  ms,
  pacificDate,
  plural,
  range,
  typePicker,
  TZ,
} from "./view-helpers.js?v=__BUILD__";

// "2026-12-08" + "18:45" in Pacific time -> epoch ms, whatever the viewer's own time zone.
export function pacificToUtc(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d{2}:\d{2}$/.test(time || "")) return 0;
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (hour > 23 || minute > 59) return 0;
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const partsAt = (utc) =>
    Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: TZ,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(new Date(utc)).map((p) => [p.type, p.value]),
    );
  const matches = (utc) => {
    const p = partsAt(utc);
    return +p.year === year && +p.month === month && +p.day === day && +p.hour === hour && +p.minute === minute;
  };
  // Sampling both sides of the requested local day covers both standard and daylight offsets.
  const candidates = new Set();
  for (let utc = wall - 36 * 36e5; utc <= wall + 36 * 36e5; utc += 15 * 60e3) {
    if (matches(utc)) candidates.add(utc);
  }
  if (!candidates.size) return 0;
  // Match PostgreSQL's AT TIME ZONE choice for repeated wall times: the later (standard-time) instant.
  return Math.max(...candidates);
}

const scheduleDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const scheduleField = (label, control) => h("label", { class: "f" }, label, control);
const scheduleSelect = (options, value) => {
  const select = h("select", {}, options.map(([id, name]) => h("option", { value: id, text: name })));
  select.value = value;
  return select;
};
function scheduleWeekdays() {
  const days = scheduleDays.map((name, i) => {
    const input = h("input", { type: "checkbox", value: i + 1, "aria-label": name });
    return { input, label: h("label", { class: "check" }, input, name.slice(0, 3)) };
  });
  return {
    field: h(
      "fieldset",
      { class: "multi" },
      h("legend", { text: "Days of the week" }),
      h("div", { class: "row wrap" }, days.map((d) => d.label)),
    ),
    value: () => days.filter((d) => d.input.checked).map((d) => Number(d.input.value)),
  };
}

function practiceDatePicker(today, changed) {
  const selected = new Set();
  const month = new Date(today.slice(0, 7) + "-01T00:00:00Z");
  const title = h("b", { "aria-live": "polite" });
  const dates = h("div", { class: "schedule-calendar" });
  const count = h("small", { class: "muted", "aria-live": "polite", text: "0 dates selected" });
  const previous = h("button", {
    type: "button",
    class: "btn sm",
    "aria-label": "Previous month",
    text: "‹",
    onclick: () => move(-1),
  });
  const next = h("button", {
    type: "button",
    class: "btn sm",
    "aria-label": "Next month",
    text: "›",
    onclick: () => move(1),
  });
  const calendarDate = (day) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), day));
  const monthLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
  const dateLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "full" });
  function move(step) {
    month.setUTCMonth(month.getUTCMonth() + step);
    draw();
    if (previous.disabled && step === -1) next.focus();
  }
  function draw() {
    title.textContent = monthLabel.format(month);
    previous.disabled = month.toISOString().slice(0, 7) <= today.slice(0, 7);
    const header = [scheduleDays[6], ...scheduleDays.slice(0, 6)].map((day) =>
      h("span", { "aria-hidden": "true", text: day.slice(0, 3) })
    );
    const blanks = Array.from({ length: month.getUTCDay() }, () => h("span"));
    const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
    const buttons = Array.from({ length: last }, (_, i) => {
      const date = calendarDate(i + 1), key = date.toISOString().slice(0, 10);
      return h("button", {
        type: "button",
        class: "btn sm",
        text: i + 1,
        disabled: key < today,
        "aria-label": dateLabel.format(date),
        "aria-pressed": String(selected.has(key)),
        onclick: (e) => {
          if (selected.has(key)) selected.delete(key);
          else selected.add(key);
          e.currentTarget.setAttribute("aria-pressed", String(selected.has(key)));
          count.textContent = plural(selected.size, "date") + " selected";
          changed();
        },
      });
    });
    fill(dates, ...header, ...blanks, ...buttons);
  }
  draw();
  return {
    field: h(
      "div",
      { class: "schedule-fields", role: "group", "aria-label": "Practice dates" },
      h("div", { class: "row between" }, previous, title, next),
      dates,
      count,
    ),
    value: () => [...selected].sort(),
  };
}

export function createPracticeScheduling({ act, ask, isAdmin, modal, onSaved, tiersEnabled, what }) {
  const cancelPractice = (p, urgentOnly = false) =>
    import("./pool-closure-dialog.js?v=__BUILD__")
      .then((m) => m.cancelPractice(p, urgentOnly, { act, isAdmin, modal, what }))
      .catch(() => showProblem("Couldn't open the cancellation dialog. Try again."));
  async function deletePractice(p) {
    if (await ask("Delete this " + what(p) + "?", "Nobody has signed up, so it's removed.", "Delete", true)) {
      act(() => q(sb.from("practices").delete().eq("id", p.id)), "Deleted.");
    }
  }

  function practiceForm(p, newKind, { settings: st, venues, tiers, locked }) {
    const kind = p ? p.kind : (newKind || "practice"),
      ev = kind === "event",
      oc = kind === "olympic_club",
      bc = kind === "bootcamp";
    const hasName = kind !== "practice", priceNeeded = ev || bc;
    const local = (msv) => {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
          timeZone: TZ,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).formatToParts(new Date(msv)).map((x) => [x.type, x.value]),
      );
      return { date: parts.year + "-" + parts.month + "-" + parts.day, time: parts.hour + ":" + parts.minute };
    };
    const hrs = (a, b) => String(Math.round((a - b) / 36e5));
    const v = p
      ? {
        name: p.name,
        title: p.title,
        address: p.address,
        date: local(p.start).date,
        endDate: local(p.end).date,
        from: local(p.start).time,
        to: local(p.end).time,
        fc: p.fieldCap,
        gc: p.goalieCap,
        fee: String(p.fee / 100),
        opens: hrs(p.start, p.opensAt),
        full: hrs(p.start, p.fullRefundBy),
        cancel: hrs(p.start, p.cancelBy),
        pct: String(p.latePct),
        note: p.note || "",
        neighbor: p.neighborNote,
        eligibility: p.eligibility,
        tiers: [...p.eligibleTiers],
        byTier: p.opensByTier,
        refunds: p.refundPolicy,
        lead: p.raw?.lead_user_id || "",
        cohort: p.cohort || "",
      }
      : {
        name: "",
        title: oc ? "" : st.default_title || "",
        address: oc ? "" : st.default_address || "",
        date: "",
        endDate: "",
        from: ev ? "09:00" : "18:45",
        to: ev ? "17:00" : "20:30",
        fc: oc ? 13 : st.field_cap || 28,
        gc: ev || oc || bc ? 0 : (st.goalie_cap || 4),
        fee: priceNeeded ? "" : String(((oc ? st.olympic_club_cents : st.drop_in_cents) || 0) / 100),
        opens: String(st.opens_hours || 0),
        full: String(st.full_refund_hours == null ? 24 : st.full_refund_hours),
        cancel: String(st.cancel_hours || 0),
        pct: String(st.late_refund_pct == null ? 0 : st.late_refund_pct),
        note: "",
        neighbor: "",
        eligibility: "everyone",
        tiers: [],
        byTier: !ev,
        refunds: "standard",
        lead: "",
        cohort: "",
      };
    const init = { ...v };
    const types = kind === "practice" ? typePicker(p?.types || []) : null;
    const inp = (lab, key, type, attrs) =>
      h(
        "label",
        { class: "f" },
        lab,
        h("input", {
          type: type || "text",
          value: v[key],
          id: "p_" + key,
          oninput: (e) => {
            v[key] = e.target.value;
          },
          ...(attrs || {}),
        }),
      );
    const pick = (lab, key, opts, onch) =>
      h(
        "label",
        { class: "f" },
        lab,
        h("select", {
          id: "p_" + key,
          onchange: (e) => {
            v[key] = e.target.value;
            if (onch) onch();
          },
        }, opts.map(([val, t]) => h("option", { value: val, text: t, selected: String(v[key]) === String(val) }))),
      );
    const title = inp(ev || oc ? "Where" : "Title", "title");
    const address = inp("Address", "address");
    const venuePick = venues.length
      ? h(
        "label",
        { class: "f" },
        "Pool",
        h(
          "select",
          {
            id: "p_venue",
            onchange: (e) => {
              const ve = venues.find((x) => x.id === e.target.value);
              if (ve) {
                v.title = ve.name;
                v.address = ve.address;
                title.querySelector("input").value = ve.name;
                address.querySelector("input").value = ve.address;
              }
            },
          },
          h("option", { value: "", text: "Pick a pool…" }),
          venues.map((ve) => h("option", { value: ve.id, text: ve.name, selected: ve.name === v.title })),
        ),
      )
      : null;
    // The coaches and admins arrive a moment after the form opens; until then it shows who leads now.
    const lead = pick("Led by (optional)", "lead", [["", "No one yet"], ...(v.lead ? [[v.lead, "Current lead"]] : [])]);
    q(sb.from("profiles").select("id,first_name,last_name").in("role", ["coach", "admin"]).is("closed_at", null)).then(
      (people) =>
        fill(
          lead.querySelector("select"),
          h("option", { value: "", text: "No one yet" }),
          people.map((x) => [x.id, (x.first_name + " " + x.last_name).trim()]).sort((a, b) => a[1].localeCompare(b[1]))
            .map(([id, name]) => h("option", { value: id, text: name || "No name yet", selected: id === v.lead })),
        ),
    ).catch(() => {});
    const tierBox = h(
      "div",
      { class: "f", hidden: v.eligibility !== "tiers" },
      "Which tiers",
      h(
        "div",
        { class: "row wrap" },
        tiers.map((t) =>
          h(
            "label",
            { class: "check" },
            h("input", {
              type: "checkbox",
              checked: v.tiers.includes(t.id),
              onchange: (e) => {
                v.tiers = e.target.checked ? [...v.tiers, t.id] : v.tiers.filter((x) => x !== t.id);
              },
            }),
            h("span", { text: t.name }),
          )
        ),
      ),
    );
    const lockNote = locked
      ? h("p", { class: "muted", text: "Price and refund rules are locked because players have signed up." })
      : null;
    const close = modal([
      h("h3", { text: (p ? "Edit " : "Add ") + what({ kind }) }),
      ev
        ? inp("Event name (e.g. Mavericks Cup)", "name")
        : bc
        ? inp("Bootcamp name (optional, e.g. Beginner Bootcamp)", "name")
        : oc
        ? inp("Name (optional)", "name")
        : null,
      oc
        ? h("p", {
          class: "muted",
          text:
            "Olympic Club has one list of spots for field players and goalies together. Everyone pays, members included, unless they have a Complimentary plan.",
        })
        : null,
      bc ? h("p", { class: "muted", text: "Bootcamp credits from a pack pay for bootcamps only." }) : null,
      venuePick,
      title,
      address,
      h(
        "div",
        { class: "grid2" },
        inp(ev ? "Starts on" : "Date", "date", "date"),
        h("div", { class: "grid2" }, inp("Start", "from", "time"), inp("End", "to", "time")),
      ),
      types?.el,
      kind === "practice" ? pick("Cohort day", "cohort", [["", "Not a cohort day"], ...Object.entries(COHORTS)]) : null,
      ev ? inp("Ends on (for events over several days; blank = same day)", "endDate", "date") : null,
      oc ? inp("Spots", "fc", "number", { min: 0 }) : h(
        "div",
        { class: "grid2" },
        inp(ev || bc ? "Spots" : "Field spots", "fc", "number", { min: 0 }),
        inp("Goalie spots" + (ev || bc ? " (0 = no goalie list)" : ""), "gc", "number", { min: 0 }),
      ),
      inp("Price ($, 0 = free)", "fee", "number", { min: 0, step: "0.5", disabled: locked }),
      ev
        ? h(
          "div",
          { class: "grid2" },
          pick("Who can sign up", "eligibility", [
            ["everyone", "Everyone"],
            ...(tiersEnabled() || v.eligibility === "tiers" ? [["tiers", "Certain tiers"]] : []),
            ["invite", "Invite only"],
          ], () => {
            tierBox.hidden = v.eligibility !== "tiers";
          }),
          tiersEnabled()
            ? pick("Signups open", "byTier", [["false", "Right away for everyone"], ["true", "By tier (early access)"]])
            : pick("Signups open", "byTier", [["false", "Right away"], ["true", "The usual hours before"]]),
        )
        : null,
      ev ? tierBox : null,
      h(
        "div",
        { class: "grid2" },
        inp(
          "Signups open (hours before)" + (ev && tiersEnabled() ? ", for tiers without early access" : ""),
          "opens",
          "number",
          { min: 0 },
        ),
        ev ? pick("Refunds", "refunds", [["standard", "Usual refund rules"], ["none", "No refunds"]]) : h("span"),
      ),
      h(
        "div",
        { class: "grid2" },
        inp("Full refund until (hours before)", "full", "number", { min: 0 }),
        inp("No refund within (hours before)", "cancel", "number", { min: 0 }),
      ),
      inp("Refund between those two (%)", "pct", "number", { min: 0, max: 100, disabled: locked }),
      lockNote,
      lead,
      h(
        "label",
        { class: "f" },
        "Practice note",
        h("textarea", {
          id: "p_note",
          oninput: (e) => {
            v.note = e.target.value;
          },
          text: v.note,
        }),
      ),
      ev ? null : inp("Good-neighbor note (optional)", "neighbor", "text", {
        maxLength: 160,
        placeholder: "Please tighten the lane lines after practice.",
        "aria-describedby": "neighbor-help",
      }),
      ev ? null : h("p", {
        id: "neighbor-help",
        class: "muted",
        text: "One line about sharing the pool. Players with a spot see it.",
      }),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: p
            ? "Save changes"
            : ({ event: "Add event", olympic_club: "Add session", bootcamp: "Add bootcamp" })[kind] || "Add practice",
          onclick: () => {
            const endDate = ev && v.endDate ? v.endDate : v.date;
            const start = p && v.date === init.date && v.from === init.from ? p.start : pacificToUtc(v.date, v.from);
            const end = p && endDate === init.endDate && v.to === init.to ? p.end : pacificToUtc(endDate, v.to);
            if (ev && !String(v.name).trim()) return showProblem("Give the event a name.", "p_name");
            if (!String(v.title).trim() || !start || !end || end <= start) {
              return showProblem(
                "Add a place, a date, and a start before the end.",
                !String(v.title).trim() ? "p_title" : !v.date ? "p_date" : !v.from ? "p_from" : "p_to",
              );
            }
            if (String(v.fee).trim() === "") return showProblem("Set a price (0 for free).", "p_fee");
            if (ev && v.eligibility === "tiers" && !v.tiers.length) {
              return showProblem("Pick at least one tier, or let everyone sign up.", "p_eligibility");
            }
            if (+v.full < +v.cancel) {
              return showProblem("The full refund cutoff can't be later than the no-refund cutoff.", "p_full");
            }
            const before = (x) => new Date(start - Math.max(0, +x || 0) * 36e5).toISOString();
            const byTier = String(v.byTier) === "true";
            const row = {
              kind,
              name: hasName ? String(v.name).trim() : "",
              title: String(v.title).trim(),
              address: String(v.address).trim(),
              starts_at: new Date(start).toISOString(),
              ends_at: new Date(end).toISOString(),
              field_cap: Math.max(0, +v.fc || 0),
              goalie_cap: oc ? 0 : Math.max(0, +v.gc || 0),
              eligibility: ev ? v.eligibility : "everyone",
              eligible_tiers: ev && v.eligibility === "tiers" ? v.tiers : [],
              opens_by_tier: byTier,
              note: String(v.note).trim(),
            };
            if (v.lead !== init.lead) row.lead_user_id = v.lead || null;
            if (v.neighbor !== init.neighbor) row.neighbor_note = v.neighbor.trim();
            if (types) row.types = types.value();
            if (v.cohort !== init.cohort) row.cohort = v.cohort || null;
            // A new one gets every deadline. An edit sends only the ones whose hours changed (a new date moves the rest
            // with it).
            const moved = (k) => !p || String(v[k]) !== String(init[k]) || (k === "opens" && byTier !== p.opensByTier);
            if (moved("opens")) {
              row.opens_at = !byTier
                ? (p ? new Date(Math.min(p.opensAt, Date.now())).toISOString() : new Date().toISOString())
                : before(v.opens);
            }
            if (moved("cancel")) row.cancel_by = before(v.cancel);
            if (moved("full") || moved("cancel")) row.full_refund_by = before(v.full);
            if (!locked) {
              row.fee_cents = Math.round(Math.max(0, +v.fee) * 100);
              row.late_refund_pct = Math.min(100, Math.max(0, Math.round(+v.pct || 0)));
              row.refund_policy = ev ? v.refunds : "standard";
            }
            act(
              () =>
                q(p ? sb.from("practices").update(row).eq("id", p.id) : sb.from("practices").insert(row)).then(close),
              p
                ? "Saved."
                : ({ event: "Event added.", olympic_club: "Olympic Club session added.", bootcamp: "Bootcamp added." })[
                  kind
                ] || "Practice added.",
            );
          },
        }),
      ),
    ]);
  }

  function reopenPractice(p) {
    act(() => q(sb.from("practices").update({ cancelled: false }).eq("id", p.id)), "Reopened. Signups stay canceled.");
  }

  function practiceScheduleDialog(edit, { practices, venues, settings, now }) {
    const today = pacificDate(Date.now());
    const scheduleMode = scheduleSelect(
      [["weekly", "Repeat weekly"], ["calendar", "Pick dates on calendar"]],
      "weekly",
    );
    const first = h("input", { type: "date", value: today, required: true });
    const last = h("input", { type: "date", min: today, required: !edit });
    const days = scheduleWeekdays();
    const fields = h("fieldset", { class: "schedule-fields" });
    const calendar = edit ? null : practiceDatePicker(today, clearPreview);
    const currentPools = [
      ...new Set(practices.filter((p) => p.kind === "practice" && p.start > now && !p.cancelled).map((p) => p.title)),
    ].sort();
    const currentPool = scheduleSelect([["", "All pools"], ...currentPools.map((pool) => [pool, pool])], "");
    const currentStart = h("input", { type: "time" });
    const defaultPool = venues.find((v) => v.name === settings?.default_title)?.id || "";
    const pool = scheduleSelect([
      ["", edit ? "Keep current pool" : "Pick a pool…"],
      ...venues.map((v) => [v.id, v.name]),
    ], edit ? "" : defaultPool);
    pool.required = !edit;
    const start = h("input", { type: "time", value: edit ? "" : "18:45", required: !edit });
    const end = h("input", { type: "time", value: edit ? "" : "20:30", required: !edit });
    const fieldCap = h("input", { type: "number", min: 0, step: 1, value: edit ? "" : settings?.field_cap ?? 28 });
    const goalieCap = h("input", { type: "number", min: 0, step: 1, value: edit ? "" : settings?.goalie_cap ?? 4 });
    const error = h("p", { class: "banner bad", role: "alert", hidden: true });
    const preview = h("div", { class: "schedule-fields" });
    const check = h("button", { type: "submit", class: "btn primary", text: "Preview" });
    const save = h("button", { type: "button", class: "btn primary", hidden: true, onclick: () => request(true) });
    const dismiss = h("button", { type: "button", class: "btn ghost", text: "Close", onclick: () => close() });
    const practiceDates = h(
      "div",
      { class: "schedule-fields" },
      h(
        "div",
        { class: "grid2" },
        scheduleField("From date", first),
        scheduleField(edit ? "Through date (optional)" : "Pool permit end date", last),
      ),
      days.field,
    );
    add(
      fields,
      ...(edit
        ? [
          practiceDates,
          h(
            "div",
            { class: "grid2" },
            scheduleField("Current pool", currentPool),
            scheduleField("Current start time (optional)", currentStart),
          ),
          h("p", {
            class: "muted",
            text: "Leave a change blank to keep each practice’s current value. Select weekdays to narrow the list.",
          }),
        ]
        : [scheduleField("Choose dates", scheduleMode), practiceDates, calendar.field]),
      scheduleField(edit ? "New pool" : "Pool", pool),
      h(
        "div",
        { class: "grid2" },
        scheduleField("Start time (Pacific)", start),
        scheduleField("End time (Pacific)", end),
      ),
      h("div", { class: "grid2" }, scheduleField("Field spots", fieldCap), scheduleField("Goalie spots", goalieCap)),
    );

    let reviewed = null, args = null;
    function clearPreview() {
      reviewed = null;
      fill(preview);
      save.hidden = true;
      check.className = "btn primary";
      error.hidden = true;
    }
    function showMode() {
      const pickDates = scheduleMode.value === "calendar";
      practiceDates.hidden = pickDates;
      first.disabled = last.disabled = pickDates;
      calendar.field.hidden = !pickDates;
    }
    if (!edit) {
      first.min = today;
      showMode();
      scheduleMode.addEventListener("change", showMode);
    }
    const form = h(
      "form",
      {
        class: "schedule-fields",
        oninput: clearPreview,
        onsubmit: (e) => {
          e.preventDefault();
          request(false);
        },
      },
      fields,
      error,
      preview,
      h("div", { class: "row end wrap" }, dismiss, check, save),
    );
    const close = modal([h("h3", { text: edit ? "Bulk edit practices" : "Add multiple practices" }), form]);

    function readArgs() {
      const caps = {
        p_field_cap: fieldCap.value === "" ? null : fieldCap.valueAsNumber,
        p_goalie_cap: goalieCap.value === "" ? null : goalieCap.valueAsNumber,
      };
      const times = { p_start: start.value || null, p_end: end.value || null };
      if (edit) {
        return {
          p_from: first.value,
          p_through: last.value || null,
          p_weekdays: days.value(),
          p_pool: currentPool.value || null,
          p_current_start: currentStart.value || null,
          p_new_pool: pool.value || null,
          ...times,
          ...caps,
        };
      }
      const pickDates = scheduleMode.value === "calendar";
      return {
        p_pool: pool.value,
        ...times,
        ...caps,
        p_from: pickDates ? null : first.value,
        p_through: pickDates ? null : last.value,
        p_weekdays: pickDates ? null : days.value(),
        p_dates: pickDates ? calendar.value() : null,
      };
    }
    function previewRow(row) {
      const hours = (from, to) => range({ start: ms(from), end: ms(to) });
      const old = edit
        ? [
          row.old_title + " · " + hours(row.old_start, row.old_end),
          row.old_field_cap + " field / " + row.old_goalie_cap + " goalie",
        ].join(" · ")
        : "";
      const proposed = row.title + " · " + hours(row.starts_at, row.ends_at) + " · " + row.field_cap + " field / " +
        row.goalie_cap + " goalie";
      const booking = edit && (row.field_taken || row.goalie_taken)
        ? row.field_taken + " field / " + row.goalie_taken + " goalie spots booked or held"
        : "";
      return h(
        "li",
        { class: "schedule-preview-row" },
        h("b", {
          text: F(ms(row.old_start || row.starts_at), {
            weekday: "short",
            month: "short",
            day: "numeric",
            year: "numeric",
          }),
        }),
        old ? h("small", { class: "muted", text: "Current · " + old }) : null,
        h("small", { text: (edit ? "New · " : "") + proposed }),
        edit && row.old_address !== row.address ? h("small", { text: row.address }) : null,
        booking ? h("small", { class: "muted", text: booking }) : null,
        row.canceled
          ? h("small", {
            class: "muted",
            text: row.existing
              ? "Canceled · skipped. To add it back, use Pick dates on calendar."
              : "The canceled practice stays on the schedule, and this one is added.",
          })
          : row.existing
          ? h("small", { class: "muted", text: "Already on the calendar · skipped" })
          : row.problem
          ? h("small", { class: "banner bad", text: row.problem })
          : null,
      );
    }
    async function request(apply) {
      if (fields.disabled || (apply && !reviewed?.ready)) return;
      if (!apply) {
        clearPreview();
        args = readArgs();
      }
      const params = apply ? { ...args, p_token: reviewed.token } : args;
      fields.disabled = check.disabled = save.disabled = true;
      dismiss.disabled = apply;
      check.textContent = apply ? "Preview" : "Loading preview…";
      try {
        const result = await rpc(edit ? "coach_edit_practices" : "coach_add_practices", params);
        if (!form.isConnected) return;
        if (apply) {
          close();
          await onSaved(plural(result.count, "practice") + (edit ? " updated." : " added."));
          return;
        }
        reviewed = result;
        const count = result.rows.filter((row) => !row.existing).length;
        const title = h("h4", {
          tabIndex: -1,
          text: count
            ? plural(count, "practice") + (edit ? " to update" : " to add")
            : edit
            ? "No changes to preview"
            : "No new practices to add",
        });
        fill(
          preview,
          title,
          ...(edit && count ? [h("p", { class: "muted", text: "Existing bookings stay with their practices." })] : []),
          ...(result.rows.length
            ? [
              h(
                "ul",
                { class: "schedule-preview", tabIndex: 0, "aria-label": "Practice preview" },
                result.rows.map(previewRow),
              ),
            ]
            : []),
        );
        save.textContent = (edit ? "Update " : "Add ") + plural(count, "practice");
        save.hidden = !result.ready;
        check.className = result.ready ? "btn" : "btn primary";
        title.focus();
      } catch (e) {
        clearPreview();
        error.textContent = e.message || "Couldn't load the practice schedule. Close this and try again.";
        error.hidden = false;
      } finally {
        fields.disabled =
          check.disabled =
          save.disabled =
          dismiss.disabled =
            false;
        check.textContent = "Preview";
        if (apply && form.isConnected) check.focus();
      }
    }
  }

  return { cancelPractice, deletePractice, practiceForm, practiceScheduleDialog, reopenPractice };
}
