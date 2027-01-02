// @ts-check
// The app's shared state and the small helpers every screen uses: who is signed in and what they may do, practice
// labels and timings, the busy flag, toasts and dialogs, and the plain database reads. Nothing here draws a screen
// or decides a rule: the database decides (see docs/architecture.md).
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { dialogOpened, showProblem } from "./problems.js?v=__BUILD__";
import { savedSignIn, WAITING } from "./saved-schedule.js?v=__BUILD__";
import {
  add,
  COHORTS,
  F,
  fill,
  h,
  ms,
  pacificDate,
  PRACTICE_TYPES,
  requiredAgreement,
  upcomingTime,
  usawPrompting,
} from "./view-helpers.js?v=__BUILD__";

// Which published version this is. When Cloudflare Pages publishes the site, .github/workflows/pages.yml stamps the
// commit into BUILD, the file addresses in index.html and imports, and version.txt. Local copies keep the placeholder
// and skip the version check.
export const BUILD = "__BUILD__";
export const STAMPED = /^[0-9a-f]{7,40}$/.test(BUILD);
// ?debug=1 in the address adds a diagnostic log (site/debug.js) for problems we can't reproduce. Nothing extra loads
// otherwise.
if (/[?&]debug=1(&|$)/.test(location.search)) {
  const s = document.createElement("script");
  s.src = "debug.js?v=" + BUILD;
  document.head.appendChild(s);
}
export const cfg = window.TSUNAMI_CONFIG || {};
export const $ = (s) => document.querySelector(s);

// What the app and its sections are called, beside each section's plain name (sectionName). Change one here and it changes
// on every screen. The app's name is also in index.html, offline.html and manifest.webmanifest, and a test compares them.
export const APP_NAME = "The Pod";
const SECTION_NAMES = {
  practices: "Home Pool",
  training: "The Swell",
  tournaments: "High Tide",
  team: "The Current", // news and events
  club: "The Bridge", // Club tools
};
/** @param {keyof typeof SECTION_NAMES} section */
export const sectionName = (section) => h("span", { class: "section-name", text: SECTION_NAMES[section] });
// The top of a section's page: its plain name, its other name, and its drawing (styles.css, .section-top).
/** @param {string} plain @param {keyof typeof SECTION_NAMES} section */
export const sectionTitle = (plain, section) =>
  h("h2", { class: "page-title section-top " + section }, plain + " ", sectionName(section));

