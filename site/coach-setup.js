// Coach Setup settings and forms. The shell handles admin access and screen refreshes.
import { planCovers, planEvery } from "./account.js?v=__BUILD__";
import { GRANT_REASONS, grantReasonField } from "./coach-members.js?v=__BUILD__";
import { fieldError, showProblem } from "./problems.js?v=__BUILD__";
import { client as sb, fn, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  dt,
  explain,
  h,
  money,
  ms,
  pacificDate,
  plural,
  requiredAgreement,
  shortDate,
} from "./view-helpers.js?v=__BUILD__";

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
  const [settings, venues, allPlans, tiers, agreements, pack, codes, staffInvites] = await Promise.all([
    readSettings(),
    readVenues(),
    readPlans(),
    readTiers(),
    readAgreements(),
    rpc("my_pack").catch(() => null),
    rpc("coach_discount_codes").catch(() => []),
    rpc("coach_staff_invites").catch(() => []),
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
    },
  };
}

const CODE_STATUS = {
  live: ["Live", "good"],
  scheduled: ["Not started", "blue"],
  ended: ["Ended", ""],
  used_up: ["Used up", "warn"],
  off: ["Off", ""],
};
const AGREEMENT_KINDS = [["code_of_conduct", "Code of conduct"], ["privacy", "Privacy policy"], [
  "usa_water_polo",
  "USA Water Polo membership",
], ["team_culture_pledge", "Team culture pledge"]];
// The switches on the Features panel, in groups. A feature gets its entry here in the same change that builds it, so
// every switch shown does something. Its key is in FEATURE_DEFAULTS (app-state.js) and feature_defaults() (database).
export const FEATURES = [
  {
    key: "tiers",
    group: "Practice access",
    name: "Player tiers",
    on: "Admins can put players on a tier, limit an event to certain tiers, and give a tier early signups.",
    off: "The tier screens are hidden. Tiers and event limits set earlier still apply.",
  },
  {
    key: "practice_plans",
    group: "Coaching",
    name: "Practice plans",
    on: "Coaches can plan a practice, and players see the plan on its card.",
    off: "Plans are hidden from everyone. Plans made earlier are kept.",
  },
  {
    key: "incident_reporting",
    group: "Safety and money",
    name: "Safety and conduct page",
    on: "The menu and Account page link to the club's report form, the Center for SafeSport and USA Water Polo.",
    off: "The page and its links are hidden.",
  },
  {
    key: "financial_aid_signpost",
    group: "Safety and money",
    name: "Financial aid note",
    on: "The Account page tells players who to email about a scholarship or a reduced membership.",
    off: "The note is hidden. Discount codes and Complimentary still work.",
  },
  {
    key: "new_player_dropin_cap",
    group: "Safety and money",
    name: "New-player drop-in limit",
    on: "New players need a membership once they reach the drop-in limit set under Safety and new players.",
    off: "New players can book any number of drop-in practices.",
  },
  {
    key: "voting_standing",
    group: "Club administration",
    name: "Voting members",
    on: "Club records lists who can vote and the quorum, with a member register to download.",
    off: "The voting list and member register are hidden.",
  },
  {
    key: "compliance_tracker",
    group: "Club administration",
    name: "Club deadlines",
    on:
      "Club records tracks safety meetings, insurance and coach certifications, and Problems warns before they expire.",
    off: "The deadlines and their warnings are hidden. The dates are kept.",
  },
  {
    key: "club_notices",
    group: "Club administration",
    name: "Pinned announcements",
    on: "Coaches can pin a Team news announcement to the top of Practices.",
    off: "Announcements show on the Team news page only.",
  },
  {
    key: "attrition_radar",
    group: "Coaching",
    name: "Check-in radar",
    on: "The attendance report lists regulars who stopped coming and newcomers who came once.",
    off: "The list is hidden.",
  },
  {
    key: "referee_program",
    group: "Coaching",
    name: "Referee levels",
    on: "Coaches can mark who is learning to referee and who can mentor them, and work out equal quarters.",
    off: "The referee tools are hidden. The levels are kept.",
  },
  {
    key: "club_events",
    group: "Community",
    name: "Club events",
    on: "Members can see club events, say they're going, and take volunteer shifts.",
    off: "The events page is hidden. Events and answers are kept.",
  },
  {
    key: "volunteer_ledger",
    group: "Community",
    name: "Volunteer shifts",
    on: "Coaches record finished shifts. Members see their count on their Account page, and admins get a report.",
    off: "The counts and the report are hidden. The record is kept.",
  },
  {
    key: "off_stripe_ledger",
    group: "Club administration",
    name: "Outside payments",
    on: "Admins can record Zeffy, Venmo, cash and check totals in the Money report and its monthly file.",
    off: "The entries are hidden and left out of the monthly file. They are kept.",
  },
];

