// @ts-check
// The player's own details on the Account page: the profile form, agreements, USA Water Polo notices and
// cap numbers.
import { fieldError } from "./problems.js?v=__BUILD__";
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { trialSource } from "./usawp-trial.js?v=__BUILD__";
import {
  add,
  agreementName,
  countWord,
  dayText,
  explain,
  F,
  fill,
  h,
  ms,
  pacificDate,
  usawPrompting,
  usawStatusText,
} from "./view-helpers.js?v=__BUILD__";
import { waiverRow } from "./waiver.js?v=__BUILD__";

// The USA Water Polo agreement's choice (James's wording, Dec 22 2026): true means a trial.
const TRIAL_CHOICES = [[false, "I have a USA Water Polo membership"], [true, "I'm using a USA Water Polo trial"]];
export { agreementName };

// Puts the keyboard, and a screen reader, on a section or button that a tap led to.
export function focusOn(id) {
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
  "emergency_note",
  "usaw_number",
  "usaw_expires",
  "medical_notes",
  "allergies",
];
/** @type {[pattern: RegExp, step: number, field: string][]} */
const PROFILE_ERROR_STEPS = [
  [/first name/i, 0, "a_first_name"],
  [/last name/i, 0, "a_last_name"],
  [/legal name/i, 0, "a_legal_name"],
  [/note about your emergency contact/i, 1, "a_emergency_note"],
  [/emergency contact phone/i, 1, "a_emergency_phone"],
  [/phone number/i, 0, "a_phone"],
  [/date of birth/i, 0, "a_birthday"],
  [/gender/i, 0, "a_gender"],
  [/pronouns/i, 0, "a_pronouns"],
  [/street address/i, 1, "a_address_line1"],
  [/city/i, 1, "a_city"],
  [/state/i, 1, "a_region"],
  [/zip code/i, 1, "a_postcode"],
  [/country/i, 1, "a_country"],
  [/emergency contact name/i, 1, "a_emergency_name"],
  [/emergency contact relationship/i, 1, "a_emergency_relationship"],
  [/usa water polo number/i, 2, "a_usaw_number"],
  [/usa water polo membership expiration/i, 2, "a_usaw_expires"],
];
function stepForProfileError(message) {
  const text = String(message || "");
  const missing = text.match(/^Please fill in:\s*(.+?)\.?$/i);
  const first = missing ? missing[1].split(",")[0].trim() : text;
  const hit = PROFILE_ERROR_STEPS.find(([re]) => re.test(first));
  return hit ? { step: hit[1], field: hit[2] } : null;
}