export const S = {
  session: null,
  door: null, // what they may open: "open", "bootcamp" or "waiting" for approval (my_door; front-door.js)
  me: null,
  settings: null,
  practices: [],
  roster: {},
  counts: {},
  mine: {},
  myHistory: [],
  allPractices: false, // a new player asked for the whole list, not only the first few
  openCards: {}, // practices opened from their row to the full card (rowCard)
  came: null, // how many practices they have been to, once something has asked (readIntro, today-card.js)
  team: null, // what the Team page shows (team.js)
  allNeeds: false, // every row of the "needs you" area, not only the first few
  stretched: null, // the practice whose stretch they opened (practices-view.js), so it stops being suggested
  justIn: null, // the signup just confirmed (youreIn), for its "You're in!" (practice-card.js); gone on leaving the page
  plays: null, // the plays they may see and each practice's plan (my_plays)
  planId: null, // the practice whose plan is open (practice-plan.js)
  planPractice: null,
  pastPlans: null, // plans of practices that are over (past-plans.js)
  pastNews: null, // announcements whose last day is over (past-news.js)
  pastPlanId: null, // the one that is open
  skillId: null, // the skill a link asked for (skills.js)
  seasonYear: null,
  playId: null, // the play that is open on the Plays page
  play: null,
  goTo: null, // the section of the Account page to open at
  prices: {},
  membership: null,
  accountData: null,
  setupData: null,
  venues: [],
  coachSignups: [],
  refundIssues: [],
  profiles: {},
  nextClubEvent: null,
  intro: null, // draws "What you can do here" for someone new (sign-in-view.js)
  toConfirm: null, // practices where someone who didn't check in may have come (staff_attendance_to_confirm)
  splish: null, // the Splish event
  seasonal: null, // seasonal.js, once something it dresses up for is on
  news: null, // draws the pinned team news on Practices (team-news.js)
  tiers: [],
  agreements: [],
  accepted: {},
  invites: {},
  coachInvites: [],
  members: null,
  membersDays: 90,
  paymentsList: null,
  coachTab: "practices",
  view: "practices",
  tab: "all",
  open: {},
  manage: {},
  menu: false,
  now: Date.now(),
  readyScreen: null,
  err: null,
  confirming: null,
  teamupLinked: null,
  paymentRequired: false,
  practicePayments: [],
  refundCredits: {}, // card refunds the club gave as account credit instead, by signup
  managedPractices: [],
  authMode: "signin",
  signUpSent: null,
  recovery: false,
  aal: null,
  aalNext: null,
  mfa: { factors: null, enrolling: null },
  tu: null,
  usawp: null,
  club: null,
  usawWarn: {},
  rep: null,
  problems: [],
};
// Feature switches (Club tools, Setup, Features): settings.features holds the ones an admin has changed, and these are
// how the rest start. The same list as feature_defaults() in the database, which refuses changes to a feature that is off.
export const FEATURE_DEFAULTS = Object.freeze({
  tiers: false,
  voting_standing: true,
  compliance_tracker: true,
  club_notices: false,
  incident_reporting: true,
  member_feedback: false,
  financial_aid_signpost: true,
  new_player_dropin_cap: false,
  attrition_radar: true,
  referee_program: false,
  practice_plans: true,
  club_events: false,
  volunteer_ledger: false,
  off_stripe_ledger: false,
  self_service_pause: false,
  alumni_mode: false,
  waitlist_intake: false,
  tournaments_igla: false,
  comeback_practice: false,
  superlatives: false,
  award_jar: false,
  after_practice: false,
  board_page: false,
  cases_to_claude: false,
});
export const featureOn = (key, settings = S.settings) => settings?.features?.[key] ?? FEATURE_DEFAULTS[key] ?? false;
// "contact the board", linked to the form that reaches it when the form is on.
export const contactBoard = () =>
  featureOn("member_feedback") ? h("a", { href: "#feedback", text: "contact the board" }) : "contact the board";
// The way back from a page Team opens. Safety and conduct also opens without signing in, and Team doesn't.
export const backToTeam = () =>
  h("a", {
    href: canOpen("team") ? "#team" : "#",
    class: "link",
    text: canOpen("team") ? "← Team" : "← Back",
  });

