// SF Tsunami practice signup: browser app on supabase-js.
// Rendering is ported from prototype/artifact-index.html. Every signup, capacity, waitlist, membership and refund
// decision is made by the database (claim_spot, switch_role, cancel_signup_db, ...) or by the Edge Functions;
// this file only shows data and calls them.
import { refreshViewHandlers } from "./view-helpers.js?v=__BUILD__";
import { agreementName, createAccount, readAccount } from "./account.js?v=__BUILD__";
import { allRows, client as sb, fn, initializeSupabase, q, rpc, signOut } from "./supabase-client.js?v=__BUILD__";
import { countWord, downloadCsv, dt, F, h, money, ms, pacificDate, plural, range, tm, upcomingTime, usawPrompting } from "./view-helpers.js?v=__BUILD__";

// Which published version this is. When Cloudflare Pages publishes the site, .github/workflows/pages.yml stamps the
// commit into BUILD, the file addresses in index.html and imports, and version.txt. Local copies keep the placeholder
// and skip the version check.
const BUILD = "__BUILD__";
const STAMPED = /^[0-9a-f]{7,40}$/.test(BUILD);
// ?debug=1 in the address adds a diagnostic log (site/debug.js) for problems we can't reproduce. Nothing extra loads otherwise.
if (/[?&]debug=1(&|$)/.test(location.search)) { const s = document.createElement("script"); s.src = "debug.js?v=" + BUILD; document.head.appendChild(s); }
const cfg = window.TSUNAMI_CONFIG || {};
const $ = (s) => document.querySelector(s);

const S = {
  session: null, me: null, settings: null, practices: [], roster: {}, counts: {}, mine: {}, myHistory: [], prices: {}, membership: null,
  accountData: null, setupData: null, venues: [], coachSignups: [], refundIssues: [], profiles: {},
  tiers: [], agreements: [], accepted: {}, invites: {}, coachInvites: [], members: null, membersDays: 90,
  paymentsList: null, coachTab: "practices",
  view: "practices", tab: "all", open: {}, manage: {}, menu: false, now: Date.now(),
  readyScreen: null, err: null, confirming: null, teamupLinked: null, practicePayments: [], managedPractices: [], authMode: "signin", recovery: false,
  aal: null, aalNext: null, mfa: { factors: null, enrolling: null },
  tu: null, usawp: null, usawWarn: {},
  rep: null, problems: [],
};
// Tiers stay off until the team decides what they are (Dec 12). The database keeps them; the screens hide them.
const TIERS_ON = false;
let busy = false;
// While something is saving, buttons are off. That shows through a class on #app, switched on and off directly, not
// through each button's disabled attribute: the page doesn't redraw while someone is typing (so their text stays put),
// so a button turned off by the last redraw stayed off after a failed save, and the first tap on it once they had fixed
// the field did nothing (found walking through sign-up as a new player). Two saves at once are refused by act() itself.
function setBusy(on) {
  busy = on;
  const app = document.getElementById("app");
  if (!app) return;
  app.classList.toggle("busy", on);
  if (on) app.setAttribute("aria-busy", "true"); else app.removeAttribute("aria-busy");
}

/* ---------- time and money ---------- */
function rel(ms) {
  const d = Math.max(0, ms - S.now), days = Math.floor(d / 864e5), hrs = Math.floor(d % 864e5 / 36e5), mins = Math.max(1, Math.floor(d % 36e5 / 6e4));
  return days ? days + "d " + hrs + "h" : hrs ? hrs + "h " + mins + "m" : mins + "m";
}
const roleName = (r, p) => (r === "goalie" ? "Goalie" : p && p.goalieCap === 0 ? "Spot" : "Field"); // one list (e.g. Olympic Club): no field/goalie split

/* ---------- Supabase calls ---------- */
async function signOutHere(scope) {
  await account.alertsOff().catch(() => {});   // 033: a shared device stops getting this person's alerts
  await signOut(scope);
}

function toast(t, err) {
  const n = h("div", { class: "toast" + (err ? " err" : ""), text: t });
  $("#toast").replaceChildren(n);
  setTimeout(() => n.remove(), 4200);
}
async function act(work, ok, { updateRoster = false } = {}) {
  if (busy) return;
  setBusy(true); render({ updatePractices: updateRoster, updateCheckin: true });
  try {
    const r = await work();
    const t = ok ? (typeof ok === "function" ? ok(r) : ok) : null;
    if (t) toast(t.text || t, !!t.err);
  }
  catch (e) { toast(e.message || "Could not save. Try again.", true); }
  finally { setBusy(false); await refresh({ replace: true, updateRoster }); }
}

/* ---------- loading ---------- */
const normPractice = (r) => ({
  id: r.id, title: r.title, address: r.address, start: ms(r.starts_at), end: ms(r.ends_at), fieldCap: r.field_cap,
  goalieCap: r.goalie_cap, fee: r.fee_cents, opensAt: ms(r.opens_at), cancelBy: ms(r.cancel_by), note: r.note, cancelled: r.cancelled,
  kind: r.kind || "practice", name: r.name || "", fullRefundBy: ms(r.full_refund_by) || ms(r.cancel_by),
  latePct: r.late_refund_pct == null ? 0 : r.late_refund_pct, refundPolicy: r.refund_policy || "standard",
  eligibility: r.eligibility || "everyone", eligibleTiers: r.eligible_tiers || [], opensByTier: r.opens_by_tier !== false, raw: r,
});
const KIND = { practice: "practice", event: "event", olympic_club: "Olympic Club session", bootcamp: "bootcamp" };
const isEvent = (p) => p.kind === "event";
const named = (p) => p.kind !== "practice";              // events, Olympic Club and bootcamps can have their own name
const label = (p) => (named(p) && p.name ? p.name : p.title);
const what = (p) => KIND[p.kind] || "practice";
// When signups open for me: my tier's window, from my_prices (an invite opens it now).
function opensFor(p) {
  const pr = S.prices[p.id];
  if (pr && pr.opens_at) { const t = Date.parse(pr.opens_at); return isNaN(t) ? 0 : t; }
  return p.opensAt;
}
const problemOf = (p) => { const pr = S.prices[p.id]; return pr && pr.problem && pr.problem !== "Signups have not opened yet." ? pr.problem : null; };
const tierName = (id) => { const t = S.tiers.find((x) => x.id === id); return t ? t.name : "?"; };
const missingAgreements = () => S.agreements.filter((a) => a.kind !== "privacy" && !S.accepted[a.id]);   // the privacy policy is optional
// Keep in step with Supabase, Authentication, Sign In / Providers, Email, Minimum password length.
const MIN_PASSWORD = 10;
// Why a new password can't be used, or null: length, a lowercase and an uppercase letter and a number, and not leaked (site/password.js, which loads
// only when someone sets a password, so it costs the booking screen nothing).
const passwordProblem = (pw) => import("./password.js?v=__BUILD__").then((m) => m.passwordProblem(pw, MIN_PASSWORD));
// Staff levels (migration 024): admins run everything; coaches see rosters and attendance and mark no-shows.
// Either gets staff tools only after two-step sign-in in this session (aal2), like is_admin() and is_staff() in the database.
const isStaffRole = () => !!(S.me && (S.me.role === "admin" || S.me.role === "coach"));
const isStaff = () => isStaffRole() && S.aal === "aal2";
const isAdmin = () => isStaff() && S.me.role === "admin";
const isCoachOnly = () => isStaff() && S.me.role === "coach";
const isPast = (p) => p.end < S.now;
// 028: a session can be booked until 3 days after it started (settings.late_booking_hours), or until its end if later.
const bookingCloses = (p, settings = S.settings) => Math.max(p.end, p.start + (settings.late_booking_hours ?? 72) * 36e5);
const lateOpen = (p, settings = S.settings) => isPast(p) && !p.cancelled && S.now < bookingCloses(p, settings);

const readSettings = () => q(sb.from("settings").select("*").maybeSingle()).then((row) => row || {});
const practiceCutoff = () => new Date(S.now - 21 * 864e5).toISOString();
const readPractices = () => q(sb.from("practices").select("*")
  .gte("ends_at", practiceCutoff()).order("starts_at")).then((rows) => rows.map(normPractice));
const readPlans = () => q(sb.from("plans").select("*").order("sort").order("amount_cents"));
const readVenues = () => q(sb.from("venues").select("*").order("sort").order("name"));
const readTiers = () => q(sb.from("tiers").select("*").order("sort").order("name"));
const readAgreements = () => q(sb.from("current_agreements").select("*").order("kind"));
// The current agreements I'm covered for, keyed by agreement: the database decides when an earlier version still counts.
const readAccepted = (uid) => q(sb.from("agreement_status").select("agreement_id, accepted_version, accepted_at, on_trial").eq("user_id", uid))
  .then((rows) => Object.fromEntries(rows.map((a) => [a.agreement_id, a])));
const readPayments = (uid) => sb.from("payments").select("*").eq("user_id", uid);
const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));
const DIRECTORY_COLUMNS = "id, email, first_name, last_name, role";
const ROSTER_PROFILE_COLUMNS = DIRECTORY_COLUMNS + ", phone, usaw_number, usaw_expires, usaw_status, emergency_name, emergency_relationship, emergency_phone, pronouns, medical_notes, allergies, card_charge_ok_at";
async function readRosterProfiles(ids) {
  const batches = [];
  for (let start = 0; start < ids.length; start += 100) {
    batches.push(q(sb.from("profiles").select(ROSTER_PROFILE_COLUMNS).in("id", ids.slice(start, start + 100))));
  }
  return (await Promise.all(batches)).flat();
}
const readCoachSignups = (ids, columns = "*") => ids.length
  ? q(sb.from("signups").select(columns).in("practice_id", ids).in("status", ["pending", "confirmed", "waitlist"])) : [];

function screenKey() {
  if (S.view === "coach") return "coach/" + S.coachTab;
  if (S.view === "checkin") return "checkin/" + S.ci?.id;
  return S.view;
}

async function readIdentity(uid) {
  const [me, membership, level] = await Promise.all([
    q(sb.from("profiles").select("*").eq("id", uid).maybeSingle()), rpc("my_membership"),
    sb.auth.mfa.getAuthenticatorAssuranceLevel(),
  ]);
  return { me, membership, aal: level?.data?.currentLevel || null, aalNext: level?.data?.nextLevel || null };
}

// Only onboarding uses the legacy TeamUp response. Remember whether the details came from TeamUp for this sign-in.
const readTeamupLink = () => S.me && !S.me.profile_confirmed_at && S.teamupLinked === null
  ? rpc("my_teamup_history").then((rows) => !!rows?.length).catch(() => null) : S.teamupLinked;

const accountQueries = { readPlans, readTiers, readAgreements, readAccepted, readTeamupLink, readPayments };

async function readManagedPractices(managed) {
  if (!managed.length) return { managedPractices: [], staffRows: [], profiles: {}, coachSignups: [], coachInvites: [], usawWarn: {} };
  const roster = rpc("staff_roster", { p_practices: managed });
  if (!isAdmin()) return { staffRows: await roster || [], managedPractices: managed };
  const [staffRows, coachSignups, coachInvites, warnings, venues] = await Promise.all([
    roster, readCoachSignups(managed),
    q(sb.from("invites").select("*").in("practice_id", managed)),
    rpc("coach_usaw_warnings", { p_practices: managed }).catch(() => []), readVenues(),
  ]);
  const rosterIds = new Set(coachSignups.map((s) => s.user_id));
  const inviteIds = [...new Set(coachInvites.map((i) => i.user_id))].filter((id) => !rosterIds.has(id));
  const [profiles, inviteNames] = await Promise.all([
    readRosterProfiles([...rosterIds]),
    inviteIds.length ? allRows(() => sb.from("profiles").select(DIRECTORY_COLUMNS).in("id", inviteIds).order("id")) : [],
  ]);
  return { staffRows: staffRows || [], coachSignups, profiles: byId([...profiles, ...inviteNames]), coachInvites, venues,
    usawWarn: Object.fromEntries((warnings || []).map((w) => [w.signup_id, w.warning])), managedPractices: managed };
}

async function readPracticeScreen(uid, managed, opened, current) {
  const [settings, practices, tiers, agreements, accepted, invites, owed, teamupLinked] = await Promise.all([
    readSettings(), readPractices(), readTiers(), readAgreements(), readAccepted(uid),
    q(sb.from("invites").select("practice_id").eq("user_id", uid)), rpc("my_owed").catch(() => null), readTeamupLink(),
  ]);
  if (!current()) return {};
  const ids = practices.map((p) => p.id);
  const rosterIds = opened.filter((id) => ids.includes(id));
  const priceable = practices.filter((p) => !p.cancelled && (!isPast(p) || lateOpen(p, settings))).map((p) => p.id);
  const [rows, myHistory, prices, staff, counts] = await Promise.all([
    rosterIds.length ? allRows(() => sb.from("practice_roster").select("*").in("practice_id", rosterIds)
      .order("practice_id").order("role").order("created_at").order("user_id").order("display_name")).catch(() => null) : [],
    ids.length ? q(sb.from("signups").select("*").eq("user_id", uid).in("practice_id", ids)) : [],
    priceable.length ? rpc("my_prices", { p_practices: priceable }).catch(() => null) : {},
    readManagedPractices(isStaff() ? managed.filter((id) => ids.includes(id)) : []),
    ids.length ? allRows(() => sb.rpc("practice_card_summaries", { p_practices: ids }).order("practice_id")).catch(() => null) : [],
  ]);
  if (!current()) return {};
  const mine = Object.fromEntries(myHistory.filter(isActive).map((s) => [s.practice_id, s]));
  const paidIds = myHistory.filter((s) => s.paid_via === "stripe" && s.stripe_payment_intent).map((s) => s.stripe_payment_intent);
  const [practicePayments, myCode] = await Promise.all([
    paidIds.length ? q(readPayments(uid).in("stripe_id", paidIds)).catch(() => []) : [],
    Object.values(mine).some((s) => s.status === "pending" && heldNeedsPay(s)) ? rpc("my_discount_code").catch(() => null) : null,
  ]);
  const roster = rows ? Object.fromEntries(rosterIds.map((id) => [id, []])) : {};
  for (const row of rows || []) roster[row.practice_id].push(row);
  return { settings, practices, tiers, agreements, accepted, teamupLinked, owed: owed || [], invites: Object.fromEntries(invites.map((i) => [i.practice_id, true])),
    roster, counts: Object.fromEntries((counts || []).map((c) => [c.practice_id, c])), myHistory, mine, prices: prices || {}, practicePayments, myCode, ...staff,
    bookingErrors: { owed: owed === null, prices: prices === null, counts: counts === null, rosters: rows === null },
  };
}

const readCoachPractices = (current) => coachData.loadCoachPractices(current, {
  readPractices, readSettings, readVenues, readTiers, readCoachSignups,
});

const setupQueries = {
  readSettings, readVenues, readPlans, readTiers, readAgreements, byId,
  readStaff: () => q(sb.from("profiles").select(DIRECTORY_COLUMNS).in("role", ["coach", "admin"])),
  readEditor: (id) => q(sb.from("profiles").select(DIRECTORY_COLUMNS).eq("id", id).maybeSingle()),
};

async function readCoachScreen(tab, background, current) {
  if (isCoachOnly()) {
    return { rep: background && S.rep?.weeks ? S.rep : await coachReports.read(S.now, "attendance") };
  }
  if (!isAdmin()) return {};

  const problems = tab !== "reports" || (background && S.rep?.problems) ? rpc("coach_problems").catch(() => null) : null;
  let data;
  switch (tab) {
    case "reports":
      data = { rep: background && S.rep ? S.rep : await coachReports.read(S.now) };
      break;
    case "members": {
      const [members, tiers] = await Promise.all([coachData.readCoachMembers(S.membersDays), readTiers()]);
      data = { members, tiers };
      break;
    }
    case "payments":
      data = await coachData.readCoachPayments();
      break;
    case "setup":
      data = await coachData.readCoachSetup(current, setupQueries);
      break;
    case "teamup":
      data = { tu: await coachData.readCoachTeamUp(coachTeamUp.latestRun()) };
      break;
    case "usawp": {
      const mod = await loadUsawp();
      data = { usawp: await mod.readCoachUsawp(coachUsawp.latestRun()) };
      break;
    }
    default:
      data = await readCoachPractices(current);
  }
  const reported = await problems;
  if (reported && data.rep?.problems) data.rep = { ...data.rep, problems: reported };
  data.problems = reported || data.rep?.problems || S.problems;
  return data;
}

