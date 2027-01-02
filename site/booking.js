// @ts-check
// What a tap on a practice does (taking a spot, paying, switching, canceling, checking in, saving it to a calendar), and the
// "needs you" list at the top of the schedule. The database decides every one; these pass on what it answers.
import {
  ask,
  build,
  cfg,
  full,
  heldNeedsPay,
  isPast,
  label,
  leaveFor,
  missingAgreements,
  modal,
  mustAgree,
  named,
  pausedNote,
  refuseIfPaused,
  roleName,
  S,
  sessionRevision,
  toast,
  until,
  what,
  working,
} from "./app-state.js?v=__BUILD__";
import { fn, rpc } from "./supabase-client.js?v=__BUILD__";
import { add, agreementName, countWord, F, getAppCtx, h, money, ms, pacificDate } from "./view-helpers.js?v=__BUILD__";

// The app's frozen startup helpers (bound once in app.js via initAppCtx).
const act = (...a) => getAppCtx().act(...a);
const render = (...a) => getAppCtx().render(...a);

// Its "You're in!" shows on the practice's page. "show" opens that page, when the tap was somewhere else.
export function youreIn(signupId, show = false) {
  const news = S.justIn = { id: signupId, offer: null };
  const draw = (offer) => {
    if (S.justIn !== news) return;
    news.offer = offer;
    render({ updatePractices: true });
  };
  import("./just-booked.js?v=__BUILD__").then((m) => m.offer(() => draw(null))).then(draw).catch(() => {});
  const at = show && S.practices.find((p) => S.mine[p.id]?.id === signupId);
  if (at && S.practiceId !== at.id) location.hash = "#practice-" + at.id;
}
export async function startCheckout(signupId, practiceId) {
  refuseIfPaused();
  const price = S.prices[practiceId];
  working(price && price.credit >= price.amount ? "Paying with your credit…" : "Opening secure checkout…");
  const r = await fn("create-checkout", { signup_id: signupId });
  if (r.paid) youreIn(signupId);
  if (r.paid) return "Paid from your account credit. You're in."; // 029: no Checkout needed
  return leaveFor(r.url);
}

// first: what to save before the spot is asked for (first-spot.js).
export function claim(p, role, show, first) {
  act(
    async () => {
      refuseIfPaused();
      await first?.();
      const s = await rpc("claim_spot", { p_practice: p.id, p_role: role });
      if (s.status === "pending") return await startCheckout(s.id, p.id);
      if (s.status === "waitlist") {
        return "She's full. You're on the " + role + " waitlist. If a spot opens you get first chance at it.";
      }
      youreIn(s.id, show);
      return {
        membership: "You're in. Covered by your membership.",
        comp: "You're in (Complimentary).",
        credit: "You're in. Paid with a credit.",
        credit_account: "Paid from your account credit. You're in.",
      }[s.paid_via] || "You're in.";
    },
    (m) => m,
    { doing: full(build(p), role) ? "Joining the waitlist…" : "Saving your spot…" },
  );
}
// "Same as last Tuesday?" (F46): the next open practice for someone who went to one on that weekday in each of the last
// three weeks, the latest at the same place. The practices loaded go back 21 days, which is just enough. Only a shortcut:
// booking it is the same claim_spot as tapping the tile, so the database still decides.
export const quietBookingReminders = () => ["break", "social_only"].includes(S.me?.member_status);
// Booked again after 60 days away (my_season's back): in "You're in!" as it happens, then a quiet line until they've been.
export const WELCOME = "Look who it is.";
export const welcomeBack = () =>
  !!S.season?.back && S.practices.some((p) => !p.cancelled && !isPast(p) && S.mine[p.id]?.status === "confirmed");