/* ---------- who can open what ---------- */
// Everything is behind sign-in except these addresses and what's under them (James, January 1, 2027). One line for each
// kind of visitor, so another kind, such as someone waiting for approval, gets a line here and in visitor(). null opens
// everything. This only decides what the app shows: what anyone can read is up to the database, so a new kind of visitor
// needs its rules there too.
const OPEN = [
  "new-player",
  "safety",
  "at-home/trans",
  "visit",
  "reset-password",
  // front-door.js
  "im-new",
  "played-before",
  "visiting",
  "bootcamp",
];
/** @type {Record<string, string[] | null>} */
const OPEN_TO = {
  signedOut: [...OPEN, "sign-in", "set-up"],
  // An account no admin has approved yet (20270107300000_approval_door.sql). Anything else shows them front-door.js.
  waiting: OPEN,
  signedIn: null,
};
// Remembered on this device, so someone waiting doesn't see other pages for a moment each time, or with no connection.
export function keepDoor() {
  try {
    if (S.session && S.door === "waiting") localStorage.setItem(WAITING, S.session.user.id);
    else if (S.door || !S.session) localStorage.removeItem(WAITING);
  } catch (_) { /* no storage: my_door says so again */ }
}
/** @param {any} session */
export function lastDoor(session) {
  try {
    return session && localStorage.getItem(WAITING) === session.user.id ? "waiting" : null;
  } catch (_) {
    return null;
  }
}
export const isWaiting = () => !!S.session && S.door === "waiting" && !S.me?.closed_at;
const visitor = () => isWaiting() ? "waiting" : S.session || savedSignIn() ? "signedIn" : "signedOut";
export function canOpen(address = location.hash.slice(1)) {
  const open = OPEN_TO[visitor()];
  return !open || open.some((x) => address === x || address.startsWith(x + "/"));
}
// The page someone asked for before signing in. Signing in on that page needs no help, but the link in a confirmation or
// reset email opens the app at its front door, so the address is kept on this device for a day.
const WANTED = "tsunami.wanted";
// Read as the app opens, too: when the email opens a second tab, the first one signs in as well and may take it first.
let asked = readWanted();
/** @returns {{ hash?: string, at?: number }} */
function readWanted() {
  try {
    return JSON.parse(localStorage.getItem(WANTED) || "{}");
  } catch (_) {
    return {};
  }
}
export const wantsPage = () => !canOpen() && /^#(?!practices$)[\w-]+(\/[\w.-]+)*$/.test(location.hash);
export function keepWanted() {
  try {
    if (wantsPage()) localStorage.setItem(WANTED, JSON.stringify({ hash: location.hash, at: Date.now() }));
    else if (location.hash === "#practices") takeWanted();
  } catch (_) { /* no storage: they land on Practices */ }
}
/** Once. @returns {string} */
export function takeWanted() {
  const kept = readWanted(), { hash = "", at = 0 } = kept.hash ? kept : asked;
  asked = {};
  try {
    localStorage.removeItem(WANTED);
  } catch (_) { /* no storage: nothing was kept */ }
  return Date.now() - at < 864e5 ? hash : "";
}
export let busy = false;
// While something is saving, buttons are off. That shows through a class on #app, switched on and off directly, not
// through each button's disabled attribute: the page doesn't redraw while someone is typing (so their text stays put),
// so a button turned off by the last redraw stayed off after a failed save, and the first tap on it once they had fixed
// the field did nothing (found walking through sign-up as a new player). Two saves at once are refused by act() itself.
export function setBusy(on) {
  busy = on;
  const app = document.getElementById("app");
  if (!app) return;
  app.classList.toggle("busy", on);
  if (on) app.setAttribute("aria-busy", "true");
  else app.removeAttribute("aria-busy");
}

/* ---------- time and money ---------- */
export function rel(ms) {
  const d = Math.max(0, ms - S.now),
    days = Math.floor(d / 864e5),
    hrs = Math.floor(d % 864e5 / 36e5),
    mins = Math.max(1, Math.floor(d % 36e5 / 6e4));
  return days ? days + "d " + hrs + "h" : hrs ? hrs + "h " + mins + "m" : mins + "m";
}
// one list (e.g. Olympic Club): no field/goalie split
export const roleName = (r, p) => (r === "goalie" ? "Goalie" : p && p.goalieCap === 0 ? "Spot" : "Field");

