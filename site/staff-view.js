// Staff tools on the schedule and the Coach tools shell: two-step sign-in, a practice's roster and attendance, adding
// a player after a session, what is owed, and loading Coach tools' code (only for staff) and wiring its tabs.
import { fieldError } from "./problems.js?v=__BUILD__";
import { client as sb, fn, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  ask,
  birthdayText,
  busy,
  cfg,
  CHECKIN_MIN,
  checkinOpen,
  checkinOpens,
  copyText,
  featureOn,
  hasTeams,
  hue,
  initials,
  isAdmin,
  isCoachOnly,
  isOwed,
  isPast,
  isStaff,
  isStaffRole,
  KIND,
  label,
  modal,
  payLink,
  pname,
  roleName,
  S,
  screenKey,
  sessionRevision,
  setBusy,
  stripeUrl,
  teamChip,
  teamOf,
  toast,
  usawRosterLine,
  what,
} from "./app-state.js?v=__BUILD__";
import {
  add,
  downloadCsv,
  dropList,
  explain,
  fill,
  getAppCtx,
  h,
  loading,
  money,
  ms,
  pacificDate,
  plural,
} from "./view-helpers.js?v=__BUILD__";

// The app's frozen startup helpers (bound once in app.js via initAppCtx).
const act = (...a) => getAppCtx().act(...a);
const refresh = (...a) => getAppCtx().refresh(...a);
const render = (...a) => getAppCtx().render(...a);

/* ---------- two-step sign-in for coaches ---------- */
// Coach powers need a code from an authenticator app in this session (the database's is_coach() checks the same thing),
// so a stolen password alone cannot open players' details or refund payments. Players are not asked for it.
async function loadFactors() {
  if (S.mfa.loading) return;
  S.mfa.loading = true;
  try {
    const { data, error } = await sb.auth.mfa.listFactors();
    if (error) throw error;
    S.mfa.factors = data;
  } catch (e) {
    S.mfa.err = e.message || "Could not check two-step sign-in.";
  }
  S.mfa.loading = false;
  render();
}
async function startEnroll() {
  // Throw away a set-up that was started but never finished, then start a new one.
  for (const f of (S.mfa.factors && S.mfa.factors.all) || []) {
    if (f.status !== "verified") await sb.auth.mfa.unenroll({ factorId: f.id }).catch(() => null);
  }
  const { data, error } = await sb.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "SF Tsunami coach " + new Date().toISOString().slice(0, 16),
  });
  if (error) throw new Error(error.message);
  S.mfa.enrolling = { id: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}
async function verifyCode(factorId, code) {
  const c = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(c)) throw fieldError("Enter the 6-digit code from your authenticator app.", "6-digit code");
  // Supabase refuses a code when the two steps of checking it reach it from different internet addresses, which a VPN
  // or iCloud Private Relay can cause. The code was not used up, so ask again (at most 3 tries in all).
  const moved = (e) => e && (e.code === "mfa_ip_address_mismatch" || /IP address(es)? mismatch/i.test(e.message || ""));
  let error;
  for (let i = 0; i < 3; i++) {
    ({ error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: c }));
    if (!moved(error)) break;
  }
  if (moved(error)) {
    throw new Error(
      "Your internet address kept changing while the code was checked (a VPN or iCloud Private Relay can do this). Turn it off for a moment, or try another network, then enter the newest code.",
    );
  }
  if (error) {
    throw fieldError(
      /invalid|expired/i.test(error.message)
        ? "That code didn't work. Check the time on your phone and try the newest code."
        : error.message,
      "6-digit code",
    );
  }
  S.mfa = { factors: null, enrolling: null };
  // Leave the code box, or the page would keep waiting for typing to finish before showing coach tools.
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
function twoStepPanel() {
  if (!S.mfa.factors && !S.mfa.err) {
    loadFactors();
    return h("div", { class: "empty", text: "Checking two-step sign-in…" });
  }
  const d = { code: "" };
  const codeBox = (factorId, label) =>
    h(
      "div",
      { class: "grid2" },
      h(
        "label",
        { class: "f" },
        "6-digit code",
        h("input", {
          inputMode: "numeric",
          autocomplete: "one-time-code",
          maxLength: 7,
          placeholder: "123456",
          oninput: (e) => {
            d.code = e.target.value;
          },
          onkeydown: (e) => {
            if (e.key === "Enter") e.target.closest(".panel").querySelector("button.primary").click();
          },
        }),
      ),
      h(
        "div",
        { class: "row low" },
        h("button", {
          class: "btn primary",
          text: label,
          onclick: () => act(() => verifyCode(factorId, d.code), "Two-step sign-in done. Coach tools are open."),
        }),
      ),
    );
  const verified = ((S.mfa.factors && S.mfa.factors.totp) || []).filter((f) => f.status === "verified");
  const help = explain(
    "Lost your phone? You can set this up again.",
    "Whoever manages the club's Supabase project can remove your two-step sign-in (Authentication, Users, your account), then you set it up again here.",
  );
  if (S.mfa.err) {
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Two-step sign-in" }),
      h("div", { class: "banner bad", text: S.mfa.err }),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn",
          text: "Try again",
          onclick: () => {
            S.mfa = { factors: null, enrolling: null };
            render();
          },
        }),
      ),
    );
  }
  if (verified.length && !S.mfa.enrolling) {
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Two-step sign-in" }),
      explain(
        "Enter the code from your authenticator app.",
        "Coach tools need it each time you sign in. Enter it within 15 minutes of signing in, or you will be signed out.",
      ),
      codeBox(verified[0].id, "Open coach tools"),
      help,
    );
  }
  if (!S.mfa.enrolling) {
    return h(
      "section",
      { class: "panel" },
      h("h2", { text: "Set up two-step sign-in" }),
      explain(
        "Set up two-step sign-in to access coach tools.",
        "Coaches can see players' contact, emergency and medical details and refund payments, so coach tools need a 6-digit code from an authenticator app on your phone (1Password, Google Authenticator, Authy or Microsoft Authenticator).",
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn primary", text: "Set it up", onclick: () => act(startEnroll) }),
      ),
    );
  }
  const e = S.mfa.enrolling;
  return h(
    "section",
    { class: "panel" },
    h("h2", { text: "Set up two-step sign-in" }),
    h("p", {
      class: "sub",
      text: "Scan this in your authenticator app, then enter its 6-digit code.",
    }),
    h("img", {
      src: e.qr,
      alt: "QR code for your authenticator app",
      width: 180,
      height: 180,
      class: "qr",
    }),
    h(
      "details",
      {},
      h("summary", { text: "Can't scan? Type this key into the app instead" }),
      h("code", { text: e.secret }),
    ),
    codeBox(e.id, "Turn on"),
    help,
  );
}

