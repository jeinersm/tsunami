// @ts-check
// Staff check-in, team assignments, walk-ins, and end-of-practice attendance.
import { createCheckinQueue } from "./checkin-queue.js?v=__BUILD__";
import { beforeCall, emergencyRows, savedDeckPanels } from "./deck-sheet.js?v=__BUILD__";
import { findPeople } from "./coach-shared.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { CHECKIN_LIST, DECK_SHEET, noAnswer, purgeExpiredOffline } from "./saved-schedule.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  COHORTS,
  F,
  fill,
  h,
  money,
  ms,
  plural,
  range,
  redrawList,
  tabKeys,
  tm,
  usawPrompting,
} from "./view-helpers.js?v=__BUILD__";

// What a player can skip for a night, in the words of going-easy.js, which is for the player's own card.
/** @type {Record<string, string>} */
const EASY = { no_shooting: "No shooting", no_contact: "No contact", legs_only: "Legs only" };

const fullName = (s) => ((s.first_name || "") + " " + (s.last_name || "")).trim() || "Someone";
const pronounsOf = (s) => (s.pronouns && s.pronouns !== "Prefer not to answer" ? "(" + s.pronouns + ")" : "");

export function createCoachCheckin({
  act,
  ask,
  modal,
  render,
  renderRows,
  toast,
  setBusy,
  isBusy,
  now,
  isCurrent,
  currentUser,
  plansOn,
  refereesOn,
  renderAtTop,
  dropInCents,
  isStaff,
  isStaffRole,
  isAdmin,
  twoStepPanel,
  label,
  what,
  roleName,
  addedMessage,
  checkinOpen,
  checkinOpens,
  checkinMinutes,
  hasTeams,
  teamOf,
  teamChip,
  birthdayText,
  picture,
}) {
  const tel = (n) => h("a", { href: "tel:" + n.replace(/[^\d+]/g, ""), text: n });
  const purgeExpiredIce = () => purgeExpiredOffline(now());
  const nameOf = (p) => ({
    title: label(p),
    when: F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + range(p),
  });
  function readCheckinList(practiceId) {
    purgeExpiredIce();
    try {
      const d = JSON.parse(localStorage.getItem(CHECKIN_LIST + practiceId) || "null");
      return d && d.expiresAt && now() <= d.expiresAt && Array.isArray(d.rows) ? d : null;
    } catch (_) {
      return null;
    }
  }
  function saveCheckinList(p, rows, code) {
    purgeExpiredIce();
    try {
      const expiresAt = p.end + 15 * 60_000;
      if (now() > expiresAt) return;
      const slim = rows.filter((s) => s.status === "confirmed").map((s) => ({
        signup_id: s.signup_id,
        first_name: s.first_name || "",
        last_name: s.last_name || "",
        role: s.role,
        team: s.team || null,
        status: s.status,
        checked_in_at: s.checked_in_at || null,
        no_show: !!s.no_show,
        first_practice: !!s.first_practice,
        ...(s.no_account ? { no_account: true } : {}),
        ...(s.still_needs?.length ? { still_needs: s.still_needs } : {}),
      }));
      localStorage.setItem(
        CHECKIN_LIST + p.id,
        JSON.stringify({ expiresAt, at: now(), ...nameOf(p), rows: slim, code: code || null }),
      );
    } catch (_) {
      // Storage unavailable.
    }
  }
  function readDeckIce(practiceId) {
    purgeExpiredIce();
    try {
      const d = JSON.parse(localStorage.getItem(DECK_SHEET + practiceId) || "null");
      return d && d.expiresAt && now() <= d.expiresAt ? d : null;
    } catch (_) {
      return null;
    }
  }
  function saveDeckIce(p, going) {
    purgeExpiredIce();
    const expiresAt = Math.min(p.end + 15 * 60_000, now() + 2 * 3600_000);
    const payload = {
      ...nameOf(p),
      expiresAt,
      rows: going.map((s) => ({
        name: fullName(s),
        role: s.role,
        medical_notes: s.medical_notes || "",
        allergies: s.allergies || "",
        emergency_name: s.emergency_name || "",
        emergency_relationship: s.emergency_relationship || "",
        emergency_phone: s.emergency_phone || "",
        emergency_note: s.emergency_note || "",
      })),
    };
    localStorage.setItem(DECK_SHEET + p.id, JSON.stringify(payload));
    return payload;
  }
  function clearDeckIce(practiceId) {
    try {
      localStorage.removeItem(DECK_SHEET + practiceId);
    } catch (_) {
      // Storage unavailable.
    }
  }
  function openEmergencySheet(p, going, offlineCopy = null, offline = false) {
    if (offline && !offlineCopy) {
      const close = modal(
        h(
          "div",
          { class: "deck-ice" },
          h("h3", { text: "Deck emergency sheet" }),
          h("p", {
            class: "sub",
            text: label(p) + " · " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " +
              range(p),
          }),
          h("p", {
            class: "empty",
            text: "Emergency details need a connection. No sheet was saved on this device.",
          }),
          h(
            "div",
            { class: "row end no-print" },
            h("button", { class: "btn sm primary", text: "Close", "data-dismiss": "1", onclick: () => close() }),
          ),
        ),
      );
      return;
    }
    const data = offlineCopy || {
      ...nameOf(p),
      rows: going.map((s) => ({
        name: fullName(s),
        role: s.role,
        medical_notes: s.medical_notes || "",
        allergies: s.allergies || "",
        emergency_name: s.emergency_name || "",
        emergency_relationship: s.emergency_relationship || "",
        emergency_phone: s.emergency_phone || "",
        emergency_note: s.emergency_note || "",
      })),
    };
    const saved = Boolean(readDeckIce(p.id));
    const close = modal(
      h(
        "div",
        { class: "deck-ice" },
        h("h3", { text: "Deck emergency sheet" }),
        h("p", { class: "sub", text: data.title + " · " + data.when }),
        offlineCopy
          ? h("p", { class: "banner", text: "Showing saved offline copy (auto-clears after practice)." })
          : null,
        emergencyRows(data.rows),
        h(
          "div",
          { class: "row end no-print" },
          !offlineCopy
            ? h("button", {
              class: "btn sm",
              text: saved ? "Clear offline copy" : "Save offline (2h)",
              onclick: () => {
                if (saved) {
                  clearDeckIce(p.id);
                  toast("Offline emergency sheet cleared.");
                } else {
                  try {
                    saveDeckIce(p, going);
                    toast("Saved for offline use on this device (auto-clears after practice).");
                  } catch (_) {
                    toast("Couldn't save offline on this device.", true);
                  }
                }
                close();
                openEmergencySheet(p, going);
              },
            })
            : null,
          h("button", { class: "btn sm", text: "Print sheet", onclick: () => window.print() }),
          h("button", { class: "btn sm primary", text: "Close", "data-dismiss": "1", onclick: () => close() }),
        ),
      ),
    );
  }
  async function readScreen(c, current, { readPractice, readSettings, normPractice }) {
    if (!isStaff() || !c?.id) return {};
    const [row, settings] = await Promise.all([
      readPractice(c.id),
      readSettings(),
    ]);
    if (!current()) return {};
    const p = row && normPractice(row);
    if (p) await loadCheckin(c, p, current);
    return { practices: p ? [p] : [], settings };
  }

  // Nothing answered, so not even the practice or who is signed in could be read again. Use what this phone saved: the
  // practice is the one the coach tapped, and this visit already knows they are staff.
  function readSaved(c, p, message) {
    if (!isStaff() || !c || !p) return null;
    const list = readCheckinList(c.id);
    // Opened earlier in this visit: the roster is still here, contacts and all.
    if (c.rows) return { practices: [p], loadedAt: list?.at || null };
    if (!list && !readDeckIce(c.id)) return null;
    if (list) Object.assign(c, { rows: queue.applyTo(list.rows), code: list.code, offline: true, err: null });
    else c.err = message;
    return { practices: [p], loadedAt: list?.at || null };
  }

  function payChip(s) {
    if (s.owes_cents) return ["Owes " + money(s.owes_cents), "bad"];
    if (s.status === "waitlist") return ["Waitlist" + (s.place ? " #" + s.place : ""), "warn"];
    if (s.status === "pending") return ["Paying (held)", "warn"];
    return ({
      stripe: ["Paid", "good"],
      membership: ["Member", "blue"],
      manual: ["Paid", "good"],
      comp: ["Complimentary", "blue"],
      credit: ["Credit", "blue"],
      credit_account: ["Account credit", "good"],
      teamup: ["Booked in TeamUp", "blue"],
    })[s.paid_via] || ["Free", "blue"];
  }
  // Someone TeamUp has who has no spot here, usually because they have no account yet. They're checked in like anyone
  // else, but can't be put on a team, which goes by spots.
  const TEAMUP = "teamup:";
  const teamupRow = (x) => ({
    signup_id: TEAMUP + x.attendance,
    user_id: null,
    first_name: x.name,
    last_name: "",
    role: x.role,
    status: "confirmed",
    paid_via: "teamup",
    checked_in_at: x.here_at,
    no_account: !x.has_account,
    phone: x.phone,
    emergency_name: x.emergency_name,
    emergency_relationship: x.emergency_relationship,
    emergency_phone: x.emergency_phone,
    staff_note: x.staff_note,
  });
  const onlyInTeamup = (s) => s.signup_id.startsWith(TEAMUP);
  async function loadCheckin(c, p, current) {
    if (!c || !p || !isStaff()) return;
    try {
      const [rawRows, fromTeamup, firstRows, easyRows] = await Promise.all([
        rpc("staff_roster", { p_practices: [c.id] }),
        rpc("staff_teamup_roster", { p_practice: c.id }),
        rpc("staff_first_practice_players", { p_practice: c.id }).catch(() => []),
        rpc("staff_going_easy", { p_practice: c.id }).catch(() => []),
      ]);
      if (!current()) return;
      const easy = Object.fromEntries((easyRows || []).map((x) => [x.signup_id, x.how]));
      const firstIds = new Set((firstRows || []).map((x) => x.user_id));
      const rows = (rawRows || []).map((r) => ({
        ...r,
        first_practice: firstIds.has(r.user_id),
        easy: easy[r.signup_id],
      })).concat((fromTeamup || []).map(teamupRow));
      const code = !c.code && now() >= checkinOpens(p) && now() <= p.end
        ? await rpc("staff_checkin_code", { p_practice: c.id }).catch(() => null)
        : c.code;
      // Once it's over, whether someone still has to say who came.
      const toConfirm = now() > p.end ? await rpc("staff_attendance_to_confirm").catch(() => null) : null;
      if (current()) {
        if (toConfirm) c.unconfirmed = toConfirm.some((x) => x.practice_id === c.id);
        const applied = queue.applyTo(rows);
        saveCheckinList(p, applied, code);
        Object.assign(c, { rows: applied, code, offline: false, err: null });
      }
    } catch (e) {
      if (!current()) return;
      const saved = noAnswer(e.message) ? readCheckinList(c.id) : null;
      if (saved) {
        Object.assign(c, { rows: queue.applyTo(saved.rows), code: saved.code, offline: true, err: null });
      } else {
        c.err = e.message;
      }
    }
  }
  // Tapping people in has to be quick at the pool: change the row at once, then tell the database (no full reload). With
  // no signal the tap waits in the queue and the row says so.
  const tapBuzz = () => navigator.vibrate?.(12);
  let screen = null; // the check-in last drawn
  const onScreen = () => screen && isCurrent(screen);
  const rowOf = (id) => (onScreen() && screen.rows?.find((s) => s.signup_id === id)) || null;
  const was = new Map(); // signup id -> when they were checked in before the last tap, to put back if it's refused
  const queue = createCheckinQueue({
    send: (signup, here) =>
      signup.startsWith(TEAMUP)
        ? rpc("staff_check_in_teamup", { p_attendance: Number(signup.slice(TEAMUP.length)), p_here: here })
        : rpc("staff_check_in", { p_signup: signup, p_here: here }),
    userId: currentUser,
    changed: () => onScreen() && renderRows(),
    sent: (id, at) => {
      const s = rowOf(id);
      if (!s) return;
      s.checked_in_at = at;
      if (at) s.no_show = false;
    },
    refused: (id, here, e) => {
      const s = rowOf(id);
      if (!s) return toast(e.message, true); // another screen is open
      refuse(s, fullName(s) + ": " + e.message);
      s.checked_in_at = here ? null : was.get(id) || new Date().toISOString();
    },
    caughtUp: (n) => toast(plural(n, "check-in") + " sent."),
  });
  // A refusal can come seconds after the tap, when the coach is about to tap someone else, so it moves nothing: the
  // message covers the foot of the page, and a row that had left the list comes back at its end (listed).
  const inFilter = (c, s) => c.filter === "all" || (c.filter === "here") === !!s.checked_in_at;
  function refuse(s, text) {
    if (!rowOf(s.signup_id)) return toast(text, true);
    (screen.refused ||= {})[s.signup_id] = { text, inPlace: inFilter(screen, s) };
  }
  function listed(c, going) {
    const inPlace = (s) => c.refused?.[s.signup_id]?.inPlace;
    const last = (s) => inPlace(s) === false;
    const rows = going.filter((s) => inPlace(s) != null || inFilter(c, s));
    return [...rows.filter((s) => !last(s)), ...rows.filter(last)];
  }
  function refusals(c) {
    const said = Object.entries(c.refused || {}).filter(([, x]) => x.text);
    if (!said.length) return null;
    return h(
      "div",
      { class: "ci-refused", "data-k": "ci-refused" },
      said.map(([id, x]) =>
        h(
          "div",
          { class: "fault banner bad", role: "alert", "data-k": "ci-refused:" + id },
          h("span", { text: x.text }),
          h("button", {
            type: "button",
            "aria-label": "Dismiss",
            text: "×",
            onclick: () => {
              x.text = "";
              renderRows();
            },
          }),
        )
      ),
    );
  }
  // For a screen without the check-in buttons at its foot.
  const refusalsAlone = (c) => c.refused && h("div", { class: "ci-foot bare", "data-k": "ci-foot-bare" }, refusals(c));
  // A new player who still has something to finish (20270106230000_first_spot.sql). They may have finished since this
  // list loaded, so ask the database first and never queue the tap: a queued one would show them as checked in.
  async function checkInUnready(s) {
    if (screen?.offline) {
      return toast(fullName(s) + " still needs " + needsText(s) + ". Check them in when you have a connection.", true);
    }
    const me = currentUser();
    try {
      const at = await rpc("staff_check_in", { p_signup: s.signup_id, p_here: true });
      if (me !== currentUser()) return;
      Object.assign(s, { checked_in_at: at, no_show: false, still_needs: [] });
      tapBuzz();
      renderRows();
    } catch (e) {
      if (me !== currentUser()) return;
      refuse(
        s,
        noAnswer(e.message)
          ? fullName(s) + " isn't checked in. Check your connection and try again."
          : fullName(s) + ": " + e.message,
      );
      renderRows();
    }
  }
  function ciToggle(s) {
    if (screen?.refused) delete screen.refused[s.signup_id];
    const here = !s.checked_in_at;
    if (here && s.still_needs?.length) return checkInUnready(s);
    was.set(s.signup_id, s.checked_in_at);
    s.checked_in_at = here ? new Date().toISOString() : null;
    if (here) tapBuzz();
    queue.tap(s.signup_id, here);
    renderRows();
  }
  // A cohort describes skill, independent of membership. It limits signups only on a cohort day (Setup).
  function cohortEditor(s) {
    if (!isAdmin()) return null;
    const select = h(
      "select",
      { "data-k": "cohort:" + (s.cohort || ""), "aria-label": "Practice cohort for " + fullName(s) },
      h("option", { value: "", text: "Not set" }),
      Object.entries(COHORTS).map(([key, name]) =>
        h("option", { value: key, text: key + " · " + name, selected: key === s.cohort })
      ),
    );
    return h(
      "div",
      { class: "row wrap" },
      h("label", { class: "f" }, "Practice cohort", select),
      h("button", {
        class: "btn sm",
        text: "Save cohort",
        onclick: (event) => {
          const cohort = event.currentTarget.parentElement.querySelector("select").value || null;
          act(() => q(sb.from("player_cohorts").upsert({ user_id: s.user_id, cohort })), "Practice cohort saved.");
        },
      }),
    );
  }

  // Positions any coach can mark. Auto-balance spreads them out, a center first.
  const POSITIONS = [
    { key: "plays_set", name: "Set", mark: "S", weight: 4 },
    { key: "plays_hole_d", name: "Hole D", mark: "D", weight: 4 },
    { key: "lefty", name: "Lefty", mark: "L", weight: 1 },
  ];
  const positionsOf = (s) => POSITIONS.filter((x) => s[x.key]);
  function positionEditor(s) {
    return h(
      "div",
      { class: "row wrap", role: "group", "aria-label": "Positions for " + fullName(s) },
      POSITIONS.map((x) =>
        h("button", {
          class: "btn sm",
          "data-k": "position:" + x.key,
          "aria-pressed": String(!!s[x.key]),
          text: x.name,
          onclick: () => {
            const next = { ...s, [x.key]: !s[x.key] };
            act(() =>
              rpc("coach_set_positions", {
                p_player: s.user_id,
                p_set: !!next.plays_set,
                p_hole_d: !!next.plays_hole_d,
                p_lefty: !!next.lefty,
              }), "Positions saved.");
          },
        })
      ),
    );
  }
  // Who a coach has to work with: everyone checked in, or everyone signed up until the first check-in. Left out when no
  // one has a cohort or a position, and goalies are counted in the line above it.
  function rosterMix(going, here, levels = true) {
    const people = (here.length ? here : going).filter((s) => s.role !== "goalie");
    if (!people.some((s) => s.cohort || positionsOf(s).length)) return null;
    const count = (test) => people.filter(test).length;
    const parts = [
      ...(levels
        ? [...Object.keys(COHORTS).map((k) => [k, count((s) => s.cohort === k)]), [
          "No cohort",
          count((s) => !s.cohort),
        ]]
        : []),
      ...POSITIONS.map((x) => [x.name, count((s) => s[x.key])]),
    ].filter(([, n]) => n);
    if (!parts.length) return null;
    return h(
      "div",
      { class: "ci-sub", id: "ci-mix" },
      h("span", { text: here.length ? "Here now:" : "Signed up:" }),
      parts.map(([name, n]) => h("span", {}, name + " ", h("b", { text: String(n) }))),
    );
  }

  function view(c, p) {
    purgeExpiredIce();
    screen = c;
    const back = h("a", {
      href: p ? "#practice-" + p.id : "#practices",
      class: "link",
      text: p ? "← Practice" : "← Schedule",
    });
    if (isStaffRole() && !isStaff()) return [back, twoStepPanel()];
    if (!isStaff()) {
      return [
        back,
        h("div", {
          class: "empty",
          text: "Check-in is for the Player Development Committee (PDC) and admins. Ask an admin if you need access.",
        }),
      ];
    }
    if (!p) {
      return [back, h("div", { class: "empty", text: "That session isn't in the list anymore. Pick another one." })];
    }
    if (!c.rows) {
      const savedIce = c.err ? readDeckIce(p.id) : null;
      return [
        back,
        h("div", {
          class: "empty",
          text: c.err
            ? "Couldn't load the roster (" + c.err + "). Check your connection and try again."
            : "Loading the roster…",
        }),
        savedIce
          ? h(
            "div",
            { class: "row end" },
            h("button", {
              class: "btn primary",
              text: "Open offline emergency sheet",
              onclick: () => openEmergencySheet(p, [], savedIce),
            }),
          )
          : null,
      ].filter(Boolean);
    }
    const byName = (a, b) => fullName(a).localeCompare(fullName(b));
    const going = c.rows.filter((s) => s.status === "confirmed").sort(byName);
    const others = c.rows.filter((s) => s.status !== "confirmed").sort((a, b) =>
      (a.status === "pending" ? -1 : 0) - (b.status === "pending" ? -1 : 0) || a.role.localeCompare(b.role) ||
      (a.place || 0) - (b.place || 0)
    );
    const here = going.filter((s) => s.checked_in_at),
      field = going.filter((s) => s.role !== "goalie"),
      goalies = going.filter((s) => s.role === "goalie");
    const open = checkinOpen(p);
    if (!hasTeams(p)) c.mode = "checkin";
    // The names come first here, so this is only how many have come. Teams shows who there is to work with.
    const waitlisted = others.filter((s) => s.status === "waitlist").length;
    const day = F(p.start, { weekday: "short", month: "short", day: "numeric" });
    // TeamUp keeps its own no-shows, so "Who was here?" asks about everyone with a spot here.
    const missing = going.filter((s) => !s.checked_in_at && !onlyInTeamup(s));
    const withSpots = going.filter((s) => !onlyInTeamup(s));
    // When practice ends, this turns into "Who was here?" until someone has answered it.
    const over = now() > p.end && !p.cancelled && p.kind !== "event" && !c.offline && missing.length > 0;
    if (over && (c.wrap ?? c.unconfirmed)) {
      const head = h(
        "section",
        { class: "ci-head" },
        h("h2", { text: "Who was here?" }),
        h("div", { class: "t", text: label(p) + " · " + day + " · " + range(p) }),
      );
      return [back, head, ...wrapView(p, c, withSpots, missing), refusalsAlone(c)].filter(Boolean);
    }
    const head = h(
      "section",
      { class: "ci-now" },
      h("h2", { class: "sr", text: "Check-in" }),
      h(
        "div",
        { class: "ci-count" },
        h("b", { text: String(here.length) }),
        h("span", { text: "of " + going.length + " here" }),
      ),
      h("small", { class: "ci-when", text: label(p) + " · " + day + ", " + tm(p.start) }),
      h("div", {
        class: "ci-bar",
        role: "progressbar",
        "aria-label": "Checked in",
        "aria-valuemin": "0",
        "aria-valuemax": String(going.length),
        "aria-valuenow": String(here.length),
      }, h("span", { style: "width:" + (going.length ? Math.round(100 * here.length / going.length) : 0) + "%" })),
      p.goalieCap > 0 || waitlisted
        ? h(
          "div",
          { class: "ci-sub" },
          p.goalieCap > 0
            ? [
              h("span", { text: "Field " + field.filter((s) => s.checked_in_at).length + "/" + field.length }),
              h("span", { text: "Goalies " + goalies.filter((s) => s.checked_in_at).length + "/" + goalies.length }),
            ]
            : null,
          waitlisted ? h("span", { text: waitlisted + " on the waitlist" }) : null,
        )
        : null,
    );
    const compact = h(
      "section",
      { class: "ci-head team-summary" },
      h("b", {
        text: p.title + " · " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + tm(p.start),
      }),
      h("small", { text: field.length + " field · " + goalies.length + " goalies" }),
      rosterMix(going, here, !!c.levels),
    );
    const topRow = h(
      "div",
      { class: "row between" },
      back,
      h(
        "div",
        { class: "row" },
        plansOn() ? h("a", { class: "btn sm ghost", href: "#practice-" + p.id + "/plan", text: "Plan" }) : null,
        h("button", {
          class: "btn sm ghost",
          text: "Emergency sheet",
          onclick: () => {
            const savedIce = c.offline ? readDeckIce(p.id) : null;
            openEmergencySheet(p, c.offline ? [] : going, savedIce, !!c.offline);
          },
        }),
      ),
    );
    const out = [
      topRow,
      c.mode === "teams" ? compact : head,
      c.offline
        ? h("div", { class: "banner", id: "ci-offline", role: "status", text: "Showing saved offline check-in list." })
        : null,
    ];
    const waiting = queue.waitingCount();
    // A weak signal takes seconds to fail, so this line keeps its place: nothing moves under the coach's finger.
    const unsent = h(
      "p",
      { class: "ci-wait", role: "status" },
      waiting
        ? h("span", { id: "ci-waiting", text: plural(waiting, "check-in") + " waiting for a signal. Still trying." })
        : null,
    );
    if (c.mode === "teams") out.push(unsent);
    if (!open && c.mode !== "teams") {
      out.push(h("div", {
        class: "banner info",
        text: now() < checkinOpens(p)
          ? "Check-in opens at " + tm(checkinOpens(p)) + " (" + checkinMinutes + " minutes before)." +
            (hasTeams(p) ? " You can pick teams now." : "")
          : "Check-in for this has closed.",
      }));
    }
    if (hasTeams(p)) {
      out.push(
        h(
          "div",
          { class: "tabs", role: "tablist", "aria-label": "Check-in and teams", onkeydown: tabKeys },
          [["checkin", "Check-in"], ["teams", "Teams"]].map(([k, t]) =>
            h("button", {
              role: "tab",
              "aria-selected": c.mode === k,
              text: t,
              onclick: () => {
                c.mode = k;
                render();
              },
            })
          ),
        ),
      );
    }
    if (c.mode === "teams") {
      out.push(...teamsPanel(p, c, withSpots), refereePanel(p, c, withSpots), refusalsAlone(c));
      return out.filter(Boolean);
    }
    if (c.code && now() <= p.end) {
      out.push(
        h(
          "div",
          { class: "ci-code" },
          h(
            "span",
            {},
            h("b", { text: "Self check-in code" }),
            h("small", { text: "Players can tap I'm here in the app and enter it." }),
          ),
          h("strong", { text: c.code }),
        ),
      );
    }
    const counts = { todo: going.length - here.length, here: here.length, all: going.length };
    const list = h("div", { class: "ci-list", id: "ci_list" });
    const draw = () => {
      const qy = (c.q || "").trim().toLowerCase();
      const { found: rows, note } = findPeople(
        listed(c, going),
        qy,
        (s) => !qy || fullName(s).toLowerCase().includes(qy),
        fullName,
        () => redrawList("ci_list", draw),
      );
      return rows.length ? [note, ...rows.map((s) => ciRow(s, p, c, open))].filter(Boolean) : [h("p", {
        class: "muted ci-none",
        text: qy
          ? "Nobody by that name is on the list. Use Add walk-in."
          : c.filter === "todo"
          ? (going.length ? "Everyone is here." : "Nobody is signed up.")
          : c.filter === "here"
          ? "Nobody checked in yet."
          : "Nobody is signed up.",
      })];
    };
    fill(list, ...draw());
    out.push(
      h(
        "label",
        { class: "f" },
        h("span", { class: "sr", text: "Find a player" }),
        h("input", {
          type: "search",
          id: "ci_search",
          value: c.q || "",
          autocomplete: "off",
          placeholder: "Find a player",
          oninput: (e) => {
            c.q = e.target.value;
            redrawList("ci_list", draw);
          },
        }),
      ),
      h(
        "div",
        { class: "seg three", role: "group", "aria-label": "Show" },
        [["todo", "Not here"], ["here", "Here"], ["all", "All"]].map(([k, t]) =>
          h("button", {
            class: "ci-filter",
            "data-k": "ci-filter:" + k,
            "aria-pressed": String(c.filter === k),
            text: t + " (" + counts[k] + ")",
            onclick: () => {
              c.filter = k;
              for (const x of Object.values(c.refused || {})) x.inPlace = null;
              renderRows();
            },
          })
        ),
      ),
      list,
    );
    if (others.length) {
      out.push(
        h(
          "details",
          { class: "ci-others" },
          h("summary", { "data-k": "ci-others-summary", text: "Waitlist and unpaid holds (" + others.length + ")" }),
          others.map((s) =>
            h(
              "div",
              { class: "ci-row", "data-k": "ci-other:" + s.signup_id },
              picture(s.user_id, fullName(s), "ci-av"),
              h(
                "div",
                { class: "ci-who" },
                h("b", { text: fullName(s) }),
                h(
                  "div",
                  { class: "ci-chips" },
                  h("span", { class: "chip " + payChip(s)[1], text: payChip(s)[0] }),
                  h("span", { class: "chip", text: roleName(s.role, p) }),
                ),
              ),
              open
                ? h("button", {
                  class: "btn sm",
                  text: "Add",
                  "aria-label": "Add " + fullName(s) + " as a walk-in",
                  onclick: () => ciAdd(p, { id: s.user_id, name: fullName(s) }, s.role),
                })
                : null,
            )
          ),
        ),
      );
    }
    out.push(
      h(
        "div",
        { class: "ci-foot" + (over ? "" : " one") },
        refusals(c),
        unsent,
        h("button", {
          class: "btn",
          disabled: !open,
          text: "Add walk-in",
          onclick: () => walkInForm(p, c),
        }),
        over
          ? h("button", {
            class: "btn dark",
            text: "Who was here?",
            onclick: () => {
              c.wrap = true;
              renderAtTop();
            },
          })
          : null,
      ),
    );
    return out;
  }
  const NEEDS = {
    age: "to be 18 or older",
    code_of_conduct: "the code of conduct",
    usa_water_polo: "the USA Water Polo agreement",
    waiver: "the waiver",
    membership: "a USA Water Polo membership or trial",
    details: "their details",
  };
  const needsText = (s) => new Intl.ListFormat("en-US").format(s.still_needs.map((x) => NEEDS[x] || x));
  function ciRow(s, p, c, open) {
    const nm = fullName(s), more = !!c.open[s.signup_id], bday = birthdayText(s, p);
    const chips = [
      h("span", { class: "chip", text: roleName(s.role, p) }),
      c.offline ? null : h("span", { class: "chip " + payChip(s)[1], text: payChip(s)[0] }),
      teamChip(s.team),
      s.first_practice ? h("span", { class: "chip good", text: "First practice" }) : null,
      s.still_needs?.length && !s.checked_in_at ? h("span", { class: "chip bad", text: "Not ready to swim" }) : null,
      s.easy ? h("span", { class: "chip warn", text: EASY[s.easy] }) : null,
      s.walk_in ? h("span", { class: "chip", text: "Walk-in" }) : null,
      s.no_account ? h("span", { class: "chip warn", text: "No account here" }) : null,
      s.medical_notes ? h("span", { class: "chip bad", text: "Medical note" }) : null,
      s.warning || usawPrompting(s.usaw_status) ? h("span", { class: "chip warn", text: "USA Water Polo" }) : null,
      bday ? h("span", { class: "chip bday", text: bday }) : null,
    ];
    // It says so in the button, which has room for a second line, so the row stays the same height.
    const unsent = queue.waiting(s.signup_id) ? h("small", { text: "Not sent yet" }) : null;
    const btn = s.checked_in_at
      ? h(
        "button",
        { class: "ci-btn in", "data-k": "ci-toggle", onclick: () => ciToggle(s) },
        h("span", { class: "sr", text: nm + ": " }),
        h("span", { text: "✓ Here" }),
        unsent || h("small", { text: tm(ms(s.checked_in_at)) }),
        h("span", { class: "sr", text: ". Tap to undo." }),
      )
      : h(
        "button",
        {
          class: "ci-btn",
          "data-k": "ci-toggle",
          disabled: !open,
          "aria-label": unsent ? null : "Check in " + nm,
          onclick: () => ciToggle(s),
        },
        unsent ? h("span", { class: "sr", text: nm + ": " }) : null,
        "Check in",
        unsent,
      );
    return h(
      "div",
      { class: "ci-row" + (s.checked_in_at ? " in" : ""), "data-k": "ci:" + s.signup_id },
      !onlyInTeamup(s)
        ? picture(s.user_id, nm, "ci-av")
        : h("span", { class: "ci-av none", "aria-hidden": "true", text: nm.charAt(0) }),
      h(
        "div",
        { class: "ci-who" },
        h(
          "button",
          {
            class: "ci-name",
            "aria-expanded": String(more),
            onclick: () => {
              c.open[s.signup_id] = !more;
              renderRows();
            },
          },
          h("b", { text: nm }),
          pronounsOf(s) ? h("span", { text: " " + pronounsOf(s) }) : null,
        ),
        h("div", { class: "ci-chips" }, chips),
      ),
      btn,
      s.still_needs?.length && !s.checked_in_at
        ? h("p", {
          class: "ci-needs",
          text: "Before they get in the water: " + needsText(s) + ". They can finish on their Account page.",
        })
        : null,
      more
        ? c.offline
          ? h(
            "div",
            { class: "ci-more" },
            h("div", {
              class: "muted",
              text: "Player details need a connection." +
                (s.checked_in_at ? " · checked in " + tm(ms(s.checked_in_at)) : ""),
            }),
          )
          : h(
            "div",
            { class: "ci-more" },
            hasTeams(p) && s.role !== "goalie" && !onlyInTeamup(s) ? [cohortEditor(s), positionEditor(s)] : null,
            s.medical_notes
              ? h("div", { class: "medical" }, h("b", { text: "Medical note: " }), s.medical_notes)
              : null,
            s.allergies ? h("div", { class: "medical" }, h("b", { text: "Allergies: " }), s.allergies) : null,
            s.staff_note ? h("div", { class: "staff-note" }, h("b", { text: "Staff note: " }), s.staff_note) : null,
            usawPrompting(s.usaw_status)
              ? h("div", { class: "usaw-warn", text: "USA Water Polo: " + s.usaw_status + ". Follow up with them." })
              : s.warning
              ? h("div", {
                class: "usaw-warn",
                text: "USA Water Polo expires " + (s.usaw_expires || "?") + ", before this " + what(p) + ".",
              })
              : null,
            h("div", {}, h("b", { text: "Phone: " }), s.phone ? tel(s.phone) : "none"),
            beforeCall(s.emergency_note),
            s.emergency_name || s.emergency_phone
              ? h(
                "div",
                {},
                h("b", { text: "Emergency: " }),
                (s.emergency_name || "") + (s.emergency_relationship ? " (" + s.emergency_relationship + ")" : "") +
                  " ",
                s.emergency_phone ? tel(s.emergency_phone) : null,
              )
              : null,
            h("div", {
              class: "muted",
              text: (onlyInTeamup(s)
                ? "Signed up in TeamUp"
                : s.no_shows
                ? plural(s.no_shows, "no-show") + " in all"
                : "No no-shows") +
                (s.checked_in_at ? " · checked in " + tm(ms(s.checked_in_at)) : ""),
            }),
          )
        : null,
    );
  }
  // The team builder loads when Teams is opened.
  let teams = null;
  function teamsPanel(p, c, going) {
    if (teams?.panel) return teams.panel(p, c, going);
    if (!c.teamsFailed) {
      teams ??= import("./team-builder.js?v=__BUILD__").then(async (mod) => {
        await mod.styled();
        teams = mod.createTeamBuilder({
          ask,
          checkIn: ciToggle,
          fullName,
          isBusy,
          isCurrent,
          modal,
          now,
          POSITIONS,
          positionsOf,
          pronounsOf,
          reload: (c, p) => loadCheckin(c, p, () => isCurrent(c)),
          renderRows,
          setBusy,
          tapBuzz,
          teamOf,
          toast,
          walkIn: checkinOpen,
          walkInForm,
        });
        render();
      }).catch(() => {
        teams = null;
        c.teamsFailed = true;
        render();
      });
    }
    return [h("div", {
      class: "empty",
      role: "status",
      text: c.teamsFailed ? "Couldn't open Teams. Check your connection and reload the page." : "Loading…",
    })];
  }
  // The referee tools load only where an admin has switched them on.
  let referees = null;
  function refereePanel(p, c, going) {
    if (!refereesOn()) return null;
    if (referees?.panel) return referees.panel(p, c, going);
    referees ??= import("./referees.js?v=__BUILD__").then((mod) => {
      referees = mod.createReferees({ act, render });
      render();
    }).catch(() => referees = null);
    return null;
  }
  // After practice: everyone who didn't check in was here or was a no-show. Nothing is chosen in advance, because a wrong
  // no-show stays in that player's history.
  function wrapView(p, c, going, missing) {
    const owed = going.filter((s) => s.owes_cents);
    const came = c.came || (c.came = {}); // signup id -> they were here
    const answer = (s) => came[s.signup_id] ?? (s.no_show ? false : c.unconfirmed ? null : true);
    const left = missing.filter((s) => answer(s) === null).length;
    const noShows = missing.filter((s) => answer(s) === false);
    const save = () =>
      act(async () => {
        await rpc("staff_confirm_attendance", { p_practice: p.id, p_no_shows: noShows.map((s) => s.signup_id) });
        Object.assign(c, { wrap: false, unconfirmed: false, came: null });
      }, noShows.length ? "Saved with " + plural(noShows.length, "no-show") + "." : "Saved. Everyone was here.");
    const choice = (s, value, text) =>
      h("button", {
        "data-k": "came:" + value + ":" + s.signup_id,
        "aria-pressed": String(answer(s) === value),
        text,
        onclick: () => {
          came[s.signup_id] = value;
          renderRows();
        },
      });
    return [
      h(
        "section",
        { class: "panel", id: "ci-wrap" },
        h("p", {
          class: "sub",
          text: missing.length === 1 ? "One person didn't check in." : missing.length + " people didn't check in.",
        }),
        missing.length > 1
          ? h("button", {
            class: "btn",
            text: "Everyone was here",
            onclick: () => {
              for (const s of missing) came[s.signup_id] = true;
              renderRows();
            },
          })
          : null,
        missing.map((s) =>
          h(
            "div",
            { class: "ci-ns", "data-k": "ns:" + s.signup_id },
            h(
              "div",
              {},
              h("b", { text: fullName(s) }),
              h("small", {
                class: "muted",
                text: roleName(s.role, p) + (s.no_shows ? " · " + plural(s.no_shows, "no-show") + " before" : ""),
              }),
            ),
            h(
              "div",
              { class: "seg", role: "group", "aria-label": fullName(s) },
              choice(s, true, "Was here"),
              choice(s, false, "No-show"),
            ),
          )
        ),
        owed.length
          ? h(
            "div",
            { class: "banner" },
            h("b", { text: "Still owed" }),
            owed.map((s) =>
              h("span", { text: fullName(s) + " owes " + money(s.owes_cents) + ". They have a Pay link in the app." })
            ),
          )
          : null,
        h(
          "div",
          { class: "row end" },
          h("button", {
            class: "btn ghost",
            text: "Back to check-in",
            onclick: () => {
              c.wrap = false;
              render();
            },
          }),
          h("button", {
            class: "btn primary",
            id: "ci-wrap-save",
            disabled: left > 0,
            text: left ? left + " left to answer" : "Save",
            onclick: save,
          }),
        ),
      ),
    ];
  }
  // Walk-ins: anyone with an account. Coaches add them as owing (026): their membership, Complimentary plan or a credit
  // covers it as usual, otherwise they get a Pay link. Admins can also mark it paid or free.
  async function ciAdd(p, who, role, how) {
    await act(async () => {
      const r = await rpc("coach_add_player", { p_practice: p.id, p_user: who.id, p_role: role, p_how: how || "owe" });
      let checkedIn = true;
      try {
        await rpc("staff_check_in", { p_signup: r.signup_id, p_here: true });
      } catch (_) {
        checkedIn = false;
      }
      return { ...r, checkedIn };
    }, (r) => {
      const m = addedMessage(r);
      if (typeof m !== "string") return m;
      const base = m.replace(/ Copy Pay link sends it to them directly\.$/, "");
      return r.checkedIn ? base + " Checked in." : base + " Added, but check-in didn't save. Tap their name to retry.";
    });
  }
  function walkInForm(p, c) {
    const v = { query: "", user: null, role: "field", how: "owe", seq: 0 };
    const taken = new Set((c.rows || []).filter((s) => s.status === "confirmed").map((s) => s.user_id));
    const results = h("div", { class: "list picks", id: "wi_results" }), picked = h("div", { id: "wi_picked" });
    const show = () =>
      fill(
        picked,
        v.user
          ? h("div", { class: "msg" }, h("b", { text: v.user.name }))
          : h("small", { class: "muted", text: "Type at least two letters of their name." }),
      );
    const search = async () => {
      const n = ++v.seq, ql = v.query.trim();
      if (ql.length < 2) {
        fill(results);
        return;
      }
      let hits = [];
      try {
        hits = (await rpc("staff_find_players", { p_query: ql })) || [];
      } catch (e) {
        fill(results, h("small", { class: "muted", text: e.message }));
        return;
      }
      if (n !== v.seq) return; // a newer search is on its way
      hits = hits.filter((x) => !taken.has(x.id));
      const text = ql.toLowerCase();
      const { found, note } = findPeople(
        hits,
        ql,
        (x) => text.includes("@") || fullName(x).toLowerCase().includes(text),
        fullName,
        search,
      );
      hits = found;
      fill(
        results,
        note,
        ...(hits.length
          ? hits.map((x) =>
            h(
              "button",
              {
                class: "li pick",
                type: "button",
                onclick: () => {
                  v.user = { id: x.id, name: fullName(x) };
                  fill(results);
                  show();
                },
              },
              h("b", { text: fullName(x) }),
              pronounsOf(x) ? h("small", { text: " " + pronounsOf(x) }) : null,
            )
          )
          : [
            h("small", {
              class: "muted",
              text: "Nobody matches. They need an account first: they can make one in the app.",
            }),
          ]),
      );
    };
    const how = isAdmin()
      ? h(
        "fieldset",
        { class: "f" },
        h("legend", { text: "If they have to pay " + money(p.fee == null ? (dropInCents()) : p.fee) }),
        [["owe", "They owe it: they get a Pay link in the app"], ["manual", "They paid another way (cash, Venmo)"], [
          "waive",
          "No charge",
        ]].map(([k, t]) =>
          h(
            "label",
            { class: "check" },
            h("input", {
              type: "radio",
              name: "wi_how",
              value: k,
              checked: k === "owe",
              onchange: () => {
                v.how = k;
              },
            }),
            h("span", { text: t }),
          )
        ),
      )
      : h("p", {
        class: "muted",
        text: "Their membership, Complimentary plan or a credit covers it as usual. Otherwise they owe " +
          money(p.fee == null ? (dropInCents()) : p.fee) + " and get a Pay link in the app.",
      });
    const close = modal([
      h("h3", { text: "Add a walk-in" }),
      h(
        "label",
        { class: "f" },
        "Player",
        h("input", {
          type: "search",
          id: "wi_search",
          autocomplete: "off",
          oninput: (e) => {
            v.query = e.target.value;
            search();
          },
        }),
      ),
      results,
      picked,
      p.goalieCap > 0
        ? h(
          "label",
          { class: "f" },
          "Playing as",
          h(
            "select",
            {
              id: "wi_role",
              onchange: (e) => {
                v.role = e.target.value;
              },
            },
            h("option", { value: "field", text: "Field" }),
            h("option", { value: "goalie", text: "Goalie" }),
          ),
        )
        : null,
      how,
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: "Add and check in",
          onclick: () => {
            if (!v.user) {
              showProblem("Pick the player first.", "wi_search");
              return;
            }
            close();
            ciAdd(p, v.user, v.role, v.how);
          },
        }),
      ),
    ]);
    show();
  }

  // With no practice loaded and no answer about who this is, what is saved can only be read.
  return { readScreen, readSaved, savedPanels: savedDeckPanels, resumeCheckins: queue.resume, view };
}