// A short confirmation at the foot of the screen. An error goes beside what was tapped, and stays (problems.js).
export function toast(t, err) {
  if (err) {
    showProblem(t);
    return;
  }
  const n = h("div", { class: "toast", text: t });
  fill($("#toast"), n);
  setTimeout(() => n.remove(), 4200);
}
// What the app is doing, at the foot of the screen from the tap until there is an answer: act({ doing }) clears it.
export const working = (t) => fill($("#toast"), h("div", { class: "toast working", text: t }));
export const doneWorking = () => document.querySelector("#toast .working")?.remove();
// Off to Stripe. The words stay up while its page loads; act() is told, by LEAVING, to leave them there.
export const LEAVING = Symbol("leaving");
export function leaveFor(url) {
  location.assign(url);
  setTimeout(doneWorking, 15000);
  addEventListener("pageshow", doneWorking, { once: true }); // Back from Stripe can show this page as it was left
  return LEAVING;
}
/* ---------- loading ---------- */
export const normPractice = (r) => ({
  id: r.id,
  title: r.title,
  address: r.address,
  start: ms(r.starts_at),
  end: ms(r.ends_at),
  fieldCap: r.field_cap,
  goalieCap: r.goalie_cap,
  fee: r.fee_cents,
  opensAt: ms(r.opens_at),
  cancelBy: ms(r.cancel_by),
  note: r.note,
  neighborNote: r.neighbor_note || "",
  cancelled: r.cancelled,
  kind: r.kind || "practice",
  name: r.name || "",
  fullRefundBy: ms(r.full_refund_by) || ms(r.cancel_by),
  latePct: r.late_refund_pct == null ? 0 : r.late_refund_pct,
  refundPolicy: r.refund_policy || "standard",
  eligibility: r.eligibility || "everyone",
  eligibleTiers: r.eligible_tiers || [],
  opensByTier: r.opens_by_tier !== false,
  types: r.types || [],
  cohort: r.cohort || null,
  cohortRule: r.cohort_limit || null, // on the schedule for visitors; signed in, it is in S.settings
  raw: r,
});
export const KIND = {
  practice: "practice",
  event: "event",
  olympic_club: "Olympic Club session",
  bootcamp: "bootcamp",
};
export const typeNames = (p) => p.types.map((x) => PRACTICE_TYPES[x]).filter(Boolean);
// A cohort's day (20270104010000). The database applies the rule; this only says whose day it is.
export const cohortDay = (p) => {
  if (!p.cohort) return null;
  const rule = p.cohortRule || S.settings?.cohort_days;
  return COHORTS[p.cohort] + (rule === "only" ? " only" : rule === "first" ? " first" : " day");
};
export const isEvent = (p) => p.kind === "event";
export const named = (p) => p.kind !== "practice"; // events, Olympic Club and bootcamps can have their own name
export const label = (p) => (named(p) && p.name ? p.name : p.title);
export const what = (p) => KIND[p.kind] || "practice";
// When signups open for me: my tier's window, from my_prices (an invite opens it now).
export function opensFor(p) {
  const pr = S.prices[p.id];
  if (pr && pr.opens_at) {
    const t = Date.parse(pr.opens_at);
    return isNaN(t) ? 0 : t;
  }
  return p.opensAt;
}
export const problemOf = (p) => {
  const pr = S.prices[p.id];
  return pr && pr.problem && pr.problem !== "Signups have not opened yet." ? pr.problem : null;
};
export const tierName = (id) => {
  const t = S.tiers.find((x) => x.id === id);
  return t ? t.name : "?";
};
// New players must accept the payment agreement; for current players the database says whether it's still a choice.
export const mustAgree = (a) => requiredAgreement(a) && (a.kind !== "payment" || S.paymentRequired);
export const missingAgreements = () => S.agreements.filter((a) => mustAgree(a) && !S.accepted[a.id]);
// Keep in step with Supabase, Authentication, Sign In / Providers, Email, Minimum password length.
export const MIN_PASSWORD = 10;
// Why a new password can't be used, or null: length, a lowercase and an uppercase letter and a number, and not leaked
// (site/password.js, which loads only when someone sets a password, so it costs the booking screen nothing).
export const passwordProblem = (pw) =>
  import("./password.js?v=__BUILD__").then((m) => m.passwordProblem(pw, MIN_PASSWORD));
// Staff levels (migration 024): admins run everything; coaches see rosters and attendance and mark no-shows.
// Either gets staff tools only after two-step sign-in in this session (aal2), like is_admin() and is_staff() in the
// database.
export const isStaffRole = () => !!(S.me && (S.me.role === "admin" || S.me.role === "coach"));
export const isStaff = () => isStaffRole() && S.aal === "aal2";
export const isAdmin = () => isStaff() && S.me.role === "admin";
export const isCoachOnly = () => isStaff() && S.me.role === "coach";
export const isPast = (p) => p.end < S.now;
// 028: a session can be booked until 3 days after it started (settings.late_booking_hours), or until its end if later.
export const bookingCloses = (p, settings = S.settings) =>
  Math.max(p.end, p.start + (settings.late_booking_hours ?? 72) * 36e5);
export const lateOpen = (p, settings = S.settings) => isPast(p) && !p.cancelled && S.now < bookingCloses(p, settings);

