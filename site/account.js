// @ts-check
// Player Account screen and its actions. Membership, credit, and close-account decisions come from the server.
import { creditEntries, payRow, sessionsBlock, teamupMemberships } from "./history-view.js?v=__BUILD__";
import { fieldError } from "./problems.js?v=__BUILD__";
import { client as sb, fn, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  add,
  countWord,
  explain,
  F,
  fill,
  h,
  isoDay,
  money,
  ms,
  pacificDate,
  plural,
  requiredAgreement,
  shortDate,
  upcomingTime,
  usawPrompting,
  usawStatusText,
} from "./view-helpers.js?v=__BUILD__";

// The USA Water Polo agreement's choice (James's wording, Dec 22 2026): true means a trial.
const TRIAL_CHOICES = [[false, "I have a USA Water Polo membership"], [true, "I'm using a USA Water Polo trial"]];
export const agreementName = (a) =>
  a.title ||
  (a.kind === "privacy"
    ? "Privacy policy"
    : a.kind === "team_culture_pledge"
    ? "Team culture pledge"
    : a.kind === "usa_water_polo"
    ? "USA Water Polo membership"
    : "Team code of conduct");
export const planEvery = (pl) =>
  pl.billing === "once"
    ? "one payment · " + pl.duration_days + " days"
    : "every " + (pl.interval_count > 1 ? pl.interval_count + " " : "") + pl.interval +
      (pl.interval_count > 1 ? "s" : "");
export const planCovers = (pl) =>
  pl.practices_per_month == null ? "unlimited practices" : pl.practices_per_month + " practices a month";

export async function readAccount(uid, current, {
  readSettings,
  readPlans,
  readTiers,
  readAgreements,
  readAccepted,
  readTeamupLink,
  readPayments,
}) {
  const [plans, tiers, agreements, accepted, terms, myCode, hist, credit, pack, teamupLinked, season, settings] =
    await Promise
      .all([
        readPlans(),
        readTiers(),
        readAgreements(),
        readAccepted(uid),
        rpc("my_membership_terms").catch(() => ({})),
        rpc("my_discount_code").catch(() => null),
        rpc("my_history").catch(() => null),
        rpc("my_account_credit").catch(() => null),
        rpc("my_pack").catch(() => null),
        readTeamupLink(),
        rpc("my_season").catch(() => null),
        readSettings(),
      ]);
  if (!current()) return {};
  // The history RPC normally provides receipts for both apps. Keep the local payments fallback.
  const payments = hist ? [] : await q(readPayments(uid).order("created_at", { ascending: false }));
  return {
    settings,
    tiers,
    agreements,
    accepted,
    teamupLinked,
    myCode,
    season,
    accountData: { plans: plans.filter((p) => p.active), terms: terms || {}, hist, credit, pack, payments },
  };
}

// Puts the keyboard, and a screen reader, on a section or button that a tap led to.
function focusOn(id) {
  const el = document.getElementById(id);
  if (!el) return;
  if (!el.matches("button")) el.tabIndex = -1;
  el.focus({ preventScroll: true });
}
function field(label, d, key, type, extra) {
  return h(
    "label",
    { class: "f" },
    label,
    h("input", {
      type: type || "text",
      value: d[key] == null ? "" : d[key],
      id: "a_" + key,
      oninput: (e) => {
        d[key] = e.target.value;
      },
      ...(extra || {}),
    }),
  );
}
// The club's caps: field players wear 2 to 15, goalies 1, 1A or 13. The database checks the same list.
const CAPS = ["1", "1A", ...Array.from({ length: 14 }, (_, i) => String(i + 2))];
// Gender and pronouns: any number of choices, the player's own words, or "Prefer not to answer". No binary field.
const GENDERS = [
  "Woman",
  "Man",
  "Non-binary",
  "Genderqueer",
  "Genderfluid",
  "Agender",
  "Two-Spirit",
  "Trans",
  "Questioning",
];
// Mixed sets are listed both ways round: the first is the one used most. Neopronouns go in "own words".
const PRONOUNS = [
  "she/her",
  "he/him",
  "they/them",
  "she/they",
  "they/she",
  "he/they",
  "they/he",
  "Any pronouns",
  "Use my name",
];
const PNTA = "Prefer not to answer";
function parseMulti(v, known) {
  const parts = (v || "").split(/\s*,\s*/).filter(Boolean);
  return {
    set: new Set(parts.filter((x) => known.includes(x) || x === PNTA)),
    own: parts.filter((x) => !known.includes(x) && x !== PNTA).join(", "),
  };
}
const joinMulti = (m) => (m.set.has(PNTA) ? PNTA : [...m.set, ...(m.own.trim() ? [m.own.trim()] : [])].join(", "));
function multiField(title, hint, m, known, id) {
  const box = h("fieldset", { class: "f multi", id });
  const sync = () =>
    box.querySelectorAll("input[type=checkbox]").forEach((c) => {
      c.checked = m.set.has(c.value);
      c.closest("label").classList.toggle("on", c.checked);
    });
  add(
    box,
    h("legend", { text: title }),
    h("small", { class: "muted", text: hint }),
    h(
      "div",
      { class: "choices" },
      [...known, PNTA].map((o) =>
        h(
          "label",
          { class: "choice" + (m.set.has(o) ? " on" : "") },
          h("input", {
            type: "checkbox",
            value: o,
            checked: m.set.has(o),
            onchange: (e) => {
              if (e.target.checked) {
                if (o === PNTA) {
                  m.set.clear();
                  m.own = "";
                  const t = box.querySelector("input[type=text]");
                  if (t) t.value = "";
                } else m.set.delete(PNTA);
                m.set.add(o);
              } else m.set.delete(o);
              sync();
            },
          }),
          h("span", { text: o }),
        )
      ),
    ),
    h(
      "label",
      { class: "f" },
      "Or in your own words",
      h("input", {
        type: "text",
        value: m.own,
        maxLength: 80,
        oninput: (e) => {
          m.own = e.target.value;
          if (m.own.trim()) {
            m.set.delete(PNTA);
            sync();
          }
        },
      }),
    ),
  );
  return box;
}
const PROFILE_KEYS = [
  "first_name",
  "last_name",
  "legal_name",
  "phone",
  "birthday",
  "address_line1",
  "address_line2",
  "city",
  "region",
  "postcode",
  "country",
  "emergency_name",
  "emergency_relationship",
  "emergency_phone",
  "usaw_number",
  "usaw_expires",
  "medical_notes",
  "allergies",
];
const dayText = (d) => (d ? F(Date.parse(d + "T12:00:00Z"), { month: "short", day: "numeric", year: "numeric" }) : "");