export function createCoachSetup({ act, ask, modal, pname, featureOn, now }) {
  let draft = null;

  function clearDraft() {
    draft = null;
  }

  function view({ settings, tiers, agreements, venues, profiles }, { allPlans, pack, codes, staffInvites }) {
    return [
      pausePanel(settings),
      settingsPanel(settings, pack),
      featuresPanel(settings),
      safetyPanel(settings),
      featureOn("tiers", settings) ? tiersPanel(tiers) : null,
      agreementsAdminPanel(agreements),
      plansPanel(allPlans),
      codesAdminPanel(codes, allPlans),
      venuesPanel(venues),
      coachesPanel(profiles, staffInvites),
    ].filter(Boolean);
  }
  /* ----- Discount codes (coaches) ----- */
  function codesAdminPanel(codes, allPlans) {
    const day = (d) => shortDate(Date.parse(d + "T12:00:00"));
    return h(
      "section",
      { class: "panel", id: "codes" },
      h("h2", { text: "Discount codes" }),
      explain(
        "Codes are hidden: players only see a box to add one.",
        "Discount codes don't apply to Olympic Club. Memberships bought with a code are discounted on every renewal while the code lasts; when it ends, they stop renewing at the end of their paid period and the member is emailed 14 days before.",
      ),
      codes.length
        ? h(
          "div",
          { class: "list" },
          codes.map((c) => {
            const [label, tone] = CODE_STATUS[c.status] || [c.status, ""];
            const forWhat = [c.for_practices ? "Drop-in practices" : null, ...(c.plan_names || [])].filter(Boolean)
              .join(", ");
            return h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: c.code + " · " + c.percent_off + "% off" }),
                h("small", {
                  text: forWhat + " · " + day(c.starts_on) + (c.ends_on ? " to " + day(c.ends_on) : ", no end date"),
                }),
                h("small", {
                  text: "Used " + c.uses + (c.max_uses ? " of " + c.max_uses : "") + " (" +
                    plural(c.drop_in_uses, "drop-in") + ", " + plural(c.membership_uses, "membership") + ")" +
                    " · " + plural(c.saved_by, "player") + " added it" + (c.memberships_on_it
                      ? " · " + plural(c.memberships_on_it, "membership") + " renewing with it"
                      : "") +
                    (c.grant_reason
                      ? " · " + GRANT_REASONS.find(([key]) => key === c.grant_reason)[1]
                      : "") +
                    (c.note ? " · " + c.note : ""),
                }),
              ),
              h(
                "div",
                { class: "row" },
                h("span", { class: "chip " + tone, text: label }),
                h("button", {
                  class: "btn sm ghost",
                  text: "Edit",
                  "aria-label": "Edit code " + c.code,
                  onclick: () => codeForm(c, allPlans),
                }),
              ),
            );
          }),
        )
        : h("p", { class: "muted", text: "No codes yet." }),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn", text: "New code", onclick: () => codeForm(null, allPlans) }),
      ),
    );
  }
  function codeForm(c, allPlans) {
    const plans = allPlans.filter((pl) => pl.billing !== "coach");
    const v = {
      code: c ? c.code : "",
      pct: c ? String(c.percent_off) : "50",
      starts: c ? c.starts_on : pacificDate(now()),
      ends: c && c.ends_on ? c.ends_on : "",
      max: c && c.max_uses ? String(c.max_uses) : "",
      practices: c ? c.for_practices : true,
      plans: new Set(c ? c.plan_ids : []),
      active: c ? c.active : true,
      note: c ? c.note : "",
      reason: (c && c.grant_reason) || "",
    };
    const used = c && c.uses > 0;
    const inp = (lab, key, attrs) =>
      h(
        "label",
        { class: "f" },
        lab,
        h("input", {
          value: v[key],
          oninput: (e) => {
            v[key] = e.target.value;
          },
          ...attrs,
        }),
      );
    const close = modal([
      h("h3", { text: c ? "Edit " + c.code : "New discount code" }),
      used
        ? h("p", {
          class: "muted",
          text:
            "People have used this code, so its name, discount and what it is for are fixed. You can change its dates, limit and note, or turn it off.",
        })
        : null,
      h(
        "div",
        { class: "grid2" },
        inp("Code", "code", { id: "cd_code", autocapitalize: "characters", disabled: used }),
        inp("Discount (% off, 1 to 99)", "pct", { id: "cd_pct", type: "number", min: 1, max: 99, disabled: used }),
      ),
      h(
        "div",
        { class: "grid2" },
        inp("First day it can be used", "starts", { id: "cd_starts", type: "date" }),
        inp("Last day (blank = no end)", "ends", { id: "cd_ends", type: "date" }),
      ),
      inp("Usage limit (blank = no limit)", "max", { id: "cd_max", type: "number", min: 1 }),
      h(
        "fieldset",
        { class: "multi" },
        h("legend", { text: "What it is for" }),
        h(
          "label",
          { class: "choice" },
          h("input", {
            type: "checkbox",
            id: "cd_practices",
            checked: v.practices,
            disabled: used,
            onchange: (e) => {
              v.practices = e.target.checked;
            },
          }),
          " Drop-in practices",
        ),
        plans.map((pl) =>
          h(
            "label",
            { class: "choice" },
            h("input", {
              type: "checkbox",
              checked: v.plans.has(pl.id),
              disabled: used,
              onchange: (e) => {
                e.target.checked ? v.plans.add(pl.id) : v.plans.delete(pl.id);
              },
            }),
            " " + pl.name + " membership",
          )
        ),
      ),
      inp("Note for coaches (who it is for)", "note", { id: "cd_note" }),
      grantReasonField(v.reason, (x) => {
        v.reason = x;
      }, "cd_reason"),
      h(
        "label",
        { class: "choice" },
        h("input", {
          type: "checkbox",
          id: "cd_active",
          checked: v.active,
          onchange: (e) => {
            v.active = e.target.checked;
          },
        }),
        " On (turn off to end it now)",
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", {
          class: "btn primary",
          text: "Save code",
          onclick: () => {
            close();
            act(async () => {
              await rpc("coach_save_discount_code", {
                p_id: c ? c.id : null,
                p_code: v.code,
                p_percent: Math.round(+v.pct || 0),
                p_starts: v.starts || null,
                p_ends: v.ends || null,
                p_max_uses: v.max ? Math.round(+v.max) : null,
                p_practices: !!v.practices,
                p_plans: [...v.plans],
                p_active: !!v.active,
                p_note: v.note,
                p_grant_reason: v.reason,
              });
              // Memberships bought with a code that has now ended must stop renewing; Stripe is told here.
              return (await fn("discount-sync", {})) || {};
            }, (r) =>
              "Saved " + v.code.trim().toUpperCase() + "." + (r.ended
                ? " " + plural(r.ended, "membership") +
                  " bought with it will end at the end of the paid period; the members are emailed 14 days before."
                : "") +
              (r.resumed ? " " + plural(r.resumed, "membership") + " will renew again." : ""));
          },
        }),
      ),
    ]);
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
          "Pauses new bookings and payments without cancelling existing spots.",
          "For the switch from TeamUp, or if something goes wrong. It stops players booking, joining or claiming from a waitlist, switching role, paying, and buying a membership or pack. Payments Stripe already took are still recorded, refunds and emails still go out, cancelling and check-in still work, and coaches can still add people. Waitlists are paused, and any held spots have their timers extended when you resume.",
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
  function featuresPanel(settings) {
    return h(
      "section",
      { class: "panel", id: "features" },
      h("h2", { text: "Features" }),
      explain(
        "Turn optional parts of the app on or off for the whole club.",
        "Turning a feature off hides its screens and stops new changes to it. Everything already saved is kept and comes back when you turn it on again. Each change is listed in Reports, under Activity.",
      ),
      [...new Set(FEATURES.map((f) => f.group))].map((group) => [
        h("h3", { text: group }),
        h(
          "div",
          { class: "list" },
          FEATURES.filter((f) => f.group === group).map((f) => {
            const on = featureOn(f.key, settings);
            return h(
              "div",
              { class: "li fixed" },
              h(
                "div",
                {},
                h(
                  "div",
                  { class: "row" },
                  h("b", { text: f.name }),
                  h("span", { class: "chip" + (on ? " good" : ""), text: on ? "On" : "Off" }),
                ),
                h("small", { text: on ? f.on : f.off }),
              ),
              h("button", {
                class: "btn sm",
                text: on ? "Turn off" : "Turn on",
                "aria-label": (on ? "Turn off " : "Turn on ") + f.name.toLowerCase(),
                onclick: () =>
                  act(
                    () => rpc("coach_set_features", { p_features: { [f.key]: !on } }),
                    f.name + (on ? " turned off." : " turned on."),
                  ),
              }),
            );
          }),
        ),
      ]),
    );
  }
  // The report form, the financial aid address and the drop-in limit: what the Safety and money switches use.
  function safetyPanel(settings) {
    const v = {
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
          "Players open it from the Safety and conduct page. The app doesn't store reports: they go wherever the form sends them. For anonymous reports, use a form that doesn't collect email addresses.",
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
      inp("A first practice from this day on makes someone a new player", "from", "s_new_from", { type: "date" }),
      explain(
        "Applies while the new-player drop-in limit is on, under Features.",
        "Upcoming bookings and waitlists count; cancelled ones don't. Olympic Club, bootcamps and events aren't limited. A new player has no TeamUp account, or came to their first practice on or after the day above. An admin can change that for one player on the Members page. Anyone who has had a membership, and staff, have no limit. An invite gets a new player into one practice past the limit, and coaches can still add walk-ins.",
      ),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Save safety settings",
          onclick: () =>
            act(() => {
              const url = v.url.trim(), email = v.email.trim(), limit = Math.round(+v.limit);
              if (url && !/^https:\/\/\S+$/i.test(url)) {
                throw fieldError("Use a link that starts with https://.", "s_incident_url");
              }
              if (email && !/^[^@\s?&]+@[^@\s?&]+\.[^@\s?&]+$/.test(email)) {
                throw fieldError("Enter an email address.", "s_aid_email");
              }
              if (!(limit >= 1 && limit <= 50)) throw fieldError("Enter a limit from 1 to 50.", "s_dropins");
              if (!v.from) throw fieldError("Choose a day.", "s_new_from");
              return q(
                sb.from("settings").update({
                  incident_report_url: url || null,
                  financial_aid_email: email || null,
                  new_player_dropins: limit,
                  new_player_from: v.from,
                }).eq("id", 1),
              );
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
        fld("Book a session after it started, for up to (hours; 0 = until it ends)", "late_booking_hours", "number", {
          min: 0,
          max: 336,
        }),
        h("p", { class: "muted", text: "For someone who came without booking. TeamUp allowed 3 days (72 hours)." }),
      ),
      fld("Tournament cap numbers: players who say In within this many days tie for first", "cap_tie_days", "number", {
        min: 0,
        max: 60,
      }),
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
        " On sale (players buy it on their Account page; the sessions never expire)",
      ),
      h("p", {
        class: "muted",
        id: "pack-schedule-note",
        text: pack?.bootcamp_scheduled === false
          ? "No bootcamp is on the schedule, so players don't see the pack. It appears once you add a bootcamp."
          : "Players only see the pack while a bootcamp is on the schedule.",
      }),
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
      h("h3", { text: "Waitlist" }),
      h(
        "div",
        { class: "grid2" },
        fld("Time to claim an open spot (minutes)", "promo_hold_minutes", "number", { min: 10 }),
        fld(
          "Sign up covered members automatically when a spot opens more than (hours before)",
          "auto_promote_hours",
          "number",
          { min: 0 },
        ),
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
          "During quiet hours, claim windows and cancel cutoffs stop counting, so nobody loses a spot overnight. Leave both blank for none.",
      }),
      h("div", { class: "grid2" }, fld("Default title", "default_title"), fld("Default address", "default_address")),
      h("p", { class: "muted", text: "Members get the practice back when they cancel before the no-refund cutoff." }),
      h(
        "div",
        { class: "row between" },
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
                  "Full refunds must end before (or when) refunds end.",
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
              if (draft === d) clearDraft();
            }, "Saved."),
        }),
      ),
    );
  }
  function tierSummary(t) {
    if (!t.can_sign_up) return "Cannot sign up";
    return [
      t.practice_open_hours != null ? "practices open " + t.practice_open_hours + " h before" : "",
      t.event_open_hours != null ? "events open " + t.event_open_hours + " h before" : "",
      t.auto === "drop_in"
        ? "automatic without a membership"
        : t.auto === "member"
        ? "automatic with a membership"
        : "",
    ].filter(Boolean).join(" · ") || "Set by a coach";
  }
  function tiersPanel(tiers) {
    const edit = (t) => {
      const blank = (x) => (x == null ? "" : String(x));
      const v = t
        ? {
          name: t.name,
          note: t.note,
          can: t.can_sign_up,
          po: blank(t.practice_open_hours),
          eo: blank(t.event_open_hours),
          sort: String(t.sort),
        }
        : { name: "", note: "", can: true, po: "", eo: "", sort: String(tiers.length + 1) };
      const inp = (lab, key, type, attrs) =>
        h(
          "label",
          { class: "f" },
          lab,
          h("input", {
            type: type || "text",
            value: v[key],
            id: "tier_" + key,
            oninput: (e) => {
              v[key] = e.target.value;
            },
            ...(attrs || {}),
          }),
        );
      const num = (x) => (String(x).trim() === "" ? null : Math.max(0, Math.round(+x)));
      const close = modal([
        h("h3", { text: t ? "Edit tier" : "Add tier" }),
        inp("Name", "name"),
        inp("What it is for (coaches see this)", "note"),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: v.can,
            onchange: (e) => {
              v.can = e.target.checked;
            },
          }),
          h("span", { text: "Can sign up" }),
        ),
        h(
          "div",
          { class: "grid2" },
          inp("Practices open (hours before; blank = usual)", "po", "number", { min: 0 }),
          inp("Events open (hours before; blank = the event's time)", "eo", "number", { min: 0 }),
        ),
        t && t.auto
          ? h("p", {
            class: "muted",
            text: t.auto === "member"
              ? "Everyone with a paid membership is on this tier unless a coach sets another. Their included practices come from their membership."
              : "Everyone without a membership is on this tier unless a coach sets another.",
          })
          : null,
        h(
          "div",
          { class: "row end" },
          t && !t.auto
            ? h("button", {
              class: "btn ghost",
              text: "Delete",
              onclick: async () => {
                if (
                  !(await ask(
                    "Delete the " + t.name + " tier?",
                    "Anyone on it goes back to automatic (Member or Drop In).",
                    "Delete",
                    true,
                  ))
                ) return;
                close();
                act(() => q(sb.from("tiers").delete().eq("id", t.id)), "Tier deleted.");
              },
            })
            : null,
          h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
          h("button", {
            class: "btn primary",
            text: "Save",
            onclick: () => {
              const row = {
                name: v.name.trim(),
                note: v.note.trim(),
                can_sign_up: v.can,
                practice_open_hours: num(v.po),
                event_open_hours: num(v.eo),
                sort: +v.sort || 0,
              };
              if (!row.name) {
                showProblem("Give the tier a name.", "Name");
                return;
              }
              close();
              act(
                () => q(t ? sb.from("tiers").update(row).eq("id", t.id) : sb.from("tiers").insert(row)),
                "Tier saved.",
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Tiers" }),
      explain(
        "Set a player's tier on the Members page.",
        "Tiers control who can sign up and who gets early access. They don't change prices.",
      ),
      h(
        "div",
        { class: "list" },
        tiers.map((t) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: t.name }),
              h("small", { text: tierSummary(t) }),
              t.note ? h("small", { text: t.note }) : null,
            ),
            h("button", { class: "btn sm", text: "Edit", "aria-label": "Edit tier " + t.name, onclick: () => edit(t) }),
          )
        ),
      ),
      h("div", { class: "row" }, h("button", { class: "btn", text: "Add tier", onclick: () => edit(null) })),
    );
  }
  function agreementsAdminPanel(agreements) {
    const form = (kind, a, fix) => {
      const usaw = kind === "usa_water_polo";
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
              text:
                "With statements for players on a trial, players first say whether they have a membership or a trial.",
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
            ? "For typos and small fixes. Nobody is asked to agree again."
            : !requiredAgreement({ kind })
            ? "Optional: players see it on their Account page and can sign up without agreeing."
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
        h(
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
            onclick: () => {
              close();
              act(
                () => (fix
                  ? rpc("coach_edit_agreement", { p_agreement: a.id, p_title: v.title, p_body: v.body, p_url: v.url })
                  : rpc("coach_publish_agreement", {
                    p_kind: kind,
                    p_title: v.title,
                    p_body: v.body,
                    p_url: v.url,
                    p_statements: lines(v.statements),
                    p_trial_statements: usaw ? lines(v.trial) : [],
                    p_ask_again: v.askAgain,
                  })),
                fix
                  ? "Saved."
                  : !requiredAgreement({ kind })
                  ? "Published. Players see it on their Account page."
                  : v.askAgain
                  ? "Published. Players are asked to agree next time."
                  : "Published. Earlier agreements still count; new players agree to this version.",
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
              a
                ? h("button", {
                  class: "btn sm",
                  text: "Fix text",
                  "aria-label": "Fix text: " + a.title,
                  onclick: () => form(kind, a, true),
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
    );
  }
  function coachesPanel(profiles, waiting) {
    const staff = Object.values(profiles).filter((p) => p.role === "admin" || p.role === "coach")
      .sort((a, b) => (a.role === b.role ? pname(a.id).localeCompare(pname(b.id)) : a.role === "admin" ? -1 : 1));
    const level = (r) => (r === "admin" ? "Admin" : "Coach");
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
            h("option", { value: "coach", text: "Coach: rosters, check-in and attendance", selected: true }),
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
              close();
              act(
                () => rpc("coach_invite_staff", { p_email: email, p_role: v.role }),
                (r) =>
                  r === "applied"
                    ? "Done. They see their tools after a refresh and two-step sign-in."
                    : "Added. " + email + " becomes " + (v.role === "admin" ? "an admin" : "a coach") +
                      " after signing up and confirming that email.",
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Coaches" }),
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
                onclick: () => act(() => rpc("coach_cancel_staff_invite", { p_email: w.email }), "Cancelled."),
              }),
            )
          ),
        )
        : null,
      explain(
        "Admins have full access; coaches manage rosters and check-in.",
        "Coaches see rosters (with phone, emergency contact and medical notes), mark no-shows and see attendance; they can't see payments or change practices. To change someone's access, open them on the Members page. To add someone before they have an account, add them by email.",
      ),
      h("div", { class: "row" }, h("button", { class: "btn", text: "Add staff by email", onclick: addStaff })),
    );
  }
  function plansPanel(allPlans) {
    const edit = (pl) => {
      const v = pl
        ? {
          name: pl.name,
          price: String(pl.amount_cents / 100),
          every: String(pl.interval_count),
          unit: pl.interval,
          per: String(pl.practices_per_month),
          sort: String(pl.sort),
          active: pl.active,
        }
        : { name: "", price: "", every: "1", unit: "month", per: "8", sort: String(allPlans.length), active: true };
      const inp = (label, key, type, attrs) =>
        h(
          "label",
          { class: "f" },
          label,
          h("input", {
            type: type || "text",
            value: v[key],
            oninput: (e) => {
              v[key] = e.target.value;
            },
            ...(attrs || {}),
          }),
        );
      const close = modal([
        h("h3", { text: pl ? "Edit membership" : "Add membership" }),
        inp("Name (e.g. Monthly)", "name"),
        h(
          "div",
          { class: "grid2" },
          inp("Price ($)", "price", "number", { min: 1, step: "1" }),
          inp("Practices per month", "per", "number", { min: 1 }),
        ),
        h(
          "div",
          { class: "grid2" },
          inp("Billed every", "every", "number", { min: 1 }),
          h(
            "label",
            { class: "f" },
            "Unit",
            h("select", {
              onchange: (e) => {
                v.unit = e.target.value;
              },
            }, ["month", "year"].map((u) => h("option", { value: u, text: u, selected: v.unit === u }))),
          ),
        ),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: v.active,
            onchange: (e) => {
              v.active = e.target.checked;
            },
          }),
          h("span", { text: "On sale" }),
        ),
        h("p", {
          class: "muted",
          text:
            "A price change applies to new members. Existing members keep the price they signed up at until they change plans.",
        }),
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
          h("button", {
            class: "btn primary",
            text: "Save",
            onclick: () => {
              const row = {
                name: v.name.trim(),
                amount_cents: Math.round(+v.price * 100),
                interval: v.unit,
                interval_count: Math.max(1, +v.every || 1),
                practices_per_month: Math.max(1, +v.per || 1),
                sort: +v.sort || 0,
                active: v.active,
              };
              if (!row.name || !(row.amount_cents > 0)) {
                showProblem("Add a name and a price.", row.name ? "Price ($)" : "Name (e.g. Monthly)");
                return;
              }
              close();
              act(
                () => q(pl ? sb.from("plans").update(row).eq("id", pl.id) : sb.from("plans").insert(row)),
                "Membership saved.",
              );
            },
          }),
        ),
      ]);
    };
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Memberships" }),
      allPlans.length
        ? h(
          "div",
          { class: "list" },
          allPlans.map((pl) =>
            pl.billing === "coach"
              ? h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", { text: pl.name + " · free" }),
                  h("small", {
                    text: "Given by a coach on the Members page · " + planCovers(pl) +
                      ", Olympic Club and bootcamps · never for sale",
                  }),
                ),
              )
              : h(
                "div",
                { class: "li" },
                h(
                  "div",
                  {},
                  h("b", { text: pl.name + " · " + money(pl.amount_cents) }),
                  h("small", { text: planEvery(pl) + " · " + planCovers(pl) + (pl.active ? "" : " · not on sale") }),
                ),
                h("button", {
                  class: "btn sm",
                  text: "Edit",
                  "aria-label": "Edit membership " + pl.name,
                  onclick: () => edit(pl),
                }),
              )
          ),
        )
        : h("div", { class: "empty", text: "No memberships yet." }),
      h("div", { class: "row" }, h("button", { class: "btn", text: "Add membership", onclick: () => edit(null) })),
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
              close();
              act(
                () => q(ve ? sb.from("venues").update(v).eq("id", ve.id) : sb.from("venues").insert(v)),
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

  return { view, clearDraft };
}