// Which plays the practice will work on (site/plays.js).
const planButton = (p) =>
  isPast(p) || p.cancelled ? null : h("button", {
    class: "btn sm",
    text: "Plan",
    onclick: () =>
      import("./plays.js?v=__BUILD__").then((m) => m.choosePlan(p, act)).catch(() =>
        toast("Couldn't load the plays. Check your connection and try again.", true)
      ),
  });

export function manageBlock(p) {
  const rows = S.coachSignups.filter((s) => s.practice_id === p.id).sort((
    a,
    b,
  ) => (a.role > b.role ? 1 : a.role < b.role ? -1 : ms(a.created_at) - ms(b.created_at)));
  const rosterBySignup = Object.fromEntries((S.staffRows || []).map((row) => [row.signup_id, row]));
  const hasAny = rows.length > 0;
  const invited = S.coachInvites.filter((i) => i.practice_id === p.id);
  const came = rows.filter((s) => s.status === "confirmed" && !s.no_show).length,
    missed = rows.filter((s) => s.status === "confirmed" && s.no_show).length;
  return h(
    "div",
    { class: "manage" },
    h(
      "div",
      { class: "row between" },
      h("span", { class: "eyebrow", text: "Coach tools" }),
      h(
        "span",
        { class: "row wrap" },
        h("button", { class: "btn sm", text: "Edit", onclick: () => practiceForm(p) }),
        planButton(p),
        !isPast(p) && !p.cancelled
          ? h("button", { class: "btn sm", text: "Invite", onclick: () => inviteForm(p) })
          : null,
        p.start <= S.now && !p.cancelled
          ? h("button", {
            class: "btn sm",
            text: "Add player",
            onclick: () => addPlayerForm(p),
          })
          : null,
        h("button", {
          class: "btn sm",
          text: "Copy emails",
          onclick: () =>
            copyEmails(rows.filter((s) => s.status !== "waitlist").map((s) => (S.profiles[s.user_id] || {}).email)),
        }),
        rosterTools((S.staffRows || []).filter((s) => s.practice_id === p.id), p, false),
        p.cancelled
          ? h("button", { class: "btn sm", text: "Reopen", onclick: () => reopenPractice(p) })
          : !isPast(p)
          ? h("button", { class: "btn sm", text: "Cancel " + what(p), onclick: () => cancelPractice(p) })
          : null,
        !hasAny ? h("button", { class: "btn sm", text: "Delete", onclick: () => deletePractice(p) }) : null,
      ),
    ),
    p.cancelled
      ? h(
        "div",
        { class: "msg warn" },
        h("b", { text: "Cancelled" }),
        p.fee > 0 ? "Everyone who paid by card was refunded in full." : "Everyone was taken off the list.",
      )
      : null,
    isPast(p) && rows.length
      ? h("small", {
        class: "muted",
        text: "Attendance: " + came + " attended · " + missed + " no-show" + (missed === 1 ? "" : "s") +
          ". Tap No-show for anyone who wasn't there.",
      })
      : null,
    invited.length
      ? h(
        "div",
        { class: "row wrap" },
        h("small", { text: "Invited:" }),
        invited.map((i) =>
          h(
            "span",
            { class: "chip" },
            pname(i.user_id) + " ",
            h("button", {
              class: "x",
              "aria-label": "Remove invite for " + pname(i.user_id),
              text: "×",
              onclick: () =>
                act(
                  () => q(sb.from("invites").delete().eq("practice_id", p.id).eq("user_id", i.user_id)),
                  "Invite removed.",
                ),
            }),
          )
        ),
      )
      : null,
    rows.length
      ? rows.map((s) => {
        const pr = S.profiles[s.user_id] || {};
        const chip = isOwed(s)
          ? ["Owes " + money(s.amount_cents), "bad"]
          : s.status === "waitlist"
          ? ["Waitlist", "warn"]
          : s.status === "pending"
          ? [(s.amount_cents ? "Paying" : "Claiming") + " (held)", "warn"]
          : s.paid_via === "stripe"
          ? ["Paid " + money(s.amount_cents), "good"]
          : ({
            membership: ["Member", "blue"],
            manual: ["Marked paid", "good"],
            comp: ["Complimentary", "blue"],
            credit: ["Credit", "blue"],
            credit_account: ["Account credit", "good"],
            teamup: ["Booked in TeamUp", "blue"],
          })[s.paid_via] || ["Free", "blue"];
        const ns = rosterBySignup[s.id]?.no_shows ?? (s.no_show ? 1 : 0),
          pro = pr.pronouns && pr.pronouns !== "Prefer not to answer" ? " (" + pr.pronouns + ")" : "";
        const warn = S.usawWarn[s.id];
        return h(
          "div",
          { class: "mrow", "data-k": "signup:" + s.id },
          h(
            "div",
            { class: "who" },
            h("b", { text: pname(s.user_id) + pro }),
            h(
              "span",
              {},
              h("span", { class: "chip " + chip[1], text: chip[0] }),
              " ",
              h("span", { class: "chip", text: roleName(s.role) }),
              s.no_show ? [" ", h("span", { class: "chip bad", text: "No-show" })] : null,
            ),
          ),
          h("small", {
            text: [
              pr.phone,
              pr.emergency_name
                ? "Emergency: " + pr.emergency_name +
                  (pr.emergency_relationship ? " (" + pr.emergency_relationship + ")" : "") +
                  (pr.emergency_phone ? " " + pr.emergency_phone : "")
                : "",
              pr.usaw_number ? "USAWP " + pr.usaw_number + (pr.usaw_expires ? " exp " + pr.usaw_expires : "") : "",
              ns ? ns + " no-show" + (ns > 1 ? "s" : "") : "",
            ].filter(Boolean).join(" · ") || pr.email || "",
          }),
          pr.medical_notes ? h("small", { class: "medical", text: "Medical: " + pr.medical_notes }) : null,
          notesBits({ allergies: pr.allergies, staff_note: rosterBySignup[s.id]?.staff_note }),
          capLine(rosterBySignup[s.id]),
          usawRosterLine(pr.usaw_status, warn, pr.usaw_expires, p),
          h(
            "div",
            { class: "btns" },
            s.status !== "confirmed"
              ? h("button", {
                class: "btn sm",
                text: "Mark paid",
                onclick: () =>
                  act(() => rpc("coach_mark_paid", { p_signup: s.id }), "Marked paid.", { updateRoster: true }),
              })
              : null,
            isOwed(s) ? owedButtons(s.id, !!pr.card_charge_ok_at, pname(s.user_id)) : null,
            isPast(p) && s.status === "confirmed"
              ? h("button", {
                class: "btn sm",
                "data-k": "no-show:" + s.id,
                text: s.no_show ? "Undo no-show" : "No-show",
                onclick: () =>
                  act(() => rpc("coach_set_no_show", { p_signup: s.id, p_value: !s.no_show }), null, {
                    updateRoster: true,
                  }),
              })
              : null,
            s.stripe_payment_intent
              ? h("a", {
                class: "btn sm",
                href: stripeUrl(s.stripe_payment_intent),
                target: "_blank",
                rel: "noopener",
                text: "Stripe",
              })
              : null,
            !isPast(p) || s.added_by
              ? h("button", { class: "btn sm", text: "Remove", onclick: () => removePlayer(s) })
              : null,
          ),
        );
      })
      : h("small", { text: "No signups yet." }),
  );
}
// 027: allergies and the staff-only note (with TeamUp's notes), under the medical note on every roster.
function notesBits(s) {
  return [
    s.allergies ? h("small", { class: "medical", text: "Allergies: " + s.allergies }) : null,
    s.staff_note ? h("small", { class: "staff-note", text: "Staff note: " + s.staff_note }) : null,
  ];
}
// A player's ranked cap numbers. Tournaments only: staff_roster sends them for events and never for other sessions.
const capLine = (s) =>
  s?.cap_numbers?.length
    ? h("small", { class: "cap-numbers", text: "Cap numbers, in order: " + s.cap_numbers.join(", ") })
    : null;