const checkinQueries = {
  readSettings, normPractice,
  readPractice: (id) => q(sb.from("practices").select("*").eq("id", id).gte("ends_at", practiceCutoff()).maybeSingle()),
};

let sessionRevision = 0, activeRefresh = null;
function refresh({ background = false, replace = false, updateRoster = false } = {}) {
  if (!sb || !S.authKnown) { render(); return Promise.resolve(); }
  const uid = S.session?.user.id, revision = sessionRevision;
  const screen = screenKey();
  const { view, coachTab, ci } = S;
  const managed = Object.keys(S.manage).filter((id) => S.manage[id]).sort();
  const opened = Object.keys(S.open).filter((id) => S.open[id]).sort();
  // Two entry points can ask for the same refresh. Match their screen and options, including any expanded tools.
  const key = JSON.stringify([revision, screen, view === "practices" ? [managed, opened] : [],
    view === "coach" ? [...(coachReports?.requestKey() || []), S.membersDays] : []]);
  if (!replace && activeRefresh?.key === key) return activeRefresh.promise;
  const request = { key };
  activeRefresh = request;
  const current = () => activeRefresh === request && revision === sessionRevision && screen === screenKey();
  S.now = Date.now();
  request.promise = (async () => {
    try {
      if (!uid) { await loadPublic(current); return; }
      const coachCode = view === "coach" || view === "checkin" ? loadCoach() : null;   // alongside the sign-in check
      const identity = await readIdentity(uid);
      if (!current()) return;
      Object.assign(S, identity);
      if (coachCode) {
        await coachCode;
        if (!current()) return;
      } else if (isStaffRole()) loadCoach().catch(() => {});   // ready for the coach buttons, without holding up the page
      if (!isStaff() && S.staffRows) {
        Object.assign(S, { profiles: {}, staffRows: [], managedPractices: [], coachSignups: [], coachInvites: [], usawWarn: {} });
      }
      let data = {};
      if (!identity.me?.closed_at) {
        if (view === "account") data = await readAccount(uid, current, accountQueries);
        else if (view === "coach") data = await readCoachScreen(coachTab, background, current);
        else if (view === "checkin") data = await coachCheckin.readScreen(ci, current, checkinQueries);
        else data = await readPracticeScreen(uid, managed, opened, current);
      }
      if (!current()) return;
      Object.assign(S, data, { readyScreen: screen, err: null });
      if (view === "practices") setTimeout(() => { if (revision === sessionRevision && S.view === "practices") payFromLink(); }, 0);
    } catch (e) {
      if (current()) S.err = { screen, message: e.message || "Request failed." };
    } finally {
      if (current()) {
        activeRefresh = null;
        render({ updatePractices: (background || updateRoster) && view === "practices" && !!uid, updateCheckin: view === "checkin" });
      }
    }
  })();
  return request.promise;
}
const isActive = (s) => s.status === "confirmed" || s.status === "waitlist" || (s.status === "pending" && ms(s.hold_expires_at) > S.now);