// A spot opened for you and your membership, Complimentary plan or a credit covers it: claim it before the window ends.
export const claimHeld = (s, show) =>
  act(
    async () => {
      refuseIfPaused();
      try {
        await rpc("claim_held_spot", { p_signup: s.id });
      } catch (error) {
        // What covered it went to another booking since it was offered: pay for it instead.
        if (!/needs payment/.test(error.message)) throw error;
        return await startCheckout(s.id, s.practice_id);
      }
      youreIn(s.id, show);
      return "You're in.";
    },
    (m) => m,
    { doing: "Saving your spot…" },
  );
// In the last minutes before the start an open spot goes to whoever claims it first (settings.open_claim_minutes).
export const firstToClaim = (p) =>
  p.start > S.now && p.start - S.now <= (S.settings?.open_claim_minutes ?? 30) * 60_000;
export const openForMe = (p) => {
  const s = S.mine[p.id];
  return !S.teamup?.url && s?.status === "waitlist" && firstToClaim(p) && !p.cancelled && !(S.owed || []).length &&
    !S.bookingErrors?.counts && !full(build(p), s.role);
};
export const claimOpen = (s, show) =>
  act(
    async () => {
      refuseIfPaused();
      const now = await rpc("claim_open_spot", { p_signup: s.id });
      if (now.status === "pending") return await startCheckout(s.id, s.practice_id);
      youreIn(s.id, show);
      return "You're in.";
    },
    (m) => m,
    { doing: "Saving your spot…" },
  );
// A reminder before each practice, sent by the database (queue_practice_reminders). Off until the player picks a time.
const REMINDERS = [["", "Off"], [2, "2 hours before"], [4, "4 hours before"], [12, "12 hours before"], [
  24,
  "1 day before",
], [48, "2 days before"]];
export function reminderPicker(id) {
  const at = S.me?.practice_reminder_hours ?? "";
  return h(
    "label",
    { class: "f" },
    "Remind me",
    h("select", {
      id,
      onchange: (e) => {
        const hours = Number(e.target.value) || null;
        act(
          () => rpc("set_my_practice_reminder", { p_hours: hours }),
          hours
            ? "You'll get a reminder " + REMINDERS.find(([x]) => x === hours)[1] + " each practice."
            : "Practice reminders are off.",
        );
      },
    }, REMINDERS.map(([value, text]) => h("option", { value, text, selected: value === at }))),
  );
}
export const pay = (s) => act(() => startCheckout(s.id, s.practice_id), (m) => m);
export const switchRole = (s) =>
  act(() => {
    refuseIfPaused();
    return rpc("switch_role", { p_signup: s.id });
  }, "Switched to " + (s.role === "goalie" ? "field" : "goalie") + ".");

export async function cancelMine(s) {
  const revision = sessionRevision;
  let quote;
  try {
    quote = await rpc("my_cancellation_quote", { p_signup: s.id });
  } catch (_) {
    quote = null;
  }
  if (revision !== sessionRevision) return;
  if (quote && (!quote.text || !quote.status || quote.status === "cancelled")) {
    toast(quote?.text || "Couldn't check what you'd get back. Check your connection and try again.", true);
    return;
  }
  const wait = quote?.status === "waitlist", held = quote?.status === "pending";
  const details = quote?.text ||
    "Couldn't work out your refund. If you cancel, the club's refund rules still apply.";
  const ok = await ask(
    wait ? "Leave the waitlist?" : held ? "Give up this spot?" : "Cancel your spot?",
    details,
    wait ? "Leave waitlist" : "Cancel spot",
    true,
  );
  if (!ok || revision !== sessionRevision) return;
  act(
    () => fn("cancel-signup", { signup_id: s.id, ...(quote ? { quote } : {}) }),
    (r) =>
      r.message ||
      (r.refunded
        ? (r.refunded_cents
          ? "Spot canceled. " + money(r.refunded_cents) + " is on its way back to your card."
          : "Spot canceled. Your refund is on its way.")
        : "Spot canceled."),
  );
}