const REF_CACHE_MS = 60_000;
const refCache = new Map();
export const clearRefCache = () => {
  refCache.clear();
};
function cachedRead(key, load) {
  const hit = refCache.get(key);
  if (hit && Date.now() - hit.at < REF_CACHE_MS) return hit.promise;
  const promise = load().catch((err) => {
    if (refCache.get(key)?.promise === promise) refCache.delete(key);
    throw err;
  });
  refCache.set(key, { at: Date.now(), promise });
  return promise;
}

export const readSettings = () =>
  cachedRead("settings", () =>
    q(sb.from("settings").select("*").maybeSingle()).then(async (row) => {
      // Practice signups are in TeamUp: what to show instead of booking here (teamup-signups.js).
      S.teamup = row?.teamup_signups_at
        ? await import("./teamup-signups.js?v=__BUILD__").then((m) => m.readTeamup(row.teamup_url)).catch(() => null)
        : null;
      return row || {};
    }));
export const practiceCutoff = () => new Date(S.now - 21 * 864e5).toISOString();
export const readPractices = () =>
  q(
    sb.from("practices").select("*")
      .gte("ends_at", practiceCutoff()).order("starts_at"),
  ).then((rows) => rows.map(normPractice));
export const readPlans = () =>
  cachedRead("plans", () => q(sb.from("plans").select("*").order("sort").order("amount_cents")));
export const readVenues = () =>
  cachedRead("venues", () => q(sb.from("venues").select("*").order("sort").order("name")));
export const readTiers = () => cachedRead("tiers", () => q(sb.from("tiers").select("*").order("sort").order("name")));
export const readAgreements = () =>
  cachedRead("agreements", () => q(sb.from("current_agreements").select("*").order("kind")));
// The current agreements I'm covered for, keyed by agreement: the database decides when an earlier version still
// counts.
export const readAccepted = (uid) =>
  q(sb.from("agreement_status").select("agreement_id, accepted_version, accepted_at, on_trial").eq("user_id", uid))
    .then((rows) => Object.fromEntries(rows.map((a) => [a.agreement_id, a])));
export const readPayments = (uid) => sb.from("payments").select("*").eq("user_id", uid);
export const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));
export const DIRECTORY_COLUMNS = "id, email, first_name, last_name, role";
const ROSTER_PROFILE_COLUMNS = DIRECTORY_COLUMNS +
  ", phone, usaw_number, usaw_expires, usaw_status, emergency_name, emergency_relationship, emergency_phone, pronouns, medical_notes, allergies, card_charge_ok_at";
export async function readRosterProfiles(ids) {
  const batches = [];
  for (let start = 0; start < ids.length; start += 100) {
    batches.push(q(sb.from("profiles").select(ROSTER_PROFILE_COLUMNS).in("id", ids.slice(start, start + 100))));
  }
  return (await Promise.all(batches)).flat();
}
export const readCoachSignups = (ids, columns = "*") =>
  ids.length
    ? q(sb.from("signups").select(columns).in("practice_id", ids).in("status", ["pending", "confirmed", "waitlist"]))
    : [];

export function screenKey() {
  if (S.view === "coach") return "coach/" + S.coachTab;
  if (S.view === "checkin") return "checkin/" + S.ci?.id;
  if (S.view === "plan") return "plan/" + S.planId;
  if (S.view === "past-plans") return "past-plans/" + (S.pastPlanId || "");
  if (S.view === "season-plan") return "season-plan/" + (S.seasonYear || "");
  if (S.view === "plays") return "plays/" + (S.playId || "");
  return S.view;
}

// Which signed-in session the data on screen belongs to; a reply for an earlier one is dropped.
export let sessionRevision = 0;
export const nextSession = () => {
  sessionRevision++;
  clearRefCache();
};
export const isActive = (s) =>
  s.status === "confirmed" || s.status === "waitlist" || (s.status === "pending" && ms(s.hold_expires_at) > S.now);