/* ---------- derived state per practice ---------- */
function build(p) {
  const rows = S.roster[p.id] || [], count = S.counts[p.id], o = {};
  for (const r of ["field", "goalie"]) {
    const listedGoing = rows.filter((x) => x.role === r && x.status !== "waitlist").sort((a, b) => ms(a.created_at) - ms(b.created_at));
    const listedWait = rows.filter((x) => x.role === r && x.status === "waitlist").sort((a, b) => a.place - b.place);
    const taken = r === "goalie" ? count?.goalie_taken : count?.field_taken;
    const waiting = r === "goalie" ? count?.goalie_waitlist : count?.field_waitlist;
    o[r] = {
      going: listedGoing, wait: listedWait,
      taken: Math.max(listedGoing.length, taken || 0), waiting: Math.max(listedWait.length, waiting || 0),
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
const full = (b, r) => b[r].taken >= b[r].cap;

/* ---------- player actions ---------- */
// 20261222070000: while an admin has paused bookings and payments the database refuses these; say why without asking.
const pausedNote = () => S.settings && S.settings.bookings_paused_at
  ? "Bookings and payments are paused." + (S.settings.bookings_paused_note ? " " + S.settings.bookings_paused_note : "") + " Try again once they reopen." : "";
function refuseIfPaused() { const why = pausedNote(); if (why) throw new Error(why); }
async function startCheckout(signupId) {
  refuseIfPaused();
  const r = await fn("create-checkout", { signup_id: signupId });
  if (r.paid) return "Paid from your account credit. You're in.";   // 029: no Checkout needed
  location.assign(r.url);
  return "Opening secure checkout…";
}

function claim(p, role) {
  act(async () => {
    refuseIfPaused();
    const s = await rpc("claim_spot", { p_practice: p.id, p_role: role });
    if (s.status === "pending") return await startCheckout(s.id);
    if (s.status === "waitlist") return "You are on the " + role + " waitlist. If a spot opens you get first chance at it.";
    return { membership: "You're in. Covered by your membership.", comp: "You're in (Complimentary).", credit: "You're in. Paid with a credit.",
      credit_account: "Paid from your account credit. You're in." }[s.paid_via] || "You're in.";
  }, (m) => m);
}
// A spot opened for you and your membership, Complimentary plan or a credit covers it: claim it before the window ends.
const claimHeld = (s) => act(() => { refuseIfPaused(); return rpc("claim_held_spot", { p_signup: s.id }); }, "You're in.");
const heldNeedsPay = (s) => (s.amount_cents || 0) > 0;
const until = (msv) => upcomingTime(msv, S.now);
const pay = (s) => act(() => startCheckout(s.id), (m) => m);
const switchRole = (s) => act(() => { refuseIfPaused(); return rpc("switch_role", { p_signup: s.id }); }, "Switched to " + (s.role === "goalie" ? "field" : "goalie") + ".");

async function cancelMine(s) {
  const revision = sessionRevision;
  let quote;
  try { quote = await rpc("my_cancellation_quote", { p_signup: s.id }); }
  catch (_) { quote = null; }
  if (revision !== sessionRevision) return;
  if (quote && (!quote.text || !quote.status || quote.status === "cancelled")) {
    toast(quote?.text || "Could not check the cancellation details. Please try again.", true);
    return;
  }
  const wait = quote?.status === "waitlist", held = quote?.status === "pending";
  const details = quote?.text || "The refund amount is unavailable. If you cancel, the club’s cancellation rules will still apply.";
  const ok = await ask(wait ? "Leave the waitlist?" : held ? "Give up this spot?" : "Cancel your spot?", details,
    wait ? "Leave waitlist" : "Cancel spot", true);
  if (!ok || revision !== sessionRevision) return;
  act(() => fn("cancel-signup", { signup_id: s.id, ...(quote ? { quote } : {}) }), (r) => r.message || (r.refunded
    ? (r.refunded_cents ? "Spot cancelled. " + money(r.refunded_cents) + " is on its way back to your card." : "Spot cancelled. Your refund is on its way.")
    : "Spot cancelled."));
}

/* ---------- add to calendar ---------- */
// One event per signup. Downloading it again after a coach changes the time updates it (same UID, higher SEQUENCE).
function calEvent(p, s) {
  const url = (cfg.siteUrl || location.origin + location.pathname).replace(/\/$/, "") + "/#practice-" + p.id;
  const role = p.goalieCap === 0 ? "" : "You're signed up as " + (s.role === "goalie" ? "a goalie" : "a field player") + ". ";
  return {
    title: named(p) && p.name ? p.name + " · SF Tsunami" : "SF Tsunami " + what(p) + " · " + p.title,
    start: p.start, end: p.end, place: [p.title, p.address].filter(Boolean).join(", "),
    details: role + "To cancel or switch, open " + url, url, uid: s.id + "@" + (location.hostname || "tsunami"),
    seq: Math.floor((ms(p.raw.updated_at) || ms(p.raw.created_at) || 0) / 1000) % 2147483647,
  };
}
const icsDate = (msv) => new Date(msv).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (t) => String(t || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// RFC 5545: lines longer than 75 bytes continue on the next line after a space.
function icsFold(line) {
  const enc = new TextEncoder(); let out = "", n = 0;
  for (const ch of line) { const b = enc.encode(ch).length; if (n + b > 75) { out += "\r\n "; n = 1; } out += ch; n += b; }
  return out;
}
function icsFor(p, s) {
  const e = calEvent(p, s);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SF Tsunami//Practice signup//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT", "UID:" + e.uid, "SEQUENCE:" + e.seq, "DTSTAMP:" + icsDate(Date.now()), "DTSTART:" + icsDate(e.start), "DTEND:" + icsDate(e.end),
    "SUMMARY:" + icsText(e.title), "LOCATION:" + icsText(e.place), "DESCRIPTION:" + icsText(e.details), "URL:" + e.url,
    "END:VEVENT", "END:VCALENDAR"].map(icsFold).join("\r\n") + "\r\n";
}
function downloadIcs(p, s) {
  const url = URL.createObjectURL(new Blob([icsFor(p, s)], { type: "text/calendar" }));
  const a = h("a", { href: url, download: "sf-tsunami-" + pacificDate(p.start) + ".ics" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function googleCalUrl(p, s) {
  const e = calEvent(p, s);
  return "https://calendar.google.com/calendar/render?" + new URLSearchParams({ action: "TEMPLATE", text: e.title, dates: icsDate(e.start) + "/" + icsDate(e.end), details: e.details, location: e.place });
}

/* ---------- dialogs ---------- */
// A dialog. Escape and tapping outside act like its Close, Cancel or Keep button, Tab stays inside it,
// and focus goes back to whatever opened it.
let dialogs = 0;
const FOCUSABLE = "a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex='-1'])";
function modal(content) {
  const opener = document.activeElement;
  const close = () => {
    if (!back.isConnected) return;
    back.remove();
    if (opener && opener.isConnected && !$("#modal").childNodes.length) opener.focus();
  };
  const dismiss = () => {
    const keep = [...sheet.querySelectorAll("button")].find((b) => /^(Close|Cancel|Keep|Keep my account|Not now)$/.test(b.textContent.trim()));
    if (keep) keep.click(); else close();
  };
  const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true" }, content);
  const back = h("div", { class: "back", onclick: (e) => { if (e.target === back) dismiss(); },
    onkeydown: (e) => {
      if (e.key === "Escape") { e.preventDefault(); dismiss(); return; }
      if (e.key !== "Tab") return;
      const all = [...sheet.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (!all.length) return;
      const first = all[0], last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    } }, sheet);
  const title = sheet.querySelector("h3");
  if (title) { title.id = "dialog-title-" + ++dialogs; sheet.setAttribute("aria-labelledby", title.id); }
  $("#modal").append(back);
  const f = back.querySelector("input,select,textarea,button");
  if (f) f.focus(); else { sheet.tabIndex = -1; sheet.focus(); }
  return close;
}
function ask(title, body, ok, danger) {
  return new Promise((res) => {
    const close = modal([h("h3", { text: title }), h("p", { text: body }),
      h("div", { class: "row end" },
        h("button", { class: "btn ghost", text: "Keep", onclick: () => { close(); res(false); } }),
        h("button", { class: "btn " + (danger ? "danger" : "primary"), text: ok, onclick: () => { close(); res(true); } }))]);
  });
}

/* ---------- home-screen install ---------- */
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let installPrompt = null;
let installedHere = false;

function installButton() {
  if (installedHere || isStandalone() || (!installPrompt && !isIOS() && !/Android/.test(navigator.userAgent))) return null;
  return h("button", { type: "button", class: "btn", text: "Install Tsunami", onclick: async () => {
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = null;
      try {
        if ((await prompt.prompt()).outcome === "accepted") installedHere = true;
        render();
        return;
      } catch (_) { /* use the browser menu if the prompt is no longer available */ }
    }
    const steps = isIOS()
      ? "Open this page in Safari. Tap Share, then Add to Home Screen. If you see Open as Web App, turn it on. Tap Add."
      : /Android/.test(navigator.userAgent)
        ? "Open this page in Chrome. Open the ⋮ menu, choose Install and create shortcut or Add to Home screen, then tap Install."
        : "Open your browser’s menu and look for the option to install this site as an app.";
    const close = modal([h("h3", { text: "Install Tsunami" }), h("p", { text: steps }),
      h("div", { class: "row end" }, h("button", { class: "btn", text: "Close", onclick: () => close() }))]);
  } });
}

/* ---------- practices view ---------- */
function openState(p, b) {
  if (p.cancelled) return ["Cancelled", "bad"];
  if (isPast(p)) return ["Done", ""];
  if (b.mine === "going") return ["✓ You're in", "good"];
  if (b.mine === "held") return ["Pay to confirm", "warn"];
  if (b.mine === "wait") return [b.place ? "Waitlist #" + b.place : "Waitlist", "warn"];
  if (S.bookingErrors?.counts) return ["Availability unavailable", "warn"];
  if (S.now < opensFor(p)) return ["Opens in " + rel(opensFor(p)), ""];
  if (full(b, "field") && full(b, "goalie")) return ["Full", "warn"];
  return ["Open", "blue"];
}
function priceLine(p, role, b) {
  const pr = S.prices[p.id];
  if (!pr) return null;
  if (full(b, role)) return "Join waitlist";
  if (pr.via === "membership" && pr.unlimited) return "Membership";
  if (pr.via === "membership") return "Membership · " + (pr.allowance - pr.used) + " left this month";
  if (pr.via === "free") return "Free";
  if (pr.via === "comp") return "Complimentary · free";
  if (pr.via === "credit") return "Credit · " + pr.credits_left + " left";
  if (pr.via === "blocked") return null;
  // 029: account credit is spent before the card.
  if (pr.credit >= pr.amount) return "Covered by your credit";
  if (pr.credit > 0) return money(pr.amount - pr.credit) + " + " + money(pr.credit) + " credit" + (pr.code ? " with " + pr.code : "");
  return money(pr.amount) + (pr.code ? " with " + pr.code : "") + (usedUp(pr) ? " · all " + pr.allowance + " used" : " · pay now");
}
// A member past their practices for the month pays the drop-in price; say why, or it looks like the membership stopped.
const usedUp = (pr) => pr && pr.via === "stripe" && pr.allowance != null && pr.used >= pr.allowance;
function tile(p, b, role) {
  const x = b[role], n = x.taken, isFull = n >= x.cap;
  const mineHere = b.me && b.me.role === role;
  const bookingUnavailable = S.bookingErrors?.counts || S.bookingErrors?.owed || S.bookingErrors?.prices;
  const canTap = !bookingUnavailable && (S.now >= opensFor(p) || isAdmin()) && (!isPast(p) || lateOpen(p)) && !p.cancelled && !b.mine && !busy && !problemOf(p)
    && !(p.start <= S.now && isFull);   // 028: no waitlist once it has started
  const price = canTap ? priceLine(p, role, b) : null;
  const inner = [
    h("span", { class: "l" },
      h("span", {}, role === "goalie" ? "Goalies" : p.goalieCap === 0 ? "Spots" : "Field", mineHere ? h("span", { class: "you-tag", text: b.mine === "wait" ? "WAITLIST" : b.mine === "held" ? "HELD" : "YOU" }) : null),
      S.bookingErrors?.counts ? h("span", { text: "Availability unavailable" })
        : h("span", {}, h("b", { text: n + "/" + x.cap }), h("em", { text: isFull ? (x.waiting ? " · " + x.waiting + " waiting" : " · full") : " · " + (x.cap - n) + " left" }))),
    S.bookingErrors?.counts ? null : h("span", { class: "bar" }, h("i", { class: isFull ? "full" : "", style: "width:" + (x.cap ? Math.min(100, n / x.cap * 100) : 0) + "%" })),
    price ? h("span", { class: "price", text: price }) : null,
  ];
  // The button's name starts with what it does, then reads what's on it, so screen readers and voice control both match.
  if (canTap) inner.unshift(h("span", { class: "sr", text: (isFull ? "Join the " + role + " waitlist" : "Reserve a " + role + " spot") + ": " }));
  return h(canTap ? "button" : "div", { class: "tile" + (mineHere ? " you" : ""), "data-k": "spot:" + p.id + ":" + role, onclick: canTap ? () => claim(p, role) : null }, inner);
}
function paidLine(s) {
  if (s.paid_via === "stripe") {
    const pay = S.practicePayments.find((x) => x.signup_id === s.id && x.kind === "drop_in" && x.stripe_id === s.stripe_payment_intent);
    return h("div", { class: "msg" }, h("b", { text: "Paid " + money(s.amount_cents) + " ✓" }),
      pay && pay.receipt_url ? h("a", { href: pay.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" }) : "Your receipt is under Account.");
  }
  if (s.paid_via === "membership") return h("div", { class: "msg" }, h("b", { text: "Covered by your membership ✓" }));
  if (s.paid_via === "credit_account") return h("div", { class: "msg" }, h("b", { text: "Paid " + money(s.credit_cents) + " from your account credit ✓" }));
  if (s.paid_via === "manual") return h("div", { class: "msg" }, h("b", { text: "Marked paid by a coach ✓" }));
  if (s.paid_via === "comp") return h("div", { class: "msg" }, h("b", { text: "Complimentary: free for you ✓" }));
  if (s.paid_via === "credit") return h("div", { class: "msg" }, h("b", { text: "Paid with a credit ✓" }));
  if (s.paid_via === "teamup") return h("div", { class: "msg" }, h("b", { text: "Booked in TeamUp ✓" }), "Carried over when the team moved here.");
  return h("div", { class: "msg info" }, h("b", { text: "Free " + what(S.practices.find((x) => x.id === s.practice_id) || {}) }));
}
function paymentConfirming(signup) {
  return S.confirming?.kind === "practice" &&
    (S.confirming.id === (signup.signup_id || signup.id) || S.confirming.id === signup.stripe_session_id);
}

function spotPanel(p, b) {
  const noGoalies = p.goalieCap === 0 && !b.goalie.taken && !b.goalie.waiting;
  const kids = [h("div", { class: "eyebrow", text: b.mine ? "Your spot" : "Signups" }), h("div", { class: "tiles" + (noGoalies ? " one" : "") }, tile(p, b, "field"), noGoalies ? null : tile(p, b, "goalie"))];
  const pill = (t) => kids.push(h("div", { class: "pill", text: t }));
  if (p.cancelled) { pill(p.fee > 0 ? "Cancelled · everyone who paid is refunded" : "This " + what(p) + " is cancelled"); return h("div", { class: "spot" }, kids); }
  if (isPast(p) && !(lateOpen(p) && (!b.mine || b.mine === "held"))) { pill(isEvent(p) ? "Event is over" : "Practice is over"); return h("div", { class: "spot" }, kids); }
  const s = b.me;
  const warn = S.prices[p.id] && S.prices[p.id].warning;
  // The expiry warning is fixed by editing the date; the status warning is fixed at USA Water Polo, so no link then.
  if (warn) kids.push(h("div", { class: "msg warn" }, h("b", { text: "USA Water Polo" }), warn, " ", usawPrompting(S.me?.usaw_status) ? null : h("a", { href: "#account", text: "Update your expiry date", onclick: account.startEditing })));
  if (b.mine === "going") {
    const other = s.role === "goalie" ? "field" : "goalie";
    kids.push(h("div", { class: "acts" },
      !S.bookingErrors?.counts && !full(b, other) ? h("button", { class: "btn sm", text: "Switch to " + roleName(other) + " · Free", onclick: () => switchRole(s) }) : null,
      h("button", { class: "btn sm out", text: "Cancel spot", onclick: () => cancelMine(b.me) })));
    kids.push(myCheckinLine(p, s));
    kids.push(paidLine(s));
    kids.push(refundLine(p, s));
    kids.push(h("div", { class: "cal" }, h("span", { text: "Add to calendar: " }),
      h("button", { class: "linkish", text: "Apple or Outlook", onclick: () => downloadIcs(p, s) }), " · ",
      h("a", { href: googleCalUrl(p, s), target: "_blank", rel: "noopener", text: "Google" })));
  } else if (b.mine === "held" && S.bookingErrors?.owed && !paymentConfirming(s)) {
    kids.push(h("button", { class: "btn sm out", text: "Give up spot", onclick: () => cancelMine(s) }));
  } else if (b.mine === "held" && paymentConfirming(s)) {
    kids.push(h("div", { class: "msg info", text: "Waiting for Stripe to confirm this spot’s payment." }));
  } else if (b.mine === "held") {
    const payIt = heldNeedsPay(s), spot = p.goalieCap === 0 ? "spot" : roleName(s.role).toLowerCase() + " spot";
    // 027: while they owe for a session, the database won't let them claim or pay for it: pay what they owe first.
    const owes = (S.owed || []).length > 0;
    kids.push(h("div", { class: "pay" },
      h("div", { class: "top" }, h("b", { text: owes ? "Pay what you owe first" : payIt ? "Pay " + money(s.amount_cents) : "Claim your spot" }), h("span", { class: "chip warn", text: s.promoted_at ? "A spot opened for you" : "Held for you" })),
      h("small", { text: "Your " + spot + " is held until " + until(ms(s.hold_expires_at)) + ". "
        + (owes ? "Pay what you owe, then " + (payIt ? "pay for" : "claim") + " it before then." : (payIt ? "Pay" : "Claim it") + " before then to keep it.") }),
      h("div", { class: "acts" },
        h("button", { class: "btn sm out", text: "Give up spot", onclick: () => cancelMine(b.me) }),
        owes ? payOwedButton()
          : payIt ? h("button", { class: "btn sm primary", text: "Pay " + money(s.amount_cents), onclick: () => pay(s) })
          : h("button", { class: "btn sm primary", text: "Claim spot", onclick: () => claimHeld(s) }))));
  } else if (b.mine === "wait") {
    kids.push(h("div", { class: "msg warn" }, h("b", { text: (b.place ? "You are #" + b.place + " on the " : "You are on the ") + (p.goalieCap === 0 ? "" : roleName(s.role).toLowerCase() + " ") + "waitlist" }),
      waitlistRules(),
      (S.owed || []).length ? h("p", { class: "owed-note", text: "While you owe for a session, open spots go to the next person. Pay what you owe to keep your turn." }) : null),
      h("div", { class: "acts" }, h("button", { class: "btn sm out", text: "Leave waitlist", onclick: () => cancelMine(b.me) }),
        (S.owed || []).length ? payOwedButton() : null));
  } else if (S.bookingErrors?.owed || S.bookingErrors?.prices || S.bookingErrors?.counts) {
    pill("Booking details are unavailable. Try reloading them above.");
  } else if (problemOf(p)) {
    // The database names the first thing missing. A new player usually has several, listed in the banner at the top,
    // so say that here rather than naming one ("Accept the code of conduct" when their details are missing too).
    const pb = /Account page/.test(problemOf(p)) && setupTodo().length > 1 ? "Finish setting up your account on your Account page first (the steps are listed at the top)." : problemOf(p);
    kids.push(h("div", { class: "pill" }, pb, /Account page/.test(pb) ? [" ", h("a", { href: "#account", text: "Open Account" })] : null));
    if (/^You owe /.test(pb) && (S.owed || []).length) kids.push(h("div", { class: "acts" }, payOwedButton()));
  } else if (S.now < opensFor(p) && !isAdmin()) {
    pill("Signups open " + dt(opensFor(p)));
  } else {
    const pr = S.prices[p.id];
    const how = !pr ? "" : pr.via === "stripe" ? " and pay " + money(pr.amount) + (pr.code ? " (with your code " + pr.code + ")" : "")
      + (usedUp(pr) ? ". Your membership's " + pr.allowance + " practices for " + F(p.start, { month: "long" }) + " are used up" : "") : pr.via === "membership" ? " (covered by your membership)" : pr.via === "comp" ? " (Complimentary)" : pr.via === "credit" ? " (uses a credit)" : " (free)";
    const which = p.goalieCap === 0 ? "Tap Spots" : "Tap Field or Goalies";
    // Say how to book once per list: a card whose hint matches one shown above it on this screen shows none.
    const once = (t) => { if (!shownHints.has(t)) { shownHints.add(t); pill(t); } };
    if (isPast(p)) once("Went to this? Book it until " + dt(bookingCloses(p)) + ". " + which + how + ".");
    else if (p.start <= S.now) once("It has started. " + which + " to book it" + how + (full(b, "field") || full(b, "goalie") ? "; a full list takes no waitlist now." : "."));
    else once(which + " to " + (full(b, "field") || full(b, "goalie") ? "sign up or join a waitlist" : "reserve your spot") + how);
  }
  return h("div", { class: "spot" }, kids);
}
// Pay what is owed from a practice card: one thing owed opens Checkout, several go to the list at the top.
function payOwedButton() {
  const owed = (S.owed || []).filter((item) => !paymentConfirming(item));
  if (owed.length === 0) return null;
  if (owed.length === 1) return h("button", { class: "btn sm primary", text: "Pay " + money(owed[0].amount), onclick: () => act(() => startCheckout(owed[0].signup_id), (r) => r) });
  return h("button", { class: "btn sm primary", text: "See what you owe", onclick: () => { const el = document.querySelector(".banner.owed"); if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); const b = el.querySelector("button"); if (b) b.focus({ preventScroll: true }); } } });
}
// How the waitlist works, from the coaches' settings.
function waitlistRules() {
  const st = S.settings || {}, mins = st.promo_hold_minutes || 30, autoH = st.auto_promote_hours || 0;
  const hhmm = (t) => { if (!t) return ""; const [hh, mm] = t.split(":").map(Number); return ((hh % 12) || 12) + (mm ? ":" + String(mm).padStart(2, "0") : "") + (hh < 12 ? " AM" : " PM"); };
  const quiet = st.quiet_start && st.quiet_end ? " The clock pauses overnight (" + hhmm(st.quiet_start) + " to " + hhmm(st.quiet_end) + ")." : "";
  const auto = autoH ? "If a spot opens more than " + plural(autoH, "hour") + " before the start and your membership, Complimentary or a credit covers it, you are signed up automatically. Otherwise you get "
    : "If a spot opens, members are signed up automatically; everyone else gets ";
  return auto + mins + " minutes to claim it" + " (and pay, if it is not covered)." + quiet + " Check back here.";
}
function refundLine(p, s) {
  if (s.paid_via === "teamup") return h("div", { class: "msg" }, h("b", { text: "Can't make it?" }), "Cancel so someone else can play" + (S.now < p.fullRefundBy ? " (before " + dt(p.fullRefundBy) + " to avoid a late cancel)." : "."));
  const pay = s.paid_via === "stripe";
  if (pay && p.refundPolicy === "none") return h("div", { class: "msg warn" }, h("b", { text: "No refunds for this " + what(p) }), "Can't make it? Cancel anyway so someone else can play.");
  if (S.now < p.fullRefundBy) {
    const partial = pay && p.latePct > 0 && p.cancelBy > p.fullRefundBy ? " Then " + p.latePct + "% back until " + dt(p.cancelBy) + "." : "";
    return h("div", { class: "msg" }, h("b", { text: (pay ? "Full refund" : "Free cancellation") + " until " + dt(p.fullRefundBy) }), "Can't make it? Cancel early so someone else can play." + partial);
  }
  if (S.now < p.cancelBy) {
    const head = pay && p.latePct > 0 ? p.latePct + "% back if you cancel before " + dt(p.cancelBy) : s.paid_via === "membership" ? "Cancel before " + dt(p.cancelBy) + " to keep the practice in your allowance" : "Late cancel window";
    return h("div", { class: "msg warn" }, h("b", { text: head }), "Cancelling frees your spot for someone on the waitlist.");
  }
  return h("div", { class: "msg warn" }, h("b", { text: "Refunds have ended" }), "Cancelling now does not refund you, but it frees your spot.");
}
// Small labels under a card's heading: event, who can sign up, refunds, invites.
function tagsLine(p) {
  const t = [];
  if (p.kind !== "practice") t.push([{ event: "Event", olympic_club: "Olympic Club", bootcamp: "Bootcamp" }[p.kind] || p.kind, "blue"]);
  if (p.eligibility === "invite") t.push(["Invite only", "warn"]);
  if (p.eligibility === "tiers") t.push([p.eligibleTiers.map(tierName).join(", ") + " only", "warn"]);
  if (p.refundPolicy === "none") t.push(["No refunds", ""]);
  if (S.invites[p.id]) t.push(["You're invited", "good"]);
  return t.length ? h("div", { class: "tags" }, t.map(([x, c]) => h("span", { class: "chip " + c, text: x }))) : null;
}
function whenText(p) {
  const d = (x) => F(x, { weekday: "short", month: "short", day: "numeric" });
  return d(p.start) === d(p.end) ? range(p) : d(p.start) + " " + tm(p.start) + " – " + d(p.end) + " " + tm(p.end);
}
function rosterBlock(p, b) {
  const rows = [];
  const row = (x, detail) => {
    // Unlinked TeamUp bookings expose no account ID or private identifying details.
    const key = x.user_id ? "player:" + x.user_id : JSON.stringify(["teamup", x.display_name, x.role, x.created_at]);
    const you = S.session && x.user_id === S.session.user.id ? " (you)" : "";
    return h("div", { class: "r", "data-k": key }, h("span", { text: x.display_name + you }), h("span", { text: detail }));
  };
  for (const r of ["field", "goalie"]) for (const x of b[r].going) rows.push(row(x, roleName(r, p) + (x.status === "pending" ? " · paying" : "")));
  for (const r of ["field", "goalie"]) for (const x of b[r].wait) rows.push(row(x, roleName(r, p) + " waitlist #" + x.place));
  return h("div", { class: "roster" }, rows.length ? rows : h("span", { class: "eyebrow", text: "No one yet" }));
}
// Initials circles: each colour has at least 4.5:1 contrast with the white letters (WCAG AA).
const hues = ["#3a7259", "#1f6f8b", "#a35c0f", "#7a4fb0", "#c0392b", "#3b6fb6"];
// A steady colour per person. TeamUp bookings carried onto a session have no account yet (user_id null): their
// name picks the colour instead, and nothing here may throw, or the whole schedule fails to draw.
const hue = (key) => hues[[...String(key || "")].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length];
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

function toggleManage(p) {
  S.manage[p.id] = !S.manage[p.id];
  render();
  if (S.manage[p.id]) refresh();
}

function card(p) {
  const b = build(p), [lab, tone] = openState(p, b), going = S.counts[p.id]?.preview || [];
  const kids = [
    h("div", { class: "head" },
      dateBox(p),
      h("div", {}, h("h3", { text: label(p) }), h("div", { class: "t", text: whenText(p) }),
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null, p.address ? h("div", { class: "a", text: p.address }) : null),
      h("span", { class: "chip " + tone, "data-k": "status:" + p.id, text: lab })),
    tagsLine(p),
    p.note ? h("div", { class: "note" }, h("b", { text: "Coach note" }), p.note) : null,
    h("div", { class: "going" },
      going.length ? h("span", { class: "avs" }, going.slice(0, 3).map((x) => h("span", { class: "av", style: "background:" + hue(x.user_id || x.display_name), text: initials(x.display_name) }))) : null,
      h("span", { text: S.bookingErrors?.counts ? "Count unavailable" : b.total ? b.total + " going" : "No one yet" }),
      h("button", { class: "link", "data-k": "roster:" + p.id, text: S.open[p.id] ? "Hide roster ⌃" : "See roster ⌄", "aria-expanded": String(!!S.open[p.id]), onclick: () => { S.open[p.id] = !S.open[p.id]; render();
        if (S.open[p.id]) refresh({ updateRoster: true });
      } })),
  ];
  if (S.open[p.id]) {
    kids.push(Object.hasOwn(S.roster, p.id) ? rosterBlock(p, b) : h("div", { class: "roster", role: "status" },
      S.bookingErrors?.rosters ? "Could not load the roster." : "Loading the roster…",
      S.bookingErrors?.rosters ? h("button", { class: "btn sm", text: "Retry roster", onclick: () => refresh({ updateRoster: true }) }) : null));
  }
  kids.push(spotPanel(p, b));
  if (isStaff() && checkinShown(p)) {
    kids.push(h("div", { class: "going ci-open" }, h("a", { class: "btn sm dark", href: "#checkin/" + p.id, text: checkinOpen(p) ? "Open check-in" : "Teams and check-in" }),
      h("small", { class: "muted", text: S.now < checkinOpens(p) ? "Check-in opens " + tm(checkinOpens(p)) : isPast(p) ? "Fix check-ins until a day after" : "Check-in is open" })));
  }
  if (isAdmin()) {
    kids.push(h("div", { class: "going", style: "border-top:1px solid var(--line)" }, h("button", { class: "link", "data-k": "manage:" + p.id, text: S.manage[p.id] ? "Close coach tools ⌃" : "Coach tools ⌄", "aria-expanded": String(!!S.manage[p.id]), onclick: () => toggleManage(p) })));
    if (S.manage[p.id]) kids.push(S.managedPractices.includes(p.id) ? manageBlock(p) : h("div", { class: "manage", text: "Loading coach tools…" }));
  } else if (isCoachOnly()) {
    kids.push(h("div", { class: "going", style: "border-top:1px solid var(--line)" }, h("button", { class: "link", "data-k": "manage:" + p.id, text: S.manage[p.id] ? "Close roster and attendance ⌃" : "Roster and attendance ⌄", "aria-expanded": String(!!S.manage[p.id]), onclick: () => toggleManage(p) })));
    if (S.manage[p.id]) kids.push(S.managedPractices.includes(p.id) ? staffBlock(p) : h("div", { class: "manage", text: "Loading the roster…" }));
  }
  return h("article", { class: "card" + (isPast(p) ? " past" : ""), id: "p-" + p.id }, kids);
}

// A practice that hasn't opened for signups, with nothing on it for this player: one short row, not a full card, so the
// next week isn't buried under twelve weeks of cards. Coaches keep full cards (they add players and edit).
const notOpenYet = (p) => !isStaff() && !isPast(p) && S.now < opensFor(p) && !S.mine[p.id] && !S.invites[p.id] && !(S.counts[p.id]?.preview || []).length
  && !(S.counts[p.id]?.field_waitlist || S.counts[p.id]?.goalie_waitlist);
const dateBox = (p) => h("div", { class: "date" }, h("span", { class: "d", text: F(p.start, { weekday: "short" }) }),
  h("span", { class: "n", text: F(p.start, { day: "numeric" }) }), h("span", { class: "d", text: F(p.start, { month: "short" }) }));
// The short row: date, name, time, and one line under it. Also used for the schedule people see before signing in.
function shortCard(p, chip, line) {
  return h("article", { class: "card short", id: "p-" + p.id },
    h("div", { class: "head" }, dateBox(p),
      h("div", {}, h("h3", { text: label(p) }), h("div", { class: "t", text: whenText(p) }),
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null, ...[].concat(line || []).map((l) => h("div", { class: "a", text: l }))),
      h("span", { class: "chip " + chip[1], "data-k": "status:" + p.id, text: chip[0] })));
}
function laterRow(p) {
  return shortCard(p, p.cancelled ? ["Cancelled", "bad"] : ["Opens in " + rel(opensFor(p)), ""],
    p.cancelled ? "This " + what(p) + " is cancelled." : "Signups open " + dt(opensFor(p)) + "." + (p.note ? " Coach note: " + p.note : ""));
}

function heldBanners() {
  const out = [];
  if (pausedNote()) out.push(h("div", { class: "banner bad", id: "paused-banner", "data-k": "paused" }, h("span", { text: pausedNote() })));
  if (S.confirming) {
    out.push(h("div", { class: "banner info", "data-k": "confirming:" + S.confirming.kind + ":" + S.confirming.id }, h("b", { text: S.confirming.kind === "member" ? "Confirming your membership…" : "Confirming payment…" }),
      "Stripe is telling us about your payment. This usually takes a few seconds."));
  }
  for (const p of S.practices) {
    const s = S.mine[p.id];
    if (!s || s.status !== "pending" || p.cancelled || isPast(p) || S.bookingErrors?.owed) continue;
    if (paymentConfirming(s)) continue;
    const payIt = heldNeedsPay(s), owes = (S.owed || []).length > 0;
    out.push(h("div", { class: "banner", "data-k": "held:" + s.id },
      h("span", {}, h("b", { text: owes ? (s.promoted_at ? "A spot opened. " : "Your spot is held. ") + "Pay what you owe first, then " + (payIt ? "pay for" : "claim") + " it. "
        : s.promoted_at ? (payIt ? "A spot opened, pay to claim it. " : "A spot opened, claim it. ") : "Finish paying to keep your spot. " }),
        (p.goalieCap === 0 ? "Spot" : roleName(s.role) + " spot") + " at " + label(p) + ", " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ". Held until " + until(ms(s.hold_expires_at)) + "."),
      h("div", { class: "row" },
        owes ? payOwedButton()
          : payIt ? h("button", { class: "btn sm primary", text: "Pay " + money(s.amount_cents), onclick: () => pay(s) })
          : h("button", { class: "btn sm primary", text: "Claim spot", onclick: () => claimHeld(s) }),
        payIt && !owes && !S.myCode ? h("button", { class: "btn sm ghost", text: "Have a code?", onclick: account.codeDialog }) : null,
        h("button", { class: "btn sm ghost", text: "Give it up", onclick: () => cancelMine(s) }))));
  }
  for (const o of S.owed || []) {
    if (paymentConfirming(o)) continue;
    out.push(h("div", { class: "banner bad owed", "data-k": "owed:" + o.signup_id }, h("span", {}, h("b", { text: "You owe " + money(o.amount) + ". " }), "A coach added you to " + o.label + ". Pay it to sign up for more."),
      h("button", { class: "btn sm primary", text: "Pay " + money(o.amount), onclick: () => act(() => startCheckout(o.signup_id), (r) => r) })));
  }
  for (const p of S.practices) {
    if (!S.invites[p.id] || S.mine[p.id] || p.cancelled || isPast(p)) continue;
    out.push(h("div", { class: "banner info", "data-k": "invite:" + p.id }, h("span", {}, h("b", { text: "You're invited: " }), label(p) + ", " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ". "),
      h("button", { class: "btn sm", text: "See it", onclick: () => { S.tab = "all"; render(); const el = document.getElementById("p-" + p.id); if (el) el.scrollIntoView({ behavior: "smooth" }); } })));
  }
  const m = S.membership || {};
  if (m.status === "past_due" && m.stripe) {
    out.push(h("div", { class: "banner bad" }, h("span", {}, h("b", { text: "Your membership payment didn't go through. " }),
      (m.active && m.covered_until ? "Your membership covers practices until " + until(ms(m.covered_until)) + ". " : "Your membership isn't covering practices until a payment goes through. ")
      + "Update your card or bank account on your ", h("a", { href: "#account", text: "Account page" }), " (Manage billing).")));
  }
  // An Annual bought by bank whose payment failed days later: they left Checkout believing they had paid.
  if (m.bank_failed) {
    out.push(h("div", { class: "banner bad" }, h("span", {}, h("b", { text: "The bank payment for your " + (m.bank_failed.plan || "") + " membership didn't go through, " }),
      "so it hasn't started. Buy it again with a card or another bank account on your ", h("a", { href: "#account", text: "Account page" }), ".")));
  }
  // Two (or more) USA Water Polo memberships: only a pointer to the Account page. It never blocks booking, so it is not in setupTodo.
  if (Array.isArray(S.me?.usaw_choice) && S.me.usaw_choice.length) out.push(h("div", { class: "banner info", "data-k": "usawchoice" }, h("span", {}, "USA Water Polo has " + countWord(S.me.usaw_choice.length) + " memberships for you. Choose yours on your ", h("a", { href: "#account", text: "Account page" }), ".")));
  const todo = setupTodo();
  if (todo.length) out.push(h("div", { class: "banner" }, h("span", {}, "Before you can sign up, " + todo.join(", and ") + " on your ", h("a", { href: "#account", text: "Account page" }), ".")));
  return out;
}
// What a player still has to do on their Account page before they can sign up (the database checks the same things).
function setupTodo() {
  const todo = [];
  if (S.me && !S.me.profile_confirmed_at) todo.push(S.teamupLinked ? "check the details we brought over from TeamUp and confirm them" : "fill in and confirm your details");
  const missing = missingAgreements();
  if (S.me && missing.length) todo.push("agree to the " + missing.map((a) => agreementName(a)).join(" and "));
  return todo;
}
// The booking hints already shown on the schedule being drawn (see spotPanel).
const shownHints = new Set();
function practicesView() {
  shownHints.clear();
  const practices = isStaff() ? S.practices : S.practices.filter((p) => !p.cancelled);
  const up = practices.filter((p) => !isPast(p)), past = practices.filter(isPast).reverse();
  const mineOf = (p) => !!S.mine[p.id] || S.myHistory.some((s) => s.practice_id === p.id && s.status === "confirmed");
  // Supabase signs out a user who has an authenticator app but does not enter its code within 15 minutes of signing in
  // (Authentication, Multi-Factor, "Limit duration of AAL1 sessions"), so say so.
  const lock = isStaffRole() && !isStaff() ? h("div", { class: "banner" }, h("span", { text: S.aalNext === "aal2"
    ? "Enter your two-step code to open coach tools. Do it within 15 minutes of signing in, or you will be signed out. "
    : "Coach tools are locked until you finish two-step sign-in. " }), h("a", { href: "#coach", text: "Open coach tools" })) : null;
  const tabs = h("div", { class: "tabs", role: "tablist" },
    ["all", "mine"].map((t) => h("button", { role: "tab", "data-k": "practice-tab:" + t, "aria-selected": S.tab === t, text: t === "all" ? "All" : "Mine", onclick: () => { S.tab = t; render(); } })));
  const install = installButton();
  const missingDetails = Object.entries({ owed: "outstanding payments", prices: "prices", counts: "availability" })
    .filter(([key]) => S.bookingErrors?.[key]).map(([, label]) => label);
  const bookingWarning = missingDetails.length ? h("div", { class: "banner warn", "data-k": "booking-load-error" },
    h("span", { text: "Could not load " + missingDetails.join(", ") + "." }),
    h("button", { class: "btn sm", text: "Reload booking details", onclick: () => refresh({ replace: true }) })) : null;
  const out = [lock, bookingWarning, ...heldBanners(), install ? h("div", { class: "practice-tabs" }, tabs, install) : tabs];
  const list = S.tab === "all" ? up : up.filter(mineOf);
  out.push(h("div", { class: "eyebrow", text: S.tab === "all" ? "Upcoming" : "You're signed up for" }));
  if (list.length) out.push(...list.map((p) => (notOpenYet(p) ? laterRow(p) : card(p))));
  else out.push(h("div", { class: "empty" }, S.tab === "all" ? (isAdmin() ? "No practices yet. Add one in Coach tools." : "No practices posted yet. Check back soon.") : "You are not signed up for anything. Pick a practice under All."));
  // 028: sessions that ended in the last 3 days, which the player can still book (or is paying for).
  const late = past.filter((p) => lateOpen(p) && (!S.mine[p.id] || S.mine[p.id].status === "pending"));
  if (S.tab === "all" && late.length) { out.push(h("div", { class: "eyebrow", text: "Book a session you went to" })); out.push(...late.map(card)); }
  const rest = S.tab === "all" ? past.filter((p) => !late.includes(p)) : past;
  const pl = S.tab === "all" ? rest.slice(0, isStaff() ? rest.length : 3) : rest.filter(mineOf);
  if (pl.length) { out.push(h("div", { class: "eyebrow", text: "Past" })); out.push(...pl.map(card)); }
  return out;
}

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
  } catch (e) { S.mfa.err = e.message || "Could not check two-step sign-in."; }
  S.mfa.loading = false;
  render();
}
async function startEnroll() {
  // Throw away a set-up that was started but never finished, then start a new one.
  for (const f of (S.mfa.factors && S.mfa.factors.all) || []) {
    if (f.status !== "verified") await sb.auth.mfa.unenroll({ factorId: f.id }).catch(() => null);
  }
  const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "SF Tsunami coach " + new Date().toISOString().slice(0, 16) });
  if (error) throw new Error(error.message);
  S.mfa.enrolling = { id: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}
async function verifyCode(factorId, code) {
  const c = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(c)) throw new Error("Enter the 6-digit code from your authenticator app.");
  // Supabase refuses a code when the two steps of checking it reach it from different internet addresses, which a VPN
  // or iCloud Private Relay can cause. The code was not used up, so ask again (at most 3 tries in all).
  const moved = (e) => e && (e.code === "mfa_ip_address_mismatch" || /IP address(es)? mismatch/i.test(e.message || ""));
  let error;
  for (let i = 0; i < 3; i++) {
    ({ error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: c }));
    if (!moved(error)) break;
  }
  if (moved(error)) throw new Error("Your internet address kept changing while the code was checked (a VPN or iCloud Private Relay can do this). Turn it off for a moment, or try another network, then enter the newest code.");
  if (error) throw new Error(/invalid|expired/i.test(error.message) ? "That code did not work. Check the time on your phone and try the newest code." : error.message);
  S.mfa = { factors: null, enrolling: null };
  // Leave the code box, or the page would keep waiting for typing to finish before showing coach tools.
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}
function twoStepPanel() {
  if (!S.mfa.factors && !S.mfa.err) { loadFactors(); return h("div", { class: "empty", text: "Checking two-step sign-in…" }); }
  const d = { code: "" };
  const codeBox = (factorId, label) => h("div", { class: "grid2" },
    h("label", { class: "f" }, "6-digit code", h("input", { inputMode: "numeric", autocomplete: "one-time-code", maxLength: 7, placeholder: "123456",
      oninput: (e) => { d.code = e.target.value; }, onkeydown: (e) => { if (e.key === "Enter") e.target.closest(".panel").querySelector("button.primary").click(); } })),
    h("div", { class: "row", style: "align-items:flex-end" }, h("button", { class: "btn primary", text: label,
      onclick: () => act(() => verifyCode(factorId, d.code), "Two-step sign-in done. Coach tools are open.") })));
  const verified = ((S.mfa.factors && S.mfa.factors.totp) || []).filter((f) => f.status === "verified");
  const help = h("p", { class: "sub", text: "Lost your phone? Whoever manages the club's Supabase project can remove your two-step sign-in (Authentication, Users, your account), then you set it up again here." });
  if (S.mfa.err) return h("section", { class: "panel" }, h("h2", { text: "Two-step sign-in" }), h("div", { class: "banner bad", text: S.mfa.err }),
    h("div", { class: "row end" }, h("button", { class: "btn", text: "Try again", onclick: () => { S.mfa = { factors: null, enrolling: null }; render(); } })));
  if (verified.length && !S.mfa.enrolling) {
    return h("section", { class: "panel" }, h("h2", { text: "Two-step sign-in" }),
      h("p", { class: "sub", text: "Coach tools need the code from your authenticator app each time you sign in. Enter it within 15 minutes of signing in, or you will be signed out." }),
      codeBox(verified[0].id, "Open coach tools"), help);
  }
  if (!S.mfa.enrolling) {
    return h("section", { class: "panel" }, h("h2", { text: "Set up two-step sign-in" }),
      h("p", { class: "sub", text: "Coaches can see players' contact, emergency and medical details and refund payments, so coach tools need a second step: a 6-digit code from an authenticator app on your phone (1Password, Google Authenticator, Authy or Microsoft Authenticator). It takes a minute." }),
      h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Set it up", onclick: () => act(startEnroll) })));
  }
  const e = S.mfa.enrolling;
  return h("section", { class: "panel" }, h("h2", { text: "Set up two-step sign-in" }),
    h("p", { class: "sub", text: "1. In your authenticator app, add an account and scan this code. 2. Enter the 6-digit code the app shows." }),
    h("img", { src: e.qr, alt: "QR code for your authenticator app", width: 180, height: 180, style: "background:#fff;border-radius:12px;padding:8px" }),
    h("details", {}, h("summary", { text: "Can't scan? Type this key into the app instead" }), h("code", { text: e.secret })),
    codeBox(e.id, "Turn on"), help);
}

/* ---------- coach tools ---------- */
const stripeUrl = (pi) => "https://dashboard.stripe.com/" + (cfg.stripeMode === "live" ? "" : "test/") + "payments/" + pi;
// A coach's roster line for a player whose USA Water Polo needs follow-up: the status when the export says it needs action,
// otherwise the expiry warning (which the database only gives when the date is before the session).
const usawRosterLine = (status, warn, expires, p) => usawPrompting(status) ? h("small", { class: "usaw-warn", text: "USA Water Polo: " + status + ". Follow up with them." })
  : warn ? h("small", { class: "usaw-warn", text: "USA Water Polo expires " + (expires || "?") + ", before this " + what(p) + ". Follow up with them." }) : null;
const pname = (id) => { const p = S.profiles[id]; return p ? ((p.first_name + " " + p.last_name).trim() || p.email) : "Player"; };

function manageBlock(p) {
  const rows = S.coachSignups.filter((s) => s.practice_id === p.id).sort((a, b) => (a.role > b.role ? 1 : a.role < b.role ? -1 : ms(a.created_at) - ms(b.created_at)));
  const rosterBySignup = Object.fromEntries((S.staffRows || []).map((row) => [row.signup_id, row]));
  const hasAny = rows.length > 0;
  const invited = S.coachInvites.filter((i) => i.practice_id === p.id);
  const came = rows.filter((s) => s.status === "confirmed" && !s.no_show).length, missed = rows.filter((s) => s.status === "confirmed" && s.no_show).length;
  return h("div", { class: "manage" },
    h("div", { class: "row between" }, h("span", { class: "eyebrow", text: "Coach tools" }),
      h("span", { class: "row wrap" },
        h("button", { class: "btn sm", text: "Edit", onclick: () => practiceForm(p) }),
        !isPast(p) && !p.cancelled ? h("button", { class: "btn sm", text: "Invite", onclick: () => inviteForm(p) }) : null,
        p.start <= S.now && !p.cancelled ? h("button", { class: "btn sm", text: "Add player", onclick: () => addPlayerForm(p) }) : null,
        h("button", { class: "btn sm", text: "Copy emails", onclick: () => copyEmails(rows.filter((s) => s.status !== "waitlist").map((s) => (S.profiles[s.user_id] || {}).email)) }),
        rosterTools((S.staffRows || []).filter((s) => s.practice_id === p.id), p, false),
        p.cancelled ? h("button", { class: "btn sm", text: "Reopen", onclick: () => reopenPractice(p) })
          : !isPast(p) ? h("button", { class: "btn sm", text: "Cancel " + what(p), onclick: () => cancelPractice(p) }) : null,
        !hasAny ? h("button", { class: "btn sm", text: "Delete", onclick: () => deletePractice(p) }) : null)),
    p.cancelled ? h("div", { class: "msg warn" }, h("b", { text: "Cancelled" }), p.fee > 0 ? "Everyone who paid by card was refunded in full." : "Everyone was taken off the list.") : null,
    isPast(p) && rows.length ? h("small", { class: "muted", text: "Attendance: " + came + " attended · " + missed + " no-show" + (missed === 1 ? "" : "s") + ". Tap No-show for anyone who wasn't there." }) : null,
    invited.length ? h("div", { class: "row wrap" }, h("small", { text: "Invited:" }), invited.map((i) => h("span", { class: "chip" }, pname(i.user_id) + " ",
      h("button", { class: "x", "aria-label": "Remove invite for " + pname(i.user_id), text: "×", onclick: () => act(() => q(sb.from("invites").delete().eq("practice_id", p.id).eq("user_id", i.user_id)), "Invite removed.") })))) : null,
    rows.length ? rows.map((s) => {
      const pr = S.profiles[s.user_id] || {};
      const chip = isOwed(s) ? ["Owes " + money(s.amount_cents), "bad"] : s.status === "waitlist" ? ["Waitlist", "warn"] : s.status === "pending" ? [(s.amount_cents ? "Paying" : "Claiming") + " (held)", "warn"] : s.paid_via === "stripe" ? ["Paid " + money(s.amount_cents), "good"]
        : ({ membership: ["Member", "blue"], manual: ["Marked paid", "good"], comp: ["Complimentary", "blue"], credit: ["Credit", "blue"], credit_account: ["Account credit", "good"], teamup: ["Booked in TeamUp", "blue"] })[s.paid_via] || ["Free", "blue"];
      const ns = rosterBySignup[s.id]?.no_shows ?? (s.no_show ? 1 : 0), pro = pr.pronouns && pr.pronouns !== "Prefer not to answer" ? " (" + pr.pronouns + ")" : "";
      const warn = S.usawWarn[s.id];
      return h("div", { class: "mrow", "data-k": "signup:" + s.id },
        h("div", { class: "who" }, h("b", { text: pname(s.user_id) + pro }), h("span", {}, h("span", { class: "chip " + chip[1], text: chip[0] }), " ", h("span", { class: "chip", text: roleName(s.role) }), s.no_show ? [" ", h("span", { class: "chip bad", text: "No-show" })] : null)),
        h("small", { text: [pr.phone, pr.emergency_name ? "Emergency: " + pr.emergency_name + (pr.emergency_relationship ? " (" + pr.emergency_relationship + ")" : "") + (pr.emergency_phone ? " " + pr.emergency_phone : "") : "", pr.usaw_number ? "USAWP " + pr.usaw_number + (pr.usaw_expires ? " exp " + pr.usaw_expires : "") : "", ns ? ns + " no-show" + (ns > 1 ? "s" : "") : ""].filter(Boolean).join(" · ") || pr.email || "" }),
        pr.medical_notes ? h("small", { class: "medical", text: "Medical: " + pr.medical_notes }) : null,
        notesBits({ allergies: pr.allergies, staff_note: rosterBySignup[s.id]?.staff_note }),
        usawRosterLine(pr.usaw_status, warn, pr.usaw_expires, p),
        h("div", { class: "btns" },
          s.status !== "confirmed" ? h("button", { class: "btn sm primary", text: "Mark paid", onclick: () => act(() => rpc("coach_mark_paid", { p_signup: s.id }), "Marked paid.", { updateRoster: true }) }) : null,
          isOwed(s) ? owedButtons(s.id, !!pr.card_charge_ok_at, pname(s.user_id)) : null,
          isPast(p) && s.status === "confirmed" ? h("button", { class: "btn sm", "data-k": "no-show:" + s.id, text: s.no_show ? "Undo no-show" : "No-show",
            onclick: () => act(() => rpc("coach_set_no_show", { p_signup: s.id, p_value: !s.no_show }), null, { updateRoster: true }) }) : null,
          s.stripe_payment_intent ? h("a", { class: "btn sm", href: stripeUrl(s.stripe_payment_intent), target: "_blank", rel: "noopener", text: "Stripe" }) : null,
          !isPast(p) || s.added_by ? h("button", { class: "btn sm", text: "Remove", onclick: () => removePlayer(s) }) : null));
    }) : h("small", { text: "No signups yet." }));
}
// 027: allergies and the staff-only note (with TeamUp's notes), under the medical note on every roster.
function notesBits(s) {
  return [s.allergies ? h("small", { class: "medical", text: "Allergies: " + s.allergies }) : null,
    s.staff_note ? h("small", { class: "staff-note", text: "Staff note: " + s.staff_note }) : null];
}
// 027: a practice's roster as a spreadsheet, and the emails of everyone going, for coaches and admins.
const ROSTER_HEAD = ["First name", "Last name", "Pronouns", "Role", "Status", "Paid", "Checked in", "Team", "Phone", "Email", "Allergies", "Medical notes"];
function rosterPaid(s) {
  if (s.owes_cents) return "Owes " + money(s.owes_cents);
  if (s.status !== "confirmed") return "";
  return ({ stripe: "Paid", membership: "Member", manual: "Marked paid", comp: "Complimentary", credit: "Credit", teamup: "Booked in TeamUp", credit_account: "Account credit" })[s.paid_via] || "Free";
}
function rosterTools(rows, p, copyOk = true) {
  if (!rows.length) return null;
  const going = rows.filter((s) => s.status === "confirmed");
  const csv = () => downloadCsv("sf-tsunami-roster-" + pacificDate(p.start) + ".csv", ROSTER_HEAD, rows.map((s) => [s.first_name, s.last_name,
    s.pronouns && s.pronouns !== "Prefer not to answer" ? s.pronouns : "", roleName(s.role), s.status === "waitlist" ? "Waitlist" + (s.place ? " #" + s.place : "") : s.status === "pending" ? "Held" : "Going",
    rosterPaid(s), s.checked_in_at ? "Yes" : "", s.team || "", s.phone, s.email, s.allergies, s.medical_notes]));
  return h("div", { class: "btns roster-tools" }, h("button", { class: "btn sm", text: "Download roster", onclick: csv }),
    copyOk ? h("button", { class: "btn sm", text: "Copy emails", onclick: () => copyEmails(going.map((s) => s.email)) }) : null);
}
// Coaches (attendance only, migration 024): who's coming, with what matters at the pool, and no-shows afterwards.
// Comes from staff_roster(), which gives coaches exactly these details and nothing about payments beyond what is owed.
function staffBlock(p) {
  const rows = (S.staffRows || []).filter((s) => s.practice_id === p.id)
    .sort((a, b) => (a.status === "waitlist") - (b.status === "waitlist") || (a.role > b.role ? 1 : a.role < b.role ? -1 : ms(a.created_at) - ms(b.created_at)));
  const going = rows.filter((s) => s.status === "confirmed");
  const missed = going.filter((s) => s.no_show).length;
  const nm = (s) => ((s.first_name || "") + " " + (s.last_name || "")).trim() || "Someone";
  return h("div", { class: "manage" },
    h("div", { class: "row between" }, h("span", { class: "eyebrow", text: "Roster and attendance" }), h("small", { class: "muted", text: plural(going.length, "player") })),
    rosterTools(rows, p),
    isPast(p) && going.length ? h("small", { class: "muted", text: "Attendance: " + (going.length - missed) + " attended · " + plural(missed, "no-show") + ". Tap No-show for anyone who wasn't there." }) : null,
    rows.length ? rows.map((s) => {
      const chip = s.owes_cents ? ["Owes " + money(s.owes_cents), "bad"] : s.status === "waitlist" ? ["Waitlist" + (s.place ? " #" + s.place : ""), "warn"] : s.status === "pending" ? ["Paying (held)", "warn"]
        : ({ stripe: ["Paid", "good"], membership: ["Member", "blue"], manual: ["Marked paid", "good"], comp: ["Complimentary", "blue"], credit: ["Credit", "blue"], credit_account: ["Account credit", "good"], teamup: ["Booked in TeamUp", "blue"] })[s.paid_via] || ["Free", "blue"];
      const pro = s.pronouns && s.pronouns !== "Prefer not to answer" ? " (" + s.pronouns + ")" : "";
      return h("div", { class: "mrow", "data-k": "signup:" + s.signup_id },
        h("div", { class: "who" }, h("b", { text: nm(s) + pro }), h("span", {}, h("span", { class: "chip " + chip[1], text: chip[0] }), " ", h("span", { class: "chip", text: roleName(s.role) }),
          s.team ? [" ", teamChip(s.team)] : null, birthdayText(s, p) ? [" ", h("span", { class: "chip bday", text: birthdayText(s, p) })] : null,
          s.checked_in_at ? [" ", h("span", { class: "chip good", text: "Checked in" })] : null, s.no_show ? [" ", h("span", { class: "chip bad", text: "No-show" })] : null)),
        h("small", { text: [s.phone, s.emergency_name ? "Emergency: " + s.emergency_name + (s.emergency_relationship ? " (" + s.emergency_relationship + ")" : "") + (s.emergency_phone ? " " + s.emergency_phone : "") : "", s.no_shows ? plural(s.no_shows, "no-show") : ""].filter(Boolean).join(" · ") }),
        s.medical_notes ? h("small", { class: "medical", text: "Medical: " + s.medical_notes }) : null,
        notesBits(s),
        usawRosterLine(s.usaw_status, s.warning, s.usaw_expires, p),
        isPast(p) && s.status === "confirmed" ? h("div", { class: "btns" }, h("button", { class: "btn sm", "data-k": "no-show:" + s.signup_id, text: s.no_show ? "Undo no-show" : "No-show",
            onclick: () => act(() => rpc("coach_set_no_show", { p_signup: s.signup_id, p_value: !s.no_show }), null, { updateRoster: true }) })) : null);
    }) : h("small", { text: "No signups yet." }));
}
/* ---------- check-in at the pool (migration 026) ---------- */
// The database decides who can check in and when: from 30 minutes before the start until a day after the end (coaches),
// or until the end (players with the pool code). CHECKIN_MIN only words the screen.
const CHECKIN_MIN = 30;
// Our cap colours: [key, name, background, text]
const TEAMS = [["blue", "Blue", "#1f5fd6", "#ffffff"], ["white", "White", "#ffffff", "#0b1d2e"], ["orange", "Orange", "#ef7b25", "#111111"], ["black", "Black", "#111111", "#ffffff"],
  ["brown", "Brown", "#7a4a26", "#ffffff"], ["green", "Green", "#17803d", "#ffffff"]];
const hasTeams = (p) => p.kind !== "olympic_club" && p.raw.team_colors?.length >= 2;
const teamOf = (k) => TEAMS.find((t) => t[0] === k);
const checkinOpens = (p) => p.start - CHECKIN_MIN * 6e4;
const checkinOpen = (p) => !p.cancelled && S.now >= checkinOpens(p) && S.now <= p.end + 864e5;
// The card's check-in button shows from a day before (teams are picked 60-90 minutes ahead) until a day after.
const checkinShown = (p) => !p.cancelled && S.now >= p.start - 864e5 && S.now <= p.end + 864e5;
function teamChip(k, prefix) {
  const t = teamOf(k);
  if (!t) return null;
  return h("span", { class: "chip team" + (k === "white" ? " white" : ""), style: "background:" + t[2] + ";color:" + t[3], text: (prefix || "") + t[1] });
}
// Only within 7 days of the session, and never the year (staff_roster gives days from the session).
function birthdayText(s, p) {
  if (s.birthday_days == null) return null;
  const day = p.start + s.birthday_days * 864e5, md = (x) => F(x, { month: "numeric", day: "numeric" });
  return md(day) === md(S.now) ? "Birthday today" : "Birthday " + F(day, { weekday: "short", month: "short", day: "numeric" });
}

// A player's own signup: their cap colour, and checking themselves in with the pool code.
function myCheckinLine(p, s) {
  const canSelf = !s.checked_in_at && S.now >= checkinOpens(p) && S.now <= p.end;
  const showTeam = hasTeams(p) && s.role !== "goalie" && (s.team || checkinShown(p));
  if (!showTeam && !s.checked_in_at && !canSelf) return null;
  return h("div", { class: "acts myci" },
    showTeam ? teamChip(s.team, "Your team · ") || h("span", { class: "chip", text: "Not assigned yet" }) : null,
    s.checked_in_at ? h("span", { class: "chip good", text: "Checked in " + tm(ms(s.checked_in_at)) }) : null,
    canSelf ? h("button", { class: "btn sm", text: "I'm here", onclick: () => selfCheckIn(p) }) : null);
}
function selfCheckIn(p) {
  const v = { code: "" };
  const go = () => { close(); act(() => rpc("self_check_in", { p_practice: p.id, p_code: v.code }), "You're checked in. Have a good " + what(p) + "!"); };
  const close = modal([h("h3", { text: "Check in" }),
    h("p", { class: "muted", text: "Enter the 4-digit code from the coach's check-in screen." }),
    h("label", { class: "f" }, "Pool code", h("input", { type: "text", id: "sc_code", inputmode: "numeric", autocomplete: "one-time-code", maxLength: 4, pattern: "[0-9]*",
      oninput: (e) => { v.code = e.target.value; }, onkeydown: (e) => { if (e.key === "Enter") go(); } })),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }), h("button", { class: "btn primary", text: "Check in", onclick: go }))]);
}
function inviteForm(p) {
  const v = { email: "" };
  const close = modal([h("h3", { text: "Invite to " + label(p) }),
    h("p", { class: "muted", text: "They can sign up even if this is invite only, limited to certain tiers, or not open to them yet. It does not add spots." }),
    h("label", { class: "f" }, "Their email", h("input", { type: "email", id: "i_email", oninput: (e) => { v.email = e.target.value; } })),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Invite", onclick: () => { close(); act(() => rpc("coach_invite", { p_practice: p.id, p_email: v.email }), (n) => "Invited " + (n || v.email) + ". They see it next time they open the app."); } }))]);
}
const isOwed = (s) => s.status === "confirmed" && !!s.owed_since && !s.paid_via;
const payLink = (id) => ((S.settings && S.settings.site_url) || location.origin).replace(/\/$/, "") + "/?pay=" + id;
// Someone showed up without signing up: once the session has started, a coach adds them. Their membership, Complimentary
// plan or a credit covers it as usual; otherwise the coach says how they pay.
function addPlayerForm(p) {
  const v = { user: null, role: "field", how: "owe" };
  const revision = sessionRevision;
  let timer, searchVersion = 0;
  const results = h("div", { class: "list picks", id: "ap_results", "aria-live": "polite" });
  const picked = h("div", { id: "ap_picked" });
  const cardOpt = h("input", { type: "radio", name: "ap_how", value: "card", onchange: () => { v.how = "card"; } });
  const cardNote = h("small", { class: "muted" });
  const name = (x) => (x.first_name + " " + x.last_name).trim() || x.email;
  const drawPicked = () => {
    picked.replaceChildren(v.user ? h("div", { class: "msg" }, h("b", { text: name(v.user) }), " " + v.user.email)
      : h("small", { class: "muted", text: "Search for the player by name or email." }));
    const card = !!v.user?.card_charge_ok;
    cardOpt.disabled = !card;
    if (!card && v.how === "card") { v.how = "owe"; owe.checked = true; }
    cardNote.textContent = v.user && !card ? " (they haven't allowed coach charges)" : "";
  };
  const search = (input) => {
    clearTimeout(timer);
    const version = ++searchVersion, query = input.value.trim();
    v.user = null;
    drawPicked();
    results.replaceChildren();
    if (query.length < 2) return;
    results.append(h("small", { class: "muted", text: "Searching…" }));
    timer = setTimeout(async () => {
      const found = await rpc("coach_find_walk_in_players", { p_practice: p.id, p_query: query }).catch(() => null);
      if (!results.isConnected || revision !== sessionRevision || version !== searchVersion || !isAdmin()) return;
      if (!found?.length) {
        results.replaceChildren(h("small", { class: "muted", text: found
          ? "Nobody matches. They need an account first." : "Could not search for players. Try again." }));
        return;
      }
      results.replaceChildren(...found.map((person) => h("button", { class: "li pick", type: "button", onclick: () => {
        v.user = person;
        results.replaceChildren();
        drawPicked();
      } }, h("b", { text: name(person) }), h("small", { text: " " + person.email }))));
    }, 180);
  };
  const owe = h("input", { type: "radio", name: "ap_how", value: "owe", checked: true, onchange: () => { v.how = "owe"; } });
  const close = modal([h("h3", { text: "Add someone to " + label(p) }),
    h("p", { class: "muted", text: "For someone who showed up without signing up. Their membership, Complimentary plan or a credit covers it as usual." }),
    h("label", { class: "f" }, "Player", h("input", { type: "search", id: "ap_search", autocomplete: "off", maxlength: 254, oninput: (e) => search(e.target) })),
    results, picked,
    p.goalieCap > 0 ? h("label", { class: "f" }, "Played as", h("select", { id: "ap_role", onchange: (e) => { v.role = e.target.value; } },
      h("option", { value: "field", text: "Field" }), h("option", { value: "goalie", text: "Goalie" }))) : null,
    h("fieldset", { class: "f" }, h("legend", { text: "If they have to pay " + money(p.fee == null ? (S.settings.drop_in_cents || 0) : p.fee) }),
      h("label", { class: "check" }, owe, h("span", { text: "They owe it: they get a Pay link in the app" })),
      h("label", { class: "check" }, cardOpt, h("span", { text: "Charge their saved card now" }), cardNote),
      h("label", { class: "check" }, h("input", { type: "radio", name: "ap_how", value: "manual", onchange: () => { v.how = "manual"; } }), h("span", { text: "They paid another way (cash, Venmo)" })),
      h("label", { class: "check" }, h("input", { type: "radio", name: "ap_how", value: "waive", onchange: () => { v.how = "waive"; } }), h("span", { text: "No charge" }))),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Add", onclick: () => {
        if (!v.user) { toast("Pick the player first.", true); return; }
        const u = v.user, how = v.how;
        close();
        act(async () => {
          const r = await rpc("coach_add_player", { p_practice: p.id, p_user: u.id, p_role: v.role, p_how: how === "card" ? "owe" : how });
          if (how === "card" && r.via === "owe") {
            try { return { ...r, charged: await fn("charge-saved-card", { signup_id: r.signup_id }) }; }
            catch (e) { return { ...r, chargeError: e.message }; }
          }
          return r;
        }, (r) => addedMessage(r));
      } }))]);
  drawPicked();
}
function addedMessage(r) {
  const who = "Added " + (r.name || "them");
  if (r.chargeError) return { text: who + ". The card did not go through: " + r.chargeError + " They owe " + money(r.amount) + ".", err: true };
  if (r.charged && r.charged.credit) return who + ". Paid from their account credit.";
  if (r.charged) return who + " and charged " + money(r.charged.amount) + (r.charged.card ? " to their " + r.charged.card : "") + ".";
  return ({
    membership: who + ". Covered by their membership" + (r.plan ? " (" + r.plan + ")" : "") + ".",
    comp: who + " (Complimentary).", credit: who + ". Used one of their credits.", free: who + ". No charge.", manual: who + ", marked paid.",
    owe: who + ". They owe " + money(r.amount) + " and see a Pay button in the app. Copy Pay link sends it to them directly.",
  })[r.via] || who + ".";
}
function owedButtons(signupId, card, name) {
  return [
    card ? h("button", { class: "btn sm primary", text: "Charge card", onclick: () => chargeCard(signupId, name) }) : null,
    h("button", { class: "btn sm", text: "Copy Pay link", onclick: () => copyText(payLink(signupId), "Pay link copied. Send it to " + name + ".") }),
    h("button", { class: "btn sm", text: "Mark paid", onclick: () => act(() => rpc("coach_mark_paid", { p_signup: signupId }), "Marked paid.") }),
    h("button", { class: "btn sm ghost", text: "Waive", onclick: () => waiveOwed(signupId, name) }),
  ];
}
async function chargeCard(signupId, name) {
  if (!(await ask("Charge " + name + "'s saved card?", "They allowed coach charges, and they get an email receipt from Stripe.", "Charge"))) return;
  act(() => fn("charge-saved-card", { signup_id: signupId }), (r) => r.credit ? "Paid from their account credit." : "Charged " + money(r.amount) + (r.card ? " to their " + r.card : "") + ".");
}
async function waiveOwed(signupId, name) {
  if (await ask("Waive what " + name + " owes?", "They stay on the list and pay nothing.", "Waive")) act(() => rpc("coach_waive_owed", { p_signup: signupId }), "Waived.");
}
async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch (_) {
    const close = modal([h("h3", { text: "Copy this" }), h("textarea", { readOnly: true, id: "copy_out", text, rows: 3 }),
      h("div", { class: "row end" }, h("button", { class: "btn", text: "Close", onclick: () => close() }))]);
  }
}
// The Pay link in a coach's message or email: /?pay=<signup>. It survives signing in, then opens Checkout.
let payChecked = false;
function payFromLink() {
  const u = new URL(location.href), id = u.searchParams.get("pay");
  if (id) {
    try { localStorage.setItem("tsunami.pay", id); } catch (_) { /* private mode */ }
    u.searchParams.delete("pay");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
  }
  if (!S.session || S.readyScreen !== "practices" || S.err?.screen === "practices" || payChecked) return;
  let want = id;
  try { want = want || localStorage.getItem("tsunami.pay"); localStorage.removeItem("tsunami.pay"); } catch (_) { /* private mode */ }
  if (!want) return;
  payChecked = true;
  if ((S.owed || []).some((o) => o.signup_id === want)) act(() => startCheckout(want), (r) => r);
  else toast("Nothing to pay there: it is already paid, or it was for a different account.");
}
// For Google Groups or Gmail: one list, comma-separated, to paste into Bcc.
async function copyEmails(list) {
  const emails = [...new Set(list.filter(Boolean))];
  if (!emails.length) { toast("No emails to copy.", true); return; }
  const text = emails.join(", ");
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied " + emails.length + " email" + (emails.length === 1 ? "" : "s") + ". Paste them into Bcc.");
  } catch (_) {
    const close = modal([h("h3", { text: emails.length + " email" + (emails.length === 1 ? "" : "s") }), h("p", { class: "muted", text: "Select all and copy, then paste into Bcc." }),
      h("textarea", { readOnly: true, id: "emails_out", text, rows: 6 }), h("div", { class: "row end" }, h("button", { class: "btn", text: "Close", onclick: () => close() }))]);
  }
}
async function removePlayer(s) {
  const paid = s.status === "confirmed" && s.paid_via === "stripe";
  if (!(await ask("Remove " + pname(s.user_id) + "?", "They lose their spot and the next person in line moves up." + (paid ? " Their " + money(s.amount_cents) + " payment is refunded." : ""), "Remove", true))) return;
  act(() => fn("cancel-signup", { signup_id: s.id, force_refund: true }), (r) => r.message || (r.refunded ? "Removed and refunded." : "Removed."), { updateRoster: true });
}
/* ---------- coach tools: Practices, Members, Payments, Setup ---------- */
const COACH_TABS = [["practices", "Practices"], ["members", "Members"], ["payments", "Payments"], ["reports", "Reports"], ["teamup", "TeamUp"],
  ["usawp", "USA Water Polo"], ["setup", "Setup"]];