/* ---------- add to calendar ---------- */
const CAL_NEUTRAL_KEY = "tsunami_cal_neutral";
export function neutralCalendarTitle() {
  try {
    return localStorage.getItem(CAL_NEUTRAL_KEY) === "1";
  } catch (_) {
    return false;
  }
}
export function setNeutralCalendarTitle(on) {
  try {
    if (on) localStorage.setItem(CAL_NEUTRAL_KEY, "1");
    else localStorage.removeItem(CAL_NEUTRAL_KEY);
    return true;
  } catch (_) {
    return false;
  }
}
// One event per signup. Downloading it again after a coach changes the time updates it (same UID, higher SEQUENCE).
function calEvent(p, s) {
  const neutral = neutralCalendarTitle();
  const place = [p.title, p.address].filter(Boolean).join(", ");
  const seq = Math.floor((ms(p.raw.updated_at) || ms(p.raw.created_at) || 0) / 1000) % 2147483647;
  if (neutral) {
    return {
      neutral: true,
      title: "Pool",
      start: p.start,
      end: p.end,
      place,
      details: "",
      url: "",
      uid: s.id + "@pool.local",
      seq,
    };
  }
  const url = (cfg.siteUrl || location.origin + location.pathname).replace(/\/$/, "") + "/#practice-" + p.id;
  const role = p.goalieCap === 0
    ? ""
    : "You're signed up as " + (s.role === "goalie" ? "a goalie" : "a field player") + ". ";
  return {
    neutral: false,
    title: named(p) && p.name ? p.name + " · SF Tsunami" : "SF Tsunami " + what(p) + " · " + p.title,
    start: p.start,
    end: p.end,
    place,
    details: role + "To cancel or switch, open " + url,
    url,
    uid: s.id + "@" + (location.hostname || "tsunami"),
    seq,
  };
}
const icsDate = (msv) => new Date(msv).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (t) =>
  String(t || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// RFC 5545: lines longer than 75 bytes continue on the next line after a space.
function icsFold(line) {
  const enc = new TextEncoder();
  let out = "", n = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (n + b > 75) {
      out += "\r\n ";
      n = 1;
    }
    out += ch;
    n += b;
  }
  return out;
}
function icsFrom(e) {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    e.neutral ? "PRODID:-//Pool//Calendar//EN" : "PRODID:-//SF Tsunami//Practice signup//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    "UID:" + e.uid,
    "SEQUENCE:" + e.seq,
    "DTSTAMP:" + icsDate(Date.now()),
    "DTSTART:" + icsDate(e.start),
    "DTEND:" + icsDate(e.end),
    "SUMMARY:" + icsText(e.title),
    "LOCATION:" + icsText(e.place),
    e.details ? "DESCRIPTION:" + icsText(e.details) : null,
    e.url ? "URL:" + e.url : null,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter(Boolean).map(icsFold).join("\r\n") + "\r\n";
}
export function downloadIcs(p, s) {
  const e = calEvent(p, s);
  const url = URL.createObjectURL(new Blob([icsFrom(e)], { type: "text/calendar" }));
  const a = h("a", {
    href: url,
    download: (e.neutral ? "pool-" : "sf-tsunami-") + pacificDate(p.start) + ".ics",
  });
  add(document.body, a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export function googleCalUrl(p, s) {
  const e = calEvent(p, s);
  const params = {
    action: "TEMPLATE",
    text: e.title,
    dates: icsDate(e.start) + "/" + icsDate(e.end),
    location: e.place,
  };
  if (e.details) params.details = e.details;
  return "https://calendar.google.com/calendar/render?" + new URLSearchParams(params);
}
export function paymentConfirming(signup) {
  return S.confirming?.kind === "practice" &&
    (S.confirming.id === (signup.signup_id || signup.id) || S.confirming.id === signup.stripe_session_id);
}
// Pay what is owed from a practice card: one thing owed opens Checkout, several go to the list at the top.
export function payOwedButton() {
  const owed = (S.owed || []).filter((item) => !paymentConfirming(item));
  if (owed.length === 0) return null;
  if (owed.length === 1) {
    return h("button", {
      class: "btn sm",
      text: "Pay " + money(owed[0].amount),
      onclick: () => act(() => startCheckout(owed[0].signup_id), (r) => r),
    });
  }
  return h("button", {
    class: "btn sm",
    text: "See what you owe",
    // The list is on Schedule, which may still have to open.
    onclick: () => {
      S.allNeeds = true;
      if (S.practiceId) location.hash = "#practices";
      else render();
      const show = (tries = 20) => {
        const el = document.querySelector(".need.owed");
        if (!el) return tries && setTimeout(() => show(tries - 1), 50);
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.querySelector("button")?.focus({ preventScroll: true });
      };
      show();
    },
  });
}
// After practice, for a day: one tap for each skill the coach chose.
const focusNeeds = () =>
  S.practices.filter((p) => S.plays?.sessions?.[p.id]?.check).map((p) =>
    need(
      "focus:" + p.id,
      "",
      "How did practice go?",
      "Rate yourself on " + S.plays.sessions[p.id].skills.map((x) => x.title).join(", ") + ".",
      h("a", { class: "btn sm", href: "#practice-" + p.id + "/plan", text: "Rate" }),
    )
  );

// What is happening, with nothing to do about it.
export function statusBanners() {
  return [
    pausedNote()
      ? h("div", { class: "banner bad", id: "paused-banner", "data-k": "paused" }, h("span", { text: pausedNote() }))
      : null,
    S.confirming
      ? h(
        "div",
        { class: "banner info", "data-k": "confirming:" + S.confirming.kind + ":" + S.confirming.id },
        h("b", { text: S.confirming.kind === "member" ? "Confirming your membership…" : "Confirming payment…" }),
        "Confirming your payment with Stripe. This usually takes a few seconds.",
      )
      : null,
  ].filter(Boolean);
}

// The "needs you" area: everything waiting for the player in one list, most urgent first, each
// with one button. Up to three show; of more, two and a button for the rest, so the practices start on the first screen.
const NEEDS_SHOWN = 3;
const need = (key, cls, title, detail, button) =>
  h(
    "div",
    { class: "need" + (cls ? " " + cls : ""), "data-k": key },
    h("div", {}, h("b", { text: title }), " ", h("span", { text: detail })),
    button,
  );
// A button to one section of the Account page.
const toAccount = (section, text, about) =>
  h("a", {
    class: "btn sm",
    href: "#account",
    text,
    "aria-label": about ? text + ": " + about : null,
    onclick: () => {
      S.goTo = section;
    },
  });

function heldNeeds() {
  if (S.teamup?.url) return [];
  const owes = (S.owed || []).length > 0;
  return S.practices.map((p) => [p, S.mine[p.id]])
    .filter(([p, s]) =>
      s && s.status === "pending" && !p.cancelled && !isPast(p) && !S.bookingErrors?.owed && !paymentConfirming(s)
    )
    .sort((x, y) => ms(x[1].hold_expires_at) - ms(y[1].hold_expires_at))
    .map(([p, s]) => {
      const payIt = heldNeedsPay(s);
      return need(
        "held:" + s.id,
        "held",
        owes
          ? (s.promoted_at ? "A spot opened. " : "Your spot is held. ") + "Pay what you owe first, then " +
            (payIt ? "pay for" : "claim") + " it."
          : s.promoted_at
          ? (payIt ? "A spot opened, pay to claim it." : "A spot opened, claim it.")
          : "Finish paying to keep your spot.",
        (p.goalieCap === 0 ? "Spot" : roleName(s.role) + " spot") + " at " + label(p) + ", " +
          F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ". Held until " +
          until(ms(s.hold_expires_at)) + ".",
        owes
          ? payOwedButton()
          : payIt
          ? h("button", { class: "btn sm", text: "Pay " + money(s.amount_cents), onclick: () => pay(s) })
          : h("button", { class: "btn sm", text: "Claim spot", onclick: () => claimHeld(s, true) }),
      );
    });
}
const openNeeds = () =>
  S.practices.filter(openForMe).map((p) =>
    need(
      "open:" + p.id,
      "held",
      "A spot is open. The first to claim it gets it.",
      label(p) + ", " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ".",
      h("button", { class: "btn sm", text: "Claim spot", onclick: () => claimOpen(S.mine[p.id], true) }),
    )
  );
const owedNeeds = () =>
  (S.owed || []).filter((o) => !paymentConfirming(o)).map((o, i) =>
    need(
      "owed:" + o.signup_id,
      "bad owed",
      "You owe " + money(o.amount) + ".",
      i ? "For " + o.label + "." : "You were added to " + o.label + ". Pay it to sign up for more.",
      h("button", {
        class: "btn sm",
        text: "Pay " + money(o.amount),
        onclick: () => act(() => startCheckout(o.signup_id), (r) => r),
      }),
    )
  );
function membershipNeeds() {
  const m = S.membership || {}, out = [];
  if (m.status === "past_due" && m.stripe) {
    out.push(need(
      "past-due",
      "bad",
      "Your membership payment didn't go through.",
      m.active && m.covered_until
        ? "It covers practices until " + until(ms(m.covered_until)) + ". Update your card or bank account."
        : "It isn't covering practices until a payment goes through. Update your card or bank account.",
      toAccount("membership", "Fix it", "membership payment"),
    ));
  }
  // An Annual bought by bank whose payment failed days later: they left Checkout believing they had paid.
  if (m.bank_failed) {
    out.push(need(
      "bank-failed",
      "bad",
      "The bank payment for your " + (m.bank_failed.plan || "") + " membership didn't go through.",
      "So it hasn't started. Buy it again with a card or another bank account.",
      toAccount("membership", "Buy again", "membership"),
    ));
  }
  return out;
}
const inviteNeeds = () =>
  S.practices.filter((p) => S.invites[p.id] && !S.mine[p.id] && !p.cancelled && !isPast(p)).map((p) =>
    need(
      "invite:" + p.id,
      "",
      "You're invited:",
      label(p) + ", " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ".",
      h("a", { class: "btn sm", href: "#practice-" + p.id, text: "See it" }),
    )
  );
/** @param {any[]} [others] what else needs them @param {boolean} [fresh] they have never signed up for a practice */
export function needsYou(others = [], fresh = false) {
  const steps = setupSteps();
  // The welcome back card (lifecycle.js) already lists the agreements.
  const todo = steps.filter((x) => !x.done && !(S.lifecycle?.back && x.section === "agreements"));
  const rows = [
    ...heldNeeds(),
    ...openNeeds(),
    ...owedNeeds(),
    ...membershipNeeds(),
    ...others,
    ...(todo.length && isFirstRun()
      ? [firstRun(steps, fresh)]
      : todo.map((x) => need("setup:" + x.name, "", x.name + ".", "Needed before you can sign up.", x.button()))),
  ];
  // Two (or more) USA Water Polo memberships: only a pointer to the Account page. It never blocks booking, so it is not
  // a setup step.
  const choices = Array.isArray(S.me?.usaw_choice) ? S.me.usaw_choice.length : 0;
  if (choices && !quietBookingReminders()) {
    rows.push(need(
      "usawchoice",
      "",
      "USA Water Polo has " + countWord(choices) + " memberships for you.",
      "Which one is yours?",
      toAccount("usaw-choice", "Choose", "your USA Water Polo membership"),
    ));
  }
  if (!quietBookingReminders()) rows.push(...inviteNeeds());
  rows.push(...focusNeeds());
  if (!rows.length) return null;
  const more = rows.length > NEEDS_SHOWN ? rows.length - NEEDS_SHOWN + 1 : 0;
  const list = h(
    "section",
    { class: "needs", id: "needs-you", "aria-labelledby": "needs-title" },
    h("h2", { class: "eyebrow", id: "needs-title", text: "Needs you" }),
    S.allNeeds ? rows : rows.slice(0, rows.length - more),
    more > 0
      ? h("button", {
        class: "linkish",
        "data-k": "more-needs",
        "aria-expanded": String(!!S.allNeeds),
        text: S.allNeeds ? "Show less" : "Show " + more + " more",
        onclick: () => {
          S.allNeeds = !S.allNeeds;
          render();
        },
      })
      : null,
  );
  // One main button to a screen: the most urgent thing here. The same action on a practice card stays plain.
  list.querySelector(".btn")?.classList.add("primary");
  return list;
}

// What a player does on their Account page before they can sign up (the database checks the same things).
function setupSteps() {
  if (!S.me) return [];
  const missing = missingAgreements();
  const details = S.teamupLinked ? "Check the details we brought over from TeamUp" : "Fill in and confirm your details";
  return [
    {
      section: "details",
      name: details,
      done: !!S.me.profile_confirmed_at,
      button: () => toAccount("details", S.teamupLinked ? "Check" : "Fill in", "your details"),
    },
    ...S.agreements.filter(mustAgree).map((a) => ({
      section: "agreements",
      name: a.kind === "waiver" ? "Sign the waiver" : "Agree to the " + agreementName(a),
      done: !missing.includes(a),
      button: () => toAccount("agreements", "Read", agreementName(a)),
    })),
  ];
}
export const setupTodo = () => setupSteps().filter((x) => !x.done);
// Someone who finished setting up before a new version of an agreement came out has only that left: no checklist.
export function isFirstRun() {
  if (S.myHistory.length) return false;
  const confirmed = S.me.profile_confirmed_at;
  return !confirmed || missingAgreements().some((a) => ms(a.published_at) <= ms(confirmed));
}
// The first-run checklist: every step on one card, done or not. Until they have a spot it's one line, closed, so the
// schedule is what they see first.
function firstRun(steps, fresh) {
  const all = [{ name: "Create your account", done: true }, ...steps], left = steps.filter((x) => !x.done).length;
  const before = S.teamupLinked ? "before you sign up here" : "before your first practice";
  const list = h(
    "ol",
    {},
    all.map((x) =>
      h(
        "li",
        { class: x.done ? "done" : "", "data-k": "step:" + x.name },
        h("span", { class: "tick", "aria-hidden": "true", text: x.done ? "✓" : "" }),
        h("span", {}, x.name, x.done ? h("span", { class: "sr", text: " (done)" }) : null),
        x.done ? null : x.button(),
      )
    ),
  );
  return h(
    "details",
    { class: "first-steps", id: "first-run", open: !fresh || !!S.me.first_spot_at },
    h("summary", {}, h("h3", { text: (left === 1 ? "1 thing" : left + " things") + " to do " + before })),
    S.me.first_spot_at
      ? h("p", {
        text: "You need these before you get in the water, plus a current USA Water Polo membership. We can't check " +
          "you in without them. Never had a membership? Your Account page says how to start with a free trial.",
      })
      : null,
    list,
  );
}
export function selfCheckIn(p) {
  const v = { code: "" };
  const go = () => {
    act(
      () => rpc("self_check_in", { p_practice: p.id, p_code: v.code }),
      "You're checked in. Have a good " + what(p) + "!",
      { close },
    );
  };
  const close = modal([
    h("h3", { text: "Check in" }),
    h("p", { class: "muted", text: "Enter the 4-digit code from the person checking people in." }),
    h(
      "label",
      { class: "f" },
      "Pool code",
      h("input", {
        type: "text",
        id: "sc_code",
        inputmode: "numeric",
        autocomplete: "one-time-code",
        maxLength: 4,
        pattern: "[0-9]*",
        oninput: (e) => {
          v.code = e.target.value;
        },
        onkeydown: (e) => {
          if (e.key === "Enter") go();
        },
      }),
    ),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Check in", onclick: go }),
    ),
  ]);
}