/* ---------- derived state per practice ---------- */
export function build(p) {
  const rows = S.roster[p.id] || [], count = S.counts[p.id], o = {};
  for (const r of ["field", "goalie"]) {
    const listedGoing = rows.filter((x) => x.role === r && x.status !== "waitlist").sort((a, b) =>
      ms(a.created_at) - ms(b.created_at)
    );
    const listedWait = rows.filter((x) => x.role === r && x.status === "waitlist").sort((a, b) => a.place - b.place);
    const taken = r === "goalie" ? count?.goalie_taken : count?.field_taken;
    const waiting = r === "goalie" ? count?.goalie_waitlist : count?.field_waitlist;
    o[r] = {
      going: listedGoing,
      wait: listedWait,
      taken: Math.max(listedGoing.length, taken || 0),
      waiting: Math.max(listedWait.length, waiting || 0),
      cap: r === "goalie" ? p.goalieCap : p.fieldCap,
    };
  }
  const me = S.mine[p.id] || null;
  let mine = null;
  if (me) {
    mine = me.status === "waitlist" ? "wait" : me.status === "pending" ? "held" : "going";
  }
  return { ...o, me, mine, place: count?.my_waitlist_place || 0, total: o.field.taken + o.goalie.taken };
}
// Why names are missing. settings.roster_names decides who gets them, and the database leaves the rest out.
export const whyNoNames = () => ({
  been: "You'll see names after your first practice.",
  going: "You'll see names once you're going.",
}[S.settings?.roster_names] || "The club shows numbers here, not names.");
export const full = (b, r) => b[r].taken >= b[r].cap;

/* ---------- player actions ---------- */
// 20261222070000: while an admin has paused bookings and payments the database refuses these; say why without asking.
export const pausedNote = () =>
  S.settings && S.settings.bookings_paused_at
    ? "Bookings and payments are paused." +
      (S.settings.bookings_paused_note ? " " + S.settings.bookings_paused_note : "") + " Try again once they reopen."
    : "";
export function refuseIfPaused() {
  const why = pausedNote();
  if (why) throw new Error(why);
}
export const heldNeedsPay = (s) => (s.amount_cents || 0) > 0;
export const until = (msv) => upcomingTime(msv, S.now);
/* ---------- dialogs ---------- */
// A dialog. Escape and tapping outside act like its Close, Cancel or Keep button, Tab stays inside it,
// and focus goes back to whatever opened it.
let dialogs = 0;
const FOCUSABLE =
  "a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex='-1'])";
export function modal(content) {
  const opener = document.activeElement;
  const setInert = (on) => {
    for (const el of [document.querySelector("header.top"), $("#app")]) {
      if (el) el.inert = on;
    }
  };
  const close = () => {
    if (!back.isConnected) return;
    back.remove();
    if (!$("#modal").childNodes.length) {
      setInert(false);
      if (opener?.isConnected && "focus" in opener && typeof opener.focus === "function") opener.focus();
    }
  };
  const dismiss = () => {
    const keep = sheet.querySelector("[data-dismiss]") ||
      [...sheet.querySelectorAll("button")].find((b) =>
        /^(Close|Cancel|Keep|Keep my account|Not now)$/.test(b.textContent.trim())
      );
    if (keep) keep.click();
    else close();
  };
  const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true" }, content);
  const back = h("div", {
    class: "back",
    onclick: (e) => {
      if (e.target === back) dismiss();
    },
    onkeydown: (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        dismiss();
        return;
      }
      if (e.key !== "Tab") return;
      const all = [...sheet.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    },
  }, sheet);
  const title = sheet.querySelector("h3");
  if (title) {
    title.id = "dialog-title-" + ++dialogs;
    sheet.setAttribute("aria-labelledby", title.id);
  }
  dialogOpened(sheet);
  add($("#modal"), back);
  setInert(true);
  const f = back.querySelector("input,select,textarea,button");
  if (f) f.focus();
  else {
    sheet.tabIndex = -1;
    sheet.focus();
  }
  return close;
}
export function ask(title, body, ok, danger, no = "Keep") {
  return new Promise((res) => {
    const close = modal([
      h("h3", { text: title }),
      h("p", { text: body }),
      h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn ghost",
          "data-dismiss": "true",
          text: no,
          onclick: () => {
            close();
            res(false);
          },
        }),
        h("button", {
          class: "btn " + (danger ? "danger" : "primary"),
          text: ok,
          onclick: () => {
            close();
            res(true);
          },
        }),
      ),
    ]);
  });
}

