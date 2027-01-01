// @ts-check
// Coach Setup settings and forms. The shell handles admin access and screen refreshes.
import { later } from "./coach-shared.js?v=__BUILD__";
import { createSetupClub } from "./coach-setup-club.js?v=__BUILD__";
import { createSetupPlans } from "./coach-setup-plans.js?v=__BUILD__";
import { fieldError } from "./problems.js?v=__BUILD__";
import { almost, means, searchWords } from "./search-words.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { dt, explain, fill, h, ms, plural } from "./view-helpers.js?v=__BUILD__";

// The Features panel (coach-features.js), read with the rest of Setup.
let drawFeatures, drawCohortDays, drawChat;
export async function readCoachSetup(current, {
  readSettings,
  readVenues,
  readPlans,
  readTiers,
  readAgreements,
  readStaff,
  readEditor,
  byId,
}) {
  const [settings, venues, allPlans, tiers, agreements, pack, codes, staffInvites, chatLink] = await Promise.all([
    readSettings(),
    readVenues(),
    readPlans(),
    readTiers(),
    readAgreements(),
    rpc("my_pack").catch(() => null),
    rpc("coach_discount_codes"),
    rpc("coach_staff_invites"),
    rpc("coach_team_chat_link"),
    import("./coach-features.js?v=__BUILD__").then((m) => {
      drawFeatures = m.featuresPanel;
    }),
    import("./coach-cohorts.js?v=__BUILD__").then((m) => {
      drawCohortDays = m.cohortDaysPanel;
    }),
    import("./team-chat.js?v=__BUILD__").then((m) => {
      drawChat = m.chatSetupPanel;
    }),
  ]);
  if (!current()) return {};
  const staff = await readStaff();
  if (!current()) return {};
  const profiles = byId(staff);
  if (settings.updated_by && !profiles[settings.updated_by]) {
    const editor = await readEditor(settings.updated_by);
    if (editor) profiles[editor.id] = editor;
  }
  return {
    settings,
    venues,
    tiers,
    agreements,
    profiles,
    setupData: {
      allPlans,
      pack,
      codes: codes || [],
      staffInvites: staffInvites || [],
      chatLink,
    },
  };
}

// Words an admin types and what is on the page, compared in lower case. "refunds" finds "refund" too.
const wordsOf = (text) =>
  text.toLowerCase().split(/\s+/).filter(Boolean).map((w) => w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);

// Shows only the settings in these sections that mention every word, and returns how many. The two long lists, Features
// and Prices and rules, are cut to their matching rows; any other panel shows whole, so its choices keep their context.
// "How this works" is closed, so its words count only when nothing else on the page matches.
// Then come other words for the same thing ("fee" finds "price"), and last a typo.
function showMatches(boxes, words, typed) {
  const same = means(typed), near = almost(typed);
  for (
    const has of [
      (text) => words.every((w) => text.toLowerCase().includes(w)),
      (text) => same(searchWords(text)),
      (text) => near(searchWords(text)),
    ]
  ) {
    const found = filterPanels(boxes, words, has, false) || filterPanels(boxes, words, has, true);
    if (found || !words.length) return found;
  }
  return 0;
}
function filterPanels(boxes, words, has, explanations) {
  for (const box of boxes) {
    if ("unmatched" in box.dataset) showAgain(box);
    box.querySelectorAll("[data-unmatched]").forEach(showAgain);
  }
  if (!words.length) return 0;
  const hide = (el) => {
    el.hidden = true;
    el.dataset.unmatched = "";
  };
  let found = 0;
  for (const box of boxes) {
    for (const panel of box.querySelectorAll(".panel")) {
      const rows = [...panel.querySelectorAll("[data-find] .li, [data-find] label, [data-find] p.muted")];
      if (!rows.length || has(panel.querySelector("h2").textContent)) {
        const text = [...panel.children].filter((el) => explanations || !el.matches(".more-info"));
        if (has(text.map((el) => el.textContent).join(" "))) found++;
        else hide(panel);
        continue;
      }
      const matches = rows.filter((row) => has(row.closest("[data-find]").dataset.find + " " + row.textContent));
      if (!matches.length) {
        hide(panel);
        continue;
      }
      found += matches.filter((row) => !row.matches("p")).length || 1;
      rows.filter((row) => !matches.includes(row)).forEach(hide);
      for (const part of panel.querySelectorAll("[data-find], [data-find] .grid2")) {
        if (!matches.some((row) => part.contains(row))) hide(part);
      }
    }
    if (!box.querySelector(".panel:not([hidden])")) hide(box);
  }
  return found;
}
function showAgain(el) {
  el.hidden = false;
  delete el.dataset.unmatched;
}