// 027: a practice's roster as a spreadsheet, and the emails of everyone going, for coaches and admins.
const ROSTER_HEAD = [
  "First name",
  "Last name",
  "Pronouns",
  "Role",
  "Status",
  "Paid",
  "Checked in",
  "Team",
  "Phone",
  "Email",
  "Allergies",
  "Medical notes",
];
const CAP_HEAD = ["Cap 1st choice", "Cap 2nd choice", "Cap 3rd choice"];
function rosterPaid(s) {
  if (s.owes_cents) return "Owes " + money(s.owes_cents);
  if (s.status !== "confirmed") return "";
  return ({
    stripe: "Paid",
    membership: "Member",
    manual: "Marked paid",
    comp: "Complimentary",
    credit: "Credit",
    teamup: "Booked in TeamUp",
    credit_account: "Account credit",
  })[s.paid_via] || "Free";
}
function rosterTools(rows, p, copyOk = true) {
  if (!rows.length) return null;
  const going = rows.filter((s) => s.status === "confirmed"), caps = p.kind === "event";
  const csv = () =>
    downloadCsv(
      "sf-tsunami-roster-" + pacificDate(p.start) + ".csv",
      caps ? [...ROSTER_HEAD, ...CAP_HEAD] : ROSTER_HEAD,
      rows.map((
        s,
      ) => [
        s.first_name,
        s.last_name,
        s.pronouns && s.pronouns !== "Prefer not to answer" ? s.pronouns : "",
        roleName(s.role),
        s.status === "waitlist"
          ? "Waitlist" + (s.place ? " #" + s.place : "")
          : s.status === "pending"
          ? "Held"
          : "Going",
        rosterPaid(s),
        s.checked_in_at ? "Yes" : "",
        s.team || "",
        s.phone,
        s.email,
        s.allergies,
        s.medical_notes,
        ...(caps ? CAP_HEAD.map((_, i) => s.cap_numbers?.[i] ?? "") : []),
      ]),
    );
  return h(
    "div",
    { class: "btns roster-tools" },
    h("button", { class: "btn sm", text: "Download roster", onclick: csv }),
    copyOk
      ? h("button", { class: "btn sm", text: "Copy emails", onclick: () => copyEmails(going.map((s) => s.email)) })
      : null,
  );
}
// Coaches (attendance only, migration 024): who's coming, with what matters at the pool, and no-shows afterwards.
// Comes from staff_roster(), which gives coaches exactly these details and nothing about payments beyond what is owed.
export function staffBlock(p) {
  const rows = (S.staffRows || []).filter((s) => s.practice_id === p.id)
    .sort((a, b) =>
      (a.status === "waitlist") - (b.status === "waitlist") ||
      (a.role > b.role ? 1 : a.role < b.role ? -1 : ms(a.created_at) - ms(b.created_at))
    );
  const going = rows.filter((s) => s.status === "confirmed");
  const missed = going.filter((s) => s.no_show).length;
  const nm = (s) => ((s.first_name || "") + " " + (s.last_name || "")).trim() || "Someone";
  return h(
    "div",
    { class: "manage" },
    h(
      "div",
      { class: "row between" },
      h("span", { class: "eyebrow", text: "Roster and attendance" }),
      h("small", { class: "muted", text: plural(going.length, "player") }),
      planButton(p),
      !p.cancelled && !isPast(p) && p.kind !== "event" && isStaff()
        ? h("button", { class: "btn sm", text: "Pool closure", onclick: () => cancelPractice(p, true) })
        : null,
    ),
    rosterTools(rows, p),
    isPast(p) && going.length
      ? h("small", {
        class: "muted",
        text: "Attendance: " + (going.length - missed) + " attended · " + plural(missed, "no-show") +
          ". Tap No-show for anyone who wasn't there.",
      })
      : null,
    rows.length
      ? rows.map((s) => {
        const chip = s.owes_cents
          ? ["Owes " + money(s.owes_cents), "bad"]
          : s.status === "waitlist"
          ? ["Waitlist" + (s.place ? " #" + s.place : ""), "warn"]
          : s.status === "pending"
          ? ["Paying (held)", "warn"]
          : ({
            stripe: ["Paid", "good"],
            membership: ["Member", "blue"],
            manual: ["Marked paid", "good"],
            comp: ["Complimentary", "blue"],
            credit: ["Credit", "blue"],
            credit_account: ["Account credit", "good"],
            teamup: ["Booked in TeamUp", "blue"],
          })[s.paid_via] || ["Free", "blue"];
        const pro = s.pronouns && s.pronouns !== "Prefer not to answer" ? " (" + s.pronouns + ")" : "";
        return h(
          "div",
          { class: "mrow", "data-k": "signup:" + s.signup_id },
          h(
            "div",
            { class: "who" },
            h("b", { text: nm(s) + pro }),
            h(
              "span",
              {},
              h("span", { class: "chip " + chip[1], text: chip[0] }),
              " ",
              h("span", { class: "chip", text: roleName(s.role) }),
              s.team ? [" ", teamChip(s.team)] : null,
              birthdayText(s, p) ? [" ", h("span", { class: "chip bday", text: birthdayText(s, p) })] : null,
              s.checked_in_at ? [" ", h("span", { class: "chip good", text: "Checked in" })] : null,
              s.no_show ? [" ", h("span", { class: "chip bad", text: "No-show" })] : null,
            ),
          ),
          h("small", {
            text: [
              s.phone,
              s.emergency_name
                ? "Emergency: " + s.emergency_name +
                  (s.emergency_relationship ? " (" + s.emergency_relationship + ")" : "") +
                  (s.emergency_phone ? " " + s.emergency_phone : "")
                : "",
              s.no_shows ? plural(s.no_shows, "no-show") : "",
            ].filter(Boolean).join(" · "),
          }),
          s.medical_notes ? h("small", { class: "medical", text: "Medical: " + s.medical_notes }) : null,
          notesBits(s),
          capLine(s),
          usawRosterLine(s.usaw_status, s.warning, s.usaw_expires, p),
          isPast(p) && s.status === "confirmed"
            ? h(
              "div",
              { class: "btns" },
              h("button", {
                class: "btn sm",
                "data-k": "no-show:" + s.signup_id,
                text: s.no_show ? "Undo no-show" : "No-show",
                onclick: () =>
                  act(() => rpc("coach_set_no_show", { p_signup: s.signup_id, p_value: !s.no_show }), null, {
                    updateRoster: true,
                  }),
              }),
            )
            : null,
        );
      })
      : h("small", { text: "No signups yet." }),
  );
}
function inviteForm(p) {
  const v = { email: "" };
  const close = modal([
    h("h3", { text: "Invite to " + label(p) }),
    h("p", {
      class: "muted",
      text:
        "They can sign up even if this is invite only, limited to certain tiers, or not open to them yet. It does not add spots.",
    }),
    h(
      "label",
      { class: "f" },
      "Their email",
      h("input", {
        type: "email",
        id: "i_email",
        oninput: (e) => {
          v.email = e.target.value;
        },
      }),
    ),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", {
        class: "btn primary",
        text: "Invite",
        onclick: () => {
          close();
          act(
            () => rpc("coach_invite", { p_practice: p.id, p_email: v.email }),
            (n) => "Invited " + (n || v.email) + ". They see it next time they open the app.",
          );
        },
      }),
    ),
  ]);
}
// Someone showed up without signing up: once the session has started, a coach adds them. Their membership,
// Complimentary plan or a credit covers it as usual; otherwise the coach says how they pay.
function addPlayerForm(p) {
  const v = { user: null, role: "field", how: "owe" };
  const revision = sessionRevision;
  let timer, searchVersion = 0;
  const results = h("div", { class: "list picks", id: "ap_results", "aria-live": "polite" });
  const picked = h("div", { id: "ap_picked" });
  const cardOpt = h("input", {
    type: "radio",
    name: "ap_how",
    value: "card",
    onchange: () => {
      v.how = "card";
    },
  });
  const cardNote = h("small", { class: "muted" });
  const name = (x) => (x.first_name + " " + x.last_name).trim() || x.email;
  const drawPicked = () => {
    fill(
      picked,
      v.user
        ? h("div", { class: "msg" }, h("b", { text: name(v.user) }), " " + v.user.email)
        : h("small", { class: "muted", text: "Search for the player by name or email." }),
    );
    const card = !!v.user?.card_charge_ok;
    cardOpt.disabled = !card;
    if (!card && v.how === "card") {
      v.how = "owe";
      owe.checked = true;
    }
    cardNote.textContent = v.user && !card ? " (they haven't allowed coach charges)" : "";
  };
  const search = (input) => {
    clearTimeout(timer);
    const version = ++searchVersion, query = input.value.trim();
    v.user = null;
    drawPicked();
    fill(results);
    if (query.length < 2) return;
    add(results, h("small", { class: "muted", text: "Searching…" }));
    timer = setTimeout(async () => {
      const found = await rpc("coach_find_walk_in_players", { p_practice: p.id, p_query: query }).catch(() => null);
      if (!results.isConnected || revision !== sessionRevision || version !== searchVersion || !isAdmin()) return;
      if (!found?.length) {
        fill(
          results,
          h("small", {
            class: "muted",
            text: found ? "Nobody matches. They need an account first." : "Could not search for players. Try again.",
          }),
        );
        return;
      }
      fill(
        results,
        ...found.map((person) =>
          h(
            "button",
            {
              class: "li pick",
              type: "button",
              onclick: () => {
                v.user = person;
                fill(results);
                drawPicked();
              },
            },
            h("b", { text: name(person) }),
            h("small", { text: " " + person.email }),
          )
        ),
      );
    }, 180);
  };
  const owe = h("input", {
    type: "radio",
    name: "ap_how",
    value: "owe",
    checked: true,
    onchange: () => {
      v.how = "owe";
    },
  });
  const close = modal([
    h("h3", { text: "Add someone to " + label(p) }),
    h("p", {
      class: "muted",
      text:
        "For someone who showed up without signing up. Their membership, Complimentary plan or a credit covers it as usual.",
    }),
    h(
      "label",
      { class: "f" },
      "Player",
      h("input", {
        type: "search",
        id: "ap_search",
        autocomplete: "off",
        maxlength: 254,
        oninput: (e) => search(e.target),
      }),
    ),
    results,
    picked,
    p.goalieCap > 0
      ? h(
        "label",
        { class: "f" },
        "Played as",
        h(
          "select",
          {
            id: "ap_role",
            onchange: (e) => {
              v.role = e.target.value;
            },
          },
          h("option", { value: "field", text: "Field" }),
          h("option", { value: "goalie", text: "Goalie" }),
        ),
      )
      : null,
    h(
      "fieldset",
      { class: "f" },
      h("legend", { text: "If they have to pay " + money(p.fee == null ? (S.settings.drop_in_cents || 0) : p.fee) }),
      h("label", { class: "check" }, owe, h("span", { text: "They owe it: they get a Pay link in the app" })),
      h("label", { class: "check" }, cardOpt, h("span", { text: "Charge their saved card now" }), cardNote),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "radio",
          name: "ap_how",
          value: "manual",
          onchange: () => {
            v.how = "manual";
          },
        }),
        h("span", { text: "They paid another way (cash, Venmo)" }),
      ),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "radio",
          name: "ap_how",
          value: "waive",
          onchange: () => {
            v.how = "waive";
          },
        }),
        h("span", { text: "No charge" }),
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
          if (!v.user) {
            toast("Pick the player first.", true);
            return;
          }
          const u = v.user, how = v.how;
          close();
          act(async () => {
            const r = await rpc("coach_add_player", {
              p_practice: p.id,
              p_user: u.id,
              p_role: v.role,
              p_how: how === "card" ? "owe" : how,
            });
            if (how === "card" && r.via === "owe") {
              try {
                return { ...r, charged: await fn("charge-saved-card", { signup_id: r.signup_id }) };
              } catch (e) {
                return { ...r, chargeError: e.message };
              }
            }
            return r;
          }, (r) => addedMessage(r));
        },
      }),
    ),
  ]);
  drawPicked();
}
function addedMessage(r) {
  const who = "Added " + (r.name || "them");
  if (r.chargeError) {
    return {
      text: who + ". The card did not go through: " + r.chargeError + " They owe " + money(r.amount) + ".",
      err: true,
    };
  }
  if (r.charged && r.charged.credit) return who + ". Paid from their account credit.";
  if (r.charged) {
    return who + " and charged " + money(r.charged.amount) + (r.charged.card ? " to their " + r.charged.card : "") +
      ".";
  }
  return ({
    membership: who + ". Covered by their membership" + (r.plan ? " (" + r.plan + ")" : "") + ".",
    comp: who + " (Complimentary).",
    credit: who + ". Used one of their credits.",
    free: who + ". No charge.",
    manual: who + ", marked paid.",
    owe: who + ". They owe " + money(r.amount) +
      " and see a Pay button in the app. Copy Pay link sends it to them directly.",
  })[r.via] || who + ".";
}
function owedButtons(signupId, card, name) {
  return [
    card ? h("button", { class: "btn sm", text: "Charge card", onclick: () => chargeCard(signupId, name) }) : null,
    h("button", {
      class: "btn sm",
      text: "Copy Pay link",
      onclick: () => copyText(payLink(signupId), "Pay link copied. Send it to " + name + "."),
    }),
    h("button", {
      class: "btn sm",
      text: "Mark paid",
      onclick: () => act(() => rpc("coach_mark_paid", { p_signup: signupId }), "Marked paid."),
    }),
    h("button", { class: "btn sm ghost", text: "Waive", onclick: () => waiveOwed(signupId, name) }),
  ];
}
async function chargeCard(signupId, name) {
  if (
    !(await ask(
      "Charge " + name + "'s saved card?",
      "They allowed coach charges, and they get an email receipt from Stripe.",
      "Charge",
    ))
  ) return;
  act(
    () => fn("charge-saved-card", { signup_id: signupId }),
    (r) =>
      r.credit
        ? "Paid from their account credit."
        : "Charged " + money(r.amount) + (r.card ? " to their " + r.card : "") + ".",
  );
}
async function waiveOwed(signupId, name) {
  if (await ask("Waive what " + name + " owes?", "They stay on the list and pay nothing.", "Waive")) {
    act(() => rpc("coach_waive_owed", { p_signup: signupId }), "Waived.");
  }
}
// For Google Groups or Gmail: one list, comma-separated, to paste into Bcc.
async function copyEmails(list) {
  const emails = [...new Set(list.filter(Boolean))];
  if (!emails.length) {
    toast("No emails to copy yet.", true);
    return;
  }
  const text = emails.join(", ");
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied " + emails.length + " email" + (emails.length === 1 ? "" : "s") + ". Paste them into Bcc.");
  } catch (_) {
    const close = modal([
      h("h3", { text: emails.length + " email" + (emails.length === 1 ? "" : "s") }),
      h("p", { class: "muted", text: "Select all and copy, then paste into Bcc." }),
      h("textarea", { readOnly: true, id: "emails_out", text, rows: 6 }),
      h("div", { class: "row end" }, h("button", { class: "btn", text: "Close", onclick: () => close() })),
    ]);
  }
}
async function removePlayer(s) {
  const paid = s.status === "confirmed" && s.paid_via === "stripe";
  if (
    !(await ask(
      "Remove " + pname(s.user_id) + "?",
      "They lose their spot and the next person in line moves up." +
        (paid ? " Their " + money(s.amount_cents) + " payment is refunded." : ""),
      "Remove",
      true,
    ))
  ) return;
  act(
    () => fn("cancel-signup", { signup_id: s.id, force_refund: true }),
    (r) => r.message || (r.refunded ? "Removed and refunded." : "Removed."),
    { updateRoster: true },
  );
}
/* ---------- coach tools: Practices, Members, Payments, Setup ---------- */
// Four groups in one row (gold star plan F30). A group with one section opens it; the others open a short list.
const COACH_GROUPS = [
  ["Today", [["practices", "Practices"]]],
  ["People", [["members", "Members"], ["usawp", "USA Water Polo"], ["teamup", "TeamUp"], ["club", "Club records"]]],
  ["Money", [["payments", "Payments"], ["reports", "Reports"]]],
  ["Setup", [["setup", "Setup"]]],
];
// Coach tools' code loads only for coaches and admins (when their role is known), or when someone opens coach tools or
// check-in, so a player's phone never downloads it. The controllers below are set once it has loaded.
export let scheduling,
  coachPayments,
  coachReports,
  coachMembers,
  coachCheckin,
  coachSetup,
  coachData,
  coachLoad = null;