// "Report a problem": a note to the coaches, with the screens and buttons that led up to it (site/errors.js).
export function reportProblem() {
  const text = h("textarea", { rows: 4, maxLength: 1000 });
  const send = h("button", {
    class: "btn primary",
    text: "Send",
    onclick: async () => {
      if (!text.value.trim()) {
        showProblem("Say what went wrong first.", "What went wrong?");
        return;
      }
      send.disabled = true;
      try {
        const about = window.TSUNAMI_ERRORS.about();
        const kept = await rpc("report_app_error", { p_kind: "note", p_message: text.value, p_place: "", ...about });
        close();
        toast(kept ? "Thanks. App admins can see it now." : "Too many reports today. Try again tomorrow.", !kept);
      } catch (_) {
        send.disabled = false;
        showProblem("That didn't send. Check your connection and try again.");
      }
    },
  });
  const close = modal([
    h("h3", { text: "Report a problem" }),
    h("label", { class: "f" }, "What went wrong?", text),
    h("p", {
      class: "sub",
      text:
        "App admins also get the screens you opened, the buttons you tapped, any errors and the kind of phone. They don't get your name, so add it if you'd like an answer. Don't include passwords, card numbers, or medical details.",
    }),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Cancel", onclick: () => close() }),
      send,
    ),
  ]);
  text.focus();
}
export const reportProblemButton = () =>
  h("button", { class: "linkish", text: "Report a problem", onclick: reportProblem });

// "Get help": beside an error that stopped someone, on the sign-in page and in Account (site/get-help.js).
export const getHelp = (happened = "", place = null) =>
  import("./get-help.js?v=__BUILD__").then((m) => m.getHelp(happened, place))
    .catch(() => toast("Couldn't load that. Check your connection and try again.", true));
export const getHelpButton = () => h("button", { class: "linkish", text: "Get help", onclick: () => getHelp() });

// Beside every mention of notifications: a tester took them for text messages, and "the app" for something to download.
export const notificationHelpButton = () =>
  h(
    "div",
    { class: "row" },
    h("button", {
      type: "button",
      class: "linkish",
      text: "How notifications work",
      onclick: async () => {
        try {
          (await import("./notification-help.js?v=__BUILD__")).notificationHelp();
        } catch (_) {
          toast("Couldn't load that. Check your connection and try again.", true);
        }
      },
    }),
  );

/* ---------- home-screen install ---------- */
export const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
// Initials circles: each color has at least 4.5:1 contrast with the white letters (WCAG AA).
const hues = ["#436e5b", "#294d3e", "#8a5200", "#6d5a41", "#8d3a2c", "#4a4a4a"];
// A steady color per person. TeamUp bookings carried onto a session have no account yet (user_id null): their
// name picks the color instead, and nothing here may throw, or the whole schedule fails to draw.
export const hue = (key) => hues[[...String(key || "")].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length];
export const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
// The picture beside a name: their photo or avatar (avatar.js, loaded after the page shows). A TeamUp booking without an
// account has initials. Hidden from screen readers, because the name is always there too.
let pictures = null, drawing;
// Two frames later, so the drawings never hold up the page or a holiday's banner.
const afterPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))));
/** @param {string | null} id @param {string} name @param {string} cls */
export function picture(id, name, cls) {
  const box = h("span", {
    class: cls + " pic",
    "aria-hidden": "true",
    style: "background:" + hue(id || name),
    "data-initials": id ? null : initials(name),
  });
  if (pictures && id) pictures.show(box, id);
  else if (id) {
    drawing ||= afterPaint().then(() => import("./avatar.js?v=__BUILD__"));
    drawing.then((m) => {
      pictures = m;
      m.show(box, id);
    }).catch(() => {
      drawing = null;
      box.dataset.initials = initials(name);
    });
  }
  return box;
}

/* ---------- Club tools ---------- */
export const stripeUrl = (pi) =>
  "https://dashboard.stripe.com/" + (cfg.stripeMode === "live" ? "" : "test/") + "payments/" + pi;