export function createCoachSetup({ act, ask, modal, pname, featureOn, now }) {
  /** What was typed in the smaller panels and isn't saved yet, by panel. @type {Record<string, any>} */
  const typed = {};
  const { tiersPanel, plansPanel, codesAdminPanel } = createSetupPlans({ act, ask, modal, now });
  const { agreementsAdminPanel, venuesPanel, coachesPanel } = createSetupClub({ act, modal, pname, typed });
  let draft = null;
  let section = "Prices and booking";
  let query = "";

  // Leaving Setup drops what wasn't saved, and the search.
  function clearDraft() {
    draft = null;
    query = "";
    Object.keys(typed).forEach((panel) => delete typed[panel]);
  }

  function view({ settings, tiers, agreements, venues, profiles }, { allPlans, pack, codes, staffInvites, chatLink }) {
    /** @type {[name: string, panels: (HTMLElement | null)[]][]} */
    const sections = [
      ["Prices and booking", [
        pausePanel(settings),
        later((m) => m.teamupPanel(settings, { act, ask, typed }), "teamup-signups"),
        settingsPanel(settings, pack),
      ]],
      ["Features", [drawFeatures(settings, act)]],
      ["Players", [
        rosterNamesPanel(settings),
        newAccountsPanel(settings),
        drawCohortDays(settings, { act, radios }),
        blockedPanel(settings),
        safetyPanel(settings),
        agreementsAdminPanel(agreements, settings),
        featureOn("self_service_pause", settings) ? later((m) => m.pauseLimits(settings, act, typed)) : null,
        later((m) => m.comebackPractice(settings, act)),
        featureOn("tiers", settings) ? tiersPanel(tiers) : null,
      ]],
      ["Memberships", [plansPanel(allPlans), codesAdminPanel(codes, allPlans), drawChat(chatLink, act, typed)]],
      ["Pools and staff", [venuesPanel(venues), coachesPanel(profiles, staffInvites)]],
    ];
    // Hidden sections stay on the page, so switching between them keeps what an admin has typed.
    const boxes = sections.map(([name, panels]) =>
      h(
        "div",
        { class: "setup-part", role: "group", "aria-label": name },
        h("p", { class: "muted", text: name }),
        panels,
      )
    );
    const buttons = sections.map(([name]) =>
      h("button", {
        type: "button",
        text: name,
        "aria-pressed": String(name === section),
        onclick: () => {
          section = name;
          draw();
        },
      })
    );
    const tabs = h("div", { class: "seg", role: "group", "aria-label": "Setup sections" }, buttons);
    const result = h("p", { class: "muted", role: "status" });
    // A search looks through every section, so the section buttons make way for the names of the ones with a match.
    const draw = () => {
      const words = wordsOf(query), searching = words.length > 0;
      sections.forEach(([name], i) => {
        boxes[i].hidden = false;
        boxes[i].firstElementChild.hidden = !searching;
        buttons[i].setAttribute("aria-pressed", String(name === section));
      });
      const found = showMatches(boxes, words, query);
      if (!searching) sections.forEach(([name], i) => boxes[i].hidden = name !== section);
      tabs.hidden = searching;
      result.hidden = !searching;
      result.textContent = !searching
        ? ""
        : found
        ? plural(found, "setting") + " found."
        : "No setting mentions “" + query.trim() + "”. Try another word.";
    };
    draw();
    return [
      h(
        "label",
        { class: "f" },
        "Find a setting",
        h("input", {
          type: "search",
          id: "setup_search",
          autocomplete: "off",
          maxLength: 60,
          value: query,
          placeholder: "Such as refund or waitlist",
          oninput: (e) => {
            query = e.target.value;
            draw();
          },
        }),
      ),
      result,
      tabs,
      ...boxes,
    ];
  }
  /* ----- Pause bookings and payments (20261222070000) ----- */
  function pausePanel(st) {
    const paused = !!st.bookings_paused_at;
    let note = st.bookings_paused_note || "";
    return h(
      "section",
      { class: "panel" + (paused ? " paused" : ""), id: "pause" },
      h("h2", { text: "Pause bookings and payments" }),
      paused
        ? h("p", {
          class: "banner bad",
          text: "Paused since " + dt(ms(st.bookings_paused_at)) +
            (st.bookings_paused_by ? " by " + pname(st.bookings_paused_by) : "") +
            ". Players can't book, join or claim from a waitlist, switch role, pay, or buy a membership or pack.",
        })
        : explain(
          "Stop new bookings and payments. Players keep their spots.",
          "Use this for the switch from TeamUp, or if something goes wrong. Players can't book, join or claim from a waitlist, switch role, pay, or buy a membership or pack. They can still cancel and check in, and the PDC and admins can still add people. Refunds and emails still go out, and payments Stripe already took are still recorded. When you resume, players get back the time they lost on held spots.",
        ),
      h(
        "label",
        { class: "f" },
        "Note players see (optional)",
        h("input", {
          type: "text",
          id: "c_pause_note",
          maxLength: 300,
          value: note,
          placeholder: "We're moving from TeamUp. Back by 9 PM.",
          oninput: (e) => {
            note = e.target.value;
          },
        }),
      ),
      h(
        "div",
        { class: "row end" },
        paused
          ? h("button", {
            class: "btn",
            text: "Update note",
            onclick: () =>
              act(() => rpc("coach_set_bookings_paused", { p_paused: true, p_note: note }), "Note updated."),
          })
          : null,
        h("button", {
          class: "btn " + (paused ? "primary" : "danger"),
          text: paused ? "Resume bookings and payments" : "Pause bookings and payments",
          onclick: async () => {
            if (
              !paused &&
              !(await ask(
                "Pause bookings and payments?",
                "Players can't book or pay until you resume. Payments already made are still recorded.",
                "Pause",
                true,
              ))
            ) return;
            act(async () => {
              const r = await rpc("coach_set_bookings_paused", { p_paused: !paused, p_note: note });
              return paused
                ? "Resumed." +
                  (r && r.holds_restored
                    ? " " + plural(r.holds_restored, "held spot") + " got back the time lost."
                    : "")
                : "Paused.";
            }, (m) => m);
          },
        }),
      ),
    );
  }
  const radios = (name, label, choices, chosen, onpick) =>
    h(
      "div",
      { role: "radiogroup", "aria-label": label },
      choices.map(([value, text]) =>
        h(
          "label",
          { class: "check" },
          h("input", { type: "radio", name, value, checked: chosen === value, onchange: () => onpick(value) }),
          h("span", { text }),
        )
      ),
    );
  // Who sees names on rosters (20261229210000). The database applies it; the examples only explain the choices.
  function rosterNamesPanel(settings) {
    const choices = [
      ["signed_in", "Anyone with an account"],
      ["been", "Players who have been to a practice"],
      ["going", "Only people going to that practice, tournament or event"],
      ["numbers", "No players (they see how many are going)"],
    ];
    const examples = [
      ["New account", ["signed_in"]],
      ["New account with a spot", ["signed_in", "going"]],
      ["Been to a practice, no spot", ["signed_in", "been"]],
      ["Been to a practice, with a spot", ["signed_in", "been", "going"]],
    ];
    let choice = settings.roster_names || "been";
    const preview = h("div", { class: "list", id: "roster-names-preview", "aria-live": "polite" });
    const draw = () =>
      fill(
        preview,
        examples.map(([who, sees]) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: who }),
              h("small", { text: sees.includes(choice) ? "Alex A., Blair B. and 10 more" : "12 going, no names" }),
            ),
          )
        ),
      );
    draw();
    return h(
      "section",
      { class: "panel", id: "roster-names" },
      h("h2", { text: "Who sees names" }),
      explain(
        "Choose who can see players' names on rosters.",
        "This covers practices, tournaments and team events. The PDC and admins always see names. Every player sees their own name, how many people are going, and their own place on a waitlist. After a practice ends, only staff can see who was on it. Practices they came to while the club used TeamUp count too.",
      ),
      radios("roster_names", "Who sees names", choices, choice, (value) => {
        choice = value;
        draw();
      }),
      h("h3", { text: "What each player would see" }),
      preview,
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save who sees names",
          onclick: () => act(() => q(sb.from("settings").update({ roster_names: choice }).eq("id", 1)), "Saved."),
        }),
      ),
    );
  }
  // What an account can book until an admin clears it (20261229220000).
  function newAccountsPanel(settings) {
    let choice = settings.new_account_booking || "any";
    return h(
      "section",
      { class: "panel", id: "new-accounts" },
      h("h2", { text: "What new accounts can book" }),
      explain(
        "Limit what new accounts can book until an admin clears them.",
        "Admins clear people on the Members page. While new accounts wait for approval (Features), approving someone for practice clears them too. Staff, players from TeamUp and anyone whose account is older than this setting don't need clearing. With either limit, new players can't enter tournaments until they're cleared. An admin can still invite them to a practice, and the PDC or an admin can add them as a walk-in. Spots they booked before you set a limit stay booked.",
      ),
      radios(
        "new_account_booking",
        "What new accounts can book",
        [
          ["any", "Any practice"],
          ["saturdays", "Saturdays only, until cleared"],
          ["none", "Nothing until cleared"],
        ],
        choice,
        (value) => {
          choice = value;
        },
      ),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save new account setting",
          onclick: () =>
            act(() => q(sb.from("settings").update({ new_account_booking: choice }).eq("id", 1)), "Saved."),
        }),
      ),
    );
  }
  // What blocking someone starts on for the spots they hold (20261229230000).
  function blockedPanel(settings) {
    let choice = settings.suspension_spots || "ask";
    return h(
      "section",
      { class: "panel", id: "blocked-players" },
      h("h2", { text: "When a player is blocked" }),
      explain(
        "Choose what usually happens to a blocked player's upcoming spots.",
        "When you block someone, you see their spots and can choose differently. A blocked player can sign in but can't sign up or see who else is going. To end the block on a certain day, set a last day on their page under Members.",
      ),
      radios(
        "suspension_spots",
        "When a player is blocked",
        [
          ["ask", "Decide each time"],
          ["cancel", "Cancel and refund their spots"],
          ["keep", "Let them keep their spots"],
        ],
        choice,
        (value) => {
          choice = value;
        },
      ),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save blocking setting",
          onclick: () => act(() => q(sb.from("settings").update({ suspension_spots: choice }).eq("id", 1)), "Saved."),
        }),
      ),
    );
  }
  // The report form, the financial aid address and the drop-in limit: what the Safety and money switches use.
  function safetyPanel(settings) {
    const v = typed.safety ?? {
      url: settings.incident_report_url || "",
      email: settings.financial_aid_email || "",
      limit: String(settings.new_player_dropins ?? 3),
      from: settings.new_player_from || "2027-01-01",
    };
    const inp = (label, key, id, attrs) =>
      h(
        "label",
        { class: "f" },
        label,
        h("input", {
          id,
          value: v[key],
          oninput: (e) => {
            v[key] = e.target.value;
            typed.safety = v;
          },
          ...attrs,
        }),
      );
    return h(
      "section",
      { class: "panel", id: "safety-setup" },
      h("h2", { text: "Safety and new players" }),
      inp("Link to the club's incident report form", "url", "s_incident_url", {
        type: "url",
        maxLength: 500,
        placeholder: "https://forms.gle/…",
      }),
      h("p", {
        class: "muted",
        text:
          "Players open this form from the Safety and conduct page. Reports go to whoever runs the form, and the app doesn't keep a copy. If you want anonymous reports, use a form that doesn't collect email addresses.",
      }),
      inp("Email for financial aid requests", "email", "s_aid_email", {
        type: "email",
        maxLength: 200,
        placeholder: "secretary@tsunamipolo.org",
      }),
      inp("Drop-in practices a new player can book before a membership", "limit", "s_dropins", {
        type: "number",
        min: 1,
        max: 50,
      }),
      inp("Someone is a new player if their first practice is on or after", "from", "s_new_from", { type: "date" }),
      explain(
        "This limit works only when New-player drop-in limit is turned on under Features.",
        "A new player is someone with no TeamUp account, or whose first practice was on or after the day above. An admin can change that for one player on the Members page. Staff and anyone who has had a membership have no limit. Upcoming bookings and waitlists count toward the limit. Canceled bookings, Olympic Club, bootcamps and events don't. An admin can invite a new player to a practice past the limit, and the PDC or an admin can add them as a walk-in.",
      ),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save safety settings",
          onclick: () =>
            act(async () => {
              const url = v.url.trim(), email = v.email.trim(), limit = Math.round(+v.limit);
              if (url && !/^https:\/\/\S+$/i.test(url)) {
                throw fieldError("Use a link that starts with https://.", "s_incident_url");
              }
              if (email && !/^[^@\s?&]+@[^@\s?&]+\.[^@\s?&]+$/.test(email)) {
                throw fieldError("Enter an email address.", "s_aid_email");
              }
              if (!(limit >= 1 && limit <= 50)) throw fieldError("Enter a limit from 1 to 50.", "s_dropins");
              if (!v.from) throw fieldError("Choose a day.", "s_new_from");
              await q(
                sb.from("settings").update({
                  incident_report_url: url || null,
                  financial_aid_email: email || null,
                  new_player_dropins: limit,
                  new_player_from: v.from,
                }).eq("id", 1),
              );
              delete typed.safety;
            }, "Saved."),
        }),
      ),
    );
  }
  function settingsPanel(settings, pack) {
    const st = settings || {};
    const d = draft ??= {
      drop_in: String((st.drop_in_cents || 0) / 100),
      opens_hours: st.opens_hours,
      full_refund_hours: st.full_refund_hours,
      late_refund_pct: st.late_refund_pct,
      cancel_hours: st.cancel_hours,
      hold_minutes: st.hold_minutes,
      promo_hold_minutes: st.promo_hold_minutes,
      field_cap: st.field_cap,
      goalie_cap: st.goalie_cap,
      default_title: st.default_title || "",
      default_address: st.default_address || "",
      olympic_club: String((st.olympic_club_cents == null ? 2000 : st.olympic_club_cents) / 100),
      auto_promote_hours: st.auto_promote_hours,
      late_claim_hours: st.late_claim_hours ?? 3,
      late_claim_minutes: st.late_claim_minutes ?? 15,
      open_claim_minutes: st.open_claim_minutes ?? 30,
      quiet_start: (st.quiet_start || "").slice(0, 5),
      quiet_end: (st.quiet_end || "").slice(0, 5),
      late_booking_hours: st.late_booking_hours ?? 72,
      cap_tie_days: st.cap_tie_days ?? 7,
      pack_price: String((st.pack_price_cents ?? 6500) / 100),
      pack_sessions: st.pack_sessions ?? 4,
      pack_on_sale: st.pack_on_sale !== false,
      pack_bootcamp: st.pack_bootcamp || "",
    };
    const fld = (lab, key, type, extra) =>
      h(
        "label",
        { class: "f" },
        lab,
        h("input", {
          type: type || "text",
          value: d[key] == null ? "" : d[key],
          id: "c_" + key,
          oninput: (e) => {
            d[key] = e.target.value;
          },
          ...(extra || {}),
        }),
      );
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Prices and rules" }),
      explain(
        "Changes apply to practices added from now on.",
        "A practice's price and refund rules are locked once someone signs up.",
      ),
      h(
        "div",
        { class: "setup-part", "data-find": "" },
        h(
          "div",
          { class: "grid2" },
          fld("Drop-in price ($, 0 = free)", "drop_in", "number", { min: 0, step: "0.5" }),
          fld("Signups open (hours before)", "opens_hours", "number", { min: 0 }),
        ),
        h(
          "div",
          { class: "grid2" },
          fld("Full refund until (hours before)", "full_refund_hours", "number", { min: 0 }),
          fld("No refund within (hours before)", "cancel_hours", "number", { min: 0 }),
        ),
        h(
          "div",
          { class: "grid2" },
          fld("Refund between those two (%)", "late_refund_pct", "number", { min: 0, max: 100 }),
          fld("Hold while paying (minutes, at least 35)", "hold_minutes", "number", { min: 35 }),
        ),
        h(
          "div",
          { class: "grid2" },
          fld(
            "Players can still book after the start, for up to (hours, 0 = until it ends)",
            "late_booking_hours",
            "number",
            {
              min: 0,
              max: 336,
            },
          ),
          h("p", {
            class: "muted",
            text: "This is for players who came without booking. TeamUp allowed 3 days (72 hours).",
          }),
        ),
        fld(
          "Tournament cap numbers: days after the announcement when every In answer counts as first",
          "cap_tie_days",
          "number",
          {
            min: 0,
            max: 60,
          },
        ),
        h(
          "div",
          { class: "grid2" },
          fld("Olympic Club price ($)", "olympic_club", "number", { min: 0, step: "0.5" }),
          h(
            "div",
            { class: "grid2" },
            fld("Field spots", "field_cap", "number", { min: 0 }),
            fld("Goalie spots", "goalie_cap", "number", { min: 0 }),
          ),
        ),
        h("div", { class: "grid2" }, fld("Default title", "default_title"), fld("Default address", "default_address")),
        h("p", { class: "muted", text: "Members who cancel before the no-refund cutoff get the practice back." }),
      ),
      h(
        "div",
        { class: "setup-part", "data-find": "Bootcamp pack" },
        h("h3", { text: "Bootcamp pack" }),
        h(
          "div",
          { class: "grid2" },
          fld("Pack price ($)", "pack_price", "number", { min: 1, step: "0.5" }),
          fld("Bootcamp sessions in a pack", "pack_sessions", "number", { min: 1, max: 50 }),
        ),
        h(
          "div",
          { class: "grid2" },
          fld("Bootcamp the pack is for", "pack_bootcamp", "text", { maxLength: 60, placeholder: "Spring 2027" }),
          h("p", {
            class: "muted",
            text: "One pack per person per bootcamp. When you name the next bootcamp, everyone can buy one more.",
          }),
        ),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            id: "c_pack_on_sale",
            checked: d.pack_on_sale,
            onchange: (e) => {
              d.pack_on_sale = e.target.checked;
            },
          }),
          " On sale (players buy it on their Account page, and the sessions never expire)",
        ),
        h("p", {
          class: "muted",
          id: "pack-schedule-note",
          text: pack?.bootcamp_scheduled === false
            ? "No bootcamp is on the schedule, so players don't see the pack. It appears once you add a bootcamp."
            : "Players only see the pack while a bootcamp is on the schedule.",
        }),
      ),
      h(
        "div",
        { class: "setup-part", "data-find": "Waitlist" },
        h("h3", { text: "Waitlist" }),
        h(
          "div",
          { class: "grid2" },
          fld("Time to claim an open spot (minutes)", "promo_hold_minutes", "number", { min: 10 }),
          fld(
            "Fill open spots from the waitlist automatically until (hours before)",
            "auto_promote_hours",
            "number",
            { min: 0 },
          ),
        ),
        h(
          "div",
          { class: "grid2" },
          fld("Switch to a shorter claim time (hours before, 0 = never)", "late_claim_hours", "number", {
            min: 0,
            max: 48,
          }),
          fld("Shorter claim time (minutes)", "late_claim_minutes", "number", { min: 5, max: 120 }),
        ),
        fld(
          "Give open spots to whoever claims first in the last (minutes, 0 = never)",
          "open_claim_minutes",
          "number",
          {
            min: 0,
            max: 2880,
          },
        ),
        h(
          "div",
          { class: "grid2" },
          fld("Quiet hours start", "quiet_start", "time"),
          fld("Quiet hours end", "quiet_end", "time"),
        ),
        h("p", {
          class: "muted",
          text:
            "Automatic sign-ups are for players whose membership, Complimentary plan or credit covers the practice. Quiet hours pause claim times and cancel cutoffs overnight. The shorter claim time isn't paused, and when it starts, any longer claim still running ends. Leave both quiet hours blank for none.",
        }),
      ),
      h(
        "div",
        { class: "row between save-bar" },
        h("small", {
          class: "muted",
          text: st.updated_at
            ? "Last changed " + dt(ms(st.updated_at)) + (st.updated_by ? " by " + pname(st.updated_by) : "")
            : "",
        }),
        h("button", {
          class: "btn primary",
          text: "Save",
          onclick: () =>
            act(async () => {
              const n = (x, min) => Math.max(min, Math.round(+x || 0));
              if (n(d.full_refund_hours, 0) < n(d.cancel_hours, 0)) {
                throw fieldError(
                  "The full refund cutoff can't be later than the no-refund cutoff.",
                  "Full refund until (hours before)",
                );
              }
              await q(
                sb.from("settings").update({
                  drop_in_cents: Math.round(Math.max(0, +d.drop_in || 0) * 100),
                  opens_hours: n(d.opens_hours, 0),
                  cancel_hours: n(d.cancel_hours, 0),
                  full_refund_hours: n(d.full_refund_hours, 0),
                  late_refund_pct: Math.min(100, n(d.late_refund_pct, 0)),
                  hold_minutes: n(d.hold_minutes, 35),
                  promo_hold_minutes: n(d.promo_hold_minutes, 10),
                  field_cap: n(d.field_cap, 0),
                  goalie_cap: n(d.goalie_cap, 0),
                  default_title: d.default_title.trim(),
                  default_address: d.default_address.trim(),
                  olympic_club_cents: Math.round(Math.max(0, +d.olympic_club || 0) * 100),
                  auto_promote_hours: n(d.auto_promote_hours, 0),
                  late_claim_hours: Math.min(48, n(d.late_claim_hours, 0)),
                  late_claim_minutes: Math.min(120, n(d.late_claim_minutes, 5)),
                  open_claim_minutes: Math.min(2880, n(d.open_claim_minutes, 0)),
                  quiet_start: d.quiet_start || null,
                  quiet_end: d.quiet_end || null,
                  late_booking_hours: Math.min(336, n(d.late_booking_hours, 0)),
                  cap_tie_days: Math.min(60, n(d.cap_tie_days, 0)),
                  pack_price_cents: Math.max(100, Math.round((+d.pack_price || 0) * 100)),
                  pack_sessions: Math.min(50, n(d.pack_sessions, 1)),
                  pack_on_sale: !!d.pack_on_sale,
                  pack_bootcamp: d.pack_bootcamp.trim().slice(0, 60),
                }).eq("id", 1),
              );
              if (draft === d) draft = null;
            }, "Saved."),
        }),
      ),
    );
  }

  return { view, clearDraft };
}