export const coachLoaded = () => !!coachData;
export function loadCoach() {
  return coachLoad ??= Promise.all([
    import("./coach-members.js?v=__BUILD__"),
    import("./coach-payments.js?v=__BUILD__"),
    import("./coach-reports.js?v=__BUILD__"),
    import("./coach-checkin.js?v=__BUILD__"),
    import("./coach-setup.js?v=__BUILD__"),
    import("./coach-practices.js?v=__BUILD__"),
    import("./practice-scheduling.js?v=__BUILD__"),
  ]).then(([members, payments, reports, checkin, setup, practices, sched]) => {
    createCoachTools({ members, payments, reports, checkin, setup, scheduling: sched });
    coachData = {
      readCoachMembers: members.readCoachMembers,
      readCoachPayments: payments.readCoachPayments,
      readCoachSetup: setup.readCoachSetup,
      loadCoachPractices: practices.loadCoachPractices,
      renderCoachPractices: practices.renderCoachPractices,
    };
  }).catch((e) => {
    coachLoad = null;
    throw e;
  });
}
// The USA Water Polo import is used about once a month, so its code (and the CSV reader) loads only when its tab opens.
export let coachUsawp = null, usawpLoad = null;
export function loadUsawp() {
  return usawpLoad ??= import("./coach-usawp.js?v=__BUILD__").then((mod) => {
    coachUsawp = mod.createCoachUsawp({ act, ask, isBusy: () => busy, currentUser: () => S.session?.user.id });
    return mod;
  }).catch((e) => {
    usawpLoad = null;
    throw e;
  });
}
// Club records are opened a few times a month, so their code waits for the tab too.
export let coachClub = null, clubLoad = null;
export function loadClub() {
  return clubLoad ??= import("./coach-club.js?v=__BUILD__").then((mod) => {
    coachClub = mod.createCoachClub({ act, ask, modal, render });
    return mod;
  }).catch((e) => {
    clubLoad = null;
    throw e;
  });
}
// The TeamUp import is only for the switch from TeamUp, so its code loads when its tab opens too.
export let coachTeamUp = null, teamUpLoad = null;
export function loadTeamUp() {
  return teamUpLoad ??= import("./coach-teamup.js?v=__BUILD__").then((mod) => {
    coachTeamUp = mod.createCoachTeamUp({
      currentUser: () => S.session?.user.id,
      act,
      ask,
      modal,
      render,
      toast,
      setBusy,
      isBusy: () => busy,
      invalidateTeamUp: () => {
        S.tu = null;
      },
      finishUpload: () => {
        setBusy(false);
        S.tu = null;
        S.editing = false;
        return refresh({ replace: true });
      },
      readMembers: async () => {
        if (S.members !== null) return S.members;
        const revision = sessionRevision;
        const members = await coachData.readCoachMembers(S.membersDays).catch(() => []);
        if (revision !== sessionRevision || screenKey() !== "coach/teamup") return null;
        return S.members ??= members;
      },
    });
    return mod;
  }).catch((e) => {
    teamUpLoad = null;
    throw e;
  });
}
// The per-practice coach buttons can be tapped before the code has arrived: they wait for it.
const withCoach =
  (go) => (
    ...args
  ) => (coachLoaded()
    ? go(...args)
    : loadCoach().then(() => go(...args), () =>
      toast("Couldn't load coach tools. Check your connection and try again.", true)));