// A coach's roster line for a player whose USA Water Polo needs follow-up: the status when the export says it needs
// action, otherwise the expiry warning (which the database only gives when the date is before the session).
export const usawRosterLine = (status, warn, expires, p) =>
  usawPrompting(status)
    ? h("small", { class: "usaw-warn", text: "USA Water Polo: " + status + ". Follow up with them." })
    : warn
    ? h("small", {
      class: "usaw-warn",
      text: "USA Water Polo expires " + (expires || "?") + ", before this " + what(p) + ". Follow up with them.",
    })
    : null;
export const pname = (id) => {
  const p = S.profiles[id];
  return p ? ((p.first_name + " " + p.last_name).trim() || p.email) : "Player";
};

/* ---------- check-in at the pool (migration 026) ---------- */
// The database decides who can check in and when: from 30 minutes before the start until a day after the end (coaches),
// or until the end (players with the pool code). CHECKIN_MIN only words the screen.
export const CHECKIN_MIN = 30;
// Our cap colors: [key, name, background, text]
const TEAMS = [
  ["blue", "Blue", "#1f5fd6", "#ffffff"],
  ["white", "White", "#ffffff", "#0b1d2e"],
  ["orange", "Orange", "#ef7b25", "#111111"],
  ["black", "Black", "#111111", "#ffffff"],
  ["brown", "Brown", "#7a4a26", "#ffffff"],
  ["green", "Green", "#17803d", "#ffffff"],
];
export const hasTeams = (p) => p.kind !== "olympic_club" && p.raw.team_colors?.length >= 2;
export const teamOf = (k) => TEAMS.find((t) => t[0] === k);
export const checkinOpens = (p) => p.start - CHECKIN_MIN * 6e4;
export const checkinOpen = (p) => !p.cancelled && S.now >= checkinOpens(p) && S.now <= p.end + 864e5;
// The card's check-in button shows from a day before (teams are picked 60-90 minutes ahead) until a day after.
export const checkinShown = (p) => !p.cancelled && S.now >= p.start - 864e5 && S.now <= p.end + 864e5;
export function teamChip(k, prefix) {
  const t = teamOf(k);
  if (!t) return null;
  return h("span", {
    class: "chip team" + (k === "white" ? " white" : ""),
    style: "background:" + t[2] + ";color:" + t[3],
    text: (prefix || "") + t[1],
  });
}
// Only within 7 days of the session, and never the year (staff_roster gives days from the session).
export function birthdayText(s, p) {
  if (s.birthday_days == null) return null;
  const day = p.start + s.birthday_days * 864e5, md = (x) => F(x, { month: "numeric", day: "numeric" });
  return md(day) === md(S.now)
    ? "Birthday today"
    : "Birthday " + F(day, { weekday: "short", month: "short", day: "numeric" });
}

// Days until the player's own birthday, for their birthday week (seasonal.js). A February 29 birthday is February 28 in
// other years.
export function daysToMyBirthday() {
  const born = S.me?.birthday;
  if (!born) return null;
  const today = pacificDate(S.now), year = Number(today.slice(0, 4));
  const on = (y) => {
    const leap = new Date(Date.UTC(y, 2, 0)).getUTCDate() === 29;
    return Date.parse(y + "-" + (born.slice(5) === "02-29" && !leap ? "02-28" : born.slice(5)));
  };
  const from = Date.parse(today);
  return Math.round(((on(year) < from ? on(year + 1) : on(year)) - from) / 864e5);
}
// The birthday and the six days before it.
export const isMyBirthdayWeek = () => {
  const days = daysToMyBirthday();
  return days !== null && days < 7;
};

export const isOwed = (s) => s.status === "confirmed" && !!s.owed_since && !s.paid_via;
export const payLink = (id) =>
  ((S.settings && S.settings.site_url) || location.origin).replace(/\/$/, "") + "/?pay=" + id;
export async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch (_) {
    const close = modal([
      h("h3", { text: "Copy this" }),
      h("textarea", { readOnly: true, id: "copy_out", text, rows: 3 }),
      h("div", { class: "row end" }, h("button", { class: "btn", text: "Close", onclick: () => close() })),
    ]);
  }
}