// Coach tools' code loads only for coaches and admins (when their role is known), or when someone opens coach tools or
// check-in, so a player's phone never downloads it. The controllers below are set once it has loaded.
let scheduling, coachPayments, coachReports, coachMembers, coachCheckin, coachSetup, coachTeamUp, coachData, coachLoad = null;
const coachLoaded = () => !!coachData;
function loadCoach() {
  return coachLoad ??= Promise.all([
    import("./coach-members.js?v=__BUILD__"), import("./coach-payments.js?v=__BUILD__"), import("./coach-reports.js?v=__BUILD__"),
    import("./coach-checkin.js?v=__BUILD__"), import("./coach-setup.js?v=__BUILD__"), import("./coach-teamup.js?v=__BUILD__"),
    import("./coach-practices.js?v=__BUILD__"), import("./practice-scheduling.js?v=__BUILD__"),
  ]).then(([members, payments, reports, checkin, setup, teamup, practices, sched]) => {
    createCoachTools({ members, payments, reports, checkin, setup, teamup, scheduling: sched });
    coachData = {
      readCoachMembers: members.readCoachMembers, readCoachPayments: payments.readCoachPayments, readCoachSetup: setup.readCoachSetup,
      readCoachTeamUp: teamup.readCoachTeamUp, loadCoachPractices: practices.loadCoachPractices, renderCoachPractices: practices.renderCoachPractices,
    };
  }).catch((e) => { coachLoad = null; throw e; });
}
// The USA Water Polo import is used about once a month, so its code (and the CSV reader) loads only when its tab opens.
let coachUsawp = null, usawpLoad = null;
function loadUsawp() {
  return usawpLoad ??= import("./coach-usawp.js?v=__BUILD__").then((mod) => {
    coachUsawp = mod.createCoachUsawp({ act, ask, isBusy: () => busy, currentUser: () => S.session?.user.id });
    return mod;
  }).catch((e) => { usawpLoad = null; throw e; });
}
// The per-practice coach buttons can be tapped before the code has arrived: they wait for it.
const withCoach = (go) => (...args) => (coachLoaded() ? go(...args)
  : loadCoach().then(() => go(...args), () => toast("Could not load coach tools. Check your connection and try again.", true)));
