// @ts-check
// Staff check-in, team assignments, walk-ins, and end-of-practice attendance.
import { createCheckinQueue } from "./checkin-queue.js?v=__BUILD__";
import { beforeCall, emergencyRows, savedDeckPanels } from "./deck-sheet.js?v=__BUILD__";
import { findPeople } from "./coach-shared.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { CHECKIN_LIST, DECK_SHEET, noAnswer, purgeExpiredOffline } from "./saved-schedule.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  add,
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
  async function loadCheckin(c, p, current) {
    if (!c || !p || !isStaff()) return;
    try {
      const [rawRows, firstRows] = await Promise.all([
        rpc("staff_roster", { p_practices: [c.id] }),
        rpc("staff_first_practice_players", { p_practice: c.id }).catch(() => []),
      ]);
      if (!current()) return;
      const firstIds = new Set((firstRows || []).map((x) => x.user_id));
      const rows = (rawRows || []).map((r) => ({ ...r, first_practice: firstIds.has(r.user_id) }));
      const code = !c.code && now() >= checkinOpens(p) && now() <= p.end
        ? await rpc("staff_checkin_code", { p_practice: c.id }).catch(() => null)
        : c.code;
      if (current()) {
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
    send: (signup, here) => rpc("staff_check_in", { p_signup: signup, p_here: here }),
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
  function rosterMix(going, here) {
    const people = (here.length ? here : going).filter((s) => s.role !== "goalie");
    if (!people.some((s) => s.cohort || positionsOf(s).length)) return null;
    const count = (test) => people.filter(test).length;
    const parts = [
      ...Object.keys(COHORTS).map((k) => [k, count((s) => s.cohort === k)]),
      ["No cohort", count((s) => !s.cohort)],
      ...POSITIONS.map((x) => [x.name, count((s) => s[x.key])]),
    ].filter(([, n]) => n);
    return h(
      "div",
      { class: "ci-sub", id: "ci-mix" },
      h("span", { text: here.length ? "Here now:" : "Signed up:" }),
      parts.map(([name, n]) => h("span", {}, name + " ", h("b", { text: String(n) }))),
    );
  }

  // Shuffle within each cohort, dealing to the smallest eligible teams first.
  // In paired splits, place A and C before B so B can fill the smaller pair.
  // Players without a cohort still participate, without assuming their skill.
  function teamPlan(field, colors, pairs) {
    const plan = {}, totals = Object.fromEntries(colors.map((k) => [k, 0]));
    for (const cohort of ["A", "C", "B", null]) {
      const rows = field.filter((s) => (s.cohort || null) === cohort);
      for (let i = rows.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rows[i], rows[j]] = [rows[j], rows[i]];
      }
      const allowed = pairs && cohort === "A"
        ? colors.slice(0, 2)
        : pairs && cohort === "C"
        ? colors.slice(2)
        : colors.slice();
      const counts = Object.fromEntries(allowed.map((k) => [k, 0]));
      for (const s of rows) {
        allowed.sort((a, b) => totals[a] - totals[b] || counts[a] - counts[b]);
        const key = allowed[0];
        plan[s.signup_id] = key;
        totals[key]++;
        counts[key]++;
      }
    }
    return spreadPositions(field, colors, plan);
  }
  // Then swap players of the same cohort between teams while that spreads centers, hole defenders and left-handers more
  // evenly. Swapping within a cohort leaves every team's size and cohort mix as they were.
  function spreadPositions(field, colors, plan) {
    const has = Object.fromEntries(colors.map((k) => [k, POSITIONS.map(() => 0)]));
    for (const s of field) POSITIONS.forEach((x, i) => has[plan[s.signup_id]][i] += s[x.key] ? 1 : 0);
    // How much a swap of a and b lowers the sum of squares of each position's count, which is least when it's even.
    const gain = (a, b) =>
      POSITIONS.reduce((sum, x, i) => {
        const move = (b[x.key] ? 1 : 0) - (a[x.key] ? 1 : 0); // what a's team gains
        const from = has[plan[a.signup_id]][i], to = has[plan[b.signup_id]][i];
        return sum + x.weight * (from ** 2 + to ** 2 - (from + move) ** 2 - (to - move) ** 2);
      }, 0);
    for (;;) {
      let best = null, most = 0;
      for (const [n, a] of field.entries()) {
        for (const b of field.slice(n + 1)) {
          if ((a.cohort || null) !== (b.cohort || null) || plan[a.signup_id] === plan[b.signup_id]) continue;
          const g = gain(a, b);
          if (g > most) [best, most] = [[a, b], g];
        }
      }
      if (!best) return plan;
      const [a, b] = best;
      POSITIONS.forEach((x, i) => {
        const move = (b[x.key] ? 1 : 0) - (a[x.key] ? 1 : 0);
        has[plan[a.signup_id]][i] += move;
        has[plan[b.signup_id]][i] -= move;
      });
      [plan[a.signup_id], plan[b.signup_id]] = [plan[b.signup_id], plan[a.signup_id]];
    }
  }

  // Send moves and splits atomically. A stale screen or undo must not silently
  // overwrite a newer assignment by a second coach.
  async function saveTeams(p, c, changes, before, count, pairs, undo = false) {
    if (isBusy() || !isCurrent(c)) return;
    c.selected = null;
    const previous = { changes: before, before: changes, count: c.count, pairs: c.pairs };
    setBusy(true);
    try {
      if (Object.keys(changes).length) {
        await rpc("staff_set_teams", { p_teams: changes, p_expected: before });
        for (const s of c.rows) if (Object.hasOwn(changes, s.signup_id)) s.team = changes[s.signup_id];
        tapBuzz();
      }
      c.undo = undo ? null : previous;
      c.count = count;
      c.pairs = pairs;
    } catch (e) {
      c.undo = null;
      toast(e.message || "Couldn't save the teams. Check your connection and try again.", true);
      await loadCheckin(c, p, () => isCurrent(c));
    } finally {
      setBusy(false);
      renderRows();
    }
  }

  // While a pointer is captured, keep the board and its handlers intact.
  function teamDragHandlers(c, move) {
    let drag = null, over = null, ghost = null;
    function target(e) {
      const box = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-team]");
      return box && e.currentTarget.contains(box) ? box : null;
    }
    function finish(e) {
      if (!drag || drag.id !== e.pointerId) return;
      const id = drag.player;
      drag = null;
      c.dragging = false;
      if (!ghost) {
        renderRows();
        return;
      }
      const box = e.type === "pointerup" && target(e);
      ghost.remove();
      ghost = null;
      e.currentTarget.classList.remove("dragging");
      over?.classList.remove("over");
      over = null;
      // Ignore the click following a pointer drop.
      c.droppedAt = Date.now();
      if (box) move(id, /** @type {HTMLElement} */ (box).dataset.team || null);
      else renderRows();
    }
    return {
      onpointerdown: (e) => {
        const button = e.target.closest("[data-player]");
        if (!button || !e.isPrimary || e.button !== 0 || button.disabled || isBusy()) return;
        button.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, player: button.dataset.player, name: button.title, x: e.clientX, y: e.clientY };
        c.dragging = true;
      },
      onpointermove: (e) => {
        if (!drag || drag.id !== e.pointerId) return;
        if (!ghost) {
          if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
          ghost = h("span", { class: "team-ghost", "aria-hidden": "true", text: drag.name });
          add(e.currentTarget, ghost);
          e.currentTarget.classList.add("dragging");
        }
        ghost.style.left = e.clientX + "px";
        ghost.style.top = e.clientY + "px";
        over?.classList.remove("over");
        over = target(e);
        over?.classList.add("over");
      },
      onpointerup: finish,
      onpointercancel: finish,
      onlostpointercapture: finish,
    };
  }
  function view(c, p) {
    purgeExpiredIce();
    screen = c;
    const back = h("a", { href: p ? "#practice-" + p.id : "#practices", class: "link", text: "← Practices" });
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
    const open = checkinOpen(p), started = now() >= p.start;
    if (!hasTeams(p)) c.mode = "checkin";
    const head = h(
      "section",
      { class: "ci-head" },
      h("h2", { text: c.wrap ? "End of practice" : "Check-in" }),
      h("div", {
        class: "t",
        text: label(p) + " · " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + range(p),
      }),
      c.wrap ? null : h(
        "div",
        { class: "ci-count" },
        h("b", { text: String(here.length) }),
        h("span", { text: "of " + going.length + " here" }),
      ),
      c.wrap ? null : h("div", {
        class: "ci-bar",
        role: "progressbar",
        "aria-label": "Checked in",
        "aria-valuemin": "0",
        "aria-valuemax": String(going.length),
        "aria-valuenow": String(here.length),
      }, h("span", { style: "width:" + (going.length ? Math.round(100 * here.length / going.length) : 0) + "%" })),
      c.wrap ? null : h(
        "div",
        { class: "ci-sub" },
        p.goalieCap > 0
          ? [
            h("span", { text: "Field " + field.filter((s) => s.checked_in_at).length + "/" + field.length }),
            h("span", { text: "Goalies " + goalies.filter((s) => s.checked_in_at).length + "/" + goalies.length }),
          ]
          : null,
        others.filter((s) => s.status === "waitlist").length
          ? h("span", { text: others.filter((s) => s.status === "waitlist").length + " on the waitlist" })
          : null,
      ),
      c.wrap || !hasTeams(p) ? null : rosterMix(going, here),
    );
    if (c.wrap) return [back, head, ...wrapView(p, c, going, here), refusalsAlone(c)].filter(Boolean);
    const compact = h(
      "section",
      { class: "ci-head team-summary" },
      h("b", {
        text: p.title + " · " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + tm(p.start),
      }),
      h("small", { text: field.length + " field · " + goalies.length + " goalies" }),
      rosterMix(going, here),
    );
    const topRow = h(
      "div",
      { class: "row between" },
      back,
      h(
        "div",
        { class: "row" },
        plansOn() ? h("a", { class: "btn sm ghost", href: "#plan/" + p.id, text: "Plan" }) : null,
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
      out.push(...teamsPanel(p, c, going), refereePanel(p, c, going), refusalsAlone(c));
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
        "Find a player",
        h("input", {
          type: "search",
          id: "ci_search",
          value: c.q || "",
          autocomplete: "off",
          placeholder: "Name",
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
        { class: "ci-foot" },
        refusals(c),
        unsent,
        h("button", {
          class: "btn",
          disabled: !open,
          text: "Add walk-in",
          onclick: () => walkInForm(p, c),
        }),
        h("button", {
          class: "btn dark",
          disabled: !started,
          title: started ? null : "After the start",
          text: "End practice",
          onclick: () => {
            c.wrap = true;
            renderAtTop();
          },
        }),
      ),
    );
    return out;
  }
  const NEEDS = {
    age: "to be 18 or older",
    code_of_conduct: "the code of conduct",
    usa_water_polo: "the USA Water Polo agreement",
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
      s.walk_in ? h("span", { class: "chip", text: "Walk-in" }) : null,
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
      picture(s.user_id, nm, "ci-av"),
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
            hasTeams(p) && s.role !== "goalie" ? [cohortEditor(s), positionEditor(s)] : null,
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
              text: (s.no_shows ? plural(s.no_shows, "no-show") + " in all" : "No no-shows") +
                (s.checked_in_at ? " · checked in " + tm(ms(s.checked_in_at)) : ""),
            }),
          )
        : null,
    );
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
  function teamsPanel(p, c, going) {
    const field = going.filter((s) => s.role !== "goalie"), goalies = going.filter((s) => s.role === "goalie");
    const pool = p.raw.team_colors;
    const locked = isBusy() || p.cancelled || now() > p.end + 864e5;
    const highest = Math.max(0, ...field.map((s) => pool.indexOf(s.team) + 1));
    if (c.pool !== pool.join()) {
      c.pool = pool.join();
      c.count = highest ? Math.max(2, highest) : pool.length;
      c.pairs = false;
      c.selected = c.undo = null;
    }
    // Another coach may have added a color since the last refresh.
    c.count = Math.max(c.count, highest);
    const colors = pool.slice(0, c.count);
    const selected = field.find((s) => s.signup_id === c.selected);
    const pending = field.filter((s) => !s.team);
    const snapshot = (rows) => Object.fromEntries(rows.map((s) => [s.signup_id, s.team || null]));
    const undo = c.undo;
    function move(id, key) {
      const s = field.find((x) => x.signup_id === id);
      if (!s || locked || s.team === key) {
        c.selected = null;
        renderRows();
        return;
      }
      saveTeams(p, c, { [id]: key }, snapshot([s]), c.count, c.pairs);
    }
    async function chooseCount(n) {
      if (isBusy() || n === c.count) return;
      const displaced = field.filter((s) => s.team && pool.indexOf(s.team) >= n);
      if (
        displaced.length &&
        !(await ask(
          "Switch to " + n + " teams?",
          "Move " + plural(displaced.length, "player") + " from the removed teams to Unassigned?",
          "Switch",
        ))
      ) return;
      saveTeams(p, c, Object.fromEntries(displaced.map((s) => [s.signup_id, null])), snapshot(displaced), n, false);
    }
    async function balance() {
      if (isBusy()) return;
      const before = snapshot(field), pairs = c.pairs;
      if (
        field.some((s) => s.team) &&
        !(await ask(
          "Balance " + colors.length + " teams?",
          "This replaces current assignments and includes everyone in Unassigned.",
          "Auto-balance",
        ))
      ) return;
      saveTeams(p, c, teamPlan(field, colors, pairs), before, colors.length, pairs);
    }
    function undoMove() {
      if (isBusy()) return;
      if (selected) {
        c.selected = null;
        renderRows();
      } else if (undo) saveTeams(p, c, undo.changes, undo.before, undo.count, undo.pairs, true);
    }
    const short = (s) => s.first_name && s.last_name ? s.first_name + " " + s.last_name[0] + "." : fullName(s);
    const duplicates = new Set(field.filter((s, i) => field.findIndex((x) => short(s) === short(x)) !== i).map(short));
    function person(s) {
      const name = fullName(s), compact = (c.count === 3 || !s.team) && !duplicates.has(short(s));
      const shown = compact ? short(s) : name;
      return h(
        "button",
        {
          class: "team-person",
          "data-player": s.signup_id,
          "data-k": "team-" + s.signup_id,
          disabled: locked,
          title: name,
          "aria-pressed": String(s === selected),
          // Starts with the name as shown, so voice control finds the button by the words on it.
          "aria-label": [
            shown,
            shown !== name && name,
            pronounsOf(s),
            s.cohort && "Cohort " + s.cohort,
            ...positionsOf(s).map((x) => x.name),
            teamOf(s.team)?.[1] || "Unassigned",
          ].filter(Boolean).join(", "),
        },
        // The cohort and position letters are drawn by the stylesheet: the label says them in full.
        h("span", { class: "team-level", "data-mark": s.cohort || "–" }),
        h("span", { class: "team-name", text: shown }),
        positionsOf(s).length
          ? h("span", { class: "team-marks", "data-mark": positionsOf(s).map((x) => x.mark).join(" ") })
          : null,
        h("span", { class: "team-grip", "aria-hidden": "true" }),
      );
    }
    function card(key, index) {
      const [, name, bg, ink] = teamOf(key);
      const rows = field.filter((s) => s.team === key);
      const pair = c.pairs ? (index < 2 ? " · A/B" : " · B/C") : "";
      return h(
        "section",
        { class: "team-box", "data-team": key, "data-k": "team-box:" + key, "aria-label": name + " team" },
        // The spoken name is what's on the button plus hidden words, so voice control matches what people see.
        h(
          "button",
          {
            class: "team-band",
            "data-k": "team-band",
            "data-move-player": selected?.signup_id,
            disabled: !selected || locked,
            style: "background:" + bg + ";color:" + ink,
          },
          selected ? h("span", { class: "sr", text: "Move " + fullName(selected) + " to " }) : null,
          h("b", { text: name + pair }),
          h("span", { class: "sr", text: ", " }),
          h("strong", { text: String(rows.length) }),
          h("span", { class: "sr", text: rows.length === 1 ? " player" : " players" }),
        ),
        h(
          "div",
          { class: "team-mix" },
          Object.keys(COHORTS).map((k) =>
            h(
              "span",
              { title: COHORTS[k] },
              k + " ",
              h("b", { text: String(rows.filter((s) => s.cohort === k).length) }),
            )
          ),
        ),
        field.some((s) => positionsOf(s).length)
          ? h(
            "div",
            { class: "team-mix" },
            POSITIONS.map((x) =>
              h("span", { title: x.name }, x.mark + " ", h("b", { text: String(rows.filter((s) => s[x.key]).length) }))
            ),
          )
          : null,
        rows.map(person),
      );
    }
    const board = h(
      "div",
      {
        class: "team-board" + (selected ? " choosing" : ""),
        "data-k": "team-board",
        "data-count": c.count,
        ...teamDragHandlers(c, move),
        onclick: (e) => {
          if (locked || isBusy() || (e.detail && Date.now() - c.droppedAt < 250)) return;
          const target = e.target.closest("[data-team]"), player = e.target.closest("[data-player]");
          if (!target) return;
          const key = target.dataset.team || null;
          if (selected && selected.team !== key) move(c.selected, key);
          else if (player) {
            c.selected = player.dataset.player === c.selected ? null : player.dataset.player;
            renderRows();
          }
        },
      },
      h(
        "section",
        { class: "team-tray" + (pending.length ? "" : " empty-tray"), "data-team": "", "data-k": "team-tray" },
        h("button", {
          class: "team-wait",
          "data-k": "team-wait",
          "data-move-player": selected?.signup_id,
          disabled: !selected || locked,
          text: "Unassigned · " + pending.length,
        }),
        h("div", { class: "team-free" }, pending.map(person)),
      ),
      h("div", { class: "team-grid" }, colors.map(card)),
    );
    return [
      h(
        "div",
        { class: "team-panel", id: "ci-teams" },
        h(
          "div",
          { class: "team-toolbar" },
          h("b", { text: "Teams" }),
          h(
            "div",
            { class: "seg", role: "group", "aria-label": "Number of teams" },
            [2, 3, 4].filter((n) => n <= pool.length).map((n) =>
              h("button", {
                text: String(n),
                disabled: locked,
                "aria-pressed": String(n === c.count),
                onclick: () => chooseCount(n),
              })
            ),
          ),
          h("button", {
            class: "btn primary sm",
            disabled: locked || !field.length,
            text: "Auto-balance",
            onclick: balance,
          }),
        ),
        c.count === 4
          ? h(
            "div",
            { class: "seg", role: "group", "aria-label": "Auto-balance format" },
            ["Mix A / B / C", "2 A/B + 2 B/C"].map((text, i) =>
              h("button", {
                text,
                disabled: locked,
                "aria-pressed": String(c.pairs === !!i),
                onclick: () => {
                  c.pairs = !!i;
                  renderRows();
                },
              })
            ),
          )
          : null,
        h(
          "div",
          { class: "row between" },
          h("small", {
            class: "muted",
            role: "status",
            text: selected ? "Move " + fullName(selected) + " · Tap a team" : "Drag a name or tap a name, then a team.",
          }),
          h("button", {
            class: "link",
            "data-k": "team-undo",
            text: selected ? "Cancel" : "Undo",
            disabled: locked || (!selected && !undo),
            onclick: undoMove,
          }),
        ),
        field.length ? board : h("p", { class: "muted", text: "No field players signed up yet." }),
        field.some((s) => positionsOf(s).length)
          ? h("small", { class: "muted", text: POSITIONS.map((x) => x.mark + " · " + x.name).join(", ") })
          : null,
        goalies.length ? h("small", { class: "muted", text: "Goalies · " + goalies.map(fullName).join(", ") }) : null,
      ),
    ];
  }
  function wrapView(p, c, going, here) {
    const missing = going.filter((s) => !s.checked_in_at),
      walkIns = going.filter((s) => s.walk_in).length,
      owed = going.filter((s) => s.owes_cents);
    const keep = c.keep || (c.keep = {}); // unticked: they were there, they just weren't checked in
    const ticked = missing.filter((s) => !keep[s.signup_id]);
    const save = () =>
      act(async () => {
        for (const s of missing) {
          const want = !keep[s.signup_id];
          if (want !== !!s.no_show) await rpc("coach_set_no_show", { p_signup: s.signup_id, p_value: want });
        }
        c.wrap = false;
      }, ticked.length ? "Marked " + plural(ticked.length, "no-show") + "." : "Saved. No no-shows.");
    return [
      h(
        "div",
        { class: "ci-stats" },
        [[here.length, "checked in"], [missing.length, "didn't check in"], [
          walkIns,
          walkIns === 1 ? "walk-in" : "walk-ins",
        ]].map(([v, t]) => h("div", {}, h("b", { text: String(v) }), h("span", { text: t }))),
      ),
      h(
        "section",
        { class: "panel", id: "ci-wrap" },
        h("h2", { text: "Didn't check in" }),
        h("p", {
          class: "sub",
          text: missing.length
            ? "Uncheck anyone who was there. The rest become no-shows."
            : "Everyone on the list was checked in.",
        }),
        missing.map((s) =>
          h(
            "label",
            { class: "check ci-ns", "data-k": "ns-row:" + s.signup_id },
            h("input", {
              type: "checkbox",
              "data-k": "ns:" + s.signup_id,
              checked: !keep[s.signup_id],
              onchange: (e) => {
                keep[s.signup_id] = !e.target.checked;
                renderRows();
              },
            }),
            h(
              "span",
              {},
              h("b", { text: fullName(s) }),
              h("small", {
                class: "muted",
                text: " " + roleName(s.role, p) + " · " + payChip(s)[0] +
                  (s.no_shows ? " · " + plural(s.no_shows, "no-show") + " before" : ""),
              }),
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
            text: ticked.length ? "Mark " + plural(ticked.length, "no-show") : "Done",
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