// ui() is the Account page's state (account.js), which starts again when someone else signs in.
export function createAccountDetails({ act, render, ui, startEditing }) {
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
        text:
          "Taking a break or going social-only stops reminders to book and to renew USA Water Polo. You'll still see team news, socials and tournaments.",
      }),
    );
  }

  function detailsPanel(me, now, teamupLinked) {
    const state = ui();
    const p = me || {};
    if (p.profile_confirmed_at && !state.editDetails) return detailsSummary(p, now);
    const d = state.draft ||= {
      ...Object.fromEntries(PROFILE_KEYS.map((k) => [k, p[k] == null ? "" : String(p[k])])),
      gender: parseMulti(p.gender, GENDERS),
      pronouns: parseMulti(p.pronouns, PRONOUNS),
    };
    if (!d.country) d.country = "United States";
    const DETAIL_STEPS = ["1. About you", "2. Address & emergency", "3. USAWP & health"];
    const step = Math.max(0, Math.min(DETAIL_STEPS.length - 1, state.detailsStep || 0));
    const goStep = (n) => {
      state.detailsStep = Math.max(0, Math.min(DETAIL_STEPS.length - 1, n));
      render();
      document.getElementById("details-step-label")?.scrollIntoView({ block: "start" });
      focusOn("details-step-label");
    };
    const confirmed = p.profile_confirmed_at;
    const save = () =>
      act(async () => {
        const body = Object.fromEntries(PROFILE_KEYS.map((k) => [k, (d[k] || "").trim()]));
        body.gender = joinMulti(d.gender);
        body.pronouns = joinMulti(d.pronouns);
        const renamed = confirmed && (body.first_name !== p.first_name || body.last_name !== p.last_name);
        try {
          await rpc("confirm_my_profile", { p: body });
        } catch (err) {
          const target = stepForProfileError(err?.message);
          if (target) {
            if (target.step !== step) {
              state.detailsStep = target.step;
              render();
              document.getElementById("details-step-label")?.scrollIntoView({ block: "start" });
            }
            throw fieldError(err.message, target.field);
          }
          throw err;
        }
        state.draft = null;
        state.detailsStep = 0;
        state.editDetails = false;
        // Stripe keeps its own copy, for receipts. Saving again sends it again.
        const atStripe = !p.stripe_customer_id || await fn("sync-customer", {}).then(() => true, () => false);
        if (!renamed) return "Thanks, you're all set. Go pick a practice.";
        const hi = "Got it, " + body.first_name;
        if (atStripe) return hi + ". It's changed everywhere.";
        return hi + ". It's changed in the app. To change it on receipts too, save your details again.";
      }, (x) => x);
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
    const stepFields = step === 0
      ? [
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
          field("Birthday", d, "birthday", "date", {
            autocomplete: "bday",
            "aria-describedby": "birthday-help",
          }),
        ),
        h("p", {
          id: "birthday-help",
          class: "muted",
          text: "Used to confirm you're 18 or older and to match your USA Water Polo membership.",
        }),
        field("Legal / USA Water Polo name (optional)", d, "legal_name", "text", {
          maxLength: 120,
          "aria-describedby": "legal-name-help",
        }),
        h("p", {
          id: "legal-name-help",
          class: "muted",
          text:
            "Used to match your USA Water Polo membership and receipts. Only app admins can see it. Your chosen name above appears on " +
            "rosters and check-in.",
        }),
        multiField(
          "Gender",
          "Choose any that fit. Helps the club understand who plays here and plan teams and events.",
          d.gender,
          GENDERS,
          "a_gender",
        ),
        multiField(
          "Pronouns",
          "Choose any that fit. Helps people address you on deck.",
          d.pronouns,
          PRONOUNS,
          "a_pronouns",
        ),
      ]
      : step === 1
      ? [
        h("p", {
          id: "address-help",
          class: "muted",
          text: "For club membership records and in case we need to mail you something. Only admins can see it.",
        }),
        field("Street address", d, "address_line1", "text", {
          autocomplete: "address-line1",
          "aria-describedby": "address-help",
        }),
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
        h("p", {
          id: "emergency-help",
          class: "muted",
          text: "Your emergency contact is who we call if you need help at the pool.",
        }),
        h(
          "div",
          { class: "grid2" },
          field("Emergency contact", d, "emergency_name", "text", { "aria-describedby": "emergency-help" }),
          sel(
            "Relationship",
            "emergency_relationship",
            ["Spouse / partner", "Chosen family", "Parent", "Child", "Sibling", "Friend", "Other"].map((x) => [x, x]),
          ),
        ),
        field("Emergency contact phone", d, "emergency_phone", "tel"),
        h(
          "label",
          { class: "f" },
          "Anything we should know before we call them? (optional)",
          h("textarea", {
            rows: 2,
            id: "a_emergency_note",
            maxLength: 300,
            "aria-describedby": "emergency-note-help",
            oninput: (e) => {
              d.emergency_note = e.target.value;
            },
          }, d.emergency_note || ""),
          h("small", {
            id: "emergency-note-help",
            class: "muted",
            text:
              "For example, the name they know you by, or that they don't know about the team. The Player Development Committee (PDC) and app admins see it with the phone number.",
          }),
        ),
      ]
      : [
        h(
          "div",
          { class: "grid2" },
          field("USA Water Polo member number", d, "usaw_number", "text", {
            inputmode: "numeric",
            "aria-describedby": "usaw-trial-help",
          }),
          field("USA Water Polo membership expires", d, "usaw_expires", "date"),
        ),
        h("p", {
          id: "usaw-trial-help",
          class: "muted",
          text:
            "Required for pool insurance at practice. On a trial? A USA Water Polo trial comes with a member number too. Sign up for it at least two days before your first practice.",
        }),
        h("p", {}, trialSource()),
        h(
          "label",
          { class: "f" },
          "Medical notes (optional)",
          h("textarea", {
            rows: 2,
            id: "a_medical_notes",
            maxLength: 1000,
            "aria-describedby": "medical-notes-help",
            oninput: (e) => {
              d.medical_notes = e.target.value;
            },
          }, d.medical_notes || ""),
          h("small", {
            id: "medical-notes-help",
            class: "muted",
            text:
              "Shown to the Player Development Committee (PDC) and app admins at check-in so they know how to help on deck.",
          }),
        ),
        h(
          "label",
          { class: "f" },
          "Allergies (optional)",
          h("textarea", {
            rows: 2,
            id: "a_allergies",
            maxLength: 1000,
            "aria-describedby": "allergies-help",
            oninput: (e) => {
              d.allergies = e.target.value;
            },
          }, d.allergies || ""),
          h("small", {
            id: "allergies-help",
            class: "muted",
            text: "Shown with your medical notes at check-in.",
          }),
        ),
      ];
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
      explain(
        "Teammates see only your first name and last initial.",
        "Only you, the Player Development Committee (PDC) and app admins see the rest, unless you choose to show your pronouns.",
      ),
      h("p", {
        class: "muted",
        id: "details-step-label",
        text: "Step " + (step + 1) + " of " + DETAIL_STEPS.length,
      }),
      h(
        "div",
        { class: "seg three", role: "group", "aria-label": "Profile steps" },
        DETAIL_STEPS.map((label, i) =>
          h("button", {
            type: "button",
            text: label,
            "aria-pressed": String(i === step),
            onclick: () => goStep(i),
          })
        ),
      ),
      ...stepFields,
      h(
        "div",
        { class: "row end" },
        confirmed
          ? h("button", {
            type: "button",
            class: "btn ghost",
            text: "Cancel",
            onclick: () => {
              state.editDetails = false;
              state.draft = null;
              state.detailsStep = 0;
              render();
              focusOn("edit-details");
            },
          })
          : null,
        step > 0
          ? h("button", {
            type: "button",
            class: "btn",
            text: "Back",
            onclick: () => goStep(step - 1),
          })
          : null,
        step < DETAIL_STEPS.length - 1
          ? h("button", {
            type: "button",
            class: "btn primary",
            text: "Next",
            onclick: () => goStep(step + 1),
          })
          : h("button", {
            type: "button",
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
        p.emergency_note ? line("Before we call them", p.emergency_note) : null,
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
  function agreementsPanel(agreements, accepted, detailsDone, mustAgree) {
    if (!agreements.length) return null;
    const open = agreements.filter((a) => !accepted[a.id] || accepted[a.id].accepted_version < a.version);
    const next = detailsDone && (open.find(mustAgree) || open[0]);
    const { ticks } = ui();
    return h(
      "section",
      { class: "panel", id: "agreements" },
      h("h2", { text: "Agreements" }),
      explain(
        "Agree to these before you sign up. Optional ones are marked.",
        "If the club changes one, you may be asked to agree again.",
      ),
      h(
        "div",
        { class: "list" },
        agreements.map((a) => {
          if (a.kind === "waiver") {
            return waiverRow(a, accepted[a.id], {
              draft: ui().waiver,
              primary: a === next,
              act,
              onSigned: (at) => {
                accepted[a.id] = at;
                render();
              },
            });
          }
          const done = accepted[a.id], earlier = done && done.accepted_version < a.version;
          // The USA Water Polo agreement can ask whether the player has a membership or a trial; each has its own
          // statements.
          const choosing = !!(a.trial_statements || []).length;
          let onTrial = done ? done.on_trial : ui().trialChoice[a.id];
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
            onTrial = ui().trialChoice[a.id] = v;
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
                text: agreementName(a) + (mustAgree(a) ? "" : " (optional)") + " · version " + a.version,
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
              !a.url && !a.body && !st.length && !choosing ? h("small", { text: "Ask the board for a copy." }) : null,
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
  // Up to three favourite cap numbers, first choice first (20261223080000). Optional; coaches use them for tournaments
  // only.
  function capNumbersPanel(me) {
    if (!me) return null;
    const state = ui(), saved = me.cap_numbers || [];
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

  // Off until the player turns it on (20270105010000). practice_roster leaves them out otherwise.
  function pronounsPanel(me) {
    if (!me?.pronouns || me.pronouns === PNTA) return null;
    return h(
      "section",
      { class: "panel", id: "pronouns-shown" },
      h("h2", { text: "Pronouns on rosters" }),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          id: "show_pronouns",
          checked: !!me.pronouns_shown,
          "aria-describedby": "show-pronouns-help",
          onchange: (e) => {
            const on = e.target.checked;
            e.target.blur();
            act(
              () => rpc("set_pronouns_shown", { p_on: on }),
              on
                ? "Teammates can see your pronouns on rosters."
                : "Only the Player Development Committee and app admins can see your pronouns.",
            );
          },
        }),
        h("span", { text: "Show teammates my pronouns (" + me.pronouns + ")" }),
      ),
      h("small", { id: "show-pronouns-help", class: "muted", text: "Shown next to your name on practice rosters." }),
    );
  }

  // Optional (20261231130000). The database gives it to teammates only in the week of Splish.
  function dragNamePanel(me) {
    if (!me) return null;
    const state = ui();
    const save = () =>
      act(async () => {
        const saved = await rpc("save_my_drag_name", { p_name: state.dragDraft ?? me.drag_name ?? "" });
        state.dragDraft = null;
        return saved ? "Your drag name is saved." : "Your drag name is cleared.";
      }, (x) => x);
    return h(
      "section",
      { class: "panel", id: "drag-name" },
      h("h2", { text: "Drag name" }),
      h(
        "label",
        { class: "f" },
        "Drag name (optional)",
        h("input", {
          id: "a_drag_name",
          type: "text",
          maxLength: 40,
          autocomplete: "off",
          value: state.dragDraft ?? me.drag_name ?? "",
          oninput: (e) => {
            state.dragDraft = e.target.value;
          },
        }),
        h("small", { text: "Shown next to your name on practice rosters the week of Splish." }),
      ),
      h("div", { class: "row end" }, h("button", { class: "btn", text: "Save drag name", onclick: save })),
    );
  }

  return {
    usawStatusNotice,
    usawChoiceCard,
    detailsPanel,
    agreementsPanel,
    capNumbersPanel,
    pronounsPanel,
    dragNamePanel,
  };
}