const cancelPractice = withCoach((p) => scheduling.cancelPractice(p));
const deletePractice = withCoach((p) => scheduling.deletePractice(p));
const reopenPractice = withCoach((p) => scheduling.reopenPractice(p));
const practiceForm = withCoach((p, kind) => scheduling.practiceForm(p, kind, {
  settings: S.settings || {}, venues: S.venues, tiers: S.tiers,
  locked: !!p && S.coachSignups.some((s) => s.practice_id === p.id),
}));
const practiceScheduleDialog = (edit) => scheduling.practiceScheduleDialog(edit, {
  practices: S.practices, settings: S.settings, venues: S.venues, now: S.now,
});

const setupTab = () => coachSetup.view({
  settings: S.settings, tiers: S.tiers, agreements: S.agreements, venues: S.venues, profiles: S.profiles,
}, S.setupData);

function createCoachTools(mods) {
  scheduling = mods.scheduling.createPracticeScheduling({
    act, ask, modal, tiersEnabled: TIERS_ON, what,
    onSaved: async (message) => {
      toast(message);
      await refresh({ replace: true });
    },
  });
  coachPayments = mods.payments.createCoachPayments({
    act, modal, render, toast, owedButtons,
    invalidatePayments: () => { S.paymentsList = null; },
    invalidateMembers: () => { S.members = null; },
  });

  coachReports = mods.reports.createCoachReports({
    act, modal, render, refresh, toast, stripeMode: cfg.stripeMode,
    kindName: (kind) => KIND[kind] || kind,
    invalidate: () => { S.rep = null; },
    isCurrent: (report) => isAdmin() && screenKey() === "coach/reports" && S.rep === report,
  });

  coachMembers = mods.members.createCoachMembers({
    act, ask, modal, render, toast, copyEmails, isAdmin, tiersEnabled: TIERS_ON,
    invalidateMembers: () => { S.members = null; },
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
    act, ask, modal, render, renderRows: () => render({ updateCheckin: true }), toast, setBusy, isBusy: () => busy, now: () => S.now,
    isCurrent: (c) => S.view === "checkin" && S.ci === c && isStaff(),
    renderAtTop: () => { S.toTop = true; render(); },
    dropInCents: () => S.settings?.drop_in_cents || 0,
    isStaff, isStaffRole, isAdmin, twoStepPanel, label, what, roleName, hue, initials, addedMessage,
    checkinOpen, checkinOpens, checkinMinutes: CHECKIN_MIN, hasTeams, teamOf, teamChip, birthdayText,
  });

  coachSetup = mods.setup.createCoachSetup({ act, ask, modal, toast, pname, tiersEnabled: TIERS_ON, now: () => S.now });
  coachTeamUp = mods.teamup.createCoachTeamUp({
    currentUser: () => S.session?.user.id,
    act, ask, modal, render, toast, setBusy, isBusy: () => busy,
    invalidateTeamUp: () => { S.tu = null; },
    finishUpload: () => {
      setBusy(false);
      S.tu = null;
      S.editing = false;
      return refresh({ replace: true });
    },
    readMembers: async () => {
      if (S.members !== null) return S.members;
      const revision = sessionRevision;
      const members = await mods.members.readCoachMembers(S.membersDays).catch(() => []);
      if (revision !== sessionRevision || screenKey() !== "coach/teamup") return null;
      return S.members ??= members;
    },
  });
}