const cancelPractice = withCoach((p, urgentOnly) => scheduling.cancelPractice(p, urgentOnly));
export function dismissClubAlert(id) {
  act(() => rpc("coach_dismiss_club_alert", { p_alert: id }), "Pool closure alert dismissed.");
}
const deletePractice = withCoach((p) => scheduling.deletePractice(p));
const reopenPractice = withCoach((p) => scheduling.reopenPractice(p));
const practiceForm = withCoach((p, kind) =>
  scheduling.practiceForm(p, kind, {
    settings: S.settings || {},
    venues: S.venues,
    tiers: S.tiers,
    locked: !!p && S.coachSignups.some((s) => s.practice_id === p.id),
  })
);
const practiceScheduleDialog = (edit) =>
  scheduling.practiceScheduleDialog(edit, {
    practices: S.practices,
    settings: S.settings,
    venues: S.venues,
    now: S.now,
  });

const setupTab = () =>
  coachSetup.view({
    settings: S.settings,
    tiers: S.tiers,
    agreements: S.agreements,
    venues: S.venues,
    profiles: S.profiles,
  }, S.setupData);

function createCoachTools(mods) {
  scheduling = mods.scheduling.createPracticeScheduling({
    act,
    ask,
    modal,
    tiersEnabled: () => featureOn("tiers"),
    what,
    onSaved: async (message) => {
      toast(message);
      await refresh({ replace: true });
    },
  });
  coachPayments = mods.payments.createCoachPayments({
    act,
    modal,
    render,
    toast,
    owedButtons,
    invalidatePayments: () => {
      S.paymentsList = null;
    },
    invalidateMembers: () => {
      S.members = null;
    },
  });

  coachReports = mods.reports.createCoachReports({
    act,
    modal,
    render,
    refresh,
    toast,
    stripeMode: cfg.stripeMode,
    kindName: (kind) => KIND[kind] || kind,
    invalidate: () => {
      S.rep = null;
    },
    isCurrent: (report) => isAdmin() && screenKey() === "coach/reports" && S.rep === report,
  });

  coachMembers = mods.members.createCoachMembers({
    act,
    ask,
    modal,
    render,
    toast,
    copyEmails,
    isAdmin,
    tiersEnabled: () => featureOn("tiers"),
    invalidateMembers: () => {
      S.members = null;
    },
    changeDays: (days) => {
      S.membersDays = days;
      S.members = null;
      render();
      refresh();
    },
    openPackRefund: coachPayments.packRefundDialog,
    openActivity: coachReports.showActivity,
  });

  coachCheckin = mods.checkin.createCoachCheckin({
    act,
    ask,
    modal,
    render,
    renderRows: () => render({ updateCheckin: true }),
    toast,
    setBusy,
    isBusy: () => busy,
    now: () => S.now,
    refereesOn: () => featureOn("referee_program"),
    isCurrent: (c) => S.view === "checkin" && S.ci === c && isStaff(),
    currentUser: () => S.session?.user.id,
    renderAtTop: () => {
      S.toTop = true;
      render();
    },
    dropInCents: () => S.settings?.drop_in_cents || 0,
    isStaff,
    isStaffRole,
    isAdmin,
    twoStepPanel,
    label,
    what,
    roleName,
    hue,
    initials,
    addedMessage,
    checkinOpen,
    checkinOpens,
    checkinMinutes: CHECKIN_MIN,
    hasTeams,
    teamOf,
    teamChip,
    birthdayText,
  });

  coachSetup = mods.setup.createCoachSetup({ act, ask, modal, pname, featureOn, now: () => S.now });
}