export function createAccount({
  act,
  modal,
  render,
  refresh,
  toast,
  isBusy,
  setBusy,
  signOutHere,
  leaveFor,
  onClosed,
  isIOS,
  isStandalone,
  installButton,
  openSeason,
  vapidPublicKey,
  minimumPassword,
  passwordProblem,
  reportProblemButton,
}) {
  const initialView = () => ({
    draft: null,
    capDraft: null,
    editDetails: false,
    ticks: {},
    trialChoice: {},
    codeOpen: false,
    histView: { filter: "all", shown: 25 },
    payFilter: "all",
    payShown: 25,
    pushOn: undefined,
  });
  let ui = initialView();

  function clearDraft(leaving = false) {
    ui.draft = null;
    if (leaving) {
      ui.editDetails = false;
      ui.capDraft = null;
    }
  }

  function startEditing() {
    clearDraft();
    ui.editDetails = true;
  }

  // The status from the monthly USA Water Polo export, when it needs action. Only a notice: it never blocks booking.
  function usawStatusNotice(me) {
    if (!me || !usawPrompting(me.usaw_status)) return null;
    return h(
      "div",
      { class: "msg warn", id: "usaw-status" },
      h("b", { text: "USA Water Polo" }),
      "USA Water Polo shows your membership as " + usawStatusText(me.usaw_status, me.usaw_status_as_of) +
        ". Sign in at USA Water Polo to finish it so you're covered at practice.",
    );
  }
  // Two (or more) USA Water Polo memberships for one person: the player says which is theirs. The database sets the
  // number, expiry, status and birthday from the pick and clears the question.
  function usawChoiceCard(me) {
    const mems = Array.isArray(me?.usaw_choice) ? me.usaw_choice : [];
    if (!mems.length) return null;
    const pick = (m) =>
      act(async () => {
        await rpc("choose_usawp_membership", { p_number: m.number });
      }, "Thanks. Your USA Water Polo membership is saved.");
    return h(
      "section",
      { class: "panel", id: "usaw-choice" },
      h("h2", { text: "USA Water Polo" }),
      h("p", {
        class: "ask",
        text: "USA Water Polo has " + countWord(mems.length) + " memberships for you. Which one is yours?",
      }),
      h(
        "div",
        { class: "list" },
        mems.map((m) =>
          h(
            "div",
            { class: "li" },
            h(
              "div",
              {},
              h("b", { text: m.number }),
              h("small", {
                text: [
                  m.birthday ? "Birthday " + dayText(m.birthday) : "",
                  m.expires ? "Expires " + dayText(m.expires) : "",
                ].filter(Boolean).join(" · "),
              }),
            ),
            h("button", {
              class: "btn sm",
              text: "This one is mine",
              "aria-label": "This one is mine, membership " + m.number,
              onclick: () => pick(m),
            }),
          )
        ),
      ),
      h("p", {
        class: "sub",
        text: (mems.length > 2 ? "If they're all yours" : "If both are yours") +
          ", you can ask USA Water Polo to combine them.",
      }),
    );
  }
  function playingStatus(p) {
    return h(
      "label",
      { class: "f" },
      "Playing status",
      h(
        "select",
        {
          "aria-describedby": "playing-status-help",
          onchange: (e) => {
            const status = e.target.value;
            act(() => rpc("set_my_member_status", { p_status: status }), "Playing status saved.");
          },
        },
        [
          ["active", "Active"],
          ["break", "Taking a break (injured / away)"],
          ["social_only", "Social-only / Alumni"],
        ].map(([value, text]) => h("option", { value, text, selected: value === (p.member_status || "active") })),
      ),
      h("small", {
        id: "playing-status-help",
        class: "muted",
        text: "Pauses USA Water Polo and booking reminders while keeping team news, socials, and tournaments visible.",
      }),
    );
  }

  function detailsPanel(me, now, teamupLinked) {
    const state = ui;
    const p = me || {};
    if (p.profile_confirmed_at && !state.editDetails) return detailsSummary(p, now);
    const d = state.draft ||= {
      ...Object.fromEntries(PROFILE_KEYS.map((k) => [k, p[k] == null ? "" : String(p[k])])),
      gender: parseMulti(p.gender, GENDERS),
      pronouns: parseMulti(p.pronouns, PRONOUNS),
    };
    if (!d.country) d.country = "United States";
    const save = () =>
      act(async () => {
        const body = Object.fromEntries(PROFILE_KEYS.map((k) => [k, (d[k] || "").trim()]));
        body.gender = joinMulti(d.gender);
        body.pronouns = joinMulti(d.pronouns);
        await rpc("confirm_my_profile", { p: body });
        state.draft = null;
        state.editDetails = false;
      }, "Thanks, you're all set. Go pick a practice.");
    const sel = (title, key, opts) => {
      const list = d[key] && !opts.some(([v]) => v === d[key]) ? [[d[key], d[key]], ...opts] : opts;
      return h(
        "label",
        { class: "f" },
        title,
        h(
          "select",
          {
            id: "a_" + key,
            onchange: (e) => {
              d[key] = e.target.value;
            },
          },
          [["", "Select…"], ...list].map(([v, t]) =>
            h("option", { value: v, selected: v === (d[key] || ""), text: t })
          ),
        ),
      );
    };
    const confirmed = p.profile_confirmed_at;
    return h(
      "section",
      { class: "panel", id: "details" },
      h(
        "div",
        { class: "row between" },
        h("h2", { text: "Your details" }),
        confirmed
          ? h("span", { class: "chip good", text: "Confirmed " + F(ms(confirmed), { month: "short", day: "numeric" }) })
          : h("span", { class: "chip warn", text: "Please confirm" }),
      ),
      playingStatus(p),
      !confirmed
        ? h(
          "div",
          { class: "banner" },
          teamupLinked
            ? "We brought these over from TeamUp. Check them, fill in anything missing, and confirm before signing up."
            : "Fill these in and confirm before signing up.",
        )
        : null,
      explain("Teammates see only your first name and last initial.", "Only you and the coaches see the rest."),
      h(
        "div",
        { class: "grid2" },
        field("First name (the name you go by)", d, "first_name", "text", { autocomplete: "given-name" }),
        field("Last name", d, "last_name", "text", { autocomplete: "family-name" }),
      ),
      h(
        "div",
        { class: "grid2" },
        field("Phone", d, "phone", "tel", { autocomplete: "tel" }),
        field("Birthday", d, "birthday", "date", { autocomplete: "bday" }),
      ),
      field("Legal / USA Water Polo name (optional)", d, "legal_name", "text", {
        maxLength: 120,
        "aria-describedby": "legal-name-help",
      }),
      h("p", {
        id: "legal-name-help",
        class: "muted",
        text:
          "Only used to match your USA Water Polo membership and receipts. Your chosen name above is what appears on rosters and check-in.",
      }),
      multiField("Gender", "Choose any that fit.", d.gender, GENDERS, "a_gender"),
      multiField("Pronouns", "Choose any that fit.", d.pronouns, PRONOUNS, "a_pronouns"),
      field("Street address", d, "address_line1", "text", { autocomplete: "address-line1" }),
      field("Apartment, unit (optional)", d, "address_line2", "text", { autocomplete: "address-line2" }),
      h(
        "div",
        { class: "grid2" },
        field("City", d, "city", "text", { autocomplete: "address-level2" }),
        field("State", d, "region", "text", { autocomplete: "address-level1" }),
      ),
      h(
        "div",
        { class: "grid2" },
        field("ZIP code", d, "postcode", "text", { autocomplete: "postal-code", inputmode: "numeric" }),
        field("Country", d, "country", "text", { autocomplete: "country-name" }),
      ),
      h(
        "div",
        { class: "grid2" },
        field("Emergency contact", d, "emergency_name"),
        sel(
          "Relationship",
          "emergency_relationship",
          ["Spouse / partner", "Chosen family", "Parent", "Child", "Sibling", "Friend", "Other"].map((x) => [x, x]),
        ),
      ),
      field("Emergency contact phone", d, "emergency_phone", "tel"),
      h(
        "div",
        { class: "grid2" },
        field("USA Water Polo member number", d, "usaw_number", "text", { inputmode: "numeric" }),
        field("USA Water Polo membership expires", d, "usaw_expires", "date"),
      ),
      h(
        "label",
        { class: "f" },
        "Medical notes for coaches (optional)",
        h("textarea", {
          rows: 2,
          id: "a_medical_notes",
          maxLength: 1000,
          oninput: (e) => {
            d.medical_notes = e.target.value;
          },
        }, d.medical_notes || ""),
      ),
      h(
        "label",
        { class: "f" },
        "Allergies (optional)",
        h("textarea", {
          rows: 2,
          id: "a_allergies",
          maxLength: 1000,
          oninput: (e) => {
            d.allergies = e.target.value;
          },
        }, d.allergies || ""),
      ),
      h(
        "div",
        { class: "row end" },
        confirmed
          ? h("button", {
            class: "btn ghost",
            text: "Cancel",
            onclick: () => {
              state.editDetails = false;
              state.draft = null;
              render();
              focusOn("edit-details");
            },
          })
          : null,
        h("button", {
          class: "btn primary",
          text: confirmed ? "Save and confirm" : "Confirm my details",
          onclick: save,
        }),
      ),
    );
  }
  // Once confirmed, the Account page shows what matters at a glance; the whole form is one tap away.
  function detailsSummary(p, now) {
    const today = pacificDate(now), expired = p.usaw_expires && p.usaw_expires < today;
    const line = (k, v) => h("div", { class: "kv" }, h("span", { text: k }), h("b", { text: v || "—" }));
    const usaw = p.usaw_number
      ? p.usaw_number + (p.usaw_expires ? (expired ? " · expired " : " · until ") + dayText(p.usaw_expires) : "")
      : "";
    return h(
      "section",
      { class: "panel", id: "details" },
      h(
        "div",
        { class: "row between" },
        h("h2", { text: "Your details" }),
        h("span", {
          class: "chip good",
          text: "Confirmed " + F(ms(p.profile_confirmed_at), { month: "short", day: "numeric" }),
        }),
      ),
      h(
        "div",
        { class: "kvs" },
        p.legal_name ? line("Legal name", p.legal_name) : null,
        line("Name", ((p.first_name || "") + " " + (p.last_name || "")).trim()),
        line("Phone", p.phone),
        line("Pronouns", p.pronouns),
        line(
          "Emergency contact",
          [p.emergency_name, p.emergency_relationship ? "(" + p.emergency_relationship + ")" : "", p.emergency_phone]
            .filter(Boolean).join(" "),
        ),
        line("USA Water Polo", usaw),
      ),
      playingStatus(p),
      expired && !["break", "social_only"].includes(p.member_status)
        ? h(
          "div",
          { class: "msg warn" },
          h("b", { text: "Your USA Water Polo membership has expired" }),
          "Renew it with USA Water Polo, then update the date here.",
        )
        : null,
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          id: "edit-details",
          text: expired ? "Update my details" : "Edit my details",
          onclick: () => {
            startEditing();
            render();
            focusOn("details");
          },
        }),
      ),
    );
  }
  // One main button to a screen: confirming their details comes first, then the first agreement still to agree to.
  function agreementsPanel(agreements, accepted, detailsDone) {
    if (!agreements.length) return null;
    const next = detailsDone &&
      agreements.find((a) => !accepted[a.id] || accepted[a.id].accepted_version < a.version);
    const { ticks } = ui;
    return h(
      "section",
      { class: "panel", id: "agreements" },
      h("h2", { text: "Agreements" }),
      explain(
        "Needed before you sign up, except the ones marked optional.",
        "When a coach publishes a new version, you are asked to agree again.",
      ),
      h(
        "div",
        { class: "list" },
        agreements.map((a) => {
          const done = accepted[a.id], earlier = done && done.accepted_version < a.version;
          // The USA Water Polo agreement can ask whether the player has a membership or a trial; each has its own
          // statements.
          const choosing = !!(a.trial_statements || []).length;
          let onTrial = done ? done.on_trial : ui.trialChoice[a.id];
          const listFor = () => (choosing
            ? (onTrial == null ? [] : onTrial ? a.trial_statements : a.statements || [])
            : a.statements || []);
          let st = listFor();
          const t = ticks[a.id] || (ticks[a.id] = new Set());
          const ready = () =>
            (!choosing || onTrial != null) && t.size >= st.length;
          const agree = h("button", {
            class: "btn sm" + (a === next ? " primary" : ""),
            disabled: !ready(),
            text: "I agree",
            "aria-label": "I agree: " + agreementName(a),
            onclick: () =>
              act(async () => {
                await rpc("accept_agreement", {
                  p_agreement: a.id,
                  p_checked: st.length ? st.map((_, i) => i + 1) : null,
                  ...(choosing ? { p_on_trial: onTrial } : {}),
                });
                // Show "Agreed" now, not after the page reloads everything (a second or two), or it looks like the tap
                // didn't take.
                accepted[a.id] = {
                  accepted_at: new Date().toISOString(),
                  accepted_version: a.version,
                  on_trial: choosing ? onTrial : null,
                };
                render();
              }, "Thanks, saved."),
          });
          // Changed in place, not by redrawing the page: the page does not redraw while a box or button has focus.
          const stBox = h("div", { class: "statements" });
          const showStatements = () => {
            fill(
              stBox,
              ...st.map((x, i) =>
                h(
                  "label",
                  { class: "check" },
                  h("input", {
                    type: "checkbox",
                    checked: !!done || t.has(i),
                    disabled: !!done,
                    onchange: (e) => {
                      if (e.target.checked) t.add(i);
                      else t.delete(i);
                      agree.disabled = !ready();
                    },
                  }),
                  h("span", { text: x }),
                )
              ),
            );
            stBox.hidden = !st.length || !!earlier;
          };
          showStatements();
          const pick = (v) => {
            onTrial = ui.trialChoice[a.id] = v;
            t.clear();
            st = listFor();
            showStatements();
            agree.disabled = !ready();
          };
          const choice = !choosing || earlier
            ? null
            : done
            ? (onTrial == null
              ? null
              : h("small", { class: "muted", text: TRIAL_CHOICES.find((c) => c[0] === onTrial)[1] }))
            : h(
              "fieldset",
              { class: "multi" },
              h("legend", { text: "Which describes you?" }),
              TRIAL_CHOICES.map(([v, label]) =>
                h(
                  "label",
                  { class: "check" },
                  h("input", {
                    type: "radio",
                    name: "trial_" + a.id,
                    checked: onTrial === v,
                    onchange: () => pick(v),
                  }),
                  h("span", { text: label }),
                )
              ),
            );
          return h(
            "div",
            { class: "li agree" },
            h(
              "div",
              {},
              h("b", {
                text: agreementName(a) + (requiredAgreement(a) ? "" : " (optional)") + " · version " + a.version,
              }),
              /^https:\/\//i.test(a.url || "")
                ? h("a", {
                  href: a.url,
                  target: "_blank",
                  rel: "noopener",
                  text: "Read it",
                  "aria-label": "Read it: " + agreementName(a),
                })
                : null, // the database also allows only https links
              a.body
                ? h(
                  "details",
                  {},
                  h("summary", {}, "Read it here", h("span", { class: "sr", text: ": " + agreementName(a) })),
                  h("div", { class: "agreement-text", text: a.body }),
                )
                : null,
              choice,
              stBox,
              !a.url && !a.body && !st.length && !choosing ? h("small", { text: "Ask a coach for a copy." }) : null,
            ),
            done
              ? h("span", {
                class: "chip good",
                text: "Agreed " + F(ms(done.accepted_at), { month: "short", day: "numeric", year: "numeric" }) +
                  (earlier ? " · version " + done.accepted_version : ""),
              })
              : agree,
          );
        }),
      ),
    );
  }
  const openBilling = () =>
    act(
      async () => {
        const { url } = await fn("billing-portal", {});
        return leaveFor(url);
      },
      null,
      { doing: "Opening billing…" },
    );
  /* ----- Discount codes (players) ----- */
  function codeWhat(c) {
    const what = [
      c.for_practices ? "drop-in practices" : null,
      (c.plans || []).length
        ? (c.plans || []).join(", ") + " membership" + ((c.plans || []).length > 1 ? "s" : "")
        : null,
    ].filter(Boolean).join(" and ");
    return c.percent_off + "% off " + what;
  }
  function codeState(c) {
    if (c.ended) return "This code has ended.";
    if (c.used_up) return "This code has been used up.";
    if (!c.live) return "Starts " + shortDate(Date.parse(c.starts_on + "T12:00:00")) + ".";
    return c.ends_on ? "Until " + shortDate(Date.parse(c.ends_on + "T12:00:00")) + "." : "No end date.";
  }
  async function addCode(text) {
    const r = await rpc("set_my_discount_code", { p_code: text });
    if (!r || !r.ok) {
      throw fieldError((r && r.message) || "That code didn't work. Check the spelling, or ask a coach.", "code_input");
    }
    ui.codeText = "";
    return "Code " + r.code.code + " added: " + codeWhat(r.code) + ".";
  }
  function codePanel(c) {
    if (c) {
      return h(
        "div",
        { class: "codebox", id: "my-code" },
        h(
          "div",
          {},
          h("b", { text: "Discount code " + c.code }),
          h("small", { text: codeWhat(c) + ". " + codeState(c) }),
        ),
        h("button", {
          class: "btn sm ghost",
          text: "Remove",
          "aria-label": "Remove discount code " + c.code,
          onclick: () => act(() => rpc("clear_my_discount_code"), "Code removed. You can add another any time."),
        }),
      );
    }
    const v = { code: ui.codeText || "" }; // kept, so a code that was refused can be corrected
    return h(
      "details",
      {
        class: "codebox",
        id: "my-code",
        open: !!ui.codeOpen,
        ontoggle: (e) => {
          ui.codeOpen = e.target.open;
        },
      },
      h("summary", { text: "Have a discount code?" }),
      h(
        "div",
        { class: "row" },
        h("input", {
          id: "code_input",
          "aria-label": "Discount code",
          autocomplete: "off",
          autocapitalize: "characters",
          value: v.code,
          oninput: (e) => {
            v.code = ui.codeText = e.target.value;
          },
        }),
        h("button", {
          class: "btn sm",
          text: "Add",
          "aria-label": "Add discount code",
          onclick: () => act(() => addCode(v.code), (x) => x),
        }),
      ),
    );
  }
  // Where to ask for a scholarship or a reduced membership, beside the discount code (aidEmail is null when off).
  function aidNote(email) {
    if (!email) return null;
    return h(
      "p",
      { class: "muted", id: "financial-aid" },
      "The club has scholarships and reduced memberships for players who are in school or have financial hardship. To ask, email ",
      h("a", { href: "mailto:" + email + "?subject=" + encodeURIComponent("Financial aid"), text: email }),
      ".",
    );
  }
  // Memberships a player can buy: Complimentary is only given by coaches.
  function planCards(plans, terms, now) {
    return h(
      "div",
      { class: "plans" },
      plans.map((pl) => {
        const t = terms[pl.id] || {}, later = t.starts_at && ms(t.starts_at) > now;
        return h(
          "div",
          { class: "plan" },
          h("span", { class: "eyebrow", text: pl.name }),
          h("b", { text: money(t.code ? t.amount_cents : pl.amount_cents) }),
          t.code
            ? h("small", {
              class: "code-on",
              text: "With your code " + t.code + " (" + t.percent_off + "% off " + money(pl.amount_cents) + ")" +
                (pl.billing === "once" ? "" : ", on every renewal while the code lasts"),
            })
            : null,
          h("small", { text: planEvery(pl) + " · " + planCovers(pl) }),
          t.code_note ? h("small", { class: "muted", text: t.code_note }) : null,
          later
            ? h("small", {
              text: "Starts " + shortDate(ms(t.starts_at)) + ", when your current membership ends" +
                (pl.billing === "once" ? "" : "; first charged then"),
            })
            : null,
          t.problem ? h("small", { class: "muted", text: t.problem }) : null,
          h("button", {
            class: "btn sm",
            disabled: !!t.problem,
            text: later ? "Renew" : "Join",
            "aria-label": (later ? "Renew " : "Join ") + pl.name,
            onclick: () =>
              act(
                async () => {
                  const { url } = await fn("create-checkout", { plan_id: pl.id });
                  return leaveFor(url);
                },
                null,
                { doing: "Opening secure checkout…" },
              ),
          }),
        );
      }),
    );
  }
  function membershipPanel({ me, membership, tiers, myCode, aidEmail, now }, { plans, terms }) {
    const m = membership || {};
    const forSale = plans.filter((pl) => pl.billing !== "coach");
    const kids = [h("h2", { text: "Membership" })];
    const tier = tiers.find((t) => t.name === m.tier);
    if (tier && !tier.can_sign_up) {
      kids.push(
        h("div", {
          class: "banner bad",
          text: "You can't sign up right now. Talk to a coach for help.",
        }),
      );
    }
    const comp = m.billing === "coach";
    if (m.bank_failed) {
      kids.push(
        h("div", {
          class: "banner bad",
          text: "The bank payment for your " + (m.bank_failed.plan || "") +
            " membership didn't go through, so it hasn't started. Buy it again below with a card or another bank account.",
        }),
      );
    }
    if (m.active) {
      const used = m.used || 0, allow = m.allowance || 0;
      const date = (x) => F(ms(x), { month: "short", day: "numeric", year: "numeric" });
      const how = comp
        ? "Complimentary: practices, Olympic Club and bootcamps are free for you."
        : m.source === "teamup"
        ? "Carried over from TeamUp" + (m.renews ? " · ends " + date(m.renews) : "")
        : m.source === "once"
        ? "Paid once" + (m.renews ? " · ends " + date(m.renews) : "")
        : (m.ends ? "Ends " : "Renews ") + (m.renews ? date(m.renews) : "");
      kids.push(h("p", { class: "sub" }, h("b", { text: m.plan || "Membership" }), " · " + how));
      if (m.pause) {
        const days = Math.round((Date.parse(m.pause.ends_on) - Date.parse(m.pause.starts_on)) / 864e5) + 1;
        kids.push(
          h("div", {
            class: "banner",
            text: (m.pause.now
              ? "Paused until " + dayText(m.pause.ends_on)
              : "Paused " + dayText(m.pause.starts_on) + " to " + dayText(m.pause.ends_on)) +
              ". Practices on those days aren't covered, and your renewal moved " + plural(days, "day") + " later.",
          }),
        );
      }
      if (m.status === "past_due") {
        kids.push(
          h("div", {
            class: "banner bad",
            text:
              "Your last payment didn't go through. Stripe will try again, but your membership only covers practices until " +
              (m.covered_until ? upcomingTime(ms(m.covered_until), now) : "tomorrow") +
              " unless a payment goes through. Open Manage billing to update your card or bank account.",
          }),
        );
      }
      if (!m.unlimited && !comp) {
        kids.push(
          h(
            "div",
            {},
            h("b", { text: used + " of " + allow + " practices used this month" }),
            h(
              "div",
              { class: "meter", "aria-hidden": "true" },
              h("i", { style: "width:" + (allow ? Math.min(100, used / allow * 100) : 0) + "%" }),
            ),
          ),
          explain(
            "Past " + allow + " in a calendar month, you pay the drop-in price.",
            "Cancel in time and the practice goes back into your allowance; a late cancel still counts. Events, Olympic Club and bootcamps are paid separately.",
          ),
        );
      }
      if (m.stripe) {
        kids.push(
          h("div", { class: "row end" }, h("button", { class: "btn", text: "Manage billing", onclick: openBilling })),
        );
      }
      // A membership that does not renew by itself (TeamUp, the annual plan): renew now, starting when it ends.
      if (!comp && !(m.stripe && !m.ends) && forSale.length) {
        kids.push(
          explain(
            "Renew any time — your new period starts when the current one ends.",
            "A new membership starts when this one ends.",
          ),
          planCards(forSale, terms, now),
        );
      }
    } else {
      if (m.status === "past_due" && m.stripe) {
        kids.push(
          h("div", {
            class: "banner bad",
            text:
              "Your membership payment didn't go through, so it isn't covering practices right now. Stripe will try again; open Manage billing to update your card or bank account, and it covers practices again as soon as a payment goes through.",
          }),
        );
      } else if (m.status && m.status !== "canceled" && m.stripe) {
        kids.push(
          h("div", {
            class: "banner",
            text: "Your membership is " + m.status.replace(/_/g, " ") + ". Open Manage billing to fix your payment.",
          }),
        );
      }
      kids.push(
        forSale.length
          ? explain(
            "Covers your practices while it is active.",
            "Bank transfer (ACH) is offered first because it costs the team far less in fees.",
          )
          : h("p", { class: "sub", text: "Memberships are not on sale yet." }),
      );
      if (forSale.length) kids.push(planCards(forSale, terms, now));
      if (me?.stripe_customer_id) {
        kids.push(
          h(
            "div",
            { class: "row end" },
            h("button", { class: "btn sm ghost", text: "Manage billing", onclick: openBilling }),
          ),
        );
      }
    }
    const credits = m.credits || [];
    if (credits.length) {
      const kindsText = (k) =>
        k.map((
          x,
        ) => ({ practice: "practices", bootcamp: "bootcamps", olympic_club: "Olympic Club", event: "events" }[x] || x))
          .join(", ");
      kids.push(
        h(
          "div",
          { class: "list" },
          credits.map((c) =>
            h(
              "div",
              { class: "li" },
              h(
                "div",
                {},
                h("b", { text: plural(c.left, "credit") + " for " + kindsText(c.kinds) }),
                h("small", { text: (c.note || "") + (c.expires_on ? " · use by " + c.expires_on : "") }),
              ),
            )
          ),
        ),
      );
    }
    if (m.billing !== "coach") kids.push(codePanel(myCode), aidNote(aidEmail));
    return h("section", { class: "panel", id: "membership" }, kids);
  }
  function creditPanel(c) {
    if (!c || (!c.balance && !c.entries.length && !c.teamup_cents)) return null;
    return h(
      "section",
      { class: "panel", id: "account-credit" },
      h("h2", { text: "Account credit" }),
      h(
        "p",
        { class: "credit-bal" },
        h("b", { text: money(c.balance) }),
        " to spend. It pays for practices before your card does.",
      ),
      c.teamup_cents ? h("p", { class: "muted", text: money(c.teamup_cents) + " carried over from TeamUp." }) : null,
      c.entries.length ? creditEntries(c) : null,
    );
  }
  // 031: the bootcamp pack, while it is on sale and they don't have this bootcamp's pack yet. Account credit pays
  // first.
  function packPanel(k, credit) {
    if (!k || !k.on_sale || k.problem) return null;
    return h(
      "section",
      { class: "panel", id: "bootcamp-pack" },
      h("h2", { text: k.bootcamp ? k.bootcamp + " bootcamp pack" : "Bootcamp pack" }),
      h("p", {
        text: k.sessions + " bootcamp sessions for " + money(k.price_cents) +
          ". They never expire.",
      }),
      h("p", { class: "muted", text: "One pack per person per bootcamp." }),
      credit && credit.balance > 0 ? h("p", { class: "muted", text: "Your account credit pays first." }) : null,
      h("button", {
        class: "btn",
        disabled: isBusy(),
        text: "Buy the pack",
        onclick: () =>
          act(async () => {
            const r = await fn("create-checkout", { pack: true });
            if (r.paid) {
              return "Paid from your account credit. Your " + k.sessions + " bootcamp sessions are on your account.";
            }
            return leaveFor(r.url);
          }, (x) =>
            x, {
            doing: credit?.balance >= k.price_cents ? "Paying with your credit…" : "Opening secure checkout…",
          }),
      }),
    );
  }
  // 033: phone alerts (web push) for this device. Needs the club's public alert key in config.js (vapidPublicKey).
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const keyBytes = (s) =>
    Uint8Array.from(
      atob((s + "===".slice((s.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    );
  async function pushSub() {
    if (!pushSupported()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function alertsOn() {
    const state = ui;
    const perm = await Notification.requestPermission(); // first, while the tap still counts as the player's
    if (perm !== "granted") {
      throw new Error(
        "Alerts weren't allowed. To turn them on, allow notifications for this site in your browser's settings.",
      );
    }
    await navigator.serviceWorker.register("sw.js");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey) });
    const j = sub.toJSON();
    await rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    state.pushOn = true;
    return "Alerts are on for this device.";
  }
  async function alertsOff() {
    const state = ui;
    const sub = await pushSub();
    if (sub) {
      await rpc("remove_push_subscription", { p_endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    }
    state.pushOn = false;
    return "Alerts are off for this device.";
  }
  const DISCREET_CACHE = "tsunami-prefs", DISCREET_KEY = "/__prefs/discreet-push";
  async function getDiscreetPush() {
    try {
      const c = await caches.open(DISCREET_CACHE);
      return Boolean(await c.match(DISCREET_KEY));
    } catch (_) {
      return false;
    }
  }
  async function setDiscreetPush(on) {
    const c = await caches.open(DISCREET_CACHE);
    if (on) await c.put(DISCREET_KEY, new Response("1"));
    else await c.delete(DISCREET_KEY);
  }
  function alertsPanel() {
    if (!vapidPublicKey) return null;
    const box = h("section", { class: "panel", id: "phone-alerts" }, h("h2", { text: "Phone alerts" }));
    if (!pushSupported()) {
      add(
        box,
        isIOS() && !isStandalone()
          ? [
            h("p", {
              class: "sub",
              text: "On iPhone, add this site to your Home Screen first.",
            }),
            installButton(),
          ]
          : h("p", {
            class: "muted",
            text: "This browser can't show alerts. Chrome, Edge, Firefox and Safari can.",
          }),
      );
      return box;
    }
    const state = ui;
    if (state.pushOn === undefined) {
      state.pushOn = null;
      state.pushDiscreet = null;
      const update = (enabled, discreet) => {
        if (ui !== state) return;
        state.pushOn = enabled;
        state.pushDiscreet = discreet;
        render();
      };
      Promise.all([pushSub().then((s) => !!s, () => false), getDiscreetPush()]).then(([on, d]) => update(on, d));
    }
    add(
      box,
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          id: "push_on",
          checked: !!state.pushOn,
          disabled: isBusy() || state.pushOn === null,
          onchange: (e) => act(e.target.checked ? alertsOn : alertsOff, (x) => x),
        }),
        " Alert me on this device when a spot opens for you, a practice you're in is cancelled or moved, or a payment fails.",
      ),
      state.pushOn
        ? h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            id: "push_discreet",
            checked: !!state.pushDiscreet,
            disabled: isBusy() || state.pushDiscreet === null,
            onchange: (e) =>
              act(async () => {
                const on = e.target.checked;
                await setDiscreetPush(on);
                state.pushDiscreet = on;
                return on
                  ? "Lock-screen alerts will show a neutral preview on this device."
                  : "Lock-screen alerts will show full details on this device.";
              }, (x) => x),
          }),
          " Use neutral lock-screen previews on this device (hides club name and details until you open the app).",
        )
        : null,
      Notification.permission === "denied"
        ? h("p", {
          class: "muted",
          text: "Notifications are blocked. Allow them in your browser's settings.",
        })
        : null,
    );
    return box;
  }
  // Milestones and the season recap (20261225040000). The numbers come from my_season.
  function seasonPanel(season) {
    if (!season) return null;
    const recap = season.recap;
    return h(
      "section",
      { class: "panel", id: "season" },
      h("h2", { text: "Your season" }),
      recap
        ? h(
          "div",
          { class: "row" },
          h("span", { text: plural(recap.practices, "practice") + " in " + recap.season + "." }),
          h("button", { class: "btn", text: "See your season", onclick: openSeason }),
        )
        : null,
      seasonToggle(
        "season_on",
        season.on,
        "set_my_season_notes",
        "Show milestones, a welcome back after a break, and your private season recap.",
        "Milestones and your season recap",
      ),
      season.on
        ? seasonToggle(
          "season_match_on",
          season.match_on !== false,
          "set_my_season_match",
          "Include my first name and last initial in practice matches.",
          "Practice matches",
        )
        : null,
    );
  }
  function seasonToggle(id, checked, action, label, name) {
    return h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        id,
        checked: !!checked,
        onchange: (event) => {
          const on = event.target.checked;
          event.target.blur();
          act(() => rpc(action, { p_on: on }), name + (on ? " are on." : " are off."));
        },
      }),
      h("span", { text: label }),
    );
  }
  function practiceHistoryPanel(hist) {
    if (!hist) return null;
    return h(
      "section",
      { class: "panel", id: "history" },
      h("h2", { text: "Practice history" }),
      h("p", {
        class: "sub",
        text: (hist.totals || {}).from_teamup
          ? "Every session you booked, here and in TeamUp."
          : "Every session you booked.",
      }),
      ...sessionsBlock(hist, ui.histView, render),
      teamupMemberships(hist),
    );
  }
  function historyPanel(hist, payments) {
    // From my_history (app and TeamUp together); if that could not load, this app's payments alone.
    const all = hist
      ? hist.payments || []
      : payments.map((x) => ({ ...x, source: "app", at: x.created_at, status: "paid", refunded_cents: 0 }));
    const t = hist && hist.totals ? hist.totals : {
      paid_cents: all.filter((x) => x.kind !== "refund").reduce((a, x) => a + x.amount_cents, 0),
      refunded_cents: all.filter((x) => x.kind === "refund").reduce((a, x) => a - x.amount_cents, 0),
    };
    const rows = all.filter((x) =>
      ui.payFilter === "all" ||
      (ui.payFilter === "refunded" ? x.kind === "refund" || x.refunded_cents > 0 : x.kind !== "refund")
    );
    return h(
      "section",
      { class: "panel", id: "payments" },
      h("h2", { text: "Payment history" }),
      h("p", {
        class: "sub",
        text: all.some((x) => x.source === "teamup")
          ? "Every payment and refund, here and in TeamUp."
          : "Every payment and refund, with Stripe receipts.",
      }),
      h(
        "div",
        { class: "stat" },
        h("div", {}, h("b", { text: money(t.paid_cents || 0) }), h("span", { text: "Paid" })),
        h("div", {}, h("b", { text: money(t.refunded_cents || 0) }), h("span", { text: "Refunded" })),
      ),
      h(
        "div",
        { class: "seg", role: "group", "aria-label": "Filter payments" },
        [["all", "All"], ["paid", "Paid"], ["refunded", "Refunded"]].map(([k, l]) =>
          h("button", {
            text: l,
            "aria-pressed": ui.payFilter === k,
            onclick: () => {
              ui.payFilter = k;
              ui.payShown = 25;
              render();
            },
          })
        ),
      ),
      rows.length
        ? h("div", { class: "list" }, rows.slice(0, ui.payShown).map(payRow))
        : h("div", { class: "empty", text: "Nothing here yet. Your payments will show up here." }),
      rows.length > ui.payShown
        ? h("button", {
          class: "link",
          "data-k": "more-payments",
          text: "Show more (" + (rows.length - ui.payShown) + " more)",
          onclick: () => {
            ui.payShown += 50;
            render();
          },
        })
        : null,
    );
  }
  function signInPanel({ email, staffRole, staff }) {
    const d = { pw: "" };
    return h(
      "section",
      { class: "panel", id: "sign-in" },
      h("h2", { text: "Sign-in" }),
      h("p", { class: "sub", text: "Signed in as " + (email || "") }),
      staffRole
        ? h(
          "p",
          { class: "sub" },
          staff ? "Two-step sign-in: done for this session." : "Two-step sign-in: needed for coach tools. ",
          staff ? null : h("a", { href: "#coach", text: "Do it now" }),
        )
        : null,
      h(
        "div",
        { class: "grid2" },
        h(
          "label",
          { class: "f" },
          "New password",
          h("input", {
            type: "password",
            autocomplete: "new-password",
            minLength: minimumPassword,
            oninput: (e) => {
              d.pw = e.target.value;
            },
          }),
        ),
        h(
          "div",
          { class: "row low" },
          h("button", {
            class: "btn",
            text: "Change password",
            onclick: () =>
              act(async () => {
                const problem = await passwordProblem(d.pw);
                if (problem) throw fieldError(problem, "New password");
                await q(sb.auth.updateUser({ password: d.pw })).catch((e) => {
                  throw /reauth/i.test(e.message)
                    ? new Error("For safety, sign out and sign in again, then change your password.")
                    : e;
                });
              }, "Password changed."),
          }),
        ),
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Sign out", onclick: () => signOutHere("global") }),
      ),
    );
  }
  // Up to three favourite cap numbers, first choice first (20261223080000). Optional; coaches use them for tournaments
  // only.
  function capNumbersPanel(me) {
    if (!me) return null;
    const state = ui, saved = me.cap_numbers || [];
    // Kept as a draft only once something is picked, so a redraw after saving shows what was saved.
    const d = state.capDraft ||
      Object.fromEntries([0, 1, 2].map((i) => ["cap_" + (i + 1), saved[i] || ""]));
    const save = () =>
      act(async () => {
        const picks = Object.values(d).filter(Boolean);
        await rpc("save_my_cap_numbers", { p_numbers: picks });
        state.capDraft = null;
        return picks.length ? "Your cap numbers are saved." : "Your cap numbers are cleared.";
      }, (x) => x);
    const choice = (label, key) =>
      h(
        "label",
        { class: "f" },
        label,
        h(
          "select",
          {
            id: "a_" + key,
            onchange: (e) => {
              d[key] = e.target.value;
              state.capDraft = d;
            },
          },
          [["", "None"], ...CAPS.map((n) => [n, n])].map(([v, text]) =>
            h("option", { value: v, selected: v === d[key], text })
          ),
        ),
      );
    return h(
      "section",
      { class: "panel", id: "cap-numbers" },
      h("h2", { text: "Cap numbers" }),
      explain(
        "For tournaments only. Pick your top 3 numbers.",
        "We want to accommodate preferences as well as we can, so we ask for three in case multiple people want the same number. Field players wear 2 to 15. Goalies wear 1, 1A or 13.",
      ),
      h(
        "div",
        { class: "grid3" },
        choice("1st choice", "cap_1"),
        choice("2nd choice", "cap_2"),
        choice("3rd choice", "cap_3"),
      ),
      h("div", { class: "row end" }, h("button", { class: "btn", text: "Save cap numbers", onclick: save })),
    );
  }
  function accountJumpBar() {
    const items = [
      ["details", "Profile"],
      ["membership", "Membership"],
      ["history", "History"],
      ["sign-in", "Sign-in & data"],
    ];
    return h(
      "nav",
      { class: "jump-bar", "aria-label": "Account sections" },
      items.map(([id, text]) =>
        h("button", {
          type: "button",
          class: "jump-pill",
          text,
          onclick: () => {
            document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
            focusOn(id);
          },
        })
      ),
    );
  }
  function accountView(context, data) {
    const { me, now, teamupLinked, agreements, accepted, admin } = context;
    const { hist, payments, credit, pack } = data;
    return [
      h("a", { href: "#practices", class: "link", text: "← Practices" }),
      accountJumpBar(),
      usawStatusNotice(me),
      usawChoiceCard(me),
      detailsPanel(me, now, teamupLinked),
      capNumbersPanel(me),
      agreementsPanel(agreements, accepted, me.profile_confirmed_at && !ui.editDetails),
      membershipPanel(context, data),
      creditPanel(credit),
      packPanel(pack, credit),
      alertsPanel(),
      cardChargePanel(me),
      seasonPanel(context.season),
      ...context.extras,
      practiceHistoryPanel(hist),
      historyPanel(hist, payments),
      signInPanel(context),
      dataPanel(me, admin, context.safety),
    ].filter(Boolean);
  }
  // Download what the app holds about you, or close your account (015_my_data.sql and the close-account
  // function).
  function dataPanel(me, admin, safety) {
    if (!me) return null;
    return h(
      "section",
      { class: "panel", id: "your-data" },
      h("h2", { text: "Your data" }),
      h("p", { class: "sub", text: "Download what this app holds about you, or close your account." }),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn", text: "Download my data", onclick: downloadMyData }),
        admin ? null : h("button", { class: "btn ghost", text: "Close my account…", onclick: closeAccountDialog }),
      ),
      h(
        "div",
        { class: "row" },
        reportProblemButton(),
        safety ? h("a", { class: "btn ghost", href: "#safety", text: "Safety and conduct" }) : null,
      ),
    );
  }
  async function downloadMyData() {
    if (isBusy()) return;
    setBusy(true);
    render();
    try {
      const data = await rpc("my_data");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = h("a", { href: url, download: "sf-tsunami-my-data-" + isoDay(Date.now()) + ".json" });
      add(document.body, a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast("Your data is downloading. Look in your downloads.");
    } catch (e) {
      toast(e.message || "Couldn't download your data. Check your connection and try again.", true);
    } finally {
      setBusy(false);
      render();
    }
  }
  async function closeAccountDialog() {
    let chk;
    try {
      chk = await rpc("my_account_closing");
    } catch (e) {
      toast(e.message || "Couldn't check your account. Check your connection and try again.", true);
      return;
    }
    const blockers = chk.blockers || [], warnings = chk.warnings || [];
    if (blockers.length) {
      const close = modal([
        h("h3", { text: "Before you close your account" }),
        h("ul", { class: "plain" }, blockers.map((b) => h("li", { text: b }))),
        h("div", { class: "row end" }, h("button", { class: "btn primary", text: "OK", onclick: () => close() })),
      ]);
      return;
    }
    let go = null;
    const close = modal([
      h("h3", { text: "Close your account?" }),
      h("p", {
        text:
          "This can't be undone. You'll be signed out, and your details, your TeamUp history and any saved card are deleted.",
      }),
      warnings.length ? h("ul", { class: "plain" }, warnings.map((w) => h("li", { text: w }))) : null,
      h("p", {
        class: "muted",
        text:
          "The club keeps its record of your past signups, payments and the agreements you accepted, without your name, because its accounts need them. Download your data first if you want a copy.",
      }),
      h(
        "label",
        { class: "f" },
        "Type CLOSE to confirm",
        h("input", {
          id: "close_confirm",
          autocomplete: "off",
          oninput: (e) => {
            go.disabled = e.target.value.trim().toUpperCase() !== "CLOSE";
          },
        }),
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Keep my account", onclick: () => close() }),
        go = h("button", {
          class: "btn danger",
          text: "Close my account",
          disabled: true,
          onclick: () => {
            close();
            finishClosing();
          },
        }),
      ),
    ]);
  }
  // Also used when a closing stopped partway (the profile is already closed): pressing the button again finishes it.
  async function finishClosing() {
    if (isBusy()) return;
    setBusy(true);
    render();
    try {
      await fn("close-account", {});
      onClosed();
      setBusy(false);
      await signOutHere("local"); // closing already ended every session of the deleted sign-in
    } catch (e) {
      toast(e.message || "Couldn't close your account. Try again, or email secretary@tsunamipolo.org.", true);
      setBusy(false);
      await refresh({ replace: true });
    }
  }
  function closingView() {
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Your account is closing" }),
        h("p", {
          text:
            "Closing your account stopped partway. Your details are already deleted. Finish closing to remove your sign-in and saved card.",
        }),
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn danger", text: "Finish closing", onclick: finishClosing }),
        ),
      ),
    ];
  }
  // Saving a card for coach charges needs the player's say-so (card network rules), so it is off until they turn it on.
  function cardChargePanel(me) {
    if (!me) return null;
    const on = !!me.card_charge_ok_at;
    return h(
      "section",
      { class: "panel", id: "card-charges" },
      h("h2", { text: "Coach charges" }),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          id: "card_ok",
          checked: on,
          onchange: (e) => {
            const on = e.target.checked;
            e.target.blur();
            act(
              () => rpc("set_card_charge_ok", { p_ok: on }),
              on ? "Coaches can charge your saved card now." : "Coaches can no longer charge your card.",
            );
          },
        }),
        h("span", {
          text:
            "Let coaches charge my saved card for a session they add me to because I showed up without signing up. I get an email receipt each time.",
        }),
      ),
      h("small", {
        class: "muted",
        text: on
          ? "On since " + F(ms(me.card_charge_ok_at), { month: "short", day: "numeric", year: "numeric" }) +
            ". The card you pay with in the app is saved for this. Turn it off any time."
          : "Off. If a coach adds you, you pay from the app instead.",
      }),
    );
  }

  return {
    accountView,
    closingView,
    alertsOff,
    startEditing,
    clearDraft,
    reset: () => {
      ui = initialView();
    },
  };
}