function coachNav() {
  return h("nav", { class: "tabs seven", "aria-label": "Coach tools" }, COACH_TABS.map(([k, t]) =>
    h("a", { href: "#coach" + (k === "practices" ? "" : "/" + k), "aria-current": S.coachTab === k ? "page" : null, text: t })));
}

function coachView() {
  if (isStaffRole() && !isStaff()) return [h("a", { href: "#practices", class: "link", text: "← Practices" }), twoStepPanel()];
  if (!isStaff()) return [h("a", { href: "#practices", class: "link", text: "← Practices" }), h("div", { class: "empty", text: "Coach tools are for coaches." })];
  if (isCoachOnly()) return [h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("p", { class: "muted", text: "Rosters, with no-show marking, are under each practice (Roster and attendance)." }),
    ...(S.rep && S.rep.weeks ? coachReports.attendanceView(S.rep) : [h("div", { class: "empty", text: "Loading…" })])];
  const body = S.coachTab === "members" ? coachMembers.view({
    members: S.members, days: S.membersDays, now: S.now, tiers: S.tiers,
  }) : S.coachTab === "payments" ? coachPayments.view({
    paymentsList: S.paymentsList, failedPayments: S.failedPayments, coachOwed: S.coachOwed, now: S.now,
  }) : S.coachTab === "reports" ? coachReports.view(S.rep) : S.coachTab === "teamup" ? coachTeamUp.view(S.tu)
    : S.coachTab === "usawp" ? (coachUsawp ? coachUsawp.view(S.usawp) : [h("div", { class: "empty", text: "Loading…" })]) : S.coachTab === "setup" ? setupTab() : practicesTab();
  const bad = S.problems.filter((x) => x.level === "bad").length;
  const banner = bad && S.coachTab !== "reports" ? h("div", { class: "banner bad", role: "status" }, h("span", { text: plural(bad, "problem") + " " + (bad === 1 ? "needs" : "need") + " a look. " }), h("a", { href: "#coach/reports", text: "Open Reports", onclick: coachReports.showProblems })) : null;
  return [h("a", { href: "#practices", class: "link", text: "← Practices" }), coachNav(), banner, ...body].filter(Boolean);
}