export function coachNav() {
  const link = ([k], text) =>
    h("a", {
      href: "#coach" + (k === "practices" ? "" : "/" + k),
      "aria-current": S.coachTab === k ? "page" : null,
      text,
    });
  const clubOn = featureOn("voting_standing") || featureOn("compliance_tracker");
  return h(
    "nav",
    { class: "tabs coach-tabs", "aria-label": "Coach tools" },
    COACH_GROUPS.map(([name, sections]) =>
      sections.length === 1 ? link(sections[0], name) : dropList(
        name,
        sections.some(([k]) => k === S.coachTab),
        sections.filter(([k]) => k !== "club" || clubOn).map((x) => link(x, x[1])),
      )
    ),
  );
}

export function coachView() {
  if (isStaffRole() && !isStaff()) {
    return [h("a", { href: "#practices", class: "link", text: "← Practices" }), twoStepPanel()];
  }
  if (!isStaff()) {
    return [
      h("a", { href: "#practices", class: "link", text: "← Practices" }),
      h("div", { class: "empty", text: "Coach tools are for coaches. Ask an admin if you need access." }),
    ];
  }
  if (isCoachOnly()) {
    return [
      h("a", { href: "#practices", class: "link", text: "← Practices" }),
      h("p", {
        class: "muted",
        text: "Rosters, with no-show marking, are under each practice (Roster and attendance).",
      }),
      ...(S.rep && S.rep.weeks ? coachReports.attendanceView(S.rep) : [loading("Loading…")]),
    ];
  }
  const body = S.coachTab === "members"
    ? coachMembers.view({
      members: S.members,
      days: S.membersDays,
      now: S.now,
      tiers: S.tiers,
    })
    : S.coachTab === "payments"
    ? coachPayments.view({
      paymentsList: S.paymentsList,
      failedPayments: S.failedPayments,
      coachOwed: S.coachOwed,
      now: S.now,
    })
    : S.coachTab === "reports"
    ? coachReports.view(S.rep)
    : S.coachTab === "teamup"
    ? (coachTeamUp ? coachTeamUp.view(S.tu) : [loading("Loading…")])
    : S.coachTab === "usawp"
    ? (coachUsawp ? coachUsawp.view(S.usawp) : [loading("Loading…")])
    : S.coachTab === "club"
    ? (coachClub ? coachClub.view(S.club) : [loading("Loading…")])
    : S.coachTab === "setup"
    ? setupTab()
    : practicesTab();
  const bad = S.problems.filter((x) => x.level === "bad").length;
  const banner = bad && S.coachTab !== "reports"
    ? h(
      "div",
      { class: "banner bad", role: "status" },
      h("span", { text: plural(bad, "problem") + " " + (bad === 1 ? "needs" : "need") + " a look. " }),
      h("a", { href: "#coach/reports", text: "Open Reports", onclick: coachReports.showProblems }),
    )
    : null;
  return [h("a", { href: "#practices", class: "link", text: "← Practices" }), coachNav(), banner, ...body].filter(
    Boolean,
  );
}

function practicesTab() {
  const { practices, coachSignups, refundIssues, now } = S;
  return coachData.renderCoachPractices({ practices, coachSignups, refundIssues, now }, {
    act,
    stripeUrl,
    practiceForm,
    practiceScheduleDialog,
    openFocus: () =>
      import("./coach-focus.js?v=__BUILD__").then((m) => m.openFocus({ act, modal, now: S.now }))
        .catch(() => toast("Couldn't open the monthly focus. Try again.", true)),
    openRoster: (id) => {
      S.open[id] = true;
      S.manage[id] = true;
      S.tab = "all";
      S.focus = id;
    },
  });
}