function practicesTab() {
  const { practices, coachSignups, refundIssues, now } = S;
  return coachData.renderCoachPractices({ practices, coachSignups, refundIssues, now }, {
    act, stripeUrl, practiceForm, practiceScheduleDialog,
    openRoster: (id) => {
      S.open[id] = true;
      S.manage[id] = true;
      S.tab = "all";
      S.focus = id;
    },
  });
}

/* ---------- sign in ---------- */
function authView() {
  const d = S.authDraft || (S.authDraft = { email: "", password: "", first: "", last: "" });
  const inp = (label, key, type, ac) => h("label", { class: "f" }, label, h("input", { type, value: d[key], autocomplete: ac, oninput: (e) => { d[key] = e.target.value; } }));
  const creating = S.authMode === "signup";
  const submit = () => act(async () => {
    if (!d.email.trim() || !d.password) throw new Error("Enter your email and password.");
    if (creating) {
      if (!d.first.trim()) throw new Error("Enter your first name.");
      const problem = await passwordProblem(d.password);
      if (problem) throw new Error(problem);
      const { data, error } = await sb.auth.signUp({ email: d.email.trim(), password: d.password, options: { emailRedirectTo: cfg.siteUrl, data: { first_name: d.first.trim(), last_name: d.last.trim(), full_name: (d.first + " " + d.last).trim() } } });
      if (error) throw error;
      if (!data.session) return "Check your email to confirm your account, then sign in.";
      return "Welcome to SF Tsunami.";
    }
    const { error } = await sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
    if (error) throw new Error(error.message === "Invalid login credentials" ? "That email and password don't match. New here? Your TeamUp password doesn't work in this app, so choose \"Create an account\" first. Already signed up? Use \"Forgot password?\"." : error.message);
    return null;
  }, (m) => m);
  return [S.closedNotice ? h("div", { class: "banner", role: "status", text: "Your account is closed. Thanks for playing with SF Tsunami." }) : null,
    h("section", { class: "panel auth" },
    h("h2", { text: creating ? "Create account" : "Sign in" }),
    h("p", { class: "sub", text: "Sign up for SF Tsunami practices and pay online." }),
    cfg.google ? h("button", { class: "btn block google", onclick: () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: cfg.siteUrl } }) }, "Continue with Google") : null,
    cfg.google ? h("div", { class: "or", text: "or" }) : null,
    creating ? h("div", { class: "grid2" }, inp("First name", "first", "text", "given-name"), inp("Last name", "last", "text", "family-name")) : null,
    inp("Email", "email", "email", "email"), inp("Password", "password", "password", creating ? "new-password" : "current-password"),
    h("button", { class: "btn primary block", text: creating ? "Create account" : "Sign in", onclick: submit }),
    h("div", { class: "row between" },
      h("button", { class: "linkish", text: creating ? "I already have an account" : "Create an account", onclick: () => { S.authMode = creating ? "signin" : "signup"; render(); } }),
      !creating ? h("button", { class: "linkish", text: "Forgot password?", onclick: () => act(async () => { if (!d.email.trim()) throw new Error("Enter your email first."); await q(sb.auth.resetPasswordForEmail(d.email.trim(), { redirectTo: cfg.siteUrl })); }, "Check your email for a reset link.") }) : null),
    installButton()), publicSchedule()];
}
// What's coming up, for someone who hasn't signed in: no names, just when, where, the price and how full it is.
async function loadPublic(current) {
  try {
    const { data, error } = await sb.rpc("public_schedule", { p_days: 28 });
    if (current() && !error && Array.isArray(data)) S.pub = data.map(normPractice).map((p, i) => ({ ...p, counts: data[i] }));
  } catch (_) { /* offline: keep what we had; the sign-in box works either way */ }
}
function publicSchedule() {
  if (!S.pub) return null;
  const spots = (p) => {
    const c = p.counts, wait = c.waiting ? " · " + c.waiting + " waiting" : "";
    return (p.goalieCap === 0 ? c.field_taken + "/" + p.fieldCap + " spots taken" : c.field_taken + "/" + p.fieldCap + " field · " + c.goalie_taken + "/" + p.goalieCap + " goalies") + wait;
  };
  const row = (p) => {
    const c = p.counts, isFull = c.field_taken >= p.fieldCap && c.goalie_taken >= p.goalieCap;
    const chip = p.cancelled ? ["Cancelled", "bad"] : S.now < p.opensAt ? ["Opens in " + rel(p.opensAt), ""] : isFull ? ["Full", "warn"] : ["Open", "blue"];
    const price = p.fee ? money(p.fee) + " drop-in" : "Free";
    return shortCard(p, chip, p.cancelled ? null : [p.address, spots(p) + " · " + price].filter(Boolean));
  };
  return h("section", { class: "panel", id: "schedule" }, h("h2", { text: "Coming up" }),
    h("p", { class: "sub", text: "The next four weeks. Sign in or create an account to sign up. Members get 8 practices a month; anyone can drop in." }),
    S.pub.length ? h("div", { class: "list" }, S.pub.map(row)) : h("div", { class: "empty", text: "Nothing posted for the next four weeks yet. Check back soon." }));
}
function recoveryCodeView() {
  const email = h("input", { type: "email", autocomplete: "email", required: true });
  const code = h("input", { type: "text", inputMode: "numeric", autocomplete: "one-time-code", required: true });
  const submit = (event) => {
    event.preventDefault();
    const token = code.value.trim();
    const address = email.value.trim();
    act(async () => {
      if (!/^\d{6,10}$/.test(token)) throw new Error("Enter the code from your newest reset email.");
      await q(sb.auth.verifyOtp({ email: address, token, type: "recovery" }));
      location.hash = "";
    });
  };
  return h("form", { class: "panel auth", onsubmit: submit },
    h("h2", { text: "Enter your reset code" }),
    h("p", { class: "sub", text: "Use the email address on your account and the code from your newest reset email." }),
    h("label", { class: "f" }, "Email", email),
    h("label", { class: "f" }, "Reset code", code),
    h("button", { class: "btn primary block", type: "submit", disabled: busy, text: "Verify code" }),
    h("a", { class: "link", href: "#", text: "Back to sign in" }));
}

function recoveryDialog() {
  const v = { pw: "" };
  const close = modal([h("h3", { text: "Set a new password" }),
    h("label", { class: "f" }, "New password", h("input", { type: "password", autocomplete: "new-password", oninput: (e) => { v.pw = e.target.value; } })),
    h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Save password", onclick: async () => { const problem = await passwordProblem(v.pw); if (problem) { toast(problem, true); return; } close(); act(() => q(sb.auth.updateUser({ password: v.pw })), "Password saved."); } }))]);
}

/* ---------- shell ---------- */
function drawMe(updateInPlace = false) {
  const me = $("#me");
  if (!S.session) { me.replaceChildren(); return; }
  const name = S.me ? ((S.me.first_name + " " + (S.me.last_name ? S.me.last_name[0] + "." : "")).trim() || "Menu") : "Menu";
  const member = S.membership && S.membership.active;
  const link = (href, t) => h("a", { href, text: t, onclick: () => { S.menu = false; coachSetup?.clearDraft(); account.clearDraft(); setTimeout(drawMe, 0); } });
  const content = [
    h("button", { class: "mebtn", "data-k": "account-menu", "aria-haspopup": "true", "aria-expanded": S.menu, onclick: (e) => { e.stopPropagation(); S.menu = !S.menu; drawMe(); } },
      h("span", { class: "n", text: name }), h("span", { class: "tag" + (isStaffRole() ? " coach" : ""), text: isStaffRole() ? (S.me.role === "admin" ? "Admin" : "Coach") : (S.membership && S.membership.tier) || (member ? "Member" : "Drop In") }), "▾"),
    h("div", { class: "menu" + (S.menu ? " open" : "") }, link("#practices", "Practices"), link("#account", "Account and receipts"), isStaffRole() ? link("#coach", "Coach tools") : null)];
  if (updateInPlace) updatePracticeChildren(me, content);
  else me.replaceChildren(...content);
}
// A page left open (a tab for days, or the app on a phone's home screen) keeps running the version it loaded. Every
// few minutes, and on coming back to it, ask which version is published; if it's newer, offer a reload. The stamped
// file addresses make that reload fetch the new files rather than cached ones.
let newVersionShown = false, versionCheckedAt = 0;
async function checkVersion(minAgeMs) {
  if (!STAMPED || newVersionShown || Date.now() - versionCheckedAt < minAgeMs) return;
  versionCheckedAt = Date.now();
  try {
    const r = await fetch("version.txt?t=" + Date.now(), { cache: "no-store" });
    const v = r.ok ? (await r.text()).trim() : "";
    if (/^[0-9a-f]{7,40}$/.test(v) && v !== BUILD) {
      newVersionShown = true;
      const bar = $("#update");
      bar.replaceChildren(h("span", { text: "A new version of the app is available." }),
        h("button", { class: "btn sm", text: "Reload", onclick: () => location.reload() }));
      bar.hidden = false;
    }
  } catch (_) { /* offline: try again next time */ }
}
// While Stripe is in test mode (testers before launch), say so on every page and give the test card.
const testNotice = () => cfg.stripeMode !== "test" ? null : h("div", { class: "banner info", id: "test-notice" },
  h("span", {}, h("b", { text: "Test version: no real money is taken. " }),
    "To pay at Stripe's checkout, use card 4242 4242 4242 4242 with any future expiry date and any 3-digit security code."));
function render({ updatePractices = false, updateCheckin = false } = {}) {
  if (S.editing || (S.view === "checkin" && S.ci?.dragging)) { S.pending = true; return; }
  S.pending = false;
  const app = $("#app");
  const teams = !S.ci?.wrap && S.ci?.mode === "teams";
  const checkinList = S.ci?.wrap ? "#ci-wrap" : teams ? "#ci-teams" : "#ci_list";
  const checkinRows = checkinList + (S.ci?.wrap ? " .ci-ns" : teams ? " [data-player]" : " .ci-row");
  const checkinInPlace = updateCheckin && S.view === "checkin" && S.readyScreen === screenKey() && isStaff()
    && app.querySelector(checkinList);
  const inPlace = !!S.session && !S.me?.closed_at && !S.toTop
    && (checkinInPlace || (updatePractices && S.readyScreen === "practices" && !S.focus));
  drawMe(inPlace);
  if (!sb) { app.replaceChildren(h("div", { class: "banner bad", text: "This site is not set up yet: add the Supabase URL and anon key to config.js." })); return; }
  if (!S.authKnown) { app.replaceChildren(h("div", { class: "empty", text: "Loading practices…" })); return; }
  if (location.hash === "#reset-password") { app.replaceChildren(recoveryCodeView()); return; }
  if (!S.session) { app.replaceChildren(...[testNotice(), ...authView()].filter(Boolean)); return; }
  if ((S.view === "coach" || S.view === "checkin") && !coachLoaded()) {
    app.replaceChildren(h("div", { class: "empty", text: "Loading…" }));
    loadCoach().then(() => render(), () => {});
    return;
  }
  const screen = screenKey(), error = S.err?.screen === screen ? S.err.message : null;
  const loadError = error ? h("div", { class: "banner bad", role: "status" },
    h("span", { text: "Could not load this page (" + error + ")." }), h("button", { class: "btn sm", text: "Try again", onclick: () => refresh() })) : null;
  if (S.readyScreen !== screen) {
    const loading = { practices: "Loading practices…", account: "Loading your account…", coach: "Loading coach tools…", checkin: "Loading check-in…" };
    const back = S.view === "practices" ? null : h("a", { href: "#practices", class: "link", text: "← Practices" });
    const nav = S.view === "coach" && isAdmin() ? coachNav() : null;
    app.replaceChildren(...[testNotice(), back, nav, loadError || h("div", { class: "empty", text: loading[S.view] })].filter(Boolean));
    return;
  }
  const v = S.me?.closed_at ? account.closingView() : S.view === "account" ? account.accountView({
    me: S.me, now: S.now, teamupLinked: S.teamupLinked, agreements: S.agreements, accepted: S.accepted,
    membership: S.membership, tiers: S.tiers, myCode: S.myCode, email: S.session.user.email,
    staffRole: isStaffRole(), staff: isStaff(), admin: isAdmin(),
  }, S.accountData) : S.view === "coach" ? coachView() : S.view === "checkin" ? coachCheckin.view(S.ci, S.practices.find((p) => p.id === S.ci?.id)) : practicesView();
  const content = [testNotice(), loadError, ...v].filter(Boolean);
  if (inPlace) { updateRosterView(app, content, checkinInPlace ? checkinRows : null, Boolean(checkinInPlace && teams)); return; }
  // For full redraws, preserve focus, open sections and both scroll positions unless navigation reset them.
  const y = scrollY, keep = S.toTop ? null : remember(app);
  app.replaceChildren(...content);
  if (keep) restore(app, keep);
  if (S.view === "practices" && S.focus) { const el = document.getElementById("p-" + S.focus); if (el) { S.focus = null; el.scrollIntoView({ block: "start" }); } }
  else scrollTo(0, S.toTop ? 0 : y);
  S.toTop = false;
}
// Practices and live Check-in refreshes use this patch. Match cards and controls by their stable keys; unkeyed
// controls match their visible target so a different action cannot inherit keyboard focus.
function practiceNodeKey(node) {
  if (node.nodeType !== Node.ELEMENT_NODE) return node.nodeType;
  const { localName, id, dataset } = node;
  if (id || dataset.k) return JSON.stringify([localName, id || dataset.k]);
  const action = ["a", "button", "summary"].includes(localName);
  return JSON.stringify([localName, node.className, action ? node.getAttribute("href") : null,
    action ? node.getAttribute("aria-label") || node.textContent : null]);
}

function updatePracticeChildren(parent, content, teamPlayers) {
  const previous = Array.from(parent.childNodes);
  const available = new Map();
  for (const node of previous) {
    const key = practiceNodeKey(node);
    if (!available.has(key)) available.set(key, []);
    available.get(key).push(node);
  }
  const matches = content.map((next) => available.get(practiceNodeKey(next))?.shift() || teamPlayers?.get(next.dataset?.player));
  const retained = new Set(matches);
  for (const node of previous) if (!retained.has(node)) node.remove();
  let position = parent.firstChild;
  for (let i = 0; i < content.length; i++) {
    const next = content[i], node = matches[i] || next;
    if (node === next && teamPlayers && next.nodeType === Node.ELEMENT_NODE) {
      // New team columns can contain players that already have a button on the board.
      for (const player of next.querySelectorAll("[data-player]")) {
        const existing = teamPlayers.get(player.dataset.player);
        if (existing) {
          updatePracticeNode(existing, player);
          player.replaceWith(existing);
        }
      }
    }
    if (node !== position) parent.insertBefore(node, position);
    if (node !== next) updatePracticeNode(node, next, teamPlayers);
    position = node.nextSibling;
  }
}

function updatePracticeNode(node, next, teamPlayers) {
  if (node.nodeType !== Node.ELEMENT_NODE) {
    if (node.nodeValue !== next.nodeValue) node.nodeValue = next.nodeValue;
    return;
  }
  for (const attr of Array.from(node.attributes)) if (!next.hasAttribute(attr.name) && attr.name !== "open") node.removeAttribute(attr.name);
  for (const attr of next.attributes) if (node.getAttribute(attr.name) !== attr.value) node.setAttribute(attr.name, attr.value);
  if (node.matches('#ci-wrap input[type="checkbox"]') && node.checked !== next.checked) node.checked = next.checked;
  refreshViewHandlers(node, next);
  if (node.matches(".team-board")) teamPlayers = new Map([...node.querySelectorAll("[data-player]")].map((player) => [player.dataset.player, player]));
  updatePracticeChildren(node, Array.from(next.childNodes), teamPlayers);
}

function updateRosterView(app, content, checkinRows, teams) {
  const active = app.contains(document.activeElement) ? document.activeElement : null;
  const activeCard = active?.closest("article.card");
  const movingPlayer = teams && active?.dataset.movePlayer;
  const rows = checkinRows ? [...app.querySelectorAll(checkinRows)] : [];
  const index = checkinRows ? rows.indexOf(active?.closest(checkinRows)) : -1;
  const neighbors = index < 0 ? [] : [...rows.slice(index + 1), ...rows.slice(0, index).reverse()];
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    return box.top < innerHeight && box.bottom > 0;
  };
  const landmarks = checkinRows ? rows : [...app.querySelectorAll("article.card")];
  const anchors = (teams ? [] : [active, ...landmarks]).filter((el) => el && visible(el))
    .map((el) => [el, el.getBoundingClientRect().top]);
  const y = scrollY;

  updatePracticeChildren(app, content);
  if (active && (active !== document.activeElement || active.disabled)) {
    const roster = activeCard?.isConnected && activeCard.querySelector(".going button");
    const nextRow = neighbors.find((row) => row.isConnected && !row.disabled);
    const selectedPlayer = movingPlayer && [...app.querySelectorAll("[data-player]")].find((player) => player.dataset.player === movingPlayer && !player.disabled);
    const fallback = teams ? selectedPlayer || nextRow || app.querySelector('.team-person:not(:disabled), [role="tab"][aria-selected="true"]')
      : checkinRows ? nextRow?.querySelector(".ci-name, input") || app.querySelector('#ci-wrap-save, .ci-filter[aria-pressed="true"]')
      : roster || app.querySelector('[role="tab"][aria-selected="true"]');
    (active.isConnected && !active.disabled ? active : fallback)?.focus({ preventScroll: true });
  }
  const [anchor, top] = anchors.find(([el]) => el.isConnected) || [];
  const target = anchor ? scrollY + anchor.getBoundingClientRect().top - top : y;
  if (Math.abs(scrollY - target) >= 1) scrollTo(0, target);
}

// Elements are matched across a redraw by their data-k or id if they have one, otherwise by kind and text, and by
// position among elements that look the same.
function fingerprint(el) {
  if (el.dataset.k) return "k:" + el.dataset.k;
  if (el.id) return "#" + el.id;
  const label = el.tagName === "DETAILS" ? (el.querySelector("summary") || el).textContent : el.textContent;
  return el.tagName + ":" + (el.getAttribute("aria-label") || "") + ":" + label.replace(/\s+/g, " ").trim().slice(0, 80);
}
function locate(els) {
  const seen = new Map();
  return els.map((el) => { const f = fingerprint(el), n = seen.get(f) || 0; seen.set(f, n + 1); return f + "#" + n; });
}
function remember(root) {
  const all = [...root.querySelectorAll("details, .scrollx, button, a[href], summary, [tabindex]")];
  const keys = locate(all);
  const at = (pick) => all.map((el, i) => pick(el) ? keys[i] : null).filter(Boolean);
  const a = document.activeElement;
  return {
    open: at((el) => el.tagName === "DETAILS" && el.open),
    side: all.map((el, i) => (el.classList.contains("scrollx") && el.scrollLeft ? [keys[i], el.scrollLeft] : null)).filter(Boolean),
    focus: a && root.contains(a) && all.includes(a) ? keys[all.indexOf(a)] : null,
  };
}
function restore(root, keep) {
  const all = [...root.querySelectorAll("details, .scrollx, button, a[href], summary, [tabindex]")];
  const keys = locate(all), find = (k) => all[keys.indexOf(k)];
  for (const k of keep.open) { const el = find(k); if (el && !el.open) el.open = true; }
  for (const [k, x] of keep.side) { const el = find(k); if (el) el.scrollLeft = x; }
  if (keep.focus) { const el = find(keep.focus); if (el) el.focus({ preventScroll: true }); }
}
function route() {
  const [x, tab] = location.hash.slice(1).split("/");
  const page = screenKey();
  S.view = ["account", "coach", "checkin"].includes(x) ? x : "practices";
  if (S.view === "coach" || S.view === "checkin") loadCoach().catch(() => {});   // start now, while signing in
  account.clearDraft(S.view !== "account");
  if (S.view === "checkin" && (!S.ci || S.ci.id !== tab)) {
    S.ci = { id: tab, mode: "checkin", filter: "todo", q: "", open: {}, keep: {}, wrap: false, rows: null, code: null };
  }
  if (/^practice-/.test(x || "")) { S.focus = x.slice(9); S.tab = "all"; }
  S.coachTab = S.view === "coach" && ["members", "payments", "reports", "teamup", "usawp", "setup"].includes(tab) ? tab : "practices";
  if (screenKey() !== page) { S.toTop = true; S.readyScreen = null; }   // another page starts at the top
  coachSetup?.clearDraft();
  // Going to another page always redraws, even if the cursor is still in a search box on the old one.
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest("#app")) document.activeElement.blur();
  S.editing = false;
  render();
  if (S.session && (screenKey() !== page || !S.readyScreen)) refresh();
}

// Back from Stripe: poll the purchase itself. A signup payment may be for an old session that is no longer on screen.
async function afterCheckout() {
  const u = new URL(location.href);
  const paid = u.searchParams.get("paid"), cancelled = u.searchParams.get("checkout");
  let member = u.searchParams.get("member"), pack = u.searchParams.get("pack");
  const uid = S.session?.user.id, revision = sessionRevision;
  const current = () => revision === sessionRevision;
  if (!uid || (!paid && !member && !cancelled && !pack)) return;
  if (pack === "paid" || member === "1") {
    if (pack === "paid") { u.searchParams.delete("pack"); pack = null; }
    if (member === "1") { u.searchParams.delete("member"); member = null; }
    history.replaceState(null, "", u.pathname + u.search + u.hash);
    if (!pack && !member && !paid && !cancelled) {
      toast("This older checkout link can’t confirm a payment. Check your Account for payment status.", true);
      return;
    }
  }
  if (cancelled && !pack) {
    u.searchParams.delete("checkout");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
    toast("Checkout cancelled. Your spot stays held for a little while if you want to pay.");
    return;
  }

  if (pack) { S.confirming = { id: pack, kind: "pack" }; render(); }
  else { S.confirming = { id: member || paid, kind: member ? "member" : "practice" }; render(); }

  let result = null;
  for (let i = 0; i < (pack ? 10 : 20) && current(); i++) {
    if (pack) {
      const status = await rpc("checkout_status", { p_kind: "pack", p_ref: pack }).catch(() => null);
      if (status?.status === "confirmed") { result = "pack"; break; }
      if (["refunded", "failed", "refund_failed"].includes(status?.status)) { result = status.status; break; }
    } else if (member) {
      const status = await rpc("checkout_status", { p_kind: "membership", p_ref: member }).catch(() => null);
      if (status?.status === "confirmed") { result = "member"; break; }
      if (["refunded", "partially_refunded", "failed", "refund_failed"].includes(status?.status)) { result = status.status; break; }
    } else {
      const status = await rpc("checkout_status", { p_kind: "practice", p_ref: paid }).catch(() => null);
      if (status?.status === "confirmed") {
        result = status.owed || (S.owed || []).some((o) => o.signup_id === paid) ? "owed" : "confirmed";
        break;
      }
      if (status?.status === "refunded") { result = status.full ? "refunded" : "partially_refunded"; break; }
      if (status?.status === "refund_failed") { result = "refund_failed"; break; }
      if (status?.status === "failed") { result = "not_confirmed"; break; }
    }
    await new Promise((resolve) => setTimeout(resolve, pack ? 2000 : i < 5 ? 1500 : 3000));
  }
  if (!current()) return;
  if (result) {
    const next = new URL(location.href);
    for (const name of ["paid", "member", "pack"]) {
      if (next.searchParams.get(name) === u.searchParams.get(name)) next.searchParams.delete(name);
    }
    history.replaceState(null, "", next.pathname + next.search + next.hash);
  }
  S.confirming = null;
  await refresh({ replace: true });
  if (!current()) return;
  if (result === "refund_failed") toast("Your payment was taken, but the refund failed. Contact the club before paying again.", true);
  else if (pack && result === "pack") toast("Bootcamp pack purchase confirmed.");
  else if (pack && result === "refunded") toast("This pack was no longer available when your payment arrived, so it was refunded.", true);
  else if (pack && result === "failed") toast("The pack purchase did not finish.", true);
  else if (pack) toast("Still confirming your pack purchase. Refresh in a minute.", true);
  else if (result === "member") toast("Membership active. Welcome!");
  else if (result === "owed") toast("Payment received. Thank you!");
  else if (result === "confirmed") toast("Payment confirmed. You're in!");
  else if (member && result === "failed") toast("Membership payment didn't go through. Check your Account for membership status and try again.", true);
  else if (member && result === "refunded") toast("Your membership payment was refunded. Check your Account for details.", true);
  else if (member && result === "partially_refunded") toast("Your membership payment was partially refunded. Check your Account for details.", true);
  else if (result === "refunded") toast("This spot was no longer available when your payment arrived, so it was refunded in full.", true);
  else if (result === "partially_refunded") toast("This spot was no longer available. The payment was only partially refunded.", true);
  else if (result === "not_confirmed") toast("This spot could not be confirmed. Check your Account for payment and signup status.", true);
  else toast(member ? "Still confirming your membership. Refresh in a minute."
    : "Still confirming your payment. Refresh in a minute; you will not be charged twice.", true);
}

async function main() {
  addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    if (installedHere || isStandalone()) return;
    installPrompt = event;
    render();
  });
  addEventListener("appinstalled", () => {
    installedHere = true;
    installPrompt = null;
    render();
  });
  addEventListener("hashchange", route);
  addEventListener("click", () => { if (S.menu) { S.menu = false; drawMe(); } });
  const editingField = (el) => el?.matches('input, textarea, select') && !el.matches('#ci-wrap input[type="checkbox"]');
  document.addEventListener("focusin", (e) => { if (editingField(e.target) && e.target.closest("#app")) S.editing = true; });
  document.addEventListener("focusout", (e) => { if (e.target.closest && e.target.closest("#app")) { S.editing = false; if (S.pending) setTimeout(render, 300); } });
  // Make the client before the first draw. The first draw used to come first, when the page could only say "This site is
  // not set up yet" (meant for a missing config.js), so every visit showed that for a second or more (found walking
  // back from Stripe as a new player). Until the sign-in is known, the page says "Loading practices…".
  initializeSupabase(cfg);
  route();
  if (!sb) return;
  // Subscribe before awaiting initialization. The SDK can emit PASSWORD_RECOVERY during the code exchange.
  let recoveryRequested = false, recoveryShown = false;
  const showRecovery = () => {
    if (!recoveryRequested || recoveryShown || !S.session) return;
    recoveryShown = true;
    recoveryDialog();
  };
  sb.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") recoveryRequested = true;
    if (!S.authKnown) return;
    const changed = (S.session && S.session.user.id) !== (session && session.user.id);
    S.session = session;
    showRecovery();
    if (changed) {
      sessionRevision++;
      account.reset();
      coachMembers?.reset();
      coachPayments?.reset();
      coachReports?.reset();
      coachSetup?.clearDraft();
      coachTeamUp?.reset();
      coachUsawp?.reset();
      activeRefresh = null;
      Object.assign(S, {
        readyScreen: null, err: null, me: null, membership: null, aal: null, aalNext: null, mfa: { factors: null, enrolling: null },
        accountData: null, setupData: null, teamupLinked: null, myCode: null, owed: [],
        profiles: {}, staffRows: [], coachSignups: [], coachInvites: [], refundIssues: [], usawWarn: {}, managedPractices: [],
        members: null, paymentsList: null, failedPayments: [], coachOwed: [], tu: null, usawp: null, rep: null, problems: [], confirming: null,
        mine: {}, myHistory: [], practicePayments: [], manage: {}, open: {}, menu: false, editing: false,
      });
      if (S.ci) { S.ci.rows = null; S.ci.code = null; S.ci.err = null; S.ci.undo = null; }
      payChecked = false;
      render();
      setTimeout(async () => { await refresh(); afterCheckout(); }, 0);
    }
  });
  const { data } = await sb.auth.getSession();
  S.session = data.session; S.authKnown = true;
  showRecovery();
  await refresh();
  afterCheckout();
  checkVersion(0);
  // Refetch every 15 seconds (no realtime needed), but not while someone is typing or a dialog is open. Also right
  // away when the page comes back into view: opened from the home screen, Stripe Checkout runs in a separate browser
  // sheet, and closing it returns here without reloading the page.
  const quiet = () => busy || S.ci?.dragging || document.querySelector("#modal .back") || editingField(document.activeElement);
  setInterval(() => {
    S.now = Date.now();
    if (document.visibilityState === "hidden") return;
    checkVersion(5 * 60e3);
    const live = !S.session || S.view === "practices" || S.view === "checkin"
      || (S.view === "coach" && S.coachTab === "practices" && isAdmin());
    if (!quiet() && live) refresh({ background: true });
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    checkVersion(60e3);
    if (!quiet()) refresh({ background: true });
  });
}
const account = createAccount({
  act, modal, render, refresh, toast, isBusy: () => busy, setBusy, signOutHere,
  onClosed: () => { S.closedNotice = true; },
  isIOS, isStandalone, vapidPublicKey: cfg.vapidPublicKey, minimumPassword: MIN_PASSWORD, passwordProblem,
});
main();
