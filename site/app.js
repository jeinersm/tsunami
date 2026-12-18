// SF Tsunami practice signup: browser app on supabase-js.
// Rendering is ported from prototype/artifact-index.html. Every signup, capacity, waitlist, membership and refund
// decision is made by the database (claim_spot, switch_role, cancel_signup_db, ...) or by the Edge Functions;
// this file only shows data and calls them.
(() => {
"use strict";
// Which published version this is. When Cloudflare Pages publishes the site, .github/workflows/pages.yml stamps the
// commit into BUILD, into the file addresses in index.html and into version.txt. A copy run locally is not stamped
// and never checks for a newer version.
const BUILD = "__BUILD__";
const STAMPED = /^[0-9a-f]{7,40}$/.test(BUILD);
// ?debug=1 in the address adds a diagnostic log (site/debug.js) for problems we can't reproduce. Nothing extra loads otherwise.
if (/[?&]debug=1(&|$)/.test(location.search)) { const s = document.createElement("script"); s.src = "debug.js?v=" + BUILD; document.head.appendChild(s); }
const cfg = window.TSUNAMI_CONFIG || {};
const TZ = "America/Los_Angeles";
const $ = (s) => document.querySelector(s);

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") e.setAttribute("style", v);
    else if (k in e && k !== "list") { try { e[k] = v; } catch (_) { e.setAttribute(k, v); } }
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat(2)) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return e;
}

const S = {
  session: null, me: null, settings: null, practices: [], roster: {}, mine: {}, myHistory: [], prices: {}, membership: null,
  plans: [], allPlans: [], payments: [], venues: [], coachSignups: [], refundIssues: [], profiles: {},
  tiers: [], agreements: [], accepted: {}, invites: {}, coachInvites: [], members: null, membersDays: 90, memberFilter: "all",
  memberQuery: "", paymentsList: null, payFilter: "all", payQuery: "", payDate: "", coachTab: "practices",
  view: "practices", tab: "all", open: {}, manage: {}, filter: "all", menu: false, now: Date.now(),
  readyScreen: null, err: null, confirming: null, teamupLinked: null, practicePayments: [], managedPractices: [], authMode: "signin", draft: null, recovery: false,
  aal: null, aalNext: null, mfa: { factors: null, enrolling: null },
  tu: null, tuQuery: "", tuFilter: "look", usawWarn: {},
  rep: null, repView: "problems", problems: [], moneyPeriod: "this_year", actUser: null, actUserName: "",
};
// Tiers stay off until the team decides what they are (Dec 12). The database keeps them; the screens hide them.
const TIERS_ON = false;
let sb = null;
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
const F = (ms, o) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(ms));
const tm = (ms) => F(ms, { hour: "numeric", minute: "2-digit" });
const dt = (ms) => F(ms, { weekday: "short", month: "short", day: "numeric" }) + " at " + tm(ms);
function range(p) { const a = tm(p.start), b = tm(p.end); return (a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a) + "–" + b; }
function rel(ms) {
  const d = Math.max(0, ms - S.now), days = Math.floor(d / 864e5), hrs = Math.floor(d % 864e5 / 36e5), mins = Math.max(1, Math.floor(d % 36e5 / 6e4));
  return days ? days + "d " + hrs + "h" : hrs ? hrs + "h " + mins + "m" : mins + "m";
}
const money = (cents) => "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
const ms = (iso) => (iso ? Date.parse(iso) : 0);
const roleName = (r, p) => (r === "goalie" ? "Goalie" : p && p.goalieCap === 0 ? "Spot" : "Field"); // one list (e.g. Olympic Club): no field/goalie split

/* ---------- Supabase calls ---------- */
// The project returns at most 1,000 rows per request, so lists that can grow past that are read 1,000 at a time.
// make() builds the query, sorted on something unique so that pages don't overlap.
async function allRows(make, cap = 100000) {
  const out = [];
  for (let from = 0; from < cap; from += 1000) {
    const rows = await q(make().range(from, from + 999));
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
const coachMembers = () => allRows(() => sb.rpc("coach_members", { p_days: S.membersDays || null }).order("last_name").order("first_name").order("id"));
// Sign out, and always end up signed out on this device. supabase-js 2.49 keeps the session if the server says it no
// longer exists (a closed account, or a password reset elsewhere), which would leave the page stuck signed in.
async function signOutHere(scope) {
  await alertsOff().catch(() => {});   // 033: a shared device stops getting this person's alerts
  const { error } = await sb.auth.signOut({ scope });
  if (!error) return;
  if (typeof sb.auth._removeSession === "function") await sb.auth._removeSession();   // also tells the page: SIGNED_OUT
  else { try { localStorage.removeItem(sb.auth.storageKey); } catch (_) { /* private mode */ } location.reload(); }
}
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message || "Request failed");
  return data;
}
// Database functions raise plain-English messages ("Signups have not opened yet."), shown to the player as is.
const rpc = (name, args) => q(sb.rpc(name, args || {}));
async function fn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = "Something went wrong. Try again.", extra = {};
    try { extra = await error.context.json(); if (extra && extra.error) msg = extra.error; } catch (_) { /* not JSON */ }
    throw Object.assign(new Error(msg), { extra });
  }
  return data;
}

function toast(t, err) {
  const n = h("div", { class: "toast" + (err ? " err" : ""), text: t });
  $("#toast").replaceChildren(n);
  setTimeout(() => n.remove(), 4200);
}
async function act(work, ok) {
  if (busy) return;
  setBusy(true); render();
  try {
    const r = await work();
    const t = ok ? (typeof ok === "function" ? ok(r) : ok) : null;
    if (t) toast(t.text || t, !!t.err);
  }
  catch (e) { toast(e.message || "Could not save. Try again.", true); }
  finally { setBusy(false); await refresh({ replace: true }); }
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
const agreementName = (a) => a.title || (a.kind === "privacy" ? "Privacy policy" : a.kind === "usa_water_polo" ? "USA Water Polo membership" : "Team code of conduct");
// Keep in step with Supabase, Authentication, Sign In / Providers, Email, Minimum password length.
const MIN_PASSWORD = 10;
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
const readAccepted = (uid) => q(sb.from("agreement_acceptances").select("agreement_id, accepted_at").eq("user_id", uid))
  .then((rows) => Object.fromEntries(rows.map((a) => [a.agreement_id, a.accepted_at])));
const readPayments = (uid) => sb.from("payments").select("*").eq("user_id", uid);
const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));
const DIRECTORY_COLUMNS = "id, email, first_name, last_name, role";
const ROSTER_PROFILE_COLUMNS = DIRECTORY_COLUMNS + ", phone, usaw_number, usaw_expires, emergency_name, emergency_relationship, emergency_phone, pronouns, medical_notes, allergies, card_charge_ok_at";
const readDirectory = (columns) => allRows(() => sb.from("profiles").select(columns).order("id"));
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

async function readAccount(uid, current) {
  const [plans, tiers, agreements, accepted, terms, myCode, hist, credit, pack, teamupLinked] = await Promise.all([
    readPlans(), readTiers(), readAgreements(), readAccepted(uid), rpc("my_membership_terms").catch(() => ({})),
    rpc("my_discount_code").catch(() => null), rpc("my_history").catch(() => null),
    rpc("my_account_credit").catch(() => null), rpc("my_pack").catch(() => null),
    readTeamupLink(),
  ]);
  if (!current()) return {};
  // The history RPC normally provides receipts for both apps. Keep the local payments fallback.
  const payments = hist ? [] : await q(readPayments(uid).order("created_at", { ascending: false }));
  return { plans: plans.filter((p) => p.active), tiers, agreements, accepted, terms: terms || {}, myCode,
    hist, credit, pack, teamupLinked, payments };
}

async function readManagedPractices(ids, managed) {
  if (!managed.length) return { managedPractices: [] };
  const roster = rpc("staff_roster", { p_practices: managed });
  if (!isAdmin()) return { staffRows: await roster || [], managedPractices: managed };
  const [staffRows, coachSignups, profiles, coachInvites, warnings, venues] = await Promise.all([
    roster, readCoachSignups(ids), readDirectory(ROSTER_PROFILE_COLUMNS),
    q(sb.from("invites").select("*").in("practice_id", managed)),
    rpc("coach_usaw_warnings", { p_practices: managed }).catch(() => []), readVenues(),
  ]);
  return { staffRows: staffRows || [], coachSignups, profiles: byId(profiles), coachInvites, venues,
    usawWarn: Object.fromEntries((warnings || []).map((w) => [w.signup_id, w.warning])), managedPractices: managed };
}

async function readPracticeScreen(uid, managed, current) {
  const [settings, practices, tiers, agreements, accepted, invites, owed, teamupLinked] = await Promise.all([
    readSettings(), readPractices(), readTiers(), readAgreements(), readAccepted(uid),
    q(sb.from("invites").select("practice_id").eq("user_id", uid)), rpc("my_owed").catch(() => []), readTeamupLink(),
  ]);
  if (!current()) return {};
  const ids = practices.map((p) => p.id);
  const priceable = practices.filter((p) => !p.cancelled && (!isPast(p) || lateOpen(p, settings))).map((p) => p.id);
  const [rows, myHistory, prices, staff] = await Promise.all([
    ids.length ? q(sb.from("practice_roster").select("*").in("practice_id", ids)) : [],
    ids.length ? q(sb.from("signups").select("*").eq("user_id", uid).in("practice_id", ids)) : [],
    priceable.length ? rpc("my_prices", { p_practices: priceable }).catch(() => ({})) : {},
    readManagedPractices(ids, isStaff() ? managed.filter((id) => ids.includes(id)) : []),
  ]);
  if (!current()) return {};
  const mine = Object.fromEntries(myHistory.filter(isActive).map((s) => [s.practice_id, s]));
  const paidIds = myHistory.filter((s) => s.paid_via === "stripe" && s.stripe_payment_intent).map((s) => s.stripe_payment_intent);
  const [practicePayments, myCode] = await Promise.all([
    paidIds.length ? q(readPayments(uid).in("stripe_id", paidIds)).catch(() => []) : [],
    Object.values(mine).some((s) => s.status === "pending" && heldNeedsPay(s)) ? rpc("my_discount_code").catch(() => null) : null,
  ]);
  const roster = {};
  for (const row of rows) (roster[row.practice_id] ||= []).push(row);
  return { settings, practices, tiers, agreements, accepted, teamupLinked, owed: owed || [], invites: Object.fromEntries(invites.map((i) => [i.practice_id, true])),
    roster, myHistory, mine, prices: prices || {}, practicePayments, myCode, ...staff };
}

async function readCoachPractices(current) {
  const [practices, settings, venues, tiers] = await Promise.all([readPractices(), readSettings(), readVenues(), readTiers()]);
  if (!current()) return {};
  const ids = practices.map((p) => p.id);
  const [coachSignups, cancelled] = await Promise.all([
    readCoachSignups(ids, "practice_id, status"),
    ids.length ? q(sb.from("signups").select("*").eq("paid_via", "stripe").is("refunded_at", null)
      .eq("status", "cancelled").in("practice_id", ids)) : [],
  ]);
  if (!current()) return {};
  const refundIssues = cancelled.filter((s) => s.refund_status === "failed" || (s.refund_pct || 0) > 0);
  const people = [...new Set(refundIssues.map((s) => s.user_id))];
  const profiles = people.length ? await q(sb.from("profiles").select(DIRECTORY_COLUMNS).in("id", people)) : [];
  return { practices, settings, venues, tiers, coachSignups, refundIssues, profiles: byId(profiles) };
}

async function readCoachSetup(current) {
  const [settings, venues, allPlans, tiers, agreements, pack, codes, staffInvites] = await Promise.all([
    readSettings(), readVenues(), readPlans(), readTiers(), readAgreements(), rpc("my_pack").catch(() => null),
    rpc("coach_discount_codes").catch(() => []), rpc("coach_staff_invites").catch(() => []),
  ]);
  if (!current()) return {};
  const staff = await q(sb.from("profiles").select(DIRECTORY_COLUMNS).in("role", ["coach", "admin"]));
  const profiles = byId(staff);
  if (settings.updated_by && !profiles[settings.updated_by]) {
    const editor = await q(sb.from("profiles").select(DIRECTORY_COLUMNS).eq("id", settings.updated_by).maybeSingle());
    if (editor) profiles[editor.id] = editor;
  }
  return { settings, venues, allPlans, tiers, agreements, pack, codes, staffInvites: staffInvites || [], profiles };
}

async function readCoachScreen(tab, background, current) {
  if (isCoachOnly()) {
    return { repView: "attendance", rep: background && S.rep?.weeks ? S.rep : await loadReport("attendance") };
  }
  if (!isAdmin()) return {};

  const problems = tab !== "reports" || (background && S.rep?.problems) ? rpc("coach_problems").catch(() => null) : null;
  let data;
  switch (tab) {
    case "reports":
      data = { rep: background && S.rep ? S.rep : await loadReport() };
      break;
    case "members": {
      const [members, tiers] = await Promise.all([coachMembers(), readTiers()]);
      data = { members, tiers };
      break;
    }
    case "payments": {
      const [paymentsList, failedPayments, coachOwed] = await Promise.all([
        allRows(() => sb.from("payment_list").select("*").order("created_at", { ascending: false }).order("id", { ascending: false })),
        rpc("coach_failed_payments", { p_days: 90 }).catch(() => []), rpc("coach_owed").catch(() => []),
      ]);
      data = { paymentsList, failedPayments: failedPayments || [], coachOwed: coachOwed || [] };
      break;
    }
    case "setup":
      data = await readCoachSetup(current);
      break;
    case "teamup": {
      const [summary, people, dupes] = await Promise.all([
        rpc("coach_teamup_summary"), allRows(() => sb.rpc("coach_teamup_people").order("name").order("id")),
        rpc("coach_teamup_duplicates").catch(() => []),
      ]);
      data = { tu: { summary: summary || {}, people: people || [], dupes: dupes || [] } };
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

async function readCheckinScreen(c, current) {
  if (!isStaff() || !c?.id) return {};
  const [row, settings] = await Promise.all([
    q(sb.from("practices").select("*").eq("id", c.id).gte("ends_at", practiceCutoff()).maybeSingle()), readSettings(),
  ]);
  if (!current()) return {};
  const p = row && normPractice(row);
  if (p) await loadCheckin(c, p, current);
  return { practices: p ? [p] : [], settings };
}

let sessionRevision = 0, activeRefresh = null;
function refresh({ background = false, replace = false } = {}) {
  if (!sb || !S.authKnown) { render(); return Promise.resolve(); }
  const uid = S.session?.user.id, revision = sessionRevision;
  const screen = screenKey();
  const { view, coachTab, ci } = S;
  const managed = Object.keys(S.manage).filter((id) => S.manage[id]).sort();
  // Two entry points can ask for the same refresh. Match their screen and options, including any expanded tools.
  const key = JSON.stringify([revision, screen, view === "practices" ? managed : [],
    view === "coach" ? [S.repView, S.moneyPeriod, S.actUser, S.membersDays] : []]);
  if (!replace && activeRefresh?.key === key) return activeRefresh.promise;
  const request = { key };
  activeRefresh = request;
  const current = () => activeRefresh === request && revision === sessionRevision && screen === screenKey();
  S.now = Date.now();
  request.promise = (async () => {
    try {
      if (!uid) { await loadPublic(current); return; }
      const identity = await readIdentity(uid);
      if (!current()) return;
      Object.assign(S, identity);
      if (!isStaff() && S.staffRows) {
        Object.assign(S, { profiles: {}, staffRows: [], managedPractices: [], coachSignups: [], coachInvites: [], usawWarn: {} });
      }
      let data = {};
      if (!identity.me?.closed_at) {
        if (view === "account") data = await readAccount(uid, current);
        else if (view === "coach") data = await readCoachScreen(coachTab, background, current);
        else if (view === "checkin") data = await readCheckinScreen(ci, current);
        else data = await readPracticeScreen(uid, managed, current);
      }
      if (!current()) return;
      Object.assign(S, data, { readyScreen: screen, err: null });
      if (view === "practices") setTimeout(() => { if (revision === sessionRevision && S.view === "practices") payFromLink(); }, 0);
    } catch (e) {
      if (current()) S.err = { screen, message: e.message || "Request failed." };
    } finally {
      if (current()) { activeRefresh = null; render(); }
    }
  })();
  return request.promise;
}
const isActive = (s) => s.status === "confirmed" || s.status === "waitlist" || (s.status === "pending" && ms(s.hold_expires_at) > S.now);

/* ---------- derived state per practice ---------- */
function build(p) {
  const rows = S.roster[p.id] || [], o = {};
  for (const r of ["field", "goalie"]) {
    const going = rows.filter((x) => x.role === r && x.status !== "waitlist").sort((a, b) => ms(a.created_at) - ms(b.created_at));
    const wait = rows.filter((x) => x.role === r && x.status === "waitlist").sort((a, b) => a.place - b.place);
    o[r] = { going, wait, cap: r === "goalie" ? p.goalieCap : p.fieldCap };
  }
  const me = S.mine[p.id] || null;
  let mine = null, place = 0;
  if (me) {
    mine = me.status === "waitlist" ? "wait" : me.status === "pending" ? "held" : "going";
    const r = rows.find((x) => x.user_id === me.user_id && x.status === "waitlist");
    place = r ? r.place : 0;
  }
  return { ...o, me, mine, place, total: o.field.going.length + o.goalie.going.length };
}
const full = (b, r) => b[r].going.length >= b[r].cap;

/* ---------- player actions ---------- */
async function startCheckout(signupId) {
  const r = await fn("create-checkout", { signup_id: signupId });
  if (r.paid) return "Paid from your account credit. You're in.";   // 029: no Checkout needed
  location.assign(r.url);
  return "Opening secure checkout…";
}

function claim(p, role) {
  act(async () => {
    const s = await rpc("claim_spot", { p_practice: p.id, p_role: role });
    if (s.status === "pending") return await startCheckout(s.id);
    if (s.status === "waitlist") return "You are on the " + role + " waitlist. If a spot opens you get first chance at it.";
    return { membership: "You're in. Covered by your membership.", comp: "You're in (Complimentary).", credit: "You're in. Paid with a credit.",
      credit_account: "Paid from your account credit. You're in." }[s.paid_via] || "You're in.";
  }, (m) => m);
}
// A spot opened for you and your membership, Complimentary plan or a credit covers it: claim it before the window ends.
const claimHeld = (s) => act(() => rpc("claim_held_spot", { p_signup: s.id }), "You're in.");
const heldNeedsPay = (s) => (s.amount_cents || 0) > 0;
const until = (msv) => (F(msv, { weekday: "short" }) === F(S.now, { weekday: "short" }) && msv - S.now < 864e5 ? tm(msv) : dt(msv));
const pay = (s) => act(() => startCheckout(s.id), (m) => m);
const switchRole = (s) => act(() => rpc("switch_role", { p_signup: s.id }), "Switched to " + (s.role === "goalie" ? "field" : "goalie") + ".");

// What cancelling now means for this signup. The database decides the actual refund (cancel_signup_db);
// this mirrors its rules so the player knows before they tap.
function refundNow(p, s) {
  if (s.status !== "confirmed") return { pct: null };
  if (s.paid_via === "stripe") {
    if (p.refundPolicy === "none") return { pct: 0, text: "This " + what(p) + " has no refunds, so your payment is not refunded. It still frees your spot." };
    if (S.now <= p.fullRefundBy) return { pct: 100, text: "Your " + money(s.amount_cents) + " is refunded to your card." };
    if (S.now <= p.cancelBy && p.latePct > 0) {
      const amt = Math.floor(s.amount_cents * p.latePct / 100);
      return { pct: p.latePct, text: "Full refunds ended " + dt(p.fullRefundBy) + ". You get " + p.latePct + "% back (" + money(amt) + ")." };
    }
    return { pct: 0, text: "Refunds ended " + dt(p.cancelBy) + ", so your payment is not refunded. It still frees your spot." };
  }
  if (s.paid_via === "credit") {
    return S.now <= p.cancelBy ? { pct: 100, text: "Your credit comes back to you." }
      : { pct: 0, text: "It is too close to the start to get the credit back. Cancelling still frees your spot." };
  }
  if (s.paid_via === "teamup") {
    return { pct: null, text: "You booked this in TeamUp. Cancelling frees your spot" + (S.now > p.cancelBy ? " (it counts as a late cancel)" : "") + ". If you paid in TeamUp, ask a coach about a refund." };
  }
  if (s.paid_via === "membership") {
    return S.now <= p.cancelBy ? { pct: 100, text: "The practice goes back into your monthly allowance." }
      : { pct: 0, text: "It is less than " + Math.round((p.start - p.cancelBy) / 36e5) + " hours to the start, so this still counts toward your monthly practices. It still frees your spot." };
  }
  return { pct: null, text: S.now > p.fullRefundBy ? "It counts as a late cancel, but it frees your spot." : "Your spot goes to the next person in line." };
}
async function cancelMine(p, b) {
  const s = b.me, wait = s.status === "waitlist", held = s.status === "pending";
  const body = wait ? "You will lose your place in line."
    : held ? "You have not paid yet, so nothing is charged. Your spot goes to the next person."
    : refundNow(p, s).text;
  const ok = await ask(wait ? "Leave the waitlist?" : held ? "Give up this spot?" : "Cancel your spot?", body, wait ? "Leave waitlist" : "Cancel spot", true);
  if (!ok) return;
  act(() => fn("cancel-signup", { signup_id: s.id }), (r) => r.message || (r.refunded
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
  const x = b[role], n = x.going.length, isFull = n >= x.cap;
  const mineHere = b.me && b.me.role === role;
  const canTap = (S.now >= opensFor(p) || isAdmin()) && (!isPast(p) || lateOpen(p)) && !p.cancelled && !b.mine && !busy && !problemOf(p)
    && !(p.start <= S.now && isFull);   // 028: no waitlist once it has started
  const price = canTap ? priceLine(p, role, b) : null;
  const inner = [
    h("span", { class: "l" },
      h("span", {}, role === "goalie" ? "Goalies" : p.goalieCap === 0 ? "Spots" : "Field", mineHere ? h("span", { class: "you-tag", text: b.mine === "wait" ? "WAITLIST" : b.mine === "held" ? "HELD" : "YOU" }) : null),
      h("span", {}, h("b", { text: n + "/" + x.cap }), h("em", { text: isFull ? (x.wait.length ? " · " + x.wait.length + " waiting" : " · full") : " · " + (x.cap - n) + " left" }))),
    h("span", { class: "bar" }, h("i", { class: isFull ? "full" : "", style: "width:" + (x.cap ? Math.min(100, n / x.cap * 100) : 0) + "%" })),
    price ? h("span", { class: "price", text: price }) : null,
  ];
  // The button's name starts with what it does, then reads what's on it, so screen readers and voice control both match.
  if (canTap) inner.unshift(h("span", { class: "sr", text: (isFull ? "Join the " + role + " waitlist" : "Reserve a " + role + " spot") + ": " }));
  return h(canTap ? "button" : "div", { class: "tile" + (mineHere ? " you" : ""), onclick: canTap ? () => claim(p, role) : null }, inner);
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
function spotPanel(p, b) {
  const noGoalies = p.goalieCap === 0 && !b.goalie.going.length && !b.goalie.wait.length;
  const kids = [h("div", { class: "eyebrow", text: b.mine ? "Your spot" : "Signups" }), h("div", { class: "tiles" + (noGoalies ? " one" : "") }, tile(p, b, "field"), noGoalies ? null : tile(p, b, "goalie"))];
  const pill = (t) => kids.push(h("div", { class: "pill", text: t }));
  if (p.cancelled) { pill(p.fee > 0 ? "Cancelled · everyone who paid is refunded" : "This " + what(p) + " is cancelled"); return h("div", { class: "spot" }, kids); }
  if (isPast(p) && !(lateOpen(p) && (!b.mine || b.mine === "held"))) { pill(isEvent(p) ? "Event is over" : "Practice is over"); return h("div", { class: "spot" }, kids); }
  const s = b.me;
  const warn = S.prices[p.id] && S.prices[p.id].warning;
  if (warn) kids.push(h("div", { class: "msg warn" }, h("b", { text: "USA Water Polo" }), warn, " ", h("a", { href: "#account", text: "Update your expiry date", onclick: () => { S.editDetails = true; S.draft = null; } })));
  if (b.mine === "going") {
    const other = s.role === "goalie" ? "field" : "goalie";
    kids.push(h("div", { class: "acts" },
      !full(b, other) ? h("button", { class: "btn sm", text: "Switch to " + roleName(other) + " · Free", onclick: () => switchRole(s) }) : null,
      h("button", { class: "btn sm out", text: "Cancel spot", onclick: () => cancelMine(p, b) })));
    kids.push(myCheckinLine(p, s));
    kids.push(paidLine(s));
    kids.push(refundLine(p, s));
    kids.push(h("div", { class: "cal" }, h("span", { text: "Add to calendar: " }),
      h("button", { class: "linkish", text: "Apple or Outlook", onclick: () => downloadIcs(p, s) }), " · ",
      h("a", { href: googleCalUrl(p, s), target: "_blank", rel: "noopener", text: "Google" })));
  } else if (b.mine === "held") {
    const payIt = heldNeedsPay(s), spot = p.goalieCap === 0 ? "spot" : roleName(s.role).toLowerCase() + " spot";
    // 027: while they owe for a session, the database won't let them claim or pay for it: pay what they owe first.
    const owes = (S.owed || []).length > 0;
    kids.push(h("div", { class: "pay" },
      h("div", { class: "top" }, h("b", { text: owes ? "Pay what you owe first" : payIt ? "Pay " + money(s.amount_cents) : "Claim your spot" }), h("span", { class: "chip warn", text: s.promoted_at ? "A spot opened for you" : "Held for you" })),
      h("small", { text: "Your " + spot + " is held until " + until(ms(s.hold_expires_at)) + ". "
        + (owes ? "Pay what you owe, then " + (payIt ? "pay for" : "claim") + " it before then." : (payIt ? "Pay" : "Claim it") + " before then to keep it.") }),
      h("div", { class: "acts" },
        h("button", { class: "btn sm out", text: "Give up spot", onclick: () => cancelMine(p, b) }),
        owes ? payOwedButton()
          : payIt ? h("button", { class: "btn sm primary", text: "Pay " + money(s.amount_cents), onclick: () => pay(s) })
          : h("button", { class: "btn sm primary", text: "Claim spot", onclick: () => claimHeld(s) }))));
  } else if (b.mine === "wait") {
    kids.push(h("div", { class: "msg warn" }, h("b", { text: (b.place ? "You are #" + b.place + " on the " : "You are on the ") + (p.goalieCap === 0 ? "" : roleName(s.role).toLowerCase() + " ") + "waitlist" }),
      waitlistRules(),
      (S.owed || []).length ? h("p", { class: "owed-note", text: "While you owe for a session, open spots go to the next person. Pay what you owe to keep your turn." }) : null),
      h("div", { class: "acts" }, h("button", { class: "btn sm out", text: "Leave waitlist", onclick: () => cancelMine(p, b) }),
        (S.owed || []).length ? payOwedButton() : null));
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
    if (isPast(p)) pill("Went to this? Book it until " + dt(bookingCloses(p)) + ". " + which + how + ".");
    else if (p.start <= S.now) pill("It has started. " + which + " to book it" + how + (full(b, "field") || full(b, "goalie") ? "; a full list takes no waitlist now." : "."));
    else pill(which + " to " + (full(b, "field") || full(b, "goalie") ? "sign up or join a waitlist" : "reserve your spot") + how);
  }
  return h("div", { class: "spot" }, kids);
}
// Pay what is owed from a practice card: one thing owed opens Checkout, several go to the list at the top.
function payOwedButton() {
  const owed = S.owed || [];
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
  if (s.paid_via === "teamup") return h("div", { class: "msg" }, h("b", { text: "Can't make it?" }), "Cancel so someone else can play" + (S.now < p.cancelBy ? " (before " + dt(p.cancelBy) + " to avoid a late cancel)." : "."));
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
  const you = (r) => (S.session && r.user_id === S.session.user.id ? " (you)" : "");
  for (const r of ["field", "goalie"]) for (const x of b[r].going) rows.push(h("div", { class: "r" }, h("span", { text: x.display_name + you(x) }), h("span", { text: roleName(r, p) + (x.status === "pending" ? " · paying" : "") })));
  for (const r of ["field", "goalie"]) for (const x of b[r].wait) rows.push(h("div", { class: "r" }, h("span", { text: x.display_name + you(x) }), h("span", { text: roleName(r, p) + " waitlist #" + x.place })));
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
  const b = build(p), [lab, tone] = openState(p, b), going = [...b.field.going, ...b.goalie.going];
  const kids = [
    h("div", { class: "head" },
      dateBox(p),
      h("div", {}, h("h3", { text: label(p) }), h("div", { class: "t", text: whenText(p) }),
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null, p.address ? h("div", { class: "a", text: p.address }) : null),
      h("span", { class: "chip " + tone, text: lab })),
    tagsLine(p),
    p.note ? h("div", { class: "note" }, h("b", { text: "Coach note" }), p.note) : null,
    h("div", { class: "going" },
      going.length ? h("span", { class: "avs" }, going.slice(0, 3).map((x) => h("span", { class: "av", style: "background:" + hue(x.user_id || x.display_name), text: initials(x.display_name) }))) : null,
      h("span", { text: going.length ? going.length + " going" : "No one yet" }),
      h("button", { class: "link", "data-k": "roster:" + p.id, text: S.open[p.id] ? "Hide roster ⌃" : "See roster ⌄", "aria-expanded": String(!!S.open[p.id]), onclick: () => { S.open[p.id] = !S.open[p.id]; render(); } })),
  ];
  if (S.open[p.id]) kids.push(rosterBlock(p, b));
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
const notOpenYet = (p) => !isStaff() && !isPast(p) && S.now < opensFor(p) && !S.mine[p.id] && !S.invites[p.id] && !(S.roster[p.id] || []).length;
const dateBox = (p) => h("div", { class: "date" }, h("span", { class: "d", text: F(p.start, { weekday: "short" }) }),
  h("span", { class: "n", text: F(p.start, { day: "numeric" }) }), h("span", { class: "d", text: F(p.start, { month: "short" }) }));
// The short row: date, name, time, and one line under it. Also used for the schedule people see before signing in.
function shortCard(p, chip, line) {
  return h("article", { class: "card short", id: "p-" + p.id },
    h("div", { class: "head" }, dateBox(p),
      h("div", {}, h("h3", { text: label(p) }), h("div", { class: "t", text: whenText(p) }),
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null, ...[].concat(line || []).map((l) => h("div", { class: "a", text: l }))),
      h("span", { class: "chip " + chip[1], text: chip[0] })));
}
function laterRow(p) {
  return shortCard(p, p.cancelled ? ["Cancelled", "bad"] : ["Opens in " + rel(opensFor(p)), ""],
    p.cancelled ? "This " + what(p) + " is cancelled." : "Signups open " + dt(opensFor(p)) + "." + (p.note ? " Coach note: " + p.note : ""));
}

function heldBanners() {
  const out = [];
  if (S.confirming) {
    out.push(h("div", { class: "banner info" }, h("b", { text: S.confirming.kind === "member" ? "Confirming your membership…" : "Confirming payment…" }),
      "Stripe is telling us about your payment. This usually takes a few seconds."));
  }
  for (const p of S.practices) {
    const s = S.mine[p.id];
    if (!s || s.status !== "pending" || p.cancelled || isPast(p)) continue;
    if (S.confirming && S.confirming.id === s.id) continue;
    const payIt = heldNeedsPay(s), owes = (S.owed || []).length > 0;
    out.push(h("div", { class: "banner" },
      h("span", {}, h("b", { text: owes ? (s.promoted_at ? "A spot opened. " : "Your spot is held. ") + "Pay what you owe first, then " + (payIt ? "pay for" : "claim") + " it. "
        : s.promoted_at ? (payIt ? "A spot opened, pay to claim it. " : "A spot opened, claim it. ") : "Finish paying to keep your spot. " }),
        (p.goalieCap === 0 ? "Spot" : roleName(s.role) + " spot") + " at " + label(p) + ", " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ". Held until " + until(ms(s.hold_expires_at)) + "."),
      h("div", { class: "row" },
        owes ? payOwedButton()
          : payIt ? h("button", { class: "btn sm primary", text: "Pay " + money(s.amount_cents), onclick: () => pay(s) })
          : h("button", { class: "btn sm primary", text: "Claim spot", onclick: () => claimHeld(s) }),
        payIt && !owes && !S.myCode ? h("button", { class: "btn sm ghost", text: "Have a code?", onclick: codeDialog }) : null,
        h("button", { class: "btn sm ghost", text: "Give it up", onclick: () => cancelMine(p, build(p)) }))));
  }
  for (const o of S.owed || []) {
    out.push(h("div", { class: "banner bad owed" }, h("span", {}, h("b", { text: "You owe " + money(o.amount) + ". " }), "A coach added you to " + o.label + ". Pay it to sign up for more."),
      h("button", { class: "btn sm primary", text: "Pay " + money(o.amount), onclick: () => act(() => startCheckout(o.signup_id), (r) => r) })));
  }
  for (const p of S.practices) {
    if (!S.invites[p.id] || S.mine[p.id] || p.cancelled || isPast(p)) continue;
    out.push(h("div", { class: "banner info" }, h("span", {}, h("b", { text: "You're invited: " }), label(p) + ", " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ". "),
      h("button", { class: "btn sm", text: "See it", onclick: () => { S.tab = "all"; render(); const el = document.getElementById("p-" + p.id); if (el) el.scrollIntoView({ behavior: "smooth" }); } })));
  }
  const m = S.membership || {};
  if (m.status === "past_due" && m.stripe) {
    out.push(h("div", { class: "banner bad" }, h("span", {}, h("b", { text: "Your membership payment didn't go through. " }),
      (m.active && m.covered_until ? "Your membership covers practices until " + until(ms(m.covered_until)) + ". " : "Your membership isn't covering practices until a payment goes through. ")
      + "Update your card or bank account on your ", h("a", { href: "#account", text: "Account page" }), " (Manage billing).")));
  }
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
function practicesView() {
  const practices = isStaff() ? S.practices : S.practices.filter((p) => !p.cancelled);
  const up = practices.filter((p) => !isPast(p)), past = practices.filter(isPast).reverse();
  const mineOf = (p) => !!S.mine[p.id] || S.myHistory.some((s) => s.practice_id === p.id && s.status === "confirmed");
  // Supabase signs out a user who has an authenticator app but does not enter its code within 15 minutes of signing in
  // (Authentication, Multi-Factor, "Limit duration of AAL1 sessions"), so say so.
  const lock = isStaffRole() && !isStaff() ? h("div", { class: "banner" }, h("span", { text: S.aalNext === "aal2"
    ? "Enter your two-step code to open coach tools. Do it within 15 minutes of signing in, or you will be signed out. "
    : "Coach tools are locked until you finish two-step sign-in. " }), h("a", { href: "#coach", text: "Open coach tools" })) : null;
  const tabs = h("div", { class: "tabs", role: "tablist" },
    ["all", "mine"].map((t) => h("button", { role: "tab", "aria-selected": S.tab === t, text: t === "all" ? "All" : "Mine", onclick: () => { S.tab = t; render(); } })));
  const install = installButton();
  const out = [lock, ...heldBanners(), install ? h("div", { class: "practice-tabs" }, tabs, install) : tabs];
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

/* ---------- account view ---------- */
function field(label, d, key, type, extra) {
  return h("label", { class: "f" }, label, h("input", { type: type || "text", value: d[key] == null ? "" : d[key], id: "a_" + key, oninput: (e) => { d[key] = e.target.value; }, ...(extra || {}) }));
}
// Gender and pronouns: any number of choices, the player's own words, or "Prefer not to answer". No binary field.
const GENDERS = ["Woman", "Man", "Non-binary", "Genderqueer", "Genderfluid", "Agender", "Two-Spirit", "Trans", "Questioning"];
const PRONOUNS = ["she/her", "he/him", "they/them", "ze/zir", "xe/xem", "Any pronouns", "Use my name"];
const PNTA = "Prefer not to answer";
function parseMulti(v, known) {
  const parts = (v || "").split(/\s*,\s*/).filter(Boolean);
  return { set: new Set(parts.filter((x) => known.includes(x) || x === PNTA)), own: parts.filter((x) => !known.includes(x) && x !== PNTA).join(", ") };
}
const joinMulti = (m) => (m.set.has(PNTA) ? PNTA : [...m.set, ...(m.own.trim() ? [m.own.trim()] : [])].join(", "));
function multiField(title, hint, m, known, id) {
  const box = h("fieldset", { class: "f multi", id });
  const sync = () => box.querySelectorAll("input[type=checkbox]").forEach((c) => { c.checked = m.set.has(c.value); c.closest("label").classList.toggle("on", c.checked); });
  box.append(h("legend", { text: title }), h("small", { class: "muted", text: hint }),
    h("div", { class: "choices" }, [...known, PNTA].map((o) => h("label", { class: "choice" + (m.set.has(o) ? " on" : "") },
      h("input", { type: "checkbox", value: o, checked: m.set.has(o), onchange: (e) => {
        if (e.target.checked) { if (o === PNTA) { m.set.clear(); m.own = ""; const t = box.querySelector("input[type=text]"); if (t) t.value = ""; } else m.set.delete(PNTA); m.set.add(o); }
        else m.set.delete(o);
        sync();
      } }), h("span", { text: o })))),
    h("label", { class: "f" }, "Or in your own words", h("input", { type: "text", value: m.own, maxLength: 80, oninput: (e) => { m.own = e.target.value; if (m.own.trim()) { m.set.delete(PNTA); sync(); } } })));
  return box;
}
const PROFILE_KEYS = ["first_name", "last_name", "phone", "birthday", "address_line1", "address_line2", "city", "region", "postcode", "country",
  "emergency_name", "emergency_relationship", "emergency_phone", "usaw_number", "usaw_expires", "medical_notes", "allergies"];
function detailsPanel() {
  const p = S.me || {};
  if (p.profile_confirmed_at && !S.editDetails) return detailsSummary(p);
  const d = S.draft && S.draft.kind === "details" ? S.draft : (S.draft = {
    kind: "details", ...Object.fromEntries(PROFILE_KEYS.map((k) => [k, p[k] == null ? "" : String(p[k])])),
    gender: parseMulti(p.gender, GENDERS), pronouns: parseMulti(p.pronouns, PRONOUNS),
  });
  if (!d.country) d.country = "United States";
  const save = () => act(async () => {
    const body = Object.fromEntries(PROFILE_KEYS.map((k) => [k, (d[k] || "").trim()]));
    body.gender = joinMulti(d.gender); body.pronouns = joinMulti(d.pronouns);
    await rpc("confirm_my_profile", { p: body });
    S.draft = null; S.editDetails = false;
  }, "Thanks, your details are confirmed.");
  const sel = (title, key, opts) => {
    const list = d[key] && !opts.some(([v]) => v === d[key]) ? [[d[key], d[key]], ...opts] : opts;
    return h("label", { class: "f" }, title, h("select", { id: "a_" + key, onchange: (e) => { d[key] = e.target.value; } },
      [["", "Select…"], ...list].map(([v, t]) => h("option", { value: v, selected: v === (d[key] || ""), text: t }))));
  };
  const confirmed = p.profile_confirmed_at;
  return h("section", { class: "panel", id: "details" },
    h("div", { class: "row between" }, h("h2", { text: "Your details" }),
      confirmed ? h("span", { class: "chip good", text: "Confirmed " + F(ms(confirmed), { month: "short", day: "numeric" }) }) : h("span", { class: "chip warn", text: "Please confirm" })),
    !confirmed ? h("div", { class: "banner" }, S.teamupLinked ? "We brought these over from TeamUp. Check them, fill in anything missing, and confirm before signing up."
      : "Fill these in and confirm before signing up.") : null,
    h("p", { class: "sub", text: "Teammates see your first name and last initial. Only you and the coaches see the rest." }),
    h("div", { class: "grid2" }, field("First name (the name you go by)", d, "first_name", "text", { autocomplete: "given-name" }), field("Last name", d, "last_name", "text", { autocomplete: "family-name" })),
    h("div", { class: "grid2" }, field("Phone", d, "phone", "tel", { autocomplete: "tel" }), field("Birthday", d, "birthday", "date", { autocomplete: "bday" })),
    multiField("Gender", "Choose any that fit.", d.gender, GENDERS, "a_gender"),
    multiField("Pronouns", "Choose any that fit.", d.pronouns, PRONOUNS, "a_pronouns"),
    field("Street address", d, "address_line1", "text", { autocomplete: "address-line1" }),
    field("Apartment, unit (optional)", d, "address_line2", "text", { autocomplete: "address-line2" }),
    h("div", { class: "grid2" }, field("City", d, "city", "text", { autocomplete: "address-level2" }), field("State", d, "region", "text", { autocomplete: "address-level1" })),
    h("div", { class: "grid2" }, field("ZIP code", d, "postcode", "text", { autocomplete: "postal-code", inputmode: "numeric" }), field("Country", d, "country", "text", { autocomplete: "country-name" })),
    h("div", { class: "grid2" }, field("Emergency contact", d, "emergency_name"),
      sel("Relationship", "emergency_relationship", ["Spouse / partner", "Chosen family", "Parent", "Child", "Sibling", "Friend", "Other"].map((x) => [x, x]))),
    field("Emergency contact phone", d, "emergency_phone", "tel"),
    h("div", { class: "grid2" }, field("USA Water Polo member number", d, "usaw_number", "text", { inputmode: "numeric" }), field("USA Water Polo membership expires", d, "usaw_expires", "date")),
    h("label", { class: "f" }, "Medical notes for coaches (optional)", h("textarea", { rows: 2, id: "a_medical_notes", maxLength: 1000, oninput: (e) => { d.medical_notes = e.target.value; } }, d.medical_notes || "")),
    h("label", { class: "f" }, "Allergies (optional)", h("textarea", { rows: 2, id: "a_allergies", maxLength: 1000, oninput: (e) => { d.allergies = e.target.value; } }, d.allergies || "")),
    h("div", { class: "row end" },
      confirmed ? h("button", { class: "btn ghost", text: "Cancel", onclick: () => { S.editDetails = false; S.draft = null; render(); } }) : null,
      h("button", { class: "btn primary", text: confirmed ? "Save and confirm" : "Confirm my details", onclick: save })));
}
// Once confirmed, the Account page shows what matters at a glance; the whole form is one tap away.
const dayText = (d) => (d ? F(Date.parse(d + "T12:00:00Z"), { month: "short", day: "numeric", year: "numeric" }) : "");
function detailsSummary(p) {
  const today = pacificDate(S.now), expired = p.usaw_expires && p.usaw_expires < today;
  const line = (k, v) => h("div", { class: "kv" }, h("span", { text: k }), h("b", { text: v || "—" }));
  const usaw = p.usaw_number ? p.usaw_number + (p.usaw_expires ? (expired ? " · expired " : " · until ") + dayText(p.usaw_expires) : "") : "";
  return h("section", { class: "panel", id: "details" },
    h("div", { class: "row between" }, h("h2", { text: "Your details" }),
      h("span", { class: "chip good", text: "Confirmed " + F(ms(p.profile_confirmed_at), { month: "short", day: "numeric" }) })),
    h("div", { class: "kvs" },
      line("Name", ((p.first_name || "") + " " + (p.last_name || "")).trim()), line("Phone", p.phone), line("Pronouns", p.pronouns),
      line("Emergency contact", [p.emergency_name, p.emergency_relationship ? "(" + p.emergency_relationship + ")" : "", p.emergency_phone].filter(Boolean).join(" ")),
      line("USA Water Polo", usaw)),
    expired ? h("div", { class: "msg warn" }, h("b", { text: "Your USA Water Polo membership has expired" }), "Renew it with USA Water Polo, then update the date here.") : null,
    h("div", { class: "row end" }, h("button", { class: "btn", text: expired ? "Update my details" : "Edit my details",
      onclick: () => { S.editDetails = true; S.draft = null; render(); } })));
}
function agreementsPanel() {
  if (!S.agreements.length) return null;
  const ticks = S.ticks || (S.ticks = {});
  return h("section", { class: "panel", id: "agreements" }, h("h2", { text: "Agreements" }),
    h("p", { class: "sub", text: "Agree to the latest version of each before signing up (the privacy policy is optional). When a coach publishes a new version you are asked again." }),
    h("div", { class: "list" }, S.agreements.map((a) => {
      const st = a.statements || [], done = S.accepted[a.id];
      const t = ticks[a.id] || (ticks[a.id] = new Set());
      const agree = h("button", { class: "btn sm primary", disabled: (st.length && t.size < st.length), text: "I agree",
        onclick: () => act(async () => {
          await rpc("accept_agreement", { p_agreement: a.id, p_checked: st.length ? st.map((_, i) => i + 1) : null });
          // Show "Agreed" now, not after the page reloads everything (a second or two), or it looks like the tap didn't take.
          S.accepted[a.id] = new Date().toISOString(); render();
        }, "Thanks, saved.") });
      return h("div", { class: "li agree" },
        h("div", {}, h("b", { text: agreementName(a) + (a.kind === "privacy" ? " (optional)" : "") + " · version " + a.version }),
          /^https:\/\//i.test(a.url || "") ? h("a", { href: a.url, target: "_blank", rel: "noopener", text: "Read it" }) : null,   // the database also allows only https links
          a.body ? h("details", {}, h("summary", { text: "Read it here" }), h("div", { class: "agreement-text", text: a.body })) : null,
          st.length ? h("div", { class: "statements" }, st.map((x, i) => h("label", { class: "check" },
            h("input", { type: "checkbox", checked: !!done || t.has(i), disabled: !!done, onchange: (e) => { if (e.target.checked) t.add(i); else t.delete(i); agree.disabled = t.size < st.length; } }),
            h("span", { text: x })))) : null,
          !a.url && !a.body && !st.length ? h("small", { text: "Ask a coach for a copy." }) : null),
        done ? h("span", { class: "chip good", text: "Agreed " + F(ms(done), { month: "short", day: "numeric", year: "numeric" }) }) : agree);
    })));
}
const planEvery = (pl) => pl.billing === "once" ? "one payment · " + pl.duration_days + " days"
  : "every " + (pl.interval_count > 1 ? pl.interval_count + " " : "") + pl.interval + (pl.interval_count > 1 ? "s" : "");
const planCovers = (pl) => pl.practices_per_month == null ? "unlimited practices" : pl.practices_per_month + " practices a month";
const openBilling = () => act(async () => { const { url } = await fn("billing-portal", {}); location.assign(url); return "Opening billing…"; }, (x) => x);
/* ----- Discount codes (players) ----- */
function codeWhat(c) {
  const what = [c.for_practices ? "drop-in practices" : null, (c.plans || []).length ? (c.plans || []).join(", ") + " membership" + ((c.plans || []).length > 1 ? "s" : "") : null].filter(Boolean).join(" and ");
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
  if (!r || !r.ok) throw new Error((r && r.message) || "That code isn't valid.");
  return "Code " + r.code.code + " added: " + codeWhat(r.code) + ".";
}
function codeDialog() {
  const v = { code: "" };
  const close = modal([h("h3", { text: "Add a discount code" }),
    h("p", { class: "muted", text: "If the team gave you a code, add it here. It is saved on your account and used for what it covers while it lasts." }),
    h("label", { class: "f" }, "Code", h("input", { id: "code_dialog", autocomplete: "off", autocapitalize: "characters", oninput: (e) => { v.code = e.target.value; } })),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Add code", onclick: () => { close(); act(() => addCode(v.code), (x) => x); } }))]);
}
function codePanel() {
  const c = S.myCode;
  if (c) {
    return h("div", { class: "codebox", id: "my-code" }, h("div", {}, h("b", { text: "Discount code " + c.code }), h("small", { text: codeWhat(c) + ". " + codeState(c) })),
      h("button", { class: "btn sm ghost", text: "Remove", onclick: () => act(() => rpc("clear_my_discount_code"), "Code removed.") }));
  }
  const v = { code: "" };
  return h("details", { class: "codebox", id: "my-code", open: !!S.open.code, ontoggle: (e) => { S.open.code = e.target.open; } },
    h("summary", { text: "Have a discount code?" }),
    h("div", { class: "row" }, h("input", { id: "code_input", "aria-label": "Discount code", autocomplete: "off", autocapitalize: "characters", oninput: (e) => { v.code = e.target.value; } }),
      h("button", { class: "btn sm", text: "Add", onclick: () => act(() => addCode(v.code), (x) => x) })));
}
// Memberships a player can buy: Complimentary is only given by coaches.
const forSale = () => S.plans.filter((pl) => pl.billing !== "coach");
function planCards() {
  return h("div", { class: "plans" }, forSale().map((pl) => {
    const t = S.terms[pl.id] || {}, later = t.starts_at && ms(t.starts_at) > S.now;
    return h("div", { class: "plan" },
      h("span", { class: "eyebrow", text: pl.name }), h("b", { text: money(t.code ? t.amount_cents : pl.amount_cents) }),
      t.code ? h("small", { class: "code-on", text: "With your code " + t.code + " (" + t.percent_off + "% off " + money(pl.amount_cents) + ")" + (pl.billing === "once" ? "" : ", on every renewal while the code lasts") }) : null,
      h("small", { text: planEvery(pl) + " · " + planCovers(pl) }),
      t.code_note ? h("small", { class: "muted", text: t.code_note }) : null,
      later ? h("small", { text: "Starts " + shortDate(ms(t.starts_at)) + ", when your current membership ends" + (pl.billing === "once" ? "" : "; first charged then") }) : null,
      t.problem ? h("small", { class: "muted", text: t.problem }) : null,
      h("button", { class: "btn sm primary", disabled: !!t.problem, text: later ? "Renew" : "Join",
        onclick: () => act(async () => { const { url } = await fn("create-checkout", { plan_id: pl.id }); location.assign(url); return "Opening secure checkout…"; }, (x) => x) }));
  }));
}
function membershipPanel() {
  const m = S.membership || {};
  const kids = [h("h2", { text: "Membership" })];
  const tier = S.tiers.find((t) => t.name === m.tier);
  if (tier && !tier.can_sign_up) kids.push(h("div", { class: "banner bad", text: "Your account cannot sign up right now. Talk to a coach." }));
  const comp = m.billing === "coach";
  if (m.active) {
    const used = m.used || 0, allow = m.allowance || 0;
    const date = (x) => F(ms(x), { month: "short", day: "numeric", year: "numeric" });
    const how = comp ? "Complimentary: practices, Olympic Club and bootcamps are free for you."
      : m.source === "teamup" ? "Carried over from TeamUp" + (m.renews ? " · ends " + date(m.renews) : "")
      : m.source === "once" ? "Paid once" + (m.renews ? " · ends " + date(m.renews) : "")
      : (m.ends ? "Ends " : "Renews ") + (m.renews ? date(m.renews) : "");
    kids.push(h("p", { class: "sub" }, h("b", { text: m.plan || "Membership" }), " · " + how));
    if (m.pause) {
      const days = Math.round((Date.parse(m.pause.ends_on) - Date.parse(m.pause.starts_on)) / 864e5) + 1;
      kids.push(h("div", { class: "banner", text: (m.pause.now ? "Paused until " + dayText(m.pause.ends_on) : "Paused " + dayText(m.pause.starts_on) + " to " + dayText(m.pause.ends_on))
        + ". Practices on those days aren't covered, and your renewal moved " + plural(days, "day") + " later." }));
    }
    if (m.status === "past_due") kids.push(h("div", { class: "banner bad", text: "Your last payment didn't go through. Stripe will try again, but your membership only covers practices until "
      + (m.covered_until ? until(ms(m.covered_until)) : "tomorrow") + " unless a payment goes through. Open Manage billing to update your card or bank account." }));
    if (!m.unlimited && !comp) {
      kids.push(h("div", {}, h("b", { text: used + " of " + allow + " practices used this month" }), h("div", { class: "meter", style: "margin-top:8px" }, h("i", { style: "width:" + (allow ? Math.min(100, used / allow * 100) : 0) + "%" }))),
        h("p", { class: "muted", text: "Past " + allow + " in a calendar month, practices are charged at the drop-in price. Cancel in time and the practice goes back into your allowance; a late cancel still counts. Events, Olympic Club and bootcamps are paid separately." }));
    }
    if (m.stripe) kids.push(h("div", { class: "row end" }, h("button", { class: "btn", text: "Manage billing", onclick: openBilling })));
    // A membership that does not renew by itself (TeamUp, the annual plan): renew now, starting when it ends.
    if (!comp && !(m.stripe && !m.ends) && forSale().length) {
      kids.push(h("p", { class: "sub", text: "Renew any time: a new membership starts when this one ends, so you never pay twice for the same days." }), planCards());
    }
  } else {
    if (m.status === "past_due" && m.stripe) kids.push(h("div", { class: "banner bad", text: "Your membership payment didn't go through, so it isn't covering practices right now. Stripe will try again; open Manage billing to update your card or bank account, and it covers practices again as soon as a payment goes through." }));
    else if (m.status && m.status !== "canceled" && m.stripe) kids.push(h("div", { class: "banner", text: "Your membership is " + m.status.replace(/_/g, " ") + ". Open Manage billing to fix your payment." }));
    kids.push(h("p", { class: "sub", text: forSale().length ? "A membership covers your practices while it is active. Bank transfer (ACH) is offered first because it costs the team far less in fees." : "Memberships are not on sale yet." }));
    if (forSale().length) kids.push(planCards());
    if (S.me && S.me.stripe_customer_id) kids.push(h("div", { class: "row end" }, h("button", { class: "btn sm ghost", text: "Manage billing", onclick: openBilling })));
  }
  const credits = m.credits || [];
  if (credits.length) {
    const kindsText = (k) => k.map((x) => ({ practice: "practices", bootcamp: "bootcamps", olympic_club: "Olympic Club", event: "events" }[x] || x)).join(", ");
    kids.push(h("div", { class: "list" }, credits.map((c) => h("div", { class: "li" },
      h("div", {}, h("b", { text: plural(c.left, "credit") + " for " + kindsText(c.kinds) }), h("small", { text: (c.note || "") + (c.expires_on ? " · use by " + c.expires_on : "") }))))));
  }
  if (m.billing !== "coach") kids.push(codePanel());
  return h("section", { class: "panel", id: "membership" }, kids);
}
// A person's whole history (020): every session booked here and, before the switch, in TeamUp, and every payment in
// both. Players see their own on the Account page; coaches see anyone's in Members. One block, so both read the same.
const HSTATUS = { came: "good", booked: "blue", "no-show": "warn", "late cancel": "warn", "awaiting payment": "warn" };
// What each status code reads as. The codes stay the database's own; "came" reads as "Attended" (035).
const HLABEL = { came: "Attended", booked: "Booked", "no-show": "No-show", "late cancel": "Late cancel", cancelled: "Cancelled",
  "awaiting payment": "Awaiting payment", waitlist: "Waitlist" };
const PAID_WITH = { membership: "Membership", stripe: "Card", manual: "Paid a coach", free: "Free", comp: "Complimentary", credit: "Credit", teamup: "Booked in TeamUp" };
const HFILTERS = [["all", "All"], ["came", "Attended"], ["cancels", "Cancels"], ["no-show", "No-shows"], ["booked", "Upcoming"]];
const hdt = (msv) => F(msv, { weekday: "short", month: "short", day: "numeric", year: "numeric" }) + " · " + tm(msv);
const histMatch = (f, x) => f === "all" || (f === "cancels" ? x.status === "cancelled" || x.status === "late cancel" : x.status === f);
function sessionsBlock(hist, st, redraw) {
  const t = hist.totals || {};
  const rows = (hist.sessions || []).filter((x) => histMatch(st.filter, x));
  const stat = (n, label) => h("div", {}, h("b", { text: n }), h("span", { text: label }));
  return [
    h("div", { class: "stat four" }, stat(String(t.came || 0), "Attended"), stat(t.first_came ? F(ms(t.first_came), { month: "short", year: "numeric" }) : "—", "Since"),
      stat(String(t.late_cancels || 0), "Late cancels"), stat(String(t.no_shows || 0), "No-shows")),
    h("div", { class: "seg", role: "group", "aria-label": "Filter sessions" }, HFILTERS.map(([k, l]) => h("button", { text: l, "aria-pressed": st.filter === k,
      onclick: () => { st.filter = k; st.shown = 25; redraw(); } }))),
    rows.length ? h("div", { class: "list" }, rows.slice(0, st.shown).map((x) => h("div", { class: "li" },
      h("div", {}, h("b", { text: x.what }), h("small", { text: [hdt(ms(x.starts_at)), x.venue, x.role === "goalie" ? "Goalie" : null, PAID_WITH[x.paid_with] || x.paid_with].filter(Boolean).join(" · ") })),
      h("span", { class: "row" }, x.source === "teamup" ? h("span", { class: "chip", text: "TeamUp" }) : null,
        h("span", { class: "chip " + (HSTATUS[x.status] || ""), text: HLABEL[x.status] || x.status }))))) : h("div", { class: "empty", text: "Nothing here." }),
    rows.length > st.shown ? h("button", { class: "link", text: "Show more (" + (rows.length - st.shown) + " more)", onclick: () => { st.shown += 50; redraw(); } }) : null,
  ].filter(Boolean);
}
function payRow(x) {
  const refund = x.kind === "refund", failed = x.status === "failed";
  return h("div", { class: "li" },
    h("div", {}, h("b", { text: x.description || (x.kind === "membership" ? "Membership" : refund ? "Refund" : "Practice") }), h("small", { text: x.at ? shortDate(ms(x.at)) : "" })),
    h("div", { class: "row wrap" }, x.source === "teamup" ? h("span", { class: "chip", text: "TeamUp" }) : null,
      h("b", { text: (x.amount_cents < 0 ? "−" : "") + money(Math.abs(x.amount_cents)) }),
      h("span", { class: "chip " + (refund ? "blue" : failed ? "warn" : "good"), text: refund ? "Refunded" : failed ? "Failed" : "Paid" }),
      x.refunded_cents > 0 ? h("span", { class: "chip blue", text: money(x.refunded_cents) + " refunded" }) : null,
      x.receipt_url ? h("a", { href: x.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" }) : null));
}
function teamupMemberships(hist) {
  const ms_ = hist.teamup_memberships || [];
  return ms_.length ? h("details", {}, h("summary", { text: "TeamUp memberships (" + ms_.length + ")" }), h("div", { class: "list" }, ms_.map((m) => h("div", { class: "li" },
    h("div", {}, h("b", { text: m.membership }), h("small", { text: [m.start_date ? "From " + shortDate(Date.parse(m.start_date + "T12:00:00Z")) : null, m.expiration_date ? "until " + shortDate(Date.parse(m.expiration_date + "T12:00:00Z")) : null].filter(Boolean).join(" ") })),
    h("span", { class: "chip", text: m.status || "" }))))) : null;
}
// 029: account credit, spent before a card when booking. Shown once there is (or was) any.
const CREDIT_REASON = { added: "Added by a coach", removed: "Removed by a coach", refund: "Refund as credit", used: "Used", returned: "Returned" };
const signedMoney = (c) => (c < 0 ? "−" : "+") + money(Math.abs(c));
function creditEntries(c) {
  return h("div", { class: "list" }, c.entries.map((e) => h("div", { class: "li" },
    h("div", {}, h("b", { text: e.note || CREDIT_REASON[e.reason] || e.reason }),
      h("small", { text: [shortDate(ms(e.created_at)), CREDIT_REASON[e.reason]].filter(Boolean).join(" · ") })),
    h("b", { class: e.cents < 0 ? "neg" : "pos", text: signedMoney(e.cents) }))));
}
function creditPanel() {
  const c = S.credit;
  if (!c || (!c.balance && !c.entries.length && !c.teamup_cents)) return null;
  return h("section", { class: "panel", id: "account-credit" }, h("h2", { text: "Account credit" }),
    h("p", { class: "credit-bal" }, h("b", { text: money(c.balance) }), " to spend. It pays for practices before your card does."),
    c.teamup_cents ? h("p", { class: "muted", text: money(c.teamup_cents) + " carried over from TeamUp." }) : null,
    c.entries.length ? creditEntries(c) : null);
}
// 031: the bootcamp pack, while it is on sale and they don't have this bootcamp's pack yet. Account credit pays first.
function packPanel() {
  const k = S.pack;
  if (!k || !k.on_sale || k.problem) return null;
  return h("section", { class: "panel", id: "bootcamp-pack" }, h("h2", { text: k.bootcamp ? k.bootcamp + " bootcamp pack" : "Bootcamp pack" }),
    h("p", { text: k.sessions + " bootcamp sessions for " + money(k.price_cents) + ". They never expire. One pack per person per bootcamp." }),
    S.credit && S.credit.balance > 0 ? h("p", { class: "muted", text: "Your account credit pays first." }) : null,
    h("button", { class: "btn primary", disabled: busy, text: "Buy the pack", onclick: () => act(async () => {
      const r = await fn("create-checkout", { pack: true });
      if (r.paid) return "Paid from your account credit. Your " + k.sessions + " bootcamp sessions are on your account.";
      location.assign(r.url);
      return "Opening secure checkout…";
    }, (x) => x) }));
}
// 033: phone alerts (web push) for this device. Needs the club's public alert key in config.js (vapidPublicKey).
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const keyBytes = (s) => Uint8Array.from(atob((s + "===".slice((s.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function pushSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function alertsOn() {
  const perm = await Notification.requestPermission();   // first, while the tap still counts as the player's
  if (perm !== "granted") throw new Error("Alerts weren't allowed. To turn them on, allow notifications for this site in your browser's settings.");
  await navigator.serviceWorker.register("sw.js");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(cfg.vapidPublicKey) });
  const j = sub.toJSON();
  await rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
  S.pushOn = true;
  return "Alerts are on for this device.";
}
async function alertsOff() {
  const sub = await pushSub();
  if (sub) {
    await rpc("remove_push_subscription", { p_endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  }
  S.pushOn = false;
  return "Alerts are off for this device.";
}
function alertsPanel() {
  if (!cfg.vapidPublicKey) return null;
  const box = h("section", { class: "panel", id: "phone-alerts" }, h("h2", { text: "Phone alerts" }));
  if (!pushSupported()) {
    box.append(h("p", { class: "muted", text: isIOS() && !isStandalone()
      ? "On iPhone, add this site to your Home Screen first: tap Share, then Add to Home Screen. Open it from there and turn alerts on here."
      : "This browser can't show alerts. Chrome, Edge, Firefox and Safari can." }));
    return box;
  }
  if (S.pushOn === undefined) { S.pushOn = null; pushSub().then((s) => { S.pushOn = !!s; render(); }).catch(() => { S.pushOn = false; render(); }); }
  box.append(
    h("label", { class: "check" }, h("input", { type: "checkbox", id: "push_on", checked: !!S.pushOn, disabled: busy || S.pushOn === null,
      onchange: (e) => act(e.target.checked ? alertsOn : alertsOff, (x) => x) }),
      " Alert me on this device when a spot opens for you, a practice you're in is cancelled or moved, or a payment needs you."),
    Notification.permission === "denied" ? h("p", { class: "muted", text: "Notifications are blocked for this site. Allow them in your browser's settings, then turn alerts on." }) : null);
  return box;
}
function practiceHistoryPanel() {
  if (!S.hist) return null;
  S.histView = S.histView || { filter: "all", shown: 25 };
  return h("section", { class: "panel", id: "history" }, h("h2", { text: "Practice history" }),
    h("p", { class: "sub", text: (S.hist.totals || {}).from_teamup ? "Every session you booked, here and in TeamUp before the switch." : "Every session you booked." }),
    ...sessionsBlock(S.hist, S.histView, render), teamupMemberships(S.hist));
}
function historyPanel() {
  // From my_history (app and TeamUp together); if that could not load, this app's payments alone.
  const all = S.hist ? S.hist.payments || [] : S.payments.map((x) => ({ ...x, source: "app", at: x.created_at, status: "paid", refunded_cents: 0 }));
  const t = S.hist && S.hist.totals ? S.hist.totals : {
    paid_cents: all.filter((x) => x.kind !== "refund").reduce((a, x) => a + x.amount_cents, 0),
    refunded_cents: all.filter((x) => x.kind === "refund").reduce((a, x) => a - x.amount_cents, 0) };
  const rows = all.filter((x) => S.filter === "all" || (S.filter === "refunded" ? x.kind === "refund" || x.refunded_cents > 0 : x.kind !== "refund"));
  S.payShown = S.payShown || 25;
  return h("section", { class: "panel" }, h("h2", { text: "Payment history" }),
    h("p", { class: "sub", text: all.some((x) => x.source === "teamup") ? "Every payment and refund, here (with Stripe receipts) and in TeamUp." : "Every payment and refund, with Stripe receipts." }),
    h("div", { class: "stat" }, h("div", {}, h("b", { text: money(t.paid_cents || 0) }), h("span", { text: "Paid" })), h("div", {}, h("b", { text: money(t.refunded_cents || 0) }), h("span", { text: "Refunded" }))),
    h("div", { class: "seg", role: "group", "aria-label": "Filter payments" }, [["all", "All"], ["paid", "Paid"], ["refunded", "Refunded"]].map(([k, l]) => h("button", { text: l, "aria-pressed": S.filter === k, onclick: () => { S.filter = k; S.payShown = 25; render(); } }))),
    rows.length ? h("div", { class: "list" }, rows.slice(0, S.payShown).map(payRow)) : h("div", { class: "empty", text: "Nothing here yet." }),
    rows.length > S.payShown ? h("button", { class: "link", text: "Show more (" + (rows.length - S.payShown) + " more)", onclick: () => { S.payShown += 50; render(); } }) : null);
}
// Coaches: a member's whole history (Members), or a TeamUp person's (TeamUp tab), loaded when they open it. Both come
// back in the same shape (020, 021), with no limit on how many sessions.
const memberHistory = (m, box) => historyInto(box, () => rpc("coach_member_history", { p_user: m.id }));
function historyInto(box, load) {
  box.replaceChildren(h("small", { text: "Loading…" }));
  load().then((hist) => {
    const st = { filter: "all", shown: 25 }, pay = { shown: 25 };
    const t = hist.totals || {}, pays = hist.payments || [];
    const draw = () => box.replaceChildren(
      ...sessionsBlock(hist, st, draw),
      h("h4", { text: "Payments" }),
      h("p", { class: "muted", text: money(t.paid_cents || 0) + " paid · " + money(t.refunded_cents || 0) + " refunded" + (pays.some((x) => x.source === "teamup") ? " (here and in TeamUp)" : "") }),
      pays.length ? h("div", { class: "list" }, pays.slice(0, pay.shown).map(payRow)) : h("div", { class: "empty", text: "No payments." }),
      ...(pays.length > pay.shown ? [h("button", { class: "link", text: "Show more payments (" + (pays.length - pay.shown) + " more)", onclick: () => { pay.shown += 50; draw(); } })] : []),
      ...[teamupMemberships(hist)].filter(Boolean));
    draw();
  }).catch((er) => box.replaceChildren(h("small", { text: er.message })));
}
function signInPanel() {
  const d = { pw: "" };
  return h("section", { class: "panel" }, h("h2", { text: "Sign-in" }), h("p", { class: "sub", text: "Signed in as " + (S.session.user.email || "") }),
    isStaffRole() ? h("p", { class: "sub" }, isStaff() ? "Two-step sign-in: done for this session." : "Two-step sign-in: needed for coach tools. ", isStaff() ? null : h("a", { href: "#coach", text: "Do it now" })) : null,
    h("div", { class: "grid2" }, h("label", { class: "f" }, "New password", h("input", { type: "password", autocomplete: "new-password", minLength: MIN_PASSWORD, oninput: (e) => { d.pw = e.target.value; } })),
      h("div", { class: "row", style: "align-items:flex-end" }, h("button", { class: "btn", text: "Change password", onclick: () => act(async () => { if (d.pw.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters.`); await q(sb.auth.updateUser({ password: d.pw })).catch((e) => { throw /reauth/i.test(e.message) ? new Error("For safety, sign out and sign in again, then change your password.") : e; }); }, "Password changed.") }))),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Sign out", onclick: () => signOutHere("global") })));
}
function accountView() {
  return [h("a", { href: "#practices", class: "link", text: "← Practices" }), detailsPanel(), agreementsPanel(), membershipPanel(), creditPanel(), packPanel(), alertsPanel(), cardChargePanel(), practiceHistoryPanel(), historyPanel(), signInPanel(), dataPanel()].filter(Boolean);
}
// Download everything the app holds about you, or close your account (015_my_data.sql and the close-account function).
function dataPanel() {
  if (!S.me) return null;
  return h("section", { class: "panel", id: "your-data" }, h("h2", { text: "Your data" }),
    h("p", { class: "sub", text: "Download everything this app holds about you, or close your account." }),
    h("div", { class: "row" },
      h("button", { class: "btn", text: "Download my data", onclick: downloadMyData }),
      isAdmin() ? null : h("button", { class: "btn ghost", text: "Close my account…", onclick: closeAccountDialog })));
}
async function downloadMyData() {
  if (busy) return;
  setBusy(true); render();
  try {
    const data = await rpc("my_data");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = h("a", { href: url, download: "sf-tsunami-my-data-" + isoDay(Date.now()) + ".json" });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast("Your data is downloading.");
  } catch (e) { toast(e.message || "Could not download your data. Try again.", true); }
  finally { setBusy(false); render(); }
}
async function closeAccountDialog() {
  let chk;
  try { chk = await rpc("my_account_closing"); } catch (e) { toast(e.message || "Could not check your account. Try again.", true); return; }
  const blockers = chk.blockers || [], warnings = chk.warnings || [];
  if (blockers.length) {
    const close = modal([h("h3", { text: "Before you close your account" }),
      h("ul", { class: "plain" }, blockers.map((b) => h("li", { text: b }))),
      h("div", { class: "row end" }, h("button", { class: "btn primary", text: "OK", onclick: () => close() }))]);
    return;
  }
  let go = null;
  const close = modal([h("h3", { text: "Close your account?" }),
    h("p", { text: "This can't be undone. You'll be signed out, and your details, your TeamUp history and any saved card are deleted." }),
    warnings.length ? h("ul", { class: "plain" }, warnings.map((w) => h("li", { text: w }))) : null,
    h("p", { class: "muted", text: "The club keeps its record of your past signups, payments and the agreements you accepted, without your name, because its accounts need them. Download your data first if you want a copy." }),
    h("label", { class: "f" }, "Type CLOSE to confirm", h("input", { id: "close_confirm", autocomplete: "off", oninput: (e) => { go.disabled = e.target.value.trim().toUpperCase() !== "CLOSE"; } })),
    h("div", { class: "row end" },
      h("button", { class: "btn ghost", text: "Keep my account", onclick: () => close() }),
      go = h("button", { class: "btn danger", text: "Close my account", disabled: true, onclick: () => { close(); finishClosing(); } }))]);
}
// Also used when a closing stopped partway (the profile is already closed): pressing the button again finishes it.
async function finishClosing() {
  if (busy) return;
  setBusy(true); render();
  try {
    await fn("close-account", {});
    S.closedNotice = true;
    setBusy(false);
    await signOutHere("local");   // closing already ended every session of the deleted sign-in
  } catch (e) {
    toast(e.message || "Your account could not be closed. Try again.", true);
    setBusy(false); await refresh({ replace: true });
  }
}
function closingView() {
  return [h("section", { class: "panel" }, h("h2", { text: "Your account is closing" }),
    h("p", { text: "Closing your account stopped partway. Your details are already deleted. Finish closing to remove your sign-in and saved card." }),
    h("div", { class: "row end" }, h("button", { class: "btn danger", text: "Finish closing", onclick: finishClosing })))];
}
// Saving a card for coach charges needs the player's say-so (card network rules), so it is off until they turn it on.
function cardChargePanel() {
  if (!S.me) return null;
  const on = !!S.me.card_charge_ok_at;
  return h("section", { class: "panel", id: "card-charges" }, h("h2", { text: "Coach charges" }),
    h("label", { class: "check" }, h("input", { type: "checkbox", id: "card_ok", checked: on,
      onchange: (e) => { const on = e.target.checked; e.target.blur(); act(() => rpc("set_card_charge_ok", { p_ok: on }), on ? "Coaches can charge your saved card now." : "Coaches can no longer charge your card."); } }),
      h("span", { text: "Let coaches charge my saved card for a session they add me to because I showed up without signing up. I get an email receipt each time." })),
    h("small", { class: "muted", text: on
      ? "On since " + F(ms(S.me.card_charge_ok_at), { month: "short", day: "numeric", year: "numeric" }) + ". The card you pay with in the app is saved for this. Turn it off any time."
      : "Off. If a coach adds you, you pay from the app instead." }));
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
const pname = (id) => { const p = S.profiles[id]; return p ? ((p.first_name + " " + p.last_name).trim() || p.email) : "Player"; };

function manageBlock(p) {
  const rows = S.coachSignups.filter((s) => s.practice_id === p.id).sort((a, b) => (a.role > b.role ? 1 : a.role < b.role ? -1 : ms(a.created_at) - ms(b.created_at)));
  const noShows = (uid) => S.coachSignups.filter((s) => s.user_id === uid && s.no_show).length;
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
        p.cancelled ? h("button", { class: "btn sm", text: "Reopen", onclick: () => act(() => q(sb.from("practices").update({ cancelled: false }).eq("id", p.id)), "Reopened. Signups stay cancelled.") })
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
      const ns = noShows(s.user_id), pro = pr.pronouns && pr.pronouns !== "Prefer not to answer" ? " (" + pr.pronouns + ")" : "";
      const warn = S.usawWarn[s.id];
      return h("div", { class: "mrow" },
        h("div", { class: "who" }, h("b", { text: pname(s.user_id) + pro }), h("span", {}, h("span", { class: "chip " + chip[1], text: chip[0] }), " ", h("span", { class: "chip", text: roleName(s.role) }), s.no_show ? [" ", h("span", { class: "chip bad", text: "No-show" })] : null)),
        h("small", { text: [pr.phone, pr.emergency_name ? "Emergency: " + pr.emergency_name + (pr.emergency_relationship ? " (" + pr.emergency_relationship + ")" : "") + (pr.emergency_phone ? " " + pr.emergency_phone : "") : "", pr.usaw_number ? "USAWP " + pr.usaw_number + (pr.usaw_expires ? " exp " + pr.usaw_expires : "") : "", ns ? ns + " no-show" + (ns > 1 ? "s" : "") : ""].filter(Boolean).join(" · ") || pr.email || "" }),
        pr.medical_notes ? h("small", { class: "medical", text: "Medical: " + pr.medical_notes }) : null,
        notesBits({ allergies: pr.allergies, staff_note: ((S.staffRows || []).find((r) => r.signup_id === s.id) || {}).staff_note }),
        warn ? h("small", { class: "usaw-warn", text: "USA Water Polo expires " + (pr.usaw_expires || "?") + ", before this " + what(p) + ". Follow up with them." }) : null,
        h("div", { class: "btns" },
          s.status !== "confirmed" ? h("button", { class: "btn sm primary", text: "Mark paid", onclick: () => act(() => rpc("coach_mark_paid", { p_signup: s.id }), "Marked paid.") }) : null,
          isOwed(s) ? owedButtons(s.id, !!pr.card_charge_ok_at, pname(s.user_id)) : null,
          isPast(p) && s.status === "confirmed" ? h("button", { class: "btn sm", text: s.no_show ? "Undo no-show" : "No-show", onclick: () => act(() => rpc("coach_set_no_show", { p_signup: s.id, p_value: !s.no_show })) }) : null,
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
      return h("div", { class: "mrow" },
        h("div", { class: "who" }, h("b", { text: nm(s) + pro }), h("span", {}, h("span", { class: "chip " + chip[1], text: chip[0] }), " ", h("span", { class: "chip", text: roleName(s.role) }),
          s.team ? [" ", teamChip(s.team)] : null, birthdayText(s, p) ? [" ", h("span", { class: "chip bday", text: birthdayText(s, p) })] : null,
          s.checked_in_at ? [" ", h("span", { class: "chip good", text: "Checked in" })] : null, s.no_show ? [" ", h("span", { class: "chip bad", text: "No-show" })] : null)),
        h("small", { text: [s.phone, s.emergency_name ? "Emergency: " + s.emergency_name + (s.emergency_relationship ? " (" + s.emergency_relationship + ")" : "") + (s.emergency_phone ? " " + s.emergency_phone : "") : "", s.no_shows ? plural(s.no_shows, "no-show") : ""].filter(Boolean).join(" · ") }),
        s.medical_notes ? h("small", { class: "medical", text: "Medical: " + s.medical_notes }) : null,
        notesBits(s),
        s.warning ? h("small", { class: "usaw-warn", text: "USA Water Polo expires " + (s.usaw_expires || "?") + ", before this " + what(p) + ". Follow up with them." }) : null,
        isPast(p) && s.status === "confirmed" ? h("div", { class: "btns" }, h("button", { class: "btn sm", text: s.no_show ? "Undo no-show" : "No-show", onclick: () => act(() => rpc("coach_set_no_show", { p_signup: s.signup_id, p_value: !s.no_show })) })) : null);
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
const fullName = (s) => ((s.first_name || "") + " " + (s.last_name || "")).trim() || "Someone";
const pronounsOf = (s) => (s.pronouns && s.pronouns !== "Prefer not to answer" ? "(" + s.pronouns + ")" : "");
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
function payChip(s) {
  if (s.owes_cents) return ["Owes " + money(s.owes_cents), "bad"];
  if (s.status === "waitlist") return ["Waitlist" + (s.place ? " #" + s.place : ""), "warn"];
  if (s.status === "pending") return ["Paying (held)", "warn"];
  return ({ stripe: ["Paid", "good"], membership: ["Member", "blue"], manual: ["Paid", "good"], comp: ["Complimentary", "blue"], credit: ["Credit", "blue"], credit_account: ["Account credit", "good"], teamup: ["Booked in TeamUp", "blue"] })[s.paid_via] || ["Free", "blue"];
}
async function loadCheckin(c = S.ci, p = S.practices.find((x) => x.id === c?.id), current = () => S.view === "checkin" && S.ci === c) {
  if (!c || !p || !isStaff()) return;
  try {
    const rows = (await rpc("staff_roster", { p_practices: [c.id] })) || [];
    if (!current()) return;
    const code = !c.code && S.now >= checkinOpens(p) && S.now <= p.end
      ? await rpc("staff_checkin_code", { p_practice: c.id }).catch(() => null) : c.code;
    if (current()) Object.assign(c, { rows, code, err: null });
  } catch (e) { if (current()) c.err = e.message; }
}
// Tapping people in has to be quick at the pool: change the row at once, then tell the database (no full reload).
async function ciToggle(s) {
  const was = s.checked_in_at;
  s.checked_in_at = was ? null : new Date().toISOString();
  render();
  try {
    s.checked_in_at = await rpc("staff_check_in", { p_signup: s.signup_id, p_here: !was });
    if (!was) s.no_show = false;
  } catch (e) { s.checked_in_at = was; toast(e.message, true); }
  render();
}
// A cohort describes skill, independent of membership and signup eligibility.
const COHORTS = { A: "Nauti Nymphs", B: "Merthems", C: "Otters" };
function cohortEditor(s) {
  if (!isAdmin()) return null;
  const select = h("select", { "aria-label": "Practice cohort for " + fullName(s) },
    h("option", { value: "", text: "Not set" }),
    Object.entries(COHORTS).map(([key, name]) => h("option", { value: key, text: key + " · " + name, selected: key === s.cohort })));
  return h("div", { class: "row wrap" }, h("label", { class: "f" }, "Practice cohort", select),
    h("button", { class: "btn sm", text: "Save cohort", onclick: () => {
      const cohort = select.value || null;
      act(() => q(sb.from("player_cohorts").upsert({ user_id: s.user_id, cohort })), "Practice cohort saved.");
    } }));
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
    const allowed = pairs && cohort === "A" ? colors.slice(0, 2)
      : pairs && cohort === "C" ? colors.slice(2) : colors.slice();
    const counts = Object.fromEntries(allowed.map((k) => [k, 0]));
    for (const s of rows) {
      allowed.sort((a, b) => totals[a] - totals[b] || counts[a] - counts[b]);
      const key = allowed[0];
      plan[s.signup_id] = key;
      totals[key]++;
      counts[key]++;
    }
  }
  return plan;
}

// Send moves and splits atomically. A stale screen or undo must not silently
// overwrite a newer assignment by a second coach.
async function saveTeams(c, changes, before, count, pairs, undo = false) {
  if (busy || c !== S.ci) return;
  c.selected = null;
  const previous = { changes: before, before: changes, count: c.count, pairs: c.pairs };
  setBusy(true);
  try {
    if (Object.keys(changes).length) {
      render();
      await rpc("staff_set_teams", { p_teams: changes, p_expected: before });
      for (const s of c.rows) if (Object.hasOwn(changes, s.signup_id)) s.team = changes[s.signup_id];
    }
    c.undo = undo ? null : previous;
    c.count = count;
    c.pairs = pairs;
  } catch (e) {
    c.undo = null;
    toast(e.message || "Could not save the teams.", true);
    await loadCheckin();
  } finally {
    setBusy(false);
    render();
  }
}

// Pointer capture keeps a drag active when the finger leaves the name.
// Tapping a player then a destination works with keyboards and touch too.
function teamDrag(root, c, move) {
  let drag = null, over = null, ghost = null;
  function target(e) {
    const box = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-team]");
    return box && root.contains(box) ? box : null;
  }
  root.addEventListener("pointerdown", (e) => {
    const button = e.target.closest("[data-player]");
    if (!button || !e.isPrimary || e.button !== 0 || button.disabled) return;
    drag = { id: e.pointerId, player: button.dataset.player, name: button.title, x: e.clientX, y: e.clientY };
    button.setPointerCapture(e.pointerId);
  });
  root.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      c.dragging = true;
      ghost = h("span", { class: "team-ghost", "aria-hidden": "true", text: drag.name });
      root.append(ghost);
      root.classList.add("dragging");
    }
    ghost.style.left = e.clientX + "px";
    ghost.style.top = e.clientY + "px";
    over?.classList.remove("over");
    over = target(e);
    over?.classList.add("over");
  });
  function finish(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const id = drag.player;
    drag = null;
    if (!ghost) return;
    const box = e.type === "pointerup" && target(e);
    ghost.remove();
    ghost = null;
    c.dragging = false;
    root.classList.remove("dragging");
    over?.classList.remove("over");
    // Ignore the click following a pointer drop.
    c.droppedAt = Date.now();
    if (box) move(id, box.dataset.team || null);
    else render();
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) root.addEventListener(type, finish);
}
function checkinView() {
  const c = S.ci || {}, p = S.practices.find((x) => x.id === c.id);
  const back = h("a", { href: p ? "#practice-" + p.id : "#practices", class: "link", text: "← Practices" });
  if (isStaffRole() && !isStaff()) return [back, twoStepPanel()];
  if (!isStaff()) return [back, h("div", { class: "empty", text: "Check-in is for coaches." })];
  if (!p) return [back, h("div", { class: "empty", text: "That session isn't in the list any more." })];
  if (!c.rows) return [back, h("div", { class: "empty", text: c.err ? "Could not load the roster (" + c.err + "). Check your connection." : "Loading the roster…" })];
  const byName = (a, b) => fullName(a).localeCompare(fullName(b));
  const going = c.rows.filter((s) => s.status === "confirmed").sort(byName);
  const others = c.rows.filter((s) => s.status !== "confirmed").sort((a, b) => (a.status === "pending" ? -1 : 0) - (b.status === "pending" ? -1 : 0) || a.role.localeCompare(b.role) || (a.place || 0) - (b.place || 0));
  const here = going.filter((s) => s.checked_in_at), field = going.filter((s) => s.role !== "goalie"), goalies = going.filter((s) => s.role === "goalie");
  const open = checkinOpen(p), started = S.now >= p.start;
  if (!hasTeams(p)) c.mode = "checkin";
  const head = h("section", { class: "ci-head" },
    h("h2", { text: c.wrap ? "End of practice" : "Check-in" }),
    h("div", { class: "t", text: label(p) + " · " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + range(p) }),
    c.wrap ? null : h("div", { class: "ci-count" }, h("b", { text: String(here.length) }), h("span", { text: "of " + going.length + " here" })),
    c.wrap ? null : h("div", { class: "ci-bar", role: "progressbar", "aria-label": "Checked in", "aria-valuemin": "0", "aria-valuemax": String(going.length), "aria-valuenow": String(here.length) },
      h("span", { style: "width:" + (going.length ? Math.round(100 * here.length / going.length) : 0) + "%" })),
    c.wrap ? null : h("div", { class: "ci-sub" },
      p.goalieCap > 0 ? [h("span", { text: "Field " + field.filter((s) => s.checked_in_at).length + "/" + field.length }), h("span", { text: "Goalies " + goalies.filter((s) => s.checked_in_at).length + "/" + goalies.length })] : null,
      others.filter((s) => s.status === "waitlist").length ? h("span", { text: others.filter((s) => s.status === "waitlist").length + " on the waitlist" }) : null));
  if (c.wrap) return [back, head, ...wrapView(p, c, going, here)];
  const compact = h("section", { class: "ci-head team-summary" },
    h("b", { text: p.title + " · " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + tm(p.start) }),
    h("small", { text: field.length + " field · " + goalies.length + " goalies" }));
  const out = [back, c.mode === "teams" ? compact : head];
  if (!open && c.mode !== "teams") out.push(h("div", { class: "banner info", text: S.now < checkinOpens(p) ? "Check-in opens at " + tm(checkinOpens(p)) + " (" + CHECKIN_MIN + " minutes before)." + (hasTeams(p) ? " You can pick teams now." : "") : "Check-in for this has closed." }));
  if (hasTeams(p)) out.push(h("div", { class: "tabs", role: "tablist" }, [["checkin", "Check-in"], ["teams", "Teams"]].map(([k, t]) =>
    h("button", { role: "tab", "aria-selected": c.mode === k, text: t, onclick: () => { c.mode = k; render(); } }))));
  if (c.mode === "teams") { out.push(...teamsPanel(p, c, going)); return out; }
  if (c.code && S.now <= p.end) out.push(h("div", { class: "ci-code" }, h("span", {}, h("b", { text: "Self check-in code" }), h("small", { text: "Players can tap I'm here in the app and enter it." })), h("strong", { text: c.code })));
  const counts = { todo: going.length - here.length, here: here.length, all: going.length };
  const list = h("div", { class: "ci-list", id: "ci_list" });
  const draw = () => {
    const qy = (c.q || "").trim().toLowerCase();
    const rows = going.filter((s) => (c.filter === "all" || (c.filter === "here") === !!s.checked_in_at) && (!qy || fullName(s).toLowerCase().includes(qy)));
    return rows.length ? rows.map((s) => ciRow(s, p, c, open))
      : [h("p", { class: "muted ci-none", text: qy ? "Nobody by that name is on the list. Use Add walk-in." : c.filter === "todo" ? (going.length ? "Everyone is here." : "Nobody is signed up.") : c.filter === "here" ? "Nobody checked in yet." : "Nobody is signed up." })];
  };
  list.replaceChildren(...draw());
  out.push(h("label", { class: "f" }, "Find a player", h("input", { type: "search", id: "ci_search", value: c.q || "", autocomplete: "off", placeholder: "Name", oninput: (e) => { c.q = e.target.value; redrawList("ci_list", draw); } })),
    h("div", { class: "seg", role: "group", "aria-label": "Show" }, [["todo", "Not here"], ["here", "Here"], ["all", "All"]].map(([k, t]) =>
      h("button", { "aria-pressed": String(c.filter === k), text: t + " (" + counts[k] + ")", onclick: () => { c.filter = k; render(); } }))),
    list);
  if (others.length) {
    out.push(h("details", { class: "ci-others" }, h("summary", { text: "Waitlist and unpaid holds (" + others.length + ")" }),
      others.map((s) => h("div", { class: "ci-row" },
        h("span", { class: "ci-av", style: "background:" + hue(s.user_id || fullName(s)), text: initials(fullName(s)) }),
        h("div", { class: "ci-who" }, h("b", { text: fullName(s) }), h("div", { class: "ci-chips" }, h("span", { class: "chip " + payChip(s)[1], text: payChip(s)[0] }), h("span", { class: "chip", text: roleName(s.role, p) }))),
        open ? h("button", { class: "btn sm", text: "Add", "aria-label": "Add " + fullName(s) + " as a walk-in", onclick: () => ciAdd(p, { id: s.user_id, name: fullName(s) }, s.role) }) : null))));
  }
  out.push(h("div", { class: "ci-foot" },
    h("button", { class: "btn", disabled: !open, text: "Add walk-in", onclick: () => walkInForm(p) }),
    h("button", { class: "btn dark", disabled: !started, title: started ? null : "After the start", text: "End practice", onclick: () => { c.wrap = true; S.toTop = true; render(); } })));
  return out;
}
function ciRow(s, p, c, open) {
  const nm = fullName(s), more = !!c.open[s.signup_id], bday = birthdayText(s, p);
  const chips = [
    h("span", { class: "chip", text: roleName(s.role, p) }),
    h("span", { class: "chip " + payChip(s)[1], text: payChip(s)[0] }),
    teamChip(s.team),
    s.walk_in ? h("span", { class: "chip", text: "Walk-in" }) : null,
    s.medical_notes ? h("span", { class: "chip bad", text: "Medical note" }) : null,
    s.warning ? h("span", { class: "chip warn", text: "USA Water Polo" }) : null,
    bday ? h("span", { class: "chip bday", text: bday }) : null,
  ];
  const btn = s.checked_in_at
    ? h("button", { class: "ci-btn in", onclick: () => ciToggle(s) }, h("span", { class: "sr", text: nm + ": " }), h("span", { text: "✓ Here" }),
      h("small", { text: tm(ms(s.checked_in_at)) }), h("span", { class: "sr", text: ". Tap to undo." }))
    : h("button", { class: "ci-btn", disabled: !open, "aria-label": "Check in " + nm, text: "Check in", onclick: () => ciToggle(s) });
  const tel = (n) => h("a", { href: "tel:" + n.replace(/[^\d+]/g, ""), text: n });
  return h("div", { class: "ci-row" + (s.checked_in_at ? " in" : ""), "data-k": "ci:" + s.signup_id },
    h("span", { class: "ci-av", style: "background:" + hue(s.user_id || nm), text: initials(nm) }),
    h("div", { class: "ci-who" },
      h("button", { class: "ci-name", "aria-expanded": String(more), onclick: () => { c.open[s.signup_id] = !more; render(); } }, h("b", { text: nm }), pronounsOf(s) ? h("span", { text: " " + pronounsOf(s) }) : null),
      h("div", { class: "ci-chips" }, chips)),
    btn,
    more ? h("div", { class: "ci-more" },
      hasTeams(p) && s.role !== "goalie" ? cohortEditor(s) : null,
      s.medical_notes ? h("div", { class: "medical" }, h("b", { text: "Medical note: " }), s.medical_notes) : null,
      s.allergies ? h("div", { class: "medical" }, h("b", { text: "Allergies: " }), s.allergies) : null,
      s.staff_note ? h("div", { class: "staff-note" }, h("b", { text: "Staff note: " }), s.staff_note) : null,
      s.warning ? h("div", { class: "usaw-warn", text: "USA Water Polo expires " + (s.usaw_expires || "?") + ", before this " + what(p) + "." }) : null,
      h("div", {}, h("b", { text: "Phone: " }), s.phone ? tel(s.phone) : "none"),
      s.emergency_name || s.emergency_phone ? h("div", {}, h("b", { text: "Emergency: " }), (s.emergency_name || "") + (s.emergency_relationship ? " (" + s.emergency_relationship + ")" : "") + " ", s.emergency_phone ? tel(s.emergency_phone) : null) : null,
      h("div", { class: "muted", text: (s.no_shows ? plural(s.no_shows, "no-show") + " in all" : "No no-shows") + (s.checked_in_at ? " · checked in " + tm(ms(s.checked_in_at)) : "") })) : null);
}
function teamsPanel(p, c, going) {
  const field = going.filter((s) => s.role !== "goalie"), goalies = going.filter((s) => s.role === "goalie");
  const pool = p.raw.team_colors;
  const locked = busy || p.cancelled || S.now > p.end + 864e5;
  const highest = Math.max(0, ...field.map((s) => pool.indexOf(s.team) + 1));
  if (c.pool !== pool.join()) {
    c.pool = pool.join();
    c.count = highest ? Math.max(2, highest) : pool.length;
    c.pairs = false;
    c.selected = c.undo = null;
  }
  // Another coach may have added a colour since the last refresh.
  c.count = Math.max(c.count, highest);
  const colors = pool.slice(0, c.count);
  const selected = field.find((s) => s.signup_id === c.selected);
  const pending = field.filter((s) => !s.team);
  const snapshot = (rows) => Object.fromEntries(rows.map((s) => [s.signup_id, s.team || null]));
  const undo = c.undo;
  function move(id, key) {
    const s = field.find((x) => x.signup_id === id);
    if (!s || locked || s.team === key) { c.selected = null; render(); return; }
    saveTeams(c, { [id]: key }, snapshot([s]), c.count, c.pairs);
  }
  async function chooseCount(n) {
    if (n === c.count) return;
    const displaced = field.filter((s) => s.team && pool.indexOf(s.team) >= n);
    if (displaced.length && !(await ask("Switch to " + n + " teams?",
      "Move " + plural(displaced.length, "player") + " from the removed teams to Unassigned?", "Switch"))) return;
    saveTeams(c, Object.fromEntries(displaced.map((s) => [s.signup_id, null])), snapshot(displaced), n, false);
  }
  async function balance() {
    const before = snapshot(field), pairs = c.pairs;
    if (field.some((s) => s.team) && !(await ask("Balance " + colors.length + " teams?",
      "This replaces current assignments and includes everyone in Unassigned.", "Auto-balance"))) return;
    saveTeams(c, teamPlan(field, colors, pairs), before, colors.length, pairs);
  }
  function undoMove() {
    if (selected) { c.selected = null; render(); }
    else if (undo) saveTeams(c, undo.changes, undo.before, undo.count, undo.pairs, true);
  }
  const short = (s) => s.first_name && s.last_name ? s.first_name + " " + s.last_name[0] + "." : fullName(s);
  const duplicates = new Set(field.filter((s, i) => field.findIndex((x) => short(s) === short(x)) !== i).map(short));
  function person(s) {
    const name = fullName(s), compact = (c.count === 3 || !s.team) && !duplicates.has(short(s));
    return h("button", { class: "team-person", "data-player": s.signup_id, "data-k": "team-" + s.signup_id,
      disabled: locked, title: name, "aria-pressed": String(s === selected),
      "aria-label": [name, pronounsOf(s), s.cohort && "Cohort " + s.cohort, teamOf(s.team)?.[1] || "Unassigned"].filter(Boolean).join(", ") },
      h("span", { class: "team-level", text: s.cohort || "–" }),
      h("span", { class: "team-name", text: compact ? short(s) : name }),
      h("span", { class: "team-grip", "aria-hidden": "true" }));
  }
  function card(key, index) {
    const [, name, bg, ink] = teamOf(key);
    const rows = field.filter((s) => s.team === key);
    const pair = c.pairs ? (index < 2 ? " · A/B" : " · B/C") : "";
    return h("section", { class: "team-box", "data-team": key, "aria-label": name + " team" },
      // The spoken name is what's on the button plus hidden words, so voice control matches what people see.
      h("button", { class: "team-band", disabled: !selected || locked, style: "background:" + bg + ";color:" + ink },
        selected ? h("span", { class: "sr", text: "Move " + fullName(selected) + " to " }) : null,
        h("b", { text: name + pair }), h("span", { class: "sr", text: ", " }), h("strong", { text: String(rows.length) }),
        h("span", { class: "sr", text: rows.length === 1 ? " player" : " players" })),
      h("div", { class: "team-mix" }, Object.keys(COHORTS).map((k) =>
        h("span", { title: COHORTS[k] }, k + " ", h("b", { text: String(rows.filter((s) => s.cohort === k).length) })))),
      rows.map(person));
  }
  const board = h("div", { class: "team-board" + (selected ? " choosing" : ""), "data-count": c.count,
    onclick: (e) => {
      if (locked || (e.detail && Date.now() - c.droppedAt < 250)) return;
      const target = e.target.closest("[data-team]"), player = e.target.closest("[data-player]");
      if (!target) return;
      const key = target.dataset.team || null;
      if (selected && selected.team !== key) move(c.selected, key);
      else if (player) {
        c.selected = player.dataset.player === c.selected ? null : player.dataset.player;
        render();
      }
    } },
    h("section", { class: "team-tray" + (pending.length ? "" : " empty-tray"), "data-team": "" },
      h("button", { class: "team-wait", disabled: !selected || locked, text: "Unassigned · " + pending.length }),
      h("div", { class: "team-free" }, pending.map(person))),
    h("div", { class: "team-grid" }, colors.map(card)));
  teamDrag(board, c, move);
  return [h("div", { class: "team-panel" },
    h("div", { class: "team-toolbar" }, h("b", { text: "Teams" }),
      h("div", { class: "seg", role: "group", "aria-label": "Number of teams" },
        [2, 3, 4].filter((n) => n <= pool.length).map((n) => h("button", { text: String(n), disabled: locked,
          "aria-pressed": String(n === c.count), onclick: () => chooseCount(n) }))),
      h("button", { class: "btn primary sm", disabled: locked || !field.length, text: "Auto-balance", onclick: balance })),
    c.count === 4 ? h("div", { class: "seg", role: "group", "aria-label": "Auto-balance format" },
      ["Mix A / B / C", "2 A/B + 2 B/C"].map((text, i) => h("button", { text, disabled: locked,
        "aria-pressed": String(c.pairs === !!i), onclick: () => { c.pairs = !!i; render(); } }))) : null,
    h("div", { class: "row between" },
      h("small", { class: "muted", role: "status", text: selected ? "Move " + fullName(selected) + " · Tap a team" : "Drag a name or tap a name, then a team." }),
      h("button", { class: "link", text: selected ? "Cancel" : "Undo", disabled: locked || (!selected && !undo), onclick: undoMove })),
    field.length ? board : h("p", { class: "muted", text: "No field players signed up yet." }),
    goalies.length ? h("small", { class: "muted", text: "Goalies · " + goalies.map(fullName).join(", ") }) : null)];
}
function wrapView(p, c, going, here) {
  const missing = going.filter((s) => !s.checked_in_at), walkIns = going.filter((s) => s.walk_in).length, owed = going.filter((s) => s.owes_cents);
  const keep = c.keep || (c.keep = {});   // unticked: they were there, they just weren't checked in
  const ticked = missing.filter((s) => !keep[s.signup_id]);
  const save = () => act(async () => {
    for (const s of missing) {
      const want = !keep[s.signup_id];
      if (want !== !!s.no_show) await rpc("coach_set_no_show", { p_signup: s.signup_id, p_value: want });
    }
    c.wrap = false;
  }, ticked.length ? "Marked " + plural(ticked.length, "no-show") + "." : "Saved. No no-shows.");
  return [
    h("div", { class: "ci-stats" }, [[here.length, "checked in"], [missing.length, "didn't check in"], [walkIns, walkIns === 1 ? "walk-in" : "walk-ins"]].map(([v, t]) => h("div", {}, h("b", { text: String(v) }), h("span", { text: t })))),
    h("section", { class: "panel" },
      h("h2", { text: "Didn't check in" }),
      h("p", { class: "sub", text: missing.length ? "Untick anyone who was there but didn't check in. The rest are marked as no-shows." : "Everyone on the list was checked in." }),
      missing.map((s) => h("label", { class: "check ci-ns" },
        h("input", { type: "checkbox", "data-k": "ns:" + s.signup_id, checked: !keep[s.signup_id], onchange: (e) => {
          keep[s.signup_id] = !e.target.checked;
          // A focused field pauses redrawing (so typing isn't interrupted), which left the button saying the old count
          // until the coach tapped elsewhere. Redraw now, then stay on this box.
          S.editing = false; render();
          const box = document.querySelector('[data-k="ns:' + s.signup_id + '"]');
          if (box) box.focus();
        } }),
        h("span", {}, h("b", { text: fullName(s) }), h("small", { class: "muted", text: " " + roleName(s.role, p) + " · " + payChip(s)[0] + (s.no_shows ? " · " + plural(s.no_shows, "no-show") + " before" : "") })))),
      owed.length ? h("div", { class: "banner" }, h("b", { text: "Still owed" }), owed.map((s) => h("span", { text: fullName(s) + " owes " + money(s.owes_cents) + ". They have a Pay link in the app." }))) : null,
      h("div", { class: "row end" },
        h("button", { class: "btn ghost", text: "Back to check-in", onclick: () => { c.wrap = false; render(); } }),
        h("button", { class: "btn primary", text: ticked.length ? "Mark " + plural(ticked.length, "no-show") : "Done", onclick: save }))),
  ];
}
// Walk-ins: anyone with an account. Coaches add them as owing (026): their membership, Complimentary plan or a credit
// covers it as usual, otherwise they get a Pay link. Admins can also mark it paid or free.
async function ciAdd(p, who, role, how) {
  await act(async () => {
    const r = await rpc("coach_add_player", { p_practice: p.id, p_user: who.id, p_role: role, p_how: how || "owe" });
    await rpc("staff_check_in", { p_signup: r.signup_id, p_here: true }).catch(() => null);
    return r;
  }, (r) => { const m = addedMessage(r); return typeof m === "string" ? m.replace(/ Copy Pay link sends it to them directly\.$/, "") + " Checked in." : m; });
}
function walkInForm(p) {
  const v = { query: "", user: null, role: "field", how: "owe", seq: 0 };
  const taken = new Set(((S.ci && S.ci.rows) || []).filter((s) => s.status === "confirmed").map((s) => s.user_id));
  const results = h("div", { class: "list picks", id: "wi_results" }), picked = h("div", { id: "wi_picked" });
  const show = () => picked.replaceChildren(v.user ? h("div", { class: "msg" }, h("b", { text: v.user.name })) : h("small", { class: "muted", text: "Type at least two letters of their name." }));
  const search = async () => {
    const n = ++v.seq, ql = v.query.trim();
    if (ql.length < 2) { results.replaceChildren(); return; }
    let hits = [];
    try { hits = (await rpc("staff_find_players", { p_query: ql })) || []; } catch (e) { results.replaceChildren(h("small", { class: "muted", text: e.message })); return; }
    if (n !== v.seq) return;   // a newer search is on its way
    hits = hits.filter((x) => !taken.has(x.id));
    results.replaceChildren(...(hits.length ? hits.map((x) => h("button", { class: "li pick", type: "button",
      onclick: () => { v.user = { id: x.id, name: fullName(x) }; results.replaceChildren(); show(); } }, h("b", { text: fullName(x) }), pronounsOf(x) ? h("small", { text: " " + pronounsOf(x) }) : null))
      : [h("small", { class: "muted", text: "Nobody matches. They need an account first: they can make one on this site." })]));
  };
  const how = isAdmin() ? h("fieldset", { class: "f" }, h("legend", { text: "If they have to pay " + money(p.fee == null ? (S.settings.drop_in_cents || 0) : p.fee) }),
    [["owe", "They owe it: they get a Pay link in the app"], ["manual", "They paid another way (cash, Venmo)"], ["waive", "No charge"]].map(([k, t]) =>
      h("label", { class: "check" }, h("input", { type: "radio", name: "wi_how", value: k, checked: k === "owe", onchange: () => { v.how = k; } }), h("span", { text: t }))))
    : h("p", { class: "muted", text: "Their membership, Complimentary plan or a credit covers it as usual. Otherwise they owe " + money(p.fee == null ? (S.settings.drop_in_cents || 0) : p.fee) + " and get a Pay link in the app." });
  const close = modal([h("h3", { text: "Add a walk-in" }),
    h("label", { class: "f" }, "Player", h("input", { type: "search", id: "wi_search", autocomplete: "off", oninput: (e) => { v.query = e.target.value; search(); } })),
    results, picked,
    p.goalieCap > 0 ? h("label", { class: "f" }, "Playing as", h("select", { id: "wi_role", onchange: (e) => { v.role = e.target.value; } },
      h("option", { value: "field", text: "Field" }), h("option", { value: "goalie", text: "Goalie" }))) : null,
    how,
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Add and check in", onclick: () => {
        if (!v.user) { toast("Pick the player first.", true); return; }
        close(); ciAdd(p, v.user, v.role, v.how);
      } }))]);
  show();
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
  const v = { query: "", user: null, role: "field", how: "owe" };
  const people = Object.values(S.profiles);
  const taken = new Set(S.coachSignups.filter((s) => s.practice_id === p.id && s.status === "confirmed").map((s) => s.user_id));
  const results = h("div", { class: "list picks", id: "ap_results" });
  const picked = h("div", { id: "ap_picked" });
  const cardOpt = h("input", { type: "radio", name: "ap_how", value: "card", onchange: () => { v.how = "card"; } });
  const cardNote = h("small", { class: "muted" });
  const draw = () => {
    const ql = v.query.trim().toLowerCase();
    const hits = ql.length < 2 ? [] : people.filter((x) => !taken.has(x.id) && ((x.first_name + " " + x.last_name).toLowerCase().includes(ql) || (x.email || "").toLowerCase().includes(ql))).slice(0, 8);
    results.replaceChildren(...hits.map((x) => h("button", { class: "li pick", type: "button", onclick: () => { v.user = x; v.query = ""; draw(); } },
      h("b", { text: (x.first_name + " " + x.last_name).trim() || x.email }), h("small", { text: " " + (x.email || "") }))));
    if (ql.length >= 2 && !hits.length) results.replaceChildren(h("small", { class: "muted", text: "Nobody matches. They need an account first." }));
    picked.replaceChildren(v.user ? h("div", { class: "msg" }, h("b", { text: pname(v.user.id) }), " " + (v.user.email || "")) : h("small", { class: "muted", text: "Search for the player by name or email." }));
    const card = !!(v.user && v.user.card_charge_ok_at);
    cardOpt.disabled = !card;
    if (!card && v.how === "card") { v.how = "owe"; owe.checked = true; }
    cardNote.textContent = v.user && !card ? " (they haven't allowed coach charges)" : "";
  };
  const owe = h("input", { type: "radio", name: "ap_how", value: "owe", checked: true, onchange: () => { v.how = "owe"; } });
  const close = modal([h("h3", { text: "Add someone to " + label(p) }),
    h("p", { class: "muted", text: "For someone who showed up without signing up. Their membership, Complimentary plan or a credit covers it as usual." }),
    h("label", { class: "f" }, "Player", h("input", { type: "search", id: "ap_search", autocomplete: "off", oninput: (e) => { v.query = e.target.value; draw(); } })),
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
  draw();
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
  act(() => fn("cancel-signup", { signup_id: s.id, force_refund: true }), (r) => r.message || (r.refunded ? "Removed and refunded." : "Removed."));
}
async function cancelPractice(p) {
  if (!(await ask("Cancel this " + what(p) + "?", "Everyone signed up is cancelled. Card payments are refunded in full and members get the practice back.", "Cancel " + what(p), true))) return;
  act(() => fn("cancel-practice", { practice_id: p.id }), (r) => "Cancelled. " + r.refunded + " refund" + (r.refunded === 1 ? "" : "s") + " sent." + (r.failed && r.failed.length ? " " + r.failed.length + " failed; see Needs attention." : ""));
}
async function deletePractice(p) {
  if (await ask("Delete this " + what(p) + "?", "Nobody has signed up, so it is simply removed.", "Delete", true)) act(() => q(sb.from("practices").delete().eq("id", p.id)), "Deleted.");
}

function practiceForm(p, newKind) {
  const st = S.settings || {}, kind = p ? p.kind : (newKind || "practice"), ev = kind === "event", oc = kind === "olympic_club", bc = kind === "bootcamp";
  const hasName = kind !== "practice", priceNeeded = ev || bc;
  const local = (msv) => { const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(msv)).map((x) => [x.type, x.value])); return { date: parts.year + "-" + parts.month + "-" + parts.day, time: parts.hour + ":" + parts.minute }; };
  const hrs = (a, b) => String(Math.round((a - b) / 36e5));
  const locked = !!p && S.coachSignups.some((s) => s.practice_id === p.id);
  const v = p ? {
    name: p.name, title: p.title, address: p.address, date: local(p.start).date, endDate: local(p.end).date, from: local(p.start).time, to: local(p.end).time,
    fc: p.fieldCap, gc: p.goalieCap, fee: String(p.fee / 100), opens: hrs(p.start, p.opensAt), full: hrs(p.start, p.fullRefundBy), cancel: hrs(p.start, p.cancelBy),
    pct: String(p.latePct), note: p.note || "", eligibility: p.eligibility, tiers: [...p.eligibleTiers], byTier: p.opensByTier, refunds: p.refundPolicy,
  } : {
    name: "", title: oc ? "" : st.default_title || "", address: oc ? "" : st.default_address || "", date: "", endDate: "", from: ev ? "09:00" : "18:45", to: ev ? "17:00" : "20:30",
    fc: oc ? 13 : st.field_cap || 28, gc: ev || oc || bc ? 0 : (st.goalie_cap || 4),
    fee: priceNeeded ? "" : String(((oc ? st.olympic_club_cents : st.drop_in_cents) || 0) / 100), opens: String(st.opens_hours || 0),
    full: String(st.full_refund_hours == null ? 24 : st.full_refund_hours), cancel: String(st.cancel_hours || 0), pct: String(st.late_refund_pct == null ? 0 : st.late_refund_pct),
    note: "", eligibility: "everyone", tiers: [], byTier: !ev, refunds: "standard",
  };
  const init = { ...v };
  const inp = (lab, key, type, attrs) => h("label", { class: "f" }, lab, h("input", { type: type || "text", value: v[key], id: "p_" + key, oninput: (e) => { v[key] = e.target.value; }, ...(attrs || {}) }));
  const pick = (lab, key, opts, onch) => h("label", { class: "f" }, lab, h("select", { id: "p_" + key, onchange: (e) => { v[key] = e.target.value; if (onch) onch(); } }, opts.map(([val, t]) => h("option", { value: val, text: t, selected: String(v[key]) === String(val) }))));
  const err = h("p", { class: "banner bad", style: "display:none" });
  const venuePick = S.venues.length ? h("label", { class: "f" }, "Pool", h("select", { id: "p_venue", onchange: (e) => { const ve = S.venues.find((x) => x.id === e.target.value); if (ve) { v.title = ve.name; v.address = ve.address; $("#p_title").value = ve.name; $("#p_address").value = ve.address; } } },
    h("option", { value: "", text: "Pick a pool…" }), S.venues.map((ve) => h("option", { value: ve.id, text: ve.name, selected: ve.name === v.title })))) : null;
  const tierBox = h("div", { class: "f", style: v.eligibility === "tiers" ? "" : "display:none" }, "Which tiers",
    h("div", { class: "row wrap" }, S.tiers.map((t) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: v.tiers.includes(t.id), onchange: (e) => { v.tiers = e.target.checked ? [...v.tiers, t.id] : v.tiers.filter((x) => x !== t.id); } }), h("span", { text: t.name })))));
  const lockNote = locked ? h("p", { class: "muted", text: "Price and refund rules are locked because players have signed up." }) : null;
  const close = modal([h("h3", { text: (p ? "Edit " : "Add ") + (KIND[kind] || "practice") }),
    ev ? inp("Event name (e.g. Mavericks Cup)", "name") : bc ? inp("Bootcamp name (optional, e.g. Beginner Bootcamp)", "name") : oc ? inp("Name (optional)", "name") : null,
    oc ? h("p", { class: "muted", text: "One list of spots, with no field or goalie split. Members pay for Olympic Club separately; only Complimentary makes it free." }) : null,
    bc ? h("p", { class: "muted", text: "Bootcamp credits from a pack pay for bootcamps only." }) : null,
    venuePick, inp(ev || oc ? "Where" : "Title", "title"), inp("Address", "address"),
    h("div", { class: "grid2" }, inp(ev ? "Starts on" : "Date", "date", "date"), h("div", { class: "grid2" }, inp("Start", "from", "time"), inp("End", "to", "time"))),
    ev ? inp("Ends on (for events over several days; blank = same day)", "endDate", "date") : null,
    oc ? inp("Spots", "fc", "number", { min: 0 })
      : h("div", { class: "grid2" }, inp(ev || bc ? "Spots" : "Field spots", "fc", "number", { min: 0 }), inp("Goalie spots" + (ev || bc ? " (0 = no goalie list)" : ""), "gc", "number", { min: 0 })),
    inp("Price ($, 0 = free)", "fee", "number", { min: 0, step: "0.5", disabled: locked }),
    ev ? h("div", { class: "grid2" },
      pick("Who can sign up", "eligibility", [["everyone", "Everyone"], ...(TIERS_ON || v.eligibility === "tiers" ? [["tiers", "Certain tiers"]] : []), ["invite", "Invite only"]], () => { tierBox.style.display = v.eligibility === "tiers" ? "" : "none"; }),
      TIERS_ON ? pick("Signups open", "byTier", [["false", "Right away for everyone"], ["true", "By tier (early access)"]]) : pick("Signups open", "byTier", [["false", "Right away"], ["true", "The usual hours before"]])) : null,
    ev ? tierBox : null,
    h("div", { class: "grid2" }, inp("Signups open (hours before)" + (ev && TIERS_ON ? ", for tiers without early access" : ""), "opens", "number", { min: 0 }),
      ev ? pick("Refunds", "refunds", [["standard", "Usual refund rules"], ["none", "No refunds"]]) : h("span")),
    h("div", { class: "grid2" }, inp("Full refund until (hours before)", "full", "number", { min: 0 }), inp("No refund within (hours before)", "cancel", "number", { min: 0 })),
    inp("Refund between those two (%)", "pct", "number", { min: 0, max: 100, disabled: locked }),
    lockNote,
    h("label", { class: "f" }, "Coach note", h("textarea", { id: "p_note", oninput: (e) => { v.note = e.target.value; }, text: v.note })), err,
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: p ? "Save changes" : ({ event: "Add event", olympic_club: "Add session", bootcamp: "Add bootcamp" })[kind] || "Add practice", onclick: () => {
        const start = pacificToUtc(v.date, v.from), end = pacificToUtc(ev && v.endDate ? v.endDate : v.date, v.to);
        const bad = (t) => { err.textContent = t; err.style.display = "block"; };
        if (ev && !String(v.name).trim()) return bad("Give the event a name.");
        if (!String(v.title).trim() || !start || !end || end <= start) return bad("Add a place, a date, and a start before the end.");
        if (priceNeeded && String(v.fee).trim() === "") return bad("Set a price (0 for free).");
        if (String(v.fee).trim() === "") return bad("Set a price (0 for free).");
        if (ev && v.eligibility === "tiers" && !v.tiers.length) return bad("Pick at least one tier, or let everyone sign up.");
        if (+v.full < +v.cancel) return bad("Full refunds must end before (or when) refunds end.");
        const before = (x) => new Date(start - Math.max(0, +x || 0) * 36e5).toISOString();
        const byTier = String(v.byTier) === "true";
        const row = {
          kind, name: hasName ? String(v.name).trim() : "", title: String(v.title).trim(), address: String(v.address).trim(),
          starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
          field_cap: Math.max(0, +v.fc || 0), goalie_cap: oc ? 0 : Math.max(0, +v.gc || 0),
          eligibility: ev ? v.eligibility : "everyone", eligible_tiers: ev && v.eligibility === "tiers" ? v.tiers : [], opens_by_tier: byTier,
          note: String(v.note).trim(),
        };
        // A new one gets every deadline. An edit sends only the ones whose hours changed (a new date moves the rest with it).
        const moved = (k) => !p || String(v[k]) !== String(init[k]) || (k === "opens" && byTier !== p.opensByTier);
        if (moved("opens")) row.opens_at = !byTier ? (p ? new Date(Math.min(p.opensAt, Date.now())).toISOString() : new Date().toISOString()) : before(v.opens);
        if (moved("cancel")) row.cancel_by = before(v.cancel);
        if (moved("full") || moved("cancel")) row.full_refund_by = before(v.full);
        if (!locked) {
          row.fee_cents = Math.round(Math.max(0, +v.fee) * 100);
          row.late_refund_pct = Math.min(100, Math.max(0, Math.round(+v.pct || 0)));
          row.refund_policy = ev ? v.refunds : "standard";
        }
        close();
        act(() => q(p ? sb.from("practices").update(row).eq("id", p.id) : sb.from("practices").insert(row)),
          (p ? "Saved." : ({ event: "Event added.", olympic_club: "Olympic Club session added.", bootcamp: "Bootcamp added." })[kind] || "Practice added."));
      } }))]);
}
// "2026-12-08" + "18:45" in Pacific time -> epoch ms, whatever the viewer's own time zone.
function pacificToUtc(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d{2}:\d{2}$/.test(time || "")) return 0;
  const guess = Date.parse(date + "T" + time + ":00Z");
  const asPacific = (t) => { const x = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(t)).map((y) => [y.type, y.value])); return Date.parse(x.year + "-" + x.month + "-" + x.day + "T" + x.hour + ":" + x.minute + ":00Z"); };
  let t = guess - (asPacific(guess) - guess);
  t -= asPacific(t) - guess;    // second pass settles daylight-saving edges
  return t;
}

/* ---------- coach tools: Practices, Members, Payments, Setup ---------- */
const COACH_TABS = [["practices", "Practices"], ["members", "Members"], ["payments", "Payments"], ["reports", "Reports"], ["teamup", "TeamUp"], ["setup", "Setup"]];
const pacificDate = (msv) => F(msv, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");
const shortDate = (msv) => F(msv, { month: "short", day: "numeric", year: "numeric" });
const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
// A search box that redraws only its list, because the page does not redraw while someone is typing.
function liveList(id, draw) { const box = h("div", { id }); box.replaceChildren(...[draw()].flat()); return box; }
function redrawList(id, draw) { const box = document.getElementById(id); if (box) box.replaceChildren(...[draw()].flat()); }

const scheduleDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const scheduleField = (label, control) => h("label", { class: "f" }, label, control);
const scheduleSelect = (options, value) => {
  const select = h("select", {}, options.map(([id, name]) => h("option", { value: id, text: name })));
  select.value = value;
  return select;
};
function scheduleWeekdays() {
  const days = scheduleDays.map((name, i) => {
    const input = h("input", { type: "checkbox", value: i + 1, "aria-label": name });
    return { input, label: h("label", { class: "check" }, input, name.slice(0, 3)) };
  });
  return {
    field: h("fieldset", { class: "multi" }, h("legend", { text: "Days of the week" }), h("div", { class: "row wrap" }, days.map((d) => d.label))),
    value: () => days.filter((d) => d.input.checked).map((d) => Number(d.input.value)),
  };
}

function practiceDatePicker(today, changed) {
  const selected = new Set();
  const month = new Date(today.slice(0, 7) + "-01T00:00:00Z");
  const title = h("b", { "aria-live": "polite" });
  const dates = h("div", { class: "schedule-calendar" });
  const count = h("small", { class: "muted", "aria-live": "polite", text: "0 dates selected" });
  const previous = h("button", { type: "button", class: "btn sm", "aria-label": "Previous month", text: "‹", onclick: () => move(-1) });
  const next = h("button", { type: "button", class: "btn sm", "aria-label": "Next month", text: "›", onclick: () => move(1) });
  const calendarDate = (day) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), day));
  const monthLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
  const dateLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "full" });
  function move(step) {
    month.setUTCMonth(month.getUTCMonth() + step);
    draw();
    if (previous.disabled && step === -1) next.focus();
  }
  function draw() {
    title.textContent = monthLabel.format(month);
    previous.disabled = month.toISOString().slice(0, 7) <= today.slice(0, 7);
    const header = [scheduleDays[6], ...scheduleDays.slice(0, 6)].map((day) =>
      h("span", { "aria-hidden": "true", text: day.slice(0, 3) }));
    const blanks = Array.from({ length: month.getUTCDay() }, () => h("span"));
    const last = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
    const buttons = Array.from({ length: last }, (_, i) => {
      const date = calendarDate(i + 1), key = date.toISOString().slice(0, 10);
      return h("button", { type: "button", class: "btn sm", text: i + 1, disabled: key < today,
        "aria-label": dateLabel.format(date), "aria-pressed": String(selected.has(key)),
        onclick: (e) => {
          if (selected.has(key)) selected.delete(key);
          else selected.add(key);
          e.currentTarget.setAttribute("aria-pressed", String(selected.has(key)));
          count.textContent = plural(selected.size, "date") + " selected";
          changed();
        } });
    });
    dates.replaceChildren(...header, ...blanks, ...buttons);
  }
  draw();
  return {
    field: h("div", { class: "schedule-fields", role: "group", "aria-label": "Practice dates" },
      h("div", { class: "row between" }, previous, title, next), dates, count),
    value: () => [...selected].sort(),
  };
}

function practiceScheduleDialog(edit) {
  const today = pacificDate(Date.now());
  const scheduleMode = scheduleSelect([["weekly", "Repeat weekly"], ["calendar", "Pick dates on calendar"]], "weekly");
  const first = h("input", { type: "date", value: today, required: true });
  const last = h("input", { type: "date", min: today, required: !edit });
  const days = scheduleWeekdays();
  const fields = h("fieldset", { class: "schedule-fields" });
  const calendar = edit ? null : practiceDatePicker(today, clearPreview);
  const currentPools = [...new Set(S.practices.filter((p) => p.kind === "practice" && p.start > S.now && !p.cancelled).map((p) => p.title))].sort();
  const currentPool = scheduleSelect([["", "All pools"], ...currentPools.map((pool) => [pool, pool])], "");
  const currentStart = h("input", { type: "time" });
  const defaultPool = S.venues.find((v) => v.name === S.settings?.default_title)?.id || "";
  const pool = scheduleSelect([["", edit ? "Keep current pool" : "Pick a pool…"], ...S.venues.map((v) => [v.id, v.name])], edit ? "" : defaultPool);
  pool.required = !edit;
  const start = h("input", { type: "time", value: edit ? "" : "18:45", required: !edit });
  const end = h("input", { type: "time", value: edit ? "" : "20:30", required: !edit });
  const fieldCap = h("input", { type: "number", min: 0, step: 1, value: edit ? "" : S.settings?.field_cap ?? 28 });
  const goalieCap = h("input", { type: "number", min: 0, step: 1, value: edit ? "" : S.settings?.goalie_cap ?? 4 });
  const error = h("p", { class: "banner bad", role: "alert", hidden: true });
  const preview = h("div", { class: "schedule-fields" });
  const check = h("button", { type: "submit", class: "btn primary", text: "Preview" });
  const save = h("button", { type: "button", class: "btn primary", hidden: true, onclick: () => request(true) });
  const dismiss = h("button", { type: "button", class: "btn ghost", text: "Close", onclick: () => close() });
  const practiceDates = h("div", { class: "schedule-fields" },
    h("div", { class: "grid2" }, scheduleField("From date", first), scheduleField(edit ? "Through date (optional)" : "Pool permit end date", last)), days.field);
  fields.append(
    ...(edit ? [practiceDates, h("div", { class: "grid2" }, scheduleField("Current pool", currentPool), scheduleField("Current start time (optional)", currentStart)),
      h("p", { class: "muted", text: "Leave a change blank to keep each practice’s current value. Select weekdays to narrow the list." })]
      : [scheduleField("Choose dates", scheduleMode), practiceDates, calendar.field]),
    scheduleField(edit ? "New pool" : "Pool", pool),
    h("div", { class: "grid2" }, scheduleField("Start time (Pacific)", start), scheduleField("End time (Pacific)", end)),
    h("div", { class: "grid2" }, scheduleField("Field spots", fieldCap), scheduleField("Goalie spots", goalieCap)));

  let reviewed = null, args = null;
  function clearPreview() {
    reviewed = null;
    preview.replaceChildren();
    save.hidden = true;
    check.className = "btn primary";
    error.hidden = true;
  }
  function showMode() {
    const pickDates = scheduleMode.value === "calendar";
    practiceDates.hidden = pickDates;
    first.disabled = last.disabled = pickDates;
    calendar.field.hidden = !pickDates;
  }
  if (!edit) {
    first.min = today;
    showMode();
    scheduleMode.addEventListener("change", showMode);
  }
  const form = h("form", { class: "schedule-fields", oninput: clearPreview,
    onsubmit: (e) => { e.preventDefault(); request(false); } }, fields, error, preview,
    h("div", { class: "row end wrap" }, dismiss, check, save));
  const close = modal([h("h3", { text: edit ? "Bulk edit practices" : "Add multiple practices" }), form]);

  function readArgs() {
    const caps = {
      p_field_cap: fieldCap.value === "" ? null : fieldCap.valueAsNumber,
      p_goalie_cap: goalieCap.value === "" ? null : goalieCap.valueAsNumber,
    };
    const times = { p_start: start.value || null, p_end: end.value || null };
    if (edit) return { p_from: first.value, p_through: last.value || null, p_weekdays: days.value(), p_pool: currentPool.value || null,
      p_current_start: currentStart.value || null, p_new_pool: pool.value || null, ...times, ...caps };
    const pickDates = scheduleMode.value === "calendar";
    return { p_pool: pool.value, ...times, ...caps, p_from: pickDates ? null : first.value, p_through: pickDates ? null : last.value,
      p_weekdays: pickDates ? null : days.value(), p_dates: pickDates ? calendar.value() : null };
  }
  function previewRow(row) {
    const hours = (from, to) => range({ start: ms(from), end: ms(to) });
    const old = edit ? [
      row.old_title + " · " + hours(row.old_start, row.old_end),
      row.old_field_cap + " field / " + row.old_goalie_cap + " goalie",
    ].join(" · ") : "";
    const proposed = row.title + " · " + hours(row.starts_at, row.ends_at) + " · " + row.field_cap + " field / " + row.goalie_cap + " goalie";
    const booking = edit && (row.field_taken || row.goalie_taken) ? row.field_taken + " field / " + row.goalie_taken + " goalie spots booked or held" : "";
    return h("li", { class: "schedule-preview-row" }, h("b", { text: F(ms(row.old_start || row.starts_at), { weekday: "short", month: "short", day: "numeric", year: "numeric" }) }),
      old ? h("small", { class: "muted", text: "Current · " + old }) : null,
      h("small", { text: (edit ? "New · " : "") + proposed }),
      edit && row.old_address !== row.address ? h("small", { text: row.address }) : null,
      booking ? h("small", { class: "muted", text: booking }) : null,
      row.existing ? h("small", { class: "muted", text: "Already on the calendar · skipped" })
        : row.problem ? h("small", { class: "banner bad", text: row.problem }) : null);
  }
  async function request(apply) {
    if (fields.disabled || (apply && !reviewed?.ready)) return;
    if (!apply) { clearPreview(); args = readArgs(); }
    const params = apply ? { ...args, p_token: reviewed.token } : args;
    fields.disabled = check.disabled = save.disabled = true;
    dismiss.disabled = apply;
    check.textContent = apply ? "Preview" : "Loading preview…";
    try {
      const result = await rpc(edit ? "coach_edit_practices" : "coach_add_practices", params);
      if (!form.isConnected) return;
      if (apply) {
        close();
        toast(plural(result.count, "practice") + (edit ? " updated." : " added."));
        await refresh({ replace: true });
        return;
      }
      reviewed = result;
      const count = result.rows.filter((row) => !row.existing).length;
      const title = h("h4", { tabIndex: -1, text: count ? plural(count, "practice") + (edit ? " to update" : " to add")
        : edit ? "No changes to preview" : "No new practices to add" });
      preview.replaceChildren(title,
        ...(edit && count ? [h("p", { class: "muted", text: "Existing bookings stay with their practices." })] : []),
        ...(result.rows.length ? [h("ul", { class: "schedule-preview", tabIndex: 0, "aria-label": "Practice preview" }, result.rows.map(previewRow))] : []));
      save.textContent = (edit ? "Update " : "Add ") + plural(count, "practice");
      save.hidden = !result.ready;
      check.className = result.ready ? "btn" : "btn primary";
      title.focus();
    } catch (e) {
      clearPreview();
      error.textContent = e.message || "Could not load the practice schedule.";
      error.hidden = false;
    } finally {
      fields.disabled = check.disabled = save.disabled = dismiss.disabled = false;
      check.textContent = "Preview";
      if (apply && form.isConnected) check.focus();
    }
  }
}

function coachNav() {
  return h("nav", { class: "tabs six", "aria-label": "Coach tools" }, COACH_TABS.map(([k, t]) =>
    h("a", { href: "#coach" + (k === "practices" ? "" : "/" + k), "aria-current": S.coachTab === k ? "page" : null, text: t })));
}

function coachView() {
  if (isStaffRole() && !isStaff()) return [h("a", { href: "#practices", class: "link", text: "← Practices" }), twoStepPanel()];
  if (!isStaff()) return [h("a", { href: "#practices", class: "link", text: "← Practices" }), h("div", { class: "empty", text: "Coach tools are for coaches." })];
  if (isCoachOnly()) return [h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("p", { class: "muted", text: "Rosters, with no-show marking, are under each practice (Roster and attendance)." }),
    ...(S.rep && S.rep.weeks ? attendanceReport() : [h("div", { class: "empty", text: "Loading…" })])];
  const body = S.coachTab === "members" ? membersTab() : S.coachTab === "payments" ? paymentsTab() : S.coachTab === "reports" ? reportsTab() : S.coachTab === "teamup" ? teamupTab() : S.coachTab === "setup" ? setupTab() : practicesTab();
  const bad = S.problems.filter((x) => x.level === "bad").length;
  const banner = bad && S.coachTab !== "reports" ? h("div", { class: "banner bad", role: "status" }, h("span", { text: plural(bad, "problem") + " " + (bad === 1 ? "needs" : "need") + " a look. " }), h("a", { href: "#coach/reports", text: "Open Reports", onclick: () => { S.repView = "problems"; S.rep = null; } })) : null;
  return [h("a", { href: "#practices", class: "link", text: "← Practices" }), coachNav(), banner, ...body].filter(Boolean);
}

function practicesTab() {
  const issues = S.refundIssues.map((s) => {
    const p = S.practices.find((x) => x.id === s.practice_id);
    const owed = s.refund_pct ? Math.floor(s.amount_cents * s.refund_pct / 100) : s.amount_cents;
    return h("div", { class: "li" }, h("div", {}, h("b", { text: pname(s.user_id) }), h("small", { text: (s.refund_status === "failed" ? "Refund failed" : "Refund not recorded") + " · " + money(owed) + (p ? " · " + F(p.start, { month: "short", day: "numeric" }) + " " + label(p) : "") })),
      h("a", { class: "btn sm primary", href: stripeUrl(s.stripe_payment_intent), target: "_blank", rel: "noopener", text: "Refund in Stripe" }));
  });
  const holds = S.coachSignups.filter((s) => s.status === "pending");
  const up = S.practices.filter((p) => !isPast(p)), past = S.practices.filter(isPast).reverse();
  const count = (p, st = "confirmed") => S.coachSignups.filter((s) => s.practice_id === p.id && s.status === st).length;
  const row = (p) => h("div", { class: "li" },
    h("div", {}, h("b", { text: (named(p) ? (p.name || (p.kind === "olympic_club" ? "Olympic Club" : p.kind === "bootcamp" ? "Bootcamp" : label(p))) + " · " : "") + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + range(p) }),
      h("small", { text: [p.title, p.fee ? money(p.fee) : "free", plural(count(p), "player"), count(p, "pending") ? count(p, "pending") + " paying" : "", count(p, "waitlist") ? count(p, "waitlist") + " waiting" : "", p.cancelled ? "cancelled" : "", isEvent(p) && p.eligibility !== "everyone" ? (p.eligibility === "invite" ? "invite only" : "tiers only") : ""].filter(Boolean).join(" · ") })),
    h("span", { class: "row" }, h("a", { class: "btn sm", href: "#practices", text: "Roster", onclick: () => { S.open[p.id] = true; S.manage[p.id] = true; S.tab = "all"; S.focus = p.id; } }),
      h("button", { class: "btn sm", text: "Edit", onclick: () => practiceForm(p) })));
  return [
    h("section", { class: "panel" }, h("h2", { text: "Needs attention" }),
      issues.length ? h("div", { class: "list" }, issues) : h("div", { class: "empty", text: "Nothing waiting. Failed refunds show up here." }),
      holds.length ? h("p", { class: "muted", text: plural(holds.length, "spot") + (holds.length === 1 ? " is" : " are") + " held while players pay. Unpaid holds are released automatically." }) : null,
      issues.length ? h("p", { class: "muted", text: "Refunding in Stripe records it here automatically." }) : null),
    h("section", { class: "panel" }, h("h2", { text: "Practices and events" }),
      h("div", { class: "row wrap" }, h("button", { class: "btn primary", text: "Add practice", onclick: () => practiceForm(null, "practice") }),
        h("button", { class: "btn", text: "Add multiple practices", onclick: () => practiceScheduleDialog(false) }),
        h("button", { class: "btn", text: "Bulk edit practices", onclick: () => practiceScheduleDialog(true) }),
        h("button", { class: "btn", text: "Add Olympic Club", onclick: () => practiceForm(null, "olympic_club") }),
        h("button", { class: "btn", text: "Add bootcamp", onclick: () => practiceForm(null, "bootcamp") }),
        h("button", { class: "btn", text: "Add event or tournament", onclick: () => practiceForm(null, "event") })),
      up.length ? h("div", { class: "list" }, up.map(row)) : h("div", { class: "empty", text: "Nothing scheduled." }),
      past.length ? h("details", {}, h("summary", { text: "Last 3 weeks (" + past.length + ")" }), h("div", { class: "list" }, past.map(row))) : null),
  ];
}

/* ----- members ----- */
function memberFilters() {
  const today = pacificDate(S.now);
  const f = [["all", "All", () => true], ["pending", "Pending", (m) => !m.agreements_ok || !m.first_name],
    ["expired", "USAWP expired", (m) => !m.usaw_expires || m.usaw_expires < today], ["staff", "Staff", (m) => m.role === "admin" || m.role === "coach"],
    ["stripe", "Members", (m) => m.membership_covers && !m.complimentary], ["comp", "Complimentary", (m) => m.complimentary],
    ["unconfirmed", "Details not confirmed", (m) => !m.profile_confirmed_at], ["blocked", "Blocked", (m) => !m.can_sign_up]];
  if (TIERS_ON) for (const t of S.tiers) f.push(["tier:" + t.id, t.name, (m) => m.tier_id === t.id]);
  return f;
}
function memberMatches(m) {
  const f = memberFilters().find((x) => x[0] === S.memberFilter) || memberFilters()[0];
  const qy = S.memberQuery.trim().toLowerCase();
  return f[2](m) && (!qy || [m.first_name, m.last_name, m.email, m.phone, m.usaw_number].some((x) => x && String(x).toLowerCase().includes(qy)));
}
function memberRows() {
  if (S.members === null) return h("div", { class: "empty", text: "Loading members…" });
  const list = S.members.filter(memberMatches);
  if (!list.length) return h("div", { class: "empty", text: "Nobody matches." });
  return [h("small", { class: "muted", text: plural(list.length, "person") .replace("persons", "people") }),
    h("div", { class: "list" }, list.map((m) => h("button", { class: "li member", onclick: () => memberDetail(m) },
      h("div", {}, h("b", { text: ((m.first_name + " " + m.last_name).trim() || m.email) }), h("small", { text: m.email })),
      h("div", { class: "stats" },
        TIERS_ON ? h("span", { class: "chip" + (m.can_sign_up ? m.tier_set ? " blue" : "" : " bad"), text: m.tier_name + (m.tier_set && m.tier_until ? " to " + m.tier_until.slice(5) : "") })
          : h("span", { class: "chip" + (!m.can_sign_up ? " bad" : m.membership_covers ? " blue" : ""), text: memberStatus(m) }),
        m.credits_left ? h("span", { class: "chip", text: plural(m.credits_left, "credit") }) : null,
        m.role === "admin" ? h("span", { class: "chip blue", text: "Admin" }) : m.role === "coach" ? h("span", { class: "chip blue", text: "Coach" }) : null,
        !m.agreements_ok ? h("span", { class: "chip warn", text: "Pending" }) : null,
        h("small", { text: plural(m.practices, "practice") + " · " + m.cancels + " cancel" + (m.cancels === 1 ? "" : "s") + (m.late_cancels ? " (" + m.late_cancels + " late)" : "") + " · " + plural(m.no_shows, "no-show") }))))) ];
}
function membersTab() {
  const filters = memberFilters();
  return [h("section", { class: "panel" }, h("h2", { text: "Members" }),
    h("label", { class: "f" }, "Search", h("input", { type: "search", id: "m_search", value: S.memberQuery, placeholder: "Name, email, phone or USAWP number", oninput: (e) => { S.memberQuery = e.target.value; redrawList("memberlist", memberRows); } })),
    h("div", { class: "filters", role: "group", "aria-label": "Show" }, filters.map(([k, t]) => h("button", { class: "fchip", "aria-pressed": S.memberFilter === k, text: t, onclick: () => { S.memberFilter = k; render(); } }))),
    h("div", { class: "row between" },
      h("div", { class: "filters", role: "group", "aria-label": "Counts over" }, [[90, "Last 90 days"], [0, "All time"]].map(([d, t]) => h("button", { class: "fchip", "aria-pressed": S.membersDays === d, text: t, onclick: () => { S.membersDays = d; S.members = null; render(); refresh(); } }))),
      h("button", { class: "btn sm", text: "Copy emails", onclick: () => copyEmails((S.members || []).filter(memberMatches).map((m) => m.email)) })),
    liveList("memberlist", memberRows))];
}
const memberStatus = (m) => (!m.can_sign_up ? "Blocked" : m.complimentary ? "Complimentary" : m.membership_covers ? (m.membership_plan || "Member") : "Drop in");
const SOURCE = { stripe: "pays through Stripe", once: "paid once", coach: "given by a coach", teamup: "carried over from TeamUp" };
const CREDIT_KINDS = [["practice", "Practices"], ["bootcamp", "Bootcamps"], ["olympic_club", "Olympic Club"], ["event", "Events"]];
const kindsText = (k) => (k || []).map((x) => ({ practice: "practices", bootcamp: "bootcamps", olympic_club: "Olympic Club", event: "events" }[x] || x)).join(", ");
// Credits are listed from the database (how many are left is worked out there).
function creditsBox(m, close) {
  const box = h("div", { class: "list" }, h("small", { class: "muted", text: "Loading credits…" }));
  rpc("coach_member_credits", { p_user: m.id }).then((rows) => {
    box.replaceChildren(...(rows && rows.length ? rows.map((c) => h("div", { class: "li" },
      h("div", {}, h("b", { text: c.left_count + " of " + c.granted + " left · " + kindsText(c.kinds) }),
        h("small", { text: [c.note, c.source === "teamup" ? "from TeamUp" : "", c.expires_on ? "use by " + c.expires_on : ""].filter(Boolean).join(" · ") })),
      c.left_count > 0 && c.source === "pack" ? h("button", { class: "btn sm", text: "Refund", onclick: () => { close(); packRefundDialog({ credit: c.id }); } })
      : c.left_count > 0 ? h("button", { class: "btn sm ghost", text: "Take back", onclick: () => { close(); S.members = null; act(() => rpc("coach_revoke_credits", { p_credit: c.id }), "Unused credits taken back."); } }) : null))
      : [h("small", { class: "muted", text: "No credits." })]));
  }).catch((e) => box.replaceChildren(h("small", { class: "muted", text: e.message })));
  return box;
}
// 027: the staff-only note about a member (admins write it; players never see it), TeamUp's notes and allergies.
function staffNoteBox(m) {
  const box = h("div", { class: "staff-note-box" }, h("small", { class: "muted", text: "Loading notes…" }));
  rpc("coach_member_note", { p_user: m.id }).then((n) => {
    const v = { note: (n && n.note) || "" };
    box.replaceChildren(
      n && n.allergies ? h("div", { class: "kv" }, h("span", { text: "Allergies" }), h("b", { text: n.allergies })) : null,
      h("label", { class: "f" }, "Staff note (only coaches and admins see it)",
        h("textarea", { id: "sn_note", rows: 2, maxLength: 4000, oninput: (e) => { v.note = e.target.value; } }, v.note)),
      n && n.teamup_note ? h("small", { class: "staff-note", text: "From TeamUp: " + n.teamup_note }) : null,
      h("div", { class: "row end" }, h("button", { class: "btn sm", text: "Save note", onclick: async (e) => {
        e.target.disabled = true;
        try { await rpc("coach_set_staff_note", { p_user: m.id, p_note: v.note }); toast("Staff note saved."); }
        catch (err) { toast(err.message, true); }
        e.target.disabled = false;
      } })));
  }).catch((e) => box.replaceChildren(h("small", { class: "muted", text: e.message })));
  return box;
}
// 030: pausing a membership (injury, travel). The database decides what is allowed and moves the end date of
// memberships it keeps; pause-membership then moves a Stripe subscription's next charge by the same days.
const reportDayText = (d) => F(Date.parse(d + "T12:00:00Z"), { weekday: "short", month: "short", day: "numeric" }).replace(",", "");
async function pauseThenBilling(m, call) {
  const r = await call();
  if (r && r.stripe_subscription_id) {
    try { await fn("pause-membership", { user_id: m.id }); }
    catch (e) { throw new Error("Saved, but Stripe's renewal date did not move: " + e.message); }
  }
  return r;
}
function memberPauseBox(m, close) {
  const box = h("div", { id: "member-pause" }, h("small", { class: "muted", text: "Loading pauses…" }));
  const today = pacificDate(S.now);
  rpc("coach_pauses", { p_user: m.id }).then((list) => {
    const v = { start: "", end: "", note: "" };
    const act2 = (call, msg) => { close(); S.members = null; act(() => pauseThenBilling(m, call), msg); };
    box.replaceChildren(h("h4", { text: "Pause membership" }),
      h("p", { class: "muted", text: "Practices on paused days aren't covered, and the renewal (or end date) moves later by as many days. A pause has to start before their next renewal." }),
      list.length ? h("div", { class: "list" }, list.map((z) => h("div", { class: "li" },
        h("div", {}, h("b", { text: reportDayText(z.starts_on) + " – " + reportDayText(z.ends_on) + " · " + plural(z.shift_days, "day") }), h("small", { text: z.note || "" })),
        z.ends_on < today ? null : h("button", { class: "btn sm ghost", text: z.starts_on > today ? "Remove" : "End early",
          onclick: () => act2(() => rpc("coach_end_pause", { p_pause: z.id }), z.starts_on > today ? "Pause removed." : "Pause ended. Today is covered again.") })))) : null,
      h("div", { class: "row wrap" },
        h("label", { class: "f" }, "First day", h("input", { id: "pz_start", type: "date", min: today, oninput: (e) => { v.start = e.target.value; } })),
        h("label", { class: "f" }, "Last day", h("input", { id: "pz_end", type: "date", min: today, oninput: (e) => { v.end = e.target.value; } })),
        h("input", { id: "pz_note", placeholder: "Why (injury, travel…)", maxLength: 500, oninput: (e) => { v.note = e.target.value; } }),
        h("button", { class: "btn sm", text: "Pause membership", onclick: () => {
          if (!v.start || !v.end) return toast("Pick the first and last day.", true);
          act2(() => rpc("coach_save_pause", { p_user: m.id, p_starts: v.start, p_ends: v.end, p_note: v.note.trim() }),
            (r) => "Paused for " + plural(r.shift_days, "day") + ". Their renewal moved " + plural(r.shift_days, "day") + " later.");
        } })),
      h("button", { class: "btn sm ghost", text: "Update billing", title: "Moves the Stripe renewal again if it didn't move", onclick: () => {
        close(); act(() => fn("pause-membership", { user_id: m.id }), "Stripe's renewal date is up to date.");
      } }));
  }).catch((e) => box.replaceChildren(h("small", { class: "muted", text: e.message })));
  return box;
}
// 029: a member's account credit, and adding or removing some (with a note, which the player sees).
function memberCreditBox(m, close) {
  const box = h("div", { id: "member-credit" }, h("small", { class: "muted", text: "Loading account credit…" }));
  rpc("coach_account_credit", { p_user: m.id }).then((c) => {
    const v = { amount: "", note: "" };
    const change = (sign) => {
      const cents = Math.round(+v.amount * 100);
      if (!(cents > 0)) return toast("Enter an amount.", true);
      if (!v.note.trim()) return toast("Add a note saying why.", true);
      close(); S.members = null;
      act(() => rpc("coach_change_account_credit", { p_user: m.id, p_cents: sign * cents, p_note: v.note.trim() }),
        (bal) => "Their account credit is now " + money(bal) + ".");
    };
    box.replaceChildren(h("h4", { text: "Account credit " + money(c.balance) }),
      c.teamup_cents ? h("p", { class: "muted", text: money(c.teamup_cents) + " carried over from TeamUp." }) : null,
      c.entries.length ? creditEntries(c) : null,
      h("div", { class: "row wrap" },
        h("input", { id: "ac_amount", type: "number", min: "0.01", step: "0.01", placeholder: "Amount ($)", oninput: (e) => { v.amount = e.target.value; } }),
        h("input", { id: "ac_note", placeholder: "Why (they see this)", maxLength: 500, oninput: (e) => { v.note = e.target.value; } }),
        h("button", { class: "btn sm", text: "Add credit", onclick: () => change(1) }),
        h("button", { class: "btn sm ghost", text: "Remove credit", onclick: () => change(-1) })));
  }).catch((e) => box.replaceChildren(h("small", { class: "muted", text: e.message })));
  return box;
}
function memberDetail(m) {
  const today = pacificDate(S.now);
  const name = (m.first_name + " " + m.last_name).trim() || m.email;
  const v = { tier: m.tier_set ? m.tier_id : "", until: m.tier_until || "", note: m.tier_note || "" };
  const line = (k, val) => h("div", { class: "kv" }, h("span", { text: k }), h("b", { text: val || "—" }));
  const usaw = m.usaw_number ? m.usaw_number + (m.usaw_expires ? (m.usaw_expires < today ? " · expired " : " · expires ") + m.usaw_expires : " · no expiry date") : "";
  const plan = m.membership_plan ? m.membership_plan + " (" + m.membership_status + ")" + (m.membership_renews ? (m.membership_ends ? " · ends " : " · renews ") + shortDate(ms(m.membership_renews)) : "") : "";
  const g = { note: "", count: "1", kinds: ["practice"], expires: "", compNote: m.membership_note || "", blockNote: m.tier_note || "" };
  const close = modal([h("h3", { text: name }),
    h("div", { class: "kvs" },
      line("Email", m.email), line("Phone", m.phone), line("USA Water Polo", usaw),
      line("Birthday", m.birthday ? m.birthday + (m.age_dec31 != null ? " · " + m.age_dec31 + " on Dec 31" : "") : ""),
      line("Emergency contact", [m.emergency_name, m.emergency_relationship ? "(" + m.emergency_relationship + ")" : "", m.emergency_phone].filter(Boolean).join(" ")),
      line("Signs in with", m.sign_in === "google" ? "Google" : m.sign_in === "email" ? "Email and password" : m.sign_in),
      line("Pronouns", m.pronouns), line("Gender", m.gender),
      line("Address", [m.address_line1, m.address_line2, m.city, [m.region, m.postcode].filter(Boolean).join(" "), m.country && m.country !== "United States" ? m.country : ""].filter(Boolean).join(", ")),
      line("Medical notes", m.medical_notes),
      line("Details", m.profile_confirmed_at ? "Confirmed " + shortDate(ms(m.profile_confirmed_at)) : "Not confirmed yet"),
      line("Joined", shortDate(ms(m.created_at))), line("Membership", plan ? plan + (m.membership_source ? " · " + (SOURCE[m.membership_source] || m.membership_source) : "") : "None"),
      line("Agreements", m.agreements_ok ? "Up to date" : "Not accepted yet"),
      line(S.membersDays ? "Last 90 days" : "All time", plural(m.practices, "practice") + " · " + m.cancels + " cancelled (" + m.late_cancels + " late) · " + plural(m.no_shows, "no-show")),
      line("Last practice", m.last_practice ? shortDate(ms(m.last_practice)) : "")),
    h("div", { class: "row end" }, h("a", { href: "#coach/reports", class: "btn sm ghost", text: "What coaches changed for " + (m.first_name || "them"), onclick: () => { close(); S.repView = "activity"; S.actUser = m.id; S.actUserName = name; S.rep = null; } })),
    staffNoteBox(m),
    isAdmin() ? memberCreditBox(m, () => close()) : null,
    isAdmin() && m.membership_plan ? memberPauseBox(m, () => close()) : null,
    (() => { const box = h("div", {}); return h("details", { class: "mhist", ontoggle: (ev) => { if (ev.target.open && !box.childNodes.length) memberHistory(m, box); } },
      h("summary", { text: "Practice and payment history" }), box); })(),
    h("h4", { text: "Complimentary" }),
    h("p", { class: "muted", text: "Free practices, Olympic Club and bootcamps, for financial aid. Only coaches can give it; players never see it for sale." }),
    h("div", { class: "row wrap" },
      h("input", { id: "comp_note", placeholder: "Note (optional)", value: g.compNote, oninput: (e) => { g.compNote = e.target.value; } }),
      h("button", { class: "btn sm" + (m.complimentary ? " ghost" : " primary"), text: m.complimentary ? "End Complimentary" : "Give Complimentary", onclick: () => {
        close(); S.members = null; act(() => rpc("coach_set_complimentary", { p_user: m.id, p_on: !m.complimentary, p_note: g.compNote.trim() }), m.complimentary ? "Complimentary ended." : "Complimentary given.");
      } })),
    h("h4", { text: "Credits" }),
    h("p", { class: "muted", text: "Each credit pays for one session of the kinds you tick. Cancelling in time gives it back." }),
    creditsBox(m, () => close()),
    h("details", {}, h("summary", { text: "Give credits" }),
      h("div", { class: "row wrap" }, CREDIT_KINDS.map(([k, t]) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: g.kinds.includes(k), onchange: (e) => { g.kinds = e.target.checked ? [...g.kinds, k] : g.kinds.filter((x) => x !== k); } }), h("span", { text: t })))),
      h("div", { class: "grid2" },
        h("label", { class: "f" }, "How many", h("input", { type: "number", id: "cr_count", min: 1, value: g.count, oninput: (e) => { g.count = e.target.value; } })),
        h("label", { class: "f" }, "Use by (blank = no end)", h("input", { type: "date", id: "cr_expires", oninput: (e) => { g.expires = e.target.value; } }))),
      h("label", { class: "f" }, "Note", h("input", { id: "cr_note", oninput: (e) => { g.note = e.target.value; } })),
      h("div", { class: "row end" }, h("button", { class: "btn sm primary", text: "Give credits", onclick: () => {
        if (!g.kinds.length) { toast("Tick what the credits pay for.", true); return; }
        close(); S.members = null;
        act(() => rpc("coach_grant_credits", { p_user: m.id, p_kinds: g.kinds, p_count: Math.round(+g.count || 0), p_expires: g.expires || null, p_note: g.note.trim() }), "Credits given.");
      } }))),
    h("h4", { text: "Signups" }),
    h("div", { class: "row wrap" },
      h("input", { id: "block_note", placeholder: "Reason, for coaches (optional)", value: g.blockNote, oninput: (e) => { g.blockNote = e.target.value; } }),
      h("button", { class: "btn sm" + (m.can_sign_up ? " danger" : " primary"), text: m.can_sign_up ? "Block signups" : "Unblock", onclick: async () => {
        if (m.can_sign_up && !(await ask("Block " + name + "?", "They can still sign in but cannot sign up for anything. Spots they already have stay.", "Block", true))) return;
        close(); S.members = null; act(() => rpc("coach_set_blocked", { p_user: m.id, p_blocked: m.can_sign_up, p_note: g.blockNote.trim() }), m.can_sign_up ? "Blocked." : "Unblocked.");
      } })),
    TIERS_ON ? h("h4", { text: "Tier" }) : null,
    TIERS_ON ? h("p", { class: "muted", text: "Tiers decide who can sign up and who gets early access. They never change the price." }) : null,
    !TIERS_ON ? null : h("div", { class: "grid2" },
      h("label", { class: "f" }, "Tier", h("select", { id: "t_tier", onchange: (e) => { v.tier = e.target.value; } },
        h("option", { value: "", text: "Automatic (now " + (m.tier_set ? "set by a coach" : m.tier_name) + ")", selected: !v.tier }),
        S.tiers.map((t) => h("option", { value: t.id, text: t.name, selected: v.tier === t.id })))),
      h("label", { class: "f" }, "Until (blank = no end)", h("input", { type: "date", id: "t_until", value: v.until, oninput: (e) => { v.until = e.target.value; } }))),
    TIERS_ON ? h("label", { class: "f" }, "Note for coaches", h("input", { id: "t_note", value: v.note, oninput: (e) => { v.note = e.target.value; } })) : null,
    h("div", { class: "row between" },
      h("span", { class: "row" },
        h("button", { class: "btn sm", text: "Copy email", onclick: () => copyEmails([m.email]) }),
        h("select", { id: "m_role", "aria-label": "Staff access for " + name, onchange: async (e) => {
          const from = m.role || "player", to = e.target.value;
          if (to === from) return;
          const say = {
            admin: ["Make " + name + " an admin?", "Admins can do everything: see everyone's details, refund payments, change prices and practices, and set staff access.", "Make admin"],
            coach: ["Make " + name + " a coach?", "Coaches see rosters with phone, emergency contact and medical notes, mark no-shows and see attendance. They can't see payments or change practices.", "Make coach"],
            player: ["Remove staff access from " + name + "?", "They keep their account and signups.", "Remove access"] }[to];
          if (!(await ask(say[0], say[1], say[2], to === "player"))) { e.target.value = from; return; }
          close(); S.members = null; act(() => rpc("coach_set_role", { p_email: m.email, p_role: to }), to === "player" ? "Staff access removed." : "Done. They see their tools after a refresh and two-step sign-in.");
        } }, [["player", "Player"], ["coach", "Coach (attendance)"], ["admin", "Admin (everything)"]].map(([v, t]) => h("option", { value: v, text: t, selected: (m.role || "player") === v })))),
      h("span", { class: "row" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        TIERS_ON ? h("button", { class: "btn primary", text: "Save tier", onclick: () => { close(); S.members = null; act(() => rpc("coach_set_tier", { p_user: m.id, p_tier: v.tier || null, p_until: v.tier && v.until ? v.until : null, p_note: v.note.trim() }), "Tier saved."); } }) : null))]);
}

/* ----- payments ----- */
const PAY_STATUS = [["all", "All"], ["paid", "Paid"], ["partly_refunded", "Partly refunded"], ["refunded", "Refunded"]];
const payKind = (x) => (x.kind === "membership" ? "Membership" : x.practice_id ? "Signup" : x.kind);
function payMatches(x) {
  const qy = S.payQuery.trim().toLowerCase().replace(/^#/, "");
  return (S.payFilter === "all" || x.status === S.payFilter)
    && (!S.payDate || (x.practice_starts_at && pacificDate(ms(x.practice_starts_at)) === S.payDate))
    && (!qy || [x.name, x.email, x.description, x.practice_title, String(x.receipt_no)].some((v) => v && String(v).toLowerCase().includes(qy)));
}
function payRows() {
  if (S.paymentsList === null) return h("div", { class: "empty", text: "Loading payments…" });
  const list = S.paymentsList.filter(payMatches);
  const got = list.reduce((a, x) => a + x.amount_cents, 0), back = list.reduce((a, x) => a + x.refunded_cents, 0);
  return [h("div", { class: "totals" }, h("span", {}, "Collected ", h("b", { text: money(got) })), h("span", {}, "Refunded ", h("b", { text: money(back) })), h("span", {}, "Net ", h("b", { text: money(got - back) })), h("small", { class: "muted", text: plural(list.length, "payment") })),
    list.length ? h("div", { class: "list" }, list.map((x) => {
      const back = x.refunded_cents + (x.credit_refunded_cents || 0), left = x.amount_cents - back;
      const chip = x.status === "refunded" ? ["Refunded", "bad"] : x.status === "partly_refunded" ? ["Refunded " + money(back), "warn"] : ["Paid", "good"];
      return h("div", { class: "li" },
        h("div", {}, h("b", { text: "#" + x.receipt_no + " · " + (x.name || x.email) + " · " + money(x.amount_cents) }),
          h("small", { text: [shortDate(ms(x.created_at)), payKind(x), x.practice_starts_at ? (x.practice_title || "") + " " + F(ms(x.practice_starts_at), { month: "short", day: "numeric" }) : x.description].filter(Boolean).join(" · ") })),
        h("span", { class: "row" }, h("span", { class: "chip " + chip[1], text: chip[0] }),
          x.receipt_url ? h("a", { class: "btn sm", href: x.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" }) : null,
          left > 0 ? h("button", { class: "btn sm", text: "Refund", onclick: () => x.kind === "pack" ? packRefundDialog({ payment: x.id }) : refundDialog(x) }) : null));
    })) : h("div", { class: "empty", text: S.paymentsList.length ? "No payments match." : "No payments yet." })];
}
// Membership renewals that failed: Stripe retries them for a week or two, then cancels the membership.
function failedPaymentsPanel() {
  const rows = S.failedPayments || [];
  if (!rows.length) return null;
  const date = (x) => F(ms(x), { month: "short", day: "numeric" });
  const state = (f) => f.status === "paid" ? h("span", { class: "chip good", text: "Paid " + date(f.resolved_at) })
    : f.status === "gave_up" ? h("span", { class: "chip bad", text: "Stripe gave up " + date(f.resolved_at) + " · membership ended" })
    : h("span", { class: "chip warn", text: f.next_attempt_at ? "Retrying · next try " + date(f.next_attempt_at) : "Not retrying · they need to pay in Manage billing" });
  const retrying = rows.filter((f) => f.status === "retrying").length;
  return h("section", { class: "panel", id: "failed-payments" }, h("h2", { text: "Failed membership payments" }),
    h("p", { class: "sub", text: (retrying ? plural(retrying, "membership") + " still being retried. " : "") + "Stripe retries a failed renewal for a week or two, then cancels the membership. A membership stops covering practices a day after a payment fails and covers them again once one goes through. The member is emailed a link to update their card." }),
    h("div", { class: "list" }, rows.map((f) => h("div", { class: "li" },
      h("div", {}, h("b", { text: (f.name || f.email || "Unknown member") + " · " + (f.plan || "Membership") + " · " + money(f.amount_cents) }),
        h("small", { text: "Failed " + date(f.first_failed_at) + (f.attempts > 1 ? " · " + plural(f.attempts, "attempt") + ", last " + date(f.last_failed_at) : "")
          + (f.status === "retrying" ? (f.covered_until && ms(f.covered_until) > S.now ? " · covered until " + until(ms(f.covered_until)) : " · not covering practices") : "")
          + (f.reason ? " · " + f.reason : "") + (f.email && f.name ? " · " + f.email : "") })),
      state(f)))));
}
function owedPanel() {
  const rows = S.coachOwed || [];
  if (!rows.length) return null;
  const total = rows.reduce((a, o) => a + o.amount_cents, 0);
  return h("section", { class: "panel", id: "owed" }, h("h2", { text: "Still owed" }),
    h("p", { class: "sub", text: plural(rows.length, "player") + " a coach added after a session still owe" + (rows.length === 1 ? "s " : " ") + money(total) + ". They see a Pay button in the app, and can't sign up for more until it's paid or waived." }),
    h("div", { class: "list" }, rows.map((o) => h("div", { class: "li" },
      h("div", {}, h("b", { text: (o.name || o.email) + " · " + money(o.amount_cents) }),
        h("small", { text: o.label + (o.added_by_name ? " · added by " + o.added_by_name : "") + " · " + F(ms(o.owed_since), { month: "short", day: "numeric" }) + (o.card_ok ? " · card on file" : "") })),
      h("div", { class: "btns" }, owedButtons(o.signup_id, o.card_ok, o.name || o.email))))));
}
function paymentsTab() {
  return [owedPanel(), failedPaymentsPanel(), h("section", { class: "panel" }, h("h2", { text: "Payments" }),
    h("div", { class: "grid2" },
      h("label", { class: "f" }, "Search", h("input", { type: "search", id: "pay_search", value: S.payQuery, placeholder: "Name, email or receipt #", oninput: (e) => { S.payQuery = e.target.value; redrawList("paylist", payRows); } })),
      h("label", { class: "f" }, "Practice date", h("input", { type: "date", id: "pay_date", value: S.payDate, onchange: (e) => { S.payDate = e.target.value; redrawList("paylist", payRows); } }))),
    h("div", { class: "filters", role: "group", "aria-label": "Status" }, PAY_STATUS.map(([k, t]) => h("button", { class: "fchip", "aria-pressed": S.payFilter === k, text: t, onclick: () => { S.payFilter = k; render(); } })),
      S.payDate ? h("button", { class: "fchip", text: "Clear date", onclick: () => { S.payDate = ""; render(); } }) : null),
    liveList("paylist", payRows),
    h("p", { class: "muted", text: "Refunds made in the Stripe dashboard show up here too." }))];
}
function refundDialog(x) {
  const left = x.amount_cents - x.refunded_cents - (x.credit_refunded_cents || 0);
  const v = { amount: String(left / 100), note: "" };
  const requestId = crypto.randomUUID(); // the same id on a retry, so a double click cannot refund twice
  const close = modal([h("h3", { text: "Refund #" + x.receipt_no }),
    h("p", { text: (x.name || x.email) + " paid " + money(x.amount_cents) + (x.refunded_cents ? ", " + money(x.refunded_cents) + " already refunded" : "")
      + (x.credit_refunded_cents ? ", " + money(x.credit_refunded_cents) + " refunded as account credit" : "") + "." }),
    h("label", { class: "f" }, "Amount to refund ($, up to " + money(left) + ")", h("input", { type: "number", id: "r_amount", min: "0.5", step: "0.01", max: String(left / 100), value: v.amount, oninput: (e) => { v.amount = e.target.value; } })),
    h("label", { class: "f" }, "Note for refunds as credit (optional; they see it)", h("input", { id: "r_note", maxLength: 500, oninput: (e) => { v.note = e.target.value; } })),
    x.practice_id ? h("p", { class: "muted", text: "This only refunds money. To take them off the list too, use Remove on the practice; that refunds by your refund rules." }) : null,
    x.kind === "membership" ? h("p", { class: "muted", text: "This does not cancel the membership. They can cancel it under Manage billing." }) : null,
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn", text: "Refund as credit", onclick: () => {
        // 029: account credit instead of the card. Nothing goes to Stripe; it pays for their next bookings.
        const cents = Math.round(+v.amount * 100);
        if (!(cents > 0) || cents > left) { toast("Enter an amount up to " + money(left) + ".", true); return; }
        close();
        act(async () => { const r = await rpc("coach_refund_as_credit", { p_payment: x.id, p_cents: cents, p_note: v.note.trim() }); S.paymentsList = null; return r; },
          () => "Refunded " + money(cents) + " as account credit.");
      } }),
      h("button", { class: "btn primary", text: "Refund", onclick: () => {
        const cents = Math.round(+v.amount * 100);
        if (!(cents > 0) || cents > left) { toast("Enter an amount up to " + money(left) + ".", true); return; }
        close();
        act(async () => { const r = await fn("refund-payment", { payment_id: x.id, amount_cents: cents, request_id: requestId }); S.paymentsList = null; return r; },
          (r) => "Refunded " + money((r && r.amount) || cents) + ". Stripe emails the receipt.");
      } }))]);
}
// 031: a bootcamp pack is refunded pro-rata. The database works out the unused sessions' share of what they paid, and
// those sessions come off their account; the admin only picks card or account credit.
async function packRefundDialog(ref) {
  let q;
  try { q = await rpc("coach_pack_refund_quote", { p_credit: ref.credit || null, p_payment: ref.payment || null }); }
  catch (e) { toast(e.message, true); return; }
  const gone = (r) => { S.paymentsList = null; S.members = null; return r; };
  const what = (card, credit, back) => [card ? money(card) + back + " to their card" : "", credit ? money(credit) + back + " as account credit" : ""]
    .filter(Boolean).join(" and ");
  const done = (r) => "Refunded " + what(r.card_cents, r.credit_cents, "") + ". " + plural(r.sessions, "unused session") + " taken back.";
  const close = modal([h("h3", { text: "Refund " + (q.label || "the bootcamp pack") }),
    q.problem ? h("p", { text: q.problem }) : [
      h("p", { text: q.name + " has " + q.unused + " of " + q.sessions + " sessions unused (not used or booked). A refund gives back that share of what they paid, and those sessions come off their account." }),
      h("p", { text: "Refund: " + what(q.card_cents, q.credit_cents, " back") + "." }),
      q.card_cents ? h("p", { class: "muted", text: "Or refund all " + money(q.card_cents + q.credit_cents) + " as account credit." }) : null],
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      q.problem ? null : h("button", { class: q.card_cents ? "btn" : "btn primary", text: "Refund as credit", onclick: () => {
        close(); act(async () => gone(await rpc("coach_refund_pack_as_credit", { p_purchase: q.purchase_id })), done);
      } }),
      q.problem || !q.card_cents ? null : h("button", { class: "btn primary", text: "Refund", onclick: () => {
        close(); act(async () => gone(await fn("refund-payment", { pack_purchase_id: q.purchase_id })), done);
      } }))]);
}

/* ----- Reports: problems, money, attendance, and what coaches changed ----- */
const REPORTS = [["problems", "Problems"], ["money", "Money"], ["attendance", "Attendance"], ["members", "Members"], ["activity", "Activity"]];
const isoDay = (msv) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(msv));
const stripeObjUrl = (id) => "https://dashboard.stripe.com/" + (cfg.stripeMode === "live" ? "" : "test/")
  + (/^evt_/.test(id) ? "events/" : /^in_/.test(id) ? "invoices/" : /^cus_/.test(id) ? "customers/" : "payments/") + id;
function moneyRange() {
  const today = isoDay(S.now), y = +today.slice(0, 4), m = +today.slice(5, 7);
  if (S.moneyPeriod === "last_year") return [(y - 1) + "-01-01", (y - 1) + "-12-31"];
  if (S.moneyPeriod === "last_12") { const back = m - 11, yy = back < 1 ? y - 1 : y, mm = back < 1 ? back + 12 : back; return [yy + "-" + String(mm).padStart(2, "0") + "-01", today]; }
  return [y + "-01-01", today];
}
async function loadReport(view = S.repView) {
  if (view === "money") { const [from, to] = moneyRange(); return { from, to, report: await rpc("coach_money_report", { p_from: from, p_to: to }) }; }
  if (view === "attendance") {
    const [weeks, slots, sessions] = await Promise.all([rpc("coach_attendance_weeks", { p_weeks: 26 }), rpc("coach_attendance_slots", { p_days: 90 }),
      rpc("coach_attendance_sessions", { p_weeks: 26 })]);
    return { weeks: weeks || [], slots: slots || [], sessions: sessions || [] };
  }
  if (view === "members") {
    const [renewals, birthdays, balances, pauses] = await Promise.all([rpc("coach_renewals", { p_days: 30 }), rpc("coach_birthdays", { p_days: 14 }),
      rpc("coach_credit_balances"), rpc("coach_pauses", { p_user: null })]);
    return { renewals: renewals || [], birthdays: birthdays || [], balances: balances || [], pauses: pauses || [] };
  }
  if (view === "activity") { const rows = await rpc("coach_activity", { p_user: S.actUser, p_before: null, p_limit: 100 }); return { rows, more: rows.length === 100 }; }
  const [problems, checks] = await Promise.all([rpc("coach_problems"), rpc("coach_money_checks", { p_limit: 5 })]);
  return { problems: problems || [], checks: checks || [] };
}
function reportsTab() {
  const seg = h("div", { class: "seg", role: "group", "aria-label": "Report" }, REPORTS.map(([k, t]) => h("button", { text: t, "aria-pressed": S.repView === k,
    onclick: () => { if (S.repView === k) return; S.repView = k; S.rep = null; render(); refresh(); } })));
  const body = !S.rep ? [h("div", { class: "empty", text: "Loading…" })] : S.repView === "money" ? moneyReport() : S.repView === "attendance" ? attendanceReport() : S.repView === "members" ? membersReport() : S.repView === "activity" ? activityReport() : problemsReport();
  return [seg, ...body];
}
// 032: renewals and endings in the next 30 days, birthdays in the next 14 (never the year), account credit, pauses.
function membersReport() {
  const r = S.rep, li = (name, line, right) => h("div", { class: "li" }, h("div", {}, h("b", { text: name }), h("small", { text: line })), right || null);
  const total = r.balances.reduce((a, b) => a + b.balance_cents, 0);
  return [
    h("section", { class: "panel" }, h("h2", { text: "Renewals coming up" }),
      h("p", { class: "sub", text: "Memberships that renew or end in the next 30 days, and what each renewal will charge." }),
      r.renewals.length ? h("div", { class: "list" }, r.renewals.map((x) => li(x.name,
        (x.plan || "Membership") + " · " + (x.ends ? "ends " : "renews ") + reportDayText(x.renews_on) + (x.ends ? "" : " · " + money(x.amount_cents)))))
        : h("div", { class: "empty", text: "None in the next 30 days." })),
    h("section", { class: "panel" }, h("h2", { text: "Birthdays" }),
      h("p", { class: "sub", text: "In the next 14 days." }),
      r.birthdays.length ? h("div", { class: "list" }, r.birthdays.map((x) => li(x.name,
        x.month_day + " · " + (x.days === 0 ? "Today" : x.days === 1 ? "Tomorrow" : "in " + plural(x.days, "day")))))
        : h("div", { class: "empty", text: "None in the next 14 days." })),
    h("section", { class: "panel" }, h("h2", { text: "Account credit" }),
      h("p", { class: "sub", text: r.balances.length ? "Who has credit to spend. Total " + money(total) + "." : "Credit players can spend on practices." }),
      r.balances.length ? h("div", { class: "list" }, r.balances.map((x) => li(x.name, "", h("b", { text: money(x.balance_cents) }))))
        : h("div", { class: "empty", text: "Nobody has account credit." })),
    h("section", { class: "panel" }, h("h2", { text: "Pauses" }),
      h("p", { class: "sub", text: "Memberships paused now or soon, and pauses that ended in the last 60 days. Change them from the member's details." }),
      r.pauses.length ? h("div", { class: "list" }, r.pauses.map((z) => li(z.name,
        reportDayText(z.starts_on) + " – " + reportDayText(z.ends_on) + " · " + plural(z.shift_days, "day") + (z.note ? " · " + z.note : ""))))
        : h("div", { class: "empty", text: "No pauses." })),
  ];
}
function problemsReport() {
  const ps = S.rep.problems, checks = S.rep.checks;
  return [h("section", { class: "panel" }, h("h2", { text: "Problems" }),
    h("p", { class: "sub", text: "Things a coach should look at: payments that don't match Stripe, refunds that failed, and background jobs that stopped." }),
    ps.length ? h("div", { class: "list" }, ps.map((x) => h("div", { class: "li problem" },
      h("div", {}, h("span", { class: "chip " + (x.level === "bad" ? "bad" : "warn"), text: x.level === "bad" ? "Needs a look" : "Heads up" }), h("p", { text: x.message })),
      x.stripe_id ? h("div", { class: "row" },
        h("a", { class: "btn sm ghost", href: stripeObjUrl(x.stripe_id), target: "_blank", rel: "noopener", text: "Open in Stripe" }),
        h("button", { class: "btn sm", text: "Mark as looked at", onclick: () => reviewProblem(x) })) : null))) : h("div", { class: "empty", text: "Nothing needs a look." })),
  h("section", { class: "panel" }, h("h2", { text: "Money check" }),
    h("p", { class: "sub", text: "Every night the app compares the last 3 days of Stripe charges and refunds with the payments it recorded, and saves Stripe's fees for the treasurer." }),
    checks.length ? h("div", { class: "list" }, checks.map((c) => h("div", { class: "li" },
      h("div", {}, h("b", { text: dt(ms(c.ran_at)) }), h("small", { text: (c.ran_by_name === "nightly" ? "Nightly" : "Run by " + c.ran_by_name) + " · " + plural(c.charges_checked, "charge") + " over " + plural(c.days, "day") + (c.other_apps ? " · " + c.other_apps + " from other apps, like TeamUp" : "") })),
      h("span", { class: "chip " + (c.problems ? "bad" : "good"), text: c.problems ? plural(c.problems, "problem") : "All matched" })))) : h("div", { class: "empty", text: "It hasn't run yet." }),
    h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Run the check now (last 30 days)", onclick: () => runMoneyCheck(30) })))];
}
function runMoneyCheck(days) {
  act(async () => { const r = await fn("money-check", { days }); S.rep = null; return r; },
    (r) => "Checked " + plural(r.checked, "charge") + (r.problems.length ? ": " + plural(r.problems.length, "problem") + " to look at." : ": everything matches.") + (r.fees_updated ? " Saved " + plural(r.fees_updated, "fee") + "." : ""));
}
function reviewProblem(x) {
  const v = { note: "" };
  const close = modal([h("h3", { text: "Mark as looked at" }), h("p", { text: x.message }),
    h("label", { class: "f" }, "What you found (for other coaches)", h("input", { id: "review_note", placeholder: "For example: a TeamUp charge from before the switch", oninput: (e) => { v.note = e.target.value; } })),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Cancel", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Mark as looked at", onclick: () => { close(); act(async () => { await rpc("coach_review_money_problem", { p_stripe_id: x.stripe_id, p_note: v.note.trim() }); S.rep = null; }, "Marked. It won't be listed again."); } }))]);
}

const PERIODS = [["this_year", "This year"], ["last_12", "Last 12 months"], ["last_year", "Last year"]];
const CATEGORIES = ["Practices", "Memberships", "Events", "Olympic Club", "Bootcamps", "Paid to a coach", "Other"];
const monthName = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
function moneyReport() {
  const rows = S.rep.report || [];
  const sum = (k, f = () => true) => rows.filter(f).reduce((a, r) => a + r[k], 0);
  const stripe = (r) => r.category !== "Paid to a coach";
  const months = [...new Set(rows.map((r) => r.month))].sort().reverse();
  const unknown = sum("fees_unknown");
  return [h("section", { class: "panel" }, h("h2", { text: "Money" }),
    h("p", { class: "sub", text: "Money taken in through the app, by month and by what it paid for. Net is what the club keeps after refunds and Stripe's fees." }),
    h("div", { class: "seg", role: "group", "aria-label": "Period" }, PERIODS.map(([k, t]) => h("button", { text: t, "aria-pressed": S.moneyPeriod === k,
      onclick: () => { S.moneyPeriod = k; S.rep = null; render(); refresh(); } }))),
    h("div", { class: "stat four" },
      h("div", {}, h("b", { text: money(sum("gross_cents", stripe)) }), h("span", { text: "Paid in the app" })),
      h("div", {}, h("b", { text: money(sum("refunds_cents")) }), h("span", { text: "Refunded" })),
      h("div", {}, h("b", { text: money(sum("fees_cents")) }), h("span", { text: "Stripe fees" })),
      h("div", {}, h("b", { text: money(sum("net_cents", stripe)) }), h("span", { text: "Net" }))),
    sum("gross_cents", (r) => !stripe(r)) ? h("p", { class: "muted", text: "Plus " + money(sum("gross_cents", (r) => !stripe(r))) + " that coaches marked as paid to them (cash, Venmo), not through the app." }) : null,
    unknown ? h("div", { class: "msg warn" }, h("span", { text: plural(unknown, "payment") + " " + (unknown === 1 ? "doesn't" : "don't") + " have Stripe's fee yet, so the fees shown are a little low and the net a little high. " }),
      h("button", { class: "linkish", text: "Fill them in (checks the last 90 days)", onclick: () => runMoneyCheck(90) })) : null,
    h("div", { class: "row wrap" },
      h("button", { class: "btn sm", disabled: !rows.length, text: "Monthly totals (CSV)", onclick: () => downloadCsv("sf-tsunami-money-by-month-" + S.rep.from + "-to-" + S.rep.to + ".csv",
        ["Month", "What for", "Payments", "Paid", "Refunded", "Stripe fees", "Net"],
        rows.map((r) => [r.month.slice(0, 7), r.category, r.payments, dollars(r.gross_cents), dollars(r.refunds_cents), dollars(r.fees_cents), dollars(r.net_cents)])) }),
      h("button", { class: "btn sm", disabled: !rows.length, text: "Every payment (CSV)", onclick: downloadMoneyLines }))),
  ...(months.length ? months.map((mo) => {
    const mr = rows.filter((r) => r.month === mo).sort((a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
    return h("section", { class: "panel" }, h("h3", { text: monthName(mo) }),
      h("div", { class: "list" }, mr.map((r) => h("div", { class: "li fixed" },
        h("div", {}, h("b", { text: r.category }), h("small", { text: r.category === "Paid to a coach"
          ? plural(r.payments, "session") + " marked paid"
          : [plural(r.payments, "payment") + " · " + money(r.gross_cents) + " paid", r.refunds_cents ? money(r.refunds_cents) + " refunded" : "", r.fees_cents ? money(r.fees_cents) + " fees" : ""].filter(Boolean).join(" · ") })),
        h("b", { class: "num", text: money(r.net_cents) })))),
      h("div", { class: "kv total" }, h("span", { text: "Net through the app" }), h("b", { text: money(mr.filter(stripe).reduce((a, r) => a + r.net_cents, 0)) })));
  }) : [h("div", { class: "empty", text: "No payments in this period." })])];
}
const dollars = (c) => (c / 100).toFixed(2);
function downloadCsv(name, head, rows) {
  const cell = (v) => {
    let t = v == null ? "" : String(v);
    if (/^[=+\-@]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t)) t = "'" + t;   // a spreadsheet would otherwise run it as a formula
    return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  const text = "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function downloadMoneyLines() {
  try {
    const lines = await allRows(() => sb.rpc("coach_money_lines", { p_from: S.rep.from, p_to: S.rep.to }).order("paid_at").order("stripe_id"));
    downloadCsv("sf-tsunami-payments-" + S.rep.from + "-to-" + S.rep.to + ".csv",
      ["Date", "Receipt", "Name", "What for", "Type", "Description", "Amount", "Stripe fee", "Stripe id"],
      lines.map((l) => [isoDay(ms(l.paid_at)), l.receipt_no, l.name, l.category, l.kind === "refund" ? "Refund" : l.kind === "membership" ? "Membership" : "Payment",
        l.description, dollars(l.amount_cents), l.fee_cents == null ? "" : dollars(l.fee_cents), l.stripe_id]));
  } catch (e) { toast(e.message || "Could not download. Try again.", true); }
}

const SOURCES = { app: ["the app"], teamup: ["TeamUp"], both: ["the app", "TeamUp"] };
function attendanceReport() {
  // One bar per week: how many attended, sessions in the app or (before the switch) in TeamUp. The database counts a
  // session once, goalies included (TeamUp booked goalies as a class of their own), from migration 034.
  const weeks = S.rep.weeks.map((r) => ({ week: r.week, attended: r.attended || 0, sessions: r.sessions || 0, no_shows: r.no_shows || 0,
    late_cancels: r.late_cancels || 0, players: r.players || 0, spots: r.spots || 0, ofSpots: r.attended_of_spots || 0,
    waitlisted: r.waitlisted, sources: SOURCES[r.source] || [] })).sort((a, b) => (a.week < b.week ? -1 : 1));
  const last4 = weeks.slice(-5, -1).filter((w) => w.sessions);   // the last 4 full weeks
  const sum = (f) => last4.reduce((a, w) => a + f(w), 0);
  const spots4 = sum((w) => w.spots);
  const fill = spots4 ? Math.round(100 * sum((w) => w.ofSpots) / spots4) : null;
  const wk = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return [h("section", { class: "panel" }, h("h2", { text: "Attendance" }),
    h("p", { class: "sub", text: "How many players attended each week, over the last 26 weeks, counting goalies and field players together. Sessions before the switch come from TeamUp's history." }),
    h("div", { class: "stat" },
      h("div", {}, h("b", { text: last4.length ? String(Math.round(sum((w) => w.attended) / last4.length)) : "—" }), h("span", { text: "Attended per week (last 4 weeks)" })),
      h("div", {}, h("b", { text: last4.length ? (sum((w) => w.attended) / sum((w) => w.sessions)).toFixed(1) : "—" }), h("span", { text: "Average per session" })),
      h("div", {}, h("b", { text: fill == null ? "—" : fill + "%" }), h("span", { text: "Of spots filled" }))),
    weekChart(weeks, wk),
    h("details", {}, h("summary", { text: "Week by week" }),
      h("div", { class: "scrollx", tabindex: "0", role: "region", "aria-label": "Weeks, as a table" }, h("table", { class: "mini" }, h("thead", {}, h("tr", {}, ["Week of", "Sessions", "Attended", "No-shows", "Late cancels", "Waitlisted", "From"].map((t) => h("th", { scope: "col", text: t })))),
        h("tbody", {}, weeks.slice().reverse().map((w) => h("tr", {}, h("th", { scope: "row", text: wk(w.week) }),
          [w.sessions, w.attended, w.no_shows, w.late_cancels, w.waitlisted == null ? "—" : w.waitlisted, w.sources.join(" and ") || "—"].map((v) => h("td", { text: String(v) })))))))),
    sessionTable()),
  h("section", { class: "panel" }, h("h2", { text: "By time slot" }),
    h("p", { class: "sub", text: "Each weekly session over the last 90 days (TeamUp's history before the switch): how many come, how full it runs, and how many were left on the waitlist. Use it to plan pool time." }),
    S.rep.slots.length ? h("div", { class: "list" }, S.rep.slots.map((x) => h("div", { class: "li" },
      h("div", {}, h("b", { text: x.day_name + " " + x.start_time + " · " + x.place + (x.kind !== "practice" ? " (" + (KIND[x.kind] || x.kind) + ")" : "") }),
        h("small", { text: plural(x.sessions, "session") + " · " + x.avg_attended + " attended on average" + (x.avg_spots != null ? ", of " + x.avg_spots + " spots" : "") + (+x.avg_waitlisted ? " · " + x.avg_waitlisted + " left waiting" : "") + (x.no_shows ? " · " + plural(x.no_shows, "no-show") : "") })),
      x.fill_pct == null ? null : h("span", { class: "chip " + (x.fill_pct >= 90 ? "warn" : x.fill_pct >= 60 ? "good" : ""), text: x.fill_pct + "% full" })))) : h("div", { class: "empty", text: "No sessions in the last 90 days." }))];
}
// Every session in the last 26 weeks, newest first, goalies counted with the field players.
function sessionTable() {
  const rows = S.rep.sessions || [];
  if (!rows.length) return null;
  return h("details", {}, h("summary", { text: "Session by session (" + rows.length + ")" }),
    h("div", { class: "scrollx", tabindex: "0", role: "region", "aria-label": "Sessions, as a table" }, h("table", { class: "mini" },
      h("thead", {}, h("tr", {}, ["Session", "Where", "Attended", "Goalies", "No-shows", "Late cancels", "Spots", "From"].map((t) => h("th", { scope: "col", text: t })))),
      h("tbody", {}, rows.map((x) => h("tr", {},
        h("th", { scope: "row", text: F(ms(x.starts_at), { weekday: "short", month: "short", day: "numeric" }) + " · " + tm(ms(x.starts_at)) + (x.kind !== "practice" ? " (" + (KIND[x.kind] || x.kind) + ")" : "") }),
        [x.place || "—", x.came, x.goalies, x.no_shows, x.late_cancels, x.spots == null ? "—" : x.spots, (SOURCES[x.source] || []).join(" and ") || "—"].map((v) => h("td", { text: String(v) }))))))));
}
// A column chart in plain HTML, so its text stays readable at any width. Each week's column is the hover target.
function weekChart(weeks, wk) {
  const max = Math.max(1, ...weeks.map((w) => w.attended));
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => max / s <= 4) || 1000;
  const top = Math.ceil(max / step) * step;
  const ticks = []; for (let v = 0; v <= top; v += step) ticks.push(v);
  const tip = h("div", { class: "tip", role: "status", hidden: true });
  const say = (w, col) => {
    tip.textContent = "Week of " + wk(w.week) + ": " + (w.sessions ? plural(w.attended, "player") + " over " + plural(w.sessions, "session") + (w.sources.length ? " (" + w.sources.join(" and ") + ")" : "") : "no sessions");
    tip.hidden = false;
    const plot = col.parentNode, x = plot.offsetLeft + col.offsetLeft + col.offsetWidth / 2;
    tip.style.left = Math.min(Math.max(x, 115), plot.offsetLeft + plot.offsetWidth - 115) + "px";
  };
  const lastIdx = weeks.map((w) => !!w.sessions).lastIndexOf(true);
  const plot = h("div", { class: "plot", role: "group", "aria-label": "Players who attended each week" },
    ticks.map((v) => h("div", { class: "grid", style: "bottom:" + (100 * v / top) + "%", "aria-hidden": "true" }, h("span", { class: "ytick", text: String(v) }))),
    weeks.map((w, i) => {
      const col = h("div", { class: "col", tabindex: "0", role: "img", "aria-label": "Week of " + wk(w.week) + ": " + (w.sessions ? plural(w.attended, "player") + " over " + plural(w.sessions, "session") : "no sessions"),
        onmouseenter: () => say(w, col), onfocus: () => say(w, col), onmouseleave: () => { tip.hidden = true; }, onblur: () => { tip.hidden = true; } },
        i === lastIdx ? h("span", { class: "cap", style: "bottom:calc(" + (100 * w.attended / top) + "% + 2px)", text: String(w.attended), "aria-hidden": "true" }) : null,
        h("div", { class: "bar", style: "height:" + (100 * w.attended / top) + "%" }));
      return col;
    }));
  const xl = h("div", { class: "xl", "aria-hidden": "true" }, weeks.map((w, i) => h("span", { text: (weeks.length - 1 - i) % 4 === 0 ? wk(w.week) : "" })));
  return h("div", { class: "chart" }, plot, xl, tip);
}

function activityReport() {
  const rows = S.rep.rows || [];
  const only = (r) => { S.actUser = r.subject_user; S.actUserName = r.subject_name; S.rep = null; render(); refresh(); };
  return [h("section", { class: "panel" }, h("h2", { text: "What coaches changed" }),
    h("p", { class: "sub", text: "Newest first: practices, players, refunds, credits, settings and TeamUp imports. Players' own signups and cancels are not listed here." }),
    S.actUser ? h("div", { class: "row" }, h("span", { text: "Only changes for " + (S.actUserName || "one person") + "." }),
      h("button", { class: "fchip", text: "Show everyone", onclick: () => { S.actUser = null; S.actUserName = ""; S.rep = null; render(); refresh(); } })) : null,
    rows.length ? h("div", { class: "list" }, rows.map((r) => h("div", { class: "li" },
      h("div", {}, h("b", { text: r.summary }), h("small", { text: dt(ms(r.at)) + " · " + (r.actor_name || "The app") })),
      r.subject_user && !S.actUser ? h("button", { class: "btn sm ghost", text: "Only " + (r.subject_name || "them").split(" ")[0], onclick: () => only(r) }) : null))) : h("div", { class: "empty", text: "Nothing yet." }),
    S.rep.more ? h("div", { class: "row end" }, h("button", { class: "btn sm", text: "Show older", onclick: async () => {
      try {
        const more = await rpc("coach_activity", { p_user: S.actUser, p_before: rows[rows.length - 1].id, p_limit: 100 });
        S.rep.rows = rows.concat(more); S.rep.more = more.length === 100; render();
      } catch (e) { toast(e.message || "Could not load more.", true); }
    } })) : null)];
}

/* ----- TeamUp: bring the old system's people, memberships, packs and bookings over ----- */
// RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes, a leading byte-order mark.
function parseCsv(text) {
  const rows = []; let row = [], f = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  // A repeated column name keeps its first column; later ones become "Name (2)", "Name (3)". TeamUp's Customer List has
  // two "Gender" columns: the person's gender first, then its binary field.
  const seen = {};
  const head = (rows.shift() || []).map((x) => x.trim()).map((x) => (seen[x] = (seen[x] || 0) + 1) > 1 ? x + " (" + seen[x] + ")" : x);
  return { head, rows: rows.filter((r) => r.some((x) => x.trim() !== "")).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i] == null ? "" : r[i]]))) };
}
// Which TeamUp report a file is, from its column names. The order is the order they are imported in.
const TU_KINDS = [
  ["customer_list", "Customer List", (hs) => hs.includes("Full Name") && hs.includes("Email")],
  // Straight after the Customer List, so sessions of people TeamUp had without an email land under the email given here.
  ["emails", "Emails for people TeamUp had without one", (hs) => hs.includes("Name") && hs.includes("Email") && hs.length <= 4],
  // TeamUp renamed columns in Dec 2026 ("Membership Name", "Event Starts At", "Offering Type Name"); both layouts work.
  ["memberships", "Customer Memberships", (hs) => (hs.includes("Membership") || hs.includes("Membership Name")) && ["Type", "Start Date"].every((k) => hs.includes(k))],
  ["attendances", "All Attendances", (hs) => ["Date", "Time", "Class Type"].every((k) => hs.includes(k))
    || ["Event Starts At", "Offering Type Name"].every((k) => hs.includes(k))],
  ["invoices", "Invoices", (hs) => ["Invoice date", "Total"].every((k) => hs.includes(k))],
  ["account_credits", "Account Credits", (hs) => ["Balance", "Email"].every((k) => hs.includes(k)) && !hs.includes("Invoice date")],
];
const tuKind = (hs) => { const k = TU_KINDS.find(([, , test]) => test(hs)); return k ? k[0] : null; };
const tuName = (k) => (TU_KINDS.find((x) => x[0] === k) || [k, k])[1];
async function teamupUpload(files) {
  const status = document.getElementById("tu_status");
  const say = (t) => { if (status) status.textContent = t; };
  const parsed = [];
  for (const file of files) {
    const { head, rows } = parseCsv(await file.text());
    const kind = tuKind(head);
    if (!kind) { toast(file.name + " does not look like a TeamUp export. Nothing was imported.", true); return; }
    parsed.push({ file, kind, rows });
  }
  parsed.sort((a, b) => TU_KINDS.findIndex((x) => x[0] === a.kind) - TU_KINDS.findIndex((x) => x[0] === b.kind));
  const report = [];
  setBusy(true);
  try {
    for (const { file, kind, rows } of parsed) {
      let done = 0, out = { matched: 0, unmatched: [], ambiguous: [], review: [], held: 0 };
      for (let i = 0; i < rows.length || i === 0; i += 500) {
        say("Importing " + tuName(kind) + ": " + done + " of " + rows.length + " rows…");
        const r = await rpc("coach_teamup_import", { p_kind: kind, p_rows: rows.slice(i, i + 500), p_replace: i === 0, p_file: file.name });
        done += r.rows || 0; out.matched += r.matched || 0; out.unmatched.push(...(r.unmatched || [])); out.ambiguous.push(...(r.ambiguous || [])); out.review.push(...(r.review || [])); out.held += r.no_email_left_out || 0;
        if (!rows.length) break;
      }
      report.push({ kind, file: file.name, rows: done, ...out });
    }
    say("Finishing: matching bookings to sessions and bringing everyone up to date…");
    const sync = await rpc("coach_teamup_sync");
    S.tuReport = { files: report, sync };
    say("");
    toast("Imported " + report.map((r) => r.rows + " " + tuName(r.kind)).join(", ") + ".");
  } catch (e) {
    say("");
    toast((e.message || "Import failed.") + " Fix the file and upload it again; nothing else changed.", true);
  } finally {
    setBusy(false); S.tu = null; S.editing = false;
    await refresh({ replace: true });
  }
}
function tuFinish() {
  act(async () => { const r = await rpc("coach_teamup_sync"); S.tuReport = { files: [], sync: r }; S.tu = null; return r; },
    (r) => "Done. " + plural(r.newly_connected, "person") .replace("persons", "people") + " newly connected, " + plural(r.registrations_matched, "booking") + " matched to sessions.");
}
const TU_FILTERS = [["look", "Needs a look", (x) => x.flags.length > 0], ["all", "Everyone", () => true], ["connected", "Connected", (x) => !!x.linked_user],
  ["waiting", "Not connected yet", (x) => !x.linked_user && !!x.email], ["noemail", "No email", (x) => !x.email],
  ["owed", "Carrying something over", (x) => !!(x.entitlements && (x.entitlements.membership || (x.entitlements.credits || []).length))]];
function tuCarry(e) {
  if (!e) return "";
  const parts = [];
  if (e.membership) parts.push(e.membership.complimentary ? "Complimentary" : e.membership.plan + (e.membership.ends ? " until " + shortDate(ms(e.membership.ends)) : ""));
  for (const c of e.credits || []) parts.push(plural(c.count, "credit") + " for " + kindsText(c.kinds));
  if (e.credit_balance_cents) parts.push(money(e.credit_balance_cents) + " account credit");
  return parts.join(" · ");
}
function tuRows() {
  if (!S.tu) return h("div", { class: "empty", text: "Loading…" });
  const f = (TU_FILTERS.find((x) => x[0] === S.tuFilter) || TU_FILTERS[0])[2];
  const qy = S.tuQuery.trim().toLowerCase();
  const list = S.tu.people.filter((x) => f(x) && (!qy || [x.name, x.email, x.phone, x.linked_name, x.linked_email, ...(x.other_names || []), ...(x.also_emails || [])].some((v) => v && String(v).toLowerCase().includes(qy))));
  if (!list.length) return h("div", { class: "empty", text: S.tu.people.length ? "Nobody matches." : "Nothing imported yet." });
  return [h("small", { class: "muted", text: plural(list.length, "person").replace("persons", "people") }),
    h("div", { class: "list" }, list.slice(0, 300).map((x) => h("button", { class: "li member", onclick: () => tuPerson(x) },
      h("div", {}, h("b", { text: x.name || "(no name)" }), h("small", { text: [x.email || "no email", tuCarry(x.entitlements)].filter(Boolean).join(" · ") })),
      h("div", { class: "stats" },
        x.linked_user ? h("span", { class: "chip good", text: "Connected" }) : h("span", { class: "chip", text: "Not connected" }),
        x.flags.map((fl) => h("span", { class: "chip warn", text: fl })))))),
    list.length > 300 ? h("small", { class: "muted", text: "Showing the first 300. Search to narrow it down." }) : null].filter(Boolean);
}
function teamupTab() {
  if (!S.tu) return [h("div", { class: "empty", text: "Loading TeamUp import…" })];
  const sm = S.tu.summary || {}, imports = sm.imports || [], rep = S.tuReport;
  const unmatched = sm.unmatched_registrations || [];
  return [
    h("section", { class: "panel" }, h("h2", { text: "Bring over TeamUp" }),
      h("ol", { class: "steps" },
        h("li", { text: "In TeamUp, download these reports as CSV: Customer List, Customer Memberships, All Attendances, Invoices and Account Credits. Add the list of emails for people TeamUp had without one, if you have it." }),
        h("li", { text: "Choose them all here at once. Each file replaces the earlier upload of the same report, so uploading again before switch-over day is safe." }),
        h("li", { text: "That's it. Anyone who signs up with the same email is connected to their history automatically, with their membership, packs and future bookings." })),
      h("label", { class: "btn primary upload" + (busy ? " disabled" : "") }, "Choose TeamUp files…",
        h("input", { type: "file", id: "tu_files", accept: ".csv,text/csv", multiple: true, onchange: (e) => { const fs = [...e.target.files]; e.target.blur(); if (fs.length) teamupUpload(fs); } })),
      h("p", { class: "muted", id: "tu_status", "aria-live": "polite" }),
      h("p", { class: "muted", text: "The files stay private: only coaches can see what is imported. TeamUp's billing has to be cancelled on switch-over day, or members are charged twice." }),
      rep ? h("div", { class: "banner ok" },
        h("b", { text: "Import finished" }),
        rep.files.map((r) => h("span", { text: tuName(r.kind) + ": " + r.rows.toLocaleString("en-US") + (r.rows === 1 ? " row" : " rows") + (r.kind === "emails" ? " · " + r.matched + " matched" + (r.unmatched.length ? ", " + r.unmatched.length + " not found" : "") + (r.ambiguous.length ? ", " + r.ambiguous.length + " match more than one person" : "") + ((r.review || []).length ? ", " + r.review.length + " already used by another TeamUp person (see Possible duplicates)" : "") : "")
          + (r.held ? " · " + plural(r.held, "row") + " for people with no email left out: give them an email below, then upload " + tuName(r.kind) + " again" : "") })),
        rep.sync ? h("span", { text: plural(rep.sync.registrations_matched, "future booking") + " matched to sessions · " + plural(rep.sync.newly_connected, "account") + " newly connected · " + rep.sync.brought_up_to_date + " connected people brought up to date." }) : null,
        rep.files.filter((r) => r.unmatched.length || r.ambiguous.length).map((r) => h("details", {}, h("summary", { text: "Emails that did not match anyone" }),
          h("div", { class: "list" }, [...r.unmatched.map((u) => h("small", { text: u.name + " · " + u.email + " · no one by that name without an email" })),
            ...r.ambiguous.map((u) => h("small", { text: u.name + " · " + u.email + " · " + u.people + " people have that name; set it by hand below" }))])))) : null,
      h("div", { class: "stat" },
        h("div", {}, h("b", { text: String(sm.people || 0) }), h("span", { text: "People" })),
        h("div", {}, h("b", { text: String(sm.connected || 0) }), h("span", { text: "Connected" })),
        h("div", {}, h("b", { text: String(sm.without_email || 0) }), h("span", { text: "No email" })),
        h("div", {}, h("b", { text: String(sm.future_registrations || 0) }), h("span", { text: "Future bookings" }))),
      imports.length ? h("table", { class: "mini" }, h("tr", {}, h("th", { text: "Report" }), h("th", { text: "Rows" }), h("th", { text: "Uploaded" })),
        imports.map((i) => h("tr", {}, h("td", { text: tuName(i.kind) + (i.file ? " (" + i.file + ")" : "") }), h("td", { text: Number(i.rows).toLocaleString("en-US") }), h("td", { text: i.at ? dt(ms(i.at)) : "" })))) : null,
      unmatched.length ? h("div", { class: "msg warn" }, h("b", { text: plural(unmatched.length, "future TeamUp booking") + " with no matching session here" }),
        "Add the session (same day and start time), then tap Finish import again.",
        h("details", {}, h("summary", { text: "Show them" }), h("div", { class: "list" }, unmatched.map((u) => h("small", { text: dt(ms(u.starts_at)) + " · " + (u.class_type || "") + (u.venue ? " · " + u.venue : "") + " · " + u.name }))))) : null,
      h("div", { class: "row end" }, h("button", { class: "btn", disabled: !imports.length, text: "Finish import again", onclick: tuFinish }))),
    tuDupesPanel(),
    h("section", { class: "panel" }, h("h2", { text: "People from TeamUp" }),
      h("label", { class: "f" }, "Search", h("input", { type: "search", id: "tu_search", value: S.tuQuery, placeholder: "Name, email or phone", oninput: (e) => { S.tuQuery = e.target.value; redrawList("tulist", tuRows); } })),
      h("div", { class: "filters", role: "group", "aria-label": "Show" }, TU_FILTERS.map(([k, t]) => h("button", { class: "fchip", "aria-pressed": S.tuFilter === k, text: t, onclick: () => { S.tuFilter = k; render(); } }))),
      liveList("tulist", tuRows)),
  ];
}
// Two TeamUp records that may be one person. Nothing is merged until a coach presses Merge (James, Dec 16).
const tuWho = (x) => (x.name || "(no name)") + (x.email ? " (" + x.email + ")" : " (no email)");
function tuMerge(a, b) {
  return ask("Merge these two TeamUp records?",
    tuWho(a) + " and " + tuWho(b) + " become one record with both sets of sessions, payments and memberships. Later uploads, and signing up with either email, go to that record. This can't be undone here.", "Merge")
    .then((yes) => { if (!yes) return; S.tu = null;
      act(() => rpc("coach_teamup_merge", { p_a: a.id, p_b: b.id }), (r) => "Merged into one record: " + (r.name || "") + (r.email ? " (" + r.email + ")" : "") + "."); });
}
function tuDupesPanel() {
  const d = (S.tu && S.tu.dupes) || [];
  if (!d.length) return null;
  const range = (x) => x.first_session && x.last_session ? shortDate(ms(x.first_session)) + " to " + shortDate(ms(x.last_session))
    : x.last_session ? "last " + shortDate(ms(x.last_session)) : "";
  const side = (x) => h("div", { class: "dside" },
    h("b", { text: x.name || "(no name)" }),
    h("small", { text: [x.email || "no email", ...(x.also_emails || [])].join(", ") }),
    h("small", { text: [plural(x.sessions || 0, "session"), range(x)].filter(Boolean).join(" · ") }),
    (x.active_memberships || []).length ? h("small", { text: "Active in TeamUp: " + x.active_memberships.join(", ") }) : null,
    x.linked ? h("small", { text: "Connected to " + (x.linked_name || "an account") }) : null);
  return h("section", { class: "panel", id: "tu_dupes" }, h("h2", { text: "Possible duplicates" }),
    h("p", { class: "sub", text: "Pairs of TeamUp records that may be one person. Merge combines their sessions, payments and memberships into one record; later uploads and sign-ups with either email go to it. Nothing is merged until you press Merge." }),
    h("div", { class: "list" }, d.slice(0, 100).map((p) => h("div", { class: "li dupe" },
      h("div", { class: "dpair" }, side(p.a), side(p.b)),
      h("div", { class: "stats" }, (p.matches || []).map((m) => h("span", { class: "chip good", text: m })),
        (p.differences || []).map((m) => h("span", { class: "chip warn", text: m }))),
      h("div", { class: "row end" },
        h("button", { class: "btn sm ghost", text: "Not the same person", onclick: () => { S.tu = null;
          act(() => rpc("coach_teamup_not_same", { p_a: p.a.id, p_b: p.b.id }), "Noted. They won't be suggested again."); } }),
        p.can_merge ? h("button", { class: "btn sm primary", text: "Merge", onclick: () => tuMerge(p.a, p.b) })
          : h("small", { class: "muted", text: "Connected to two different accounts. Disconnect one first." }))))),
    d.length > 100 ? h("small", { class: "muted", text: "Showing the first 100 of " + d.length + "." }) : null);
}
async function tuPerson(x) {
  if (S.members === null) S.members = await coachMembers().catch(() => []);
  const e = x.entitlements || {};
  const v = { email: x.email || "", account: x.linked_email || "", other: "" };
  const line = (k, val) => h("div", { class: "kv" }, h("span", { text: k }), h("b", { text: val || "—" }));
  const hist = h("div", {});
  const close = modal([h("h3", { text: x.name || "TeamUp person" }),
    x.flags.length ? h("div", { class: "banner" }, x.flags.map((fl) => h("span", { text: "• " + fl }))) : null,
    h("div", { class: "kvs" },
      line("Email in TeamUp", x.email), line("Other emails (merged)", (x.also_emails || []).join(", ")),
      line("Other names", (x.other_names || []).join(", ")), line("Phone", x.phone),
      line("Birthday", x.birthday_left_out ? "Left out (TeamUp had them under 18)" : x.birthday), line("USA Water Polo", x.usaw_number + (x.odd_usaw ? " (looks wrong; they fix it when confirming)" : "")),
      line("Sessions in TeamUp", String(x.events_count || 0)), line("Last seen", x.last_seen ? shortDate(ms(x.last_seen)) : ""),
      line("Carries over", tuCarry(e) || "Nothing"),
      line("Notes", [...(e.notes || []), ...(e.skipped || []).map((k) => k.membership + ": not carried over, " + k.reason), x.notes].filter(Boolean).join("; ")),
      line("Connected to", x.linked_user ? (x.linked_name || "") + " · " + (x.linked_email || "") + (x.linked_by_coach ? " (by a coach)" : " (automatically)") : x.no_auto_link ? "Nobody (a coach disconnected them)" : "Nobody yet")),
    h("details", { class: "mhist", ontoggle: (ev) => { if (ev.target.open && !hist.childNodes.length) historyInto(hist, () => rpc("coach_teamup_history", { p_customer: x.id })); } },
      h("summary", { text: "TeamUp history" }), hist),
    !x.linked_user ? h("div", {},
      h("h4", { text: x.email ? "Connect by hand" : "Give them an email" }),
      h("p", { class: "muted", text: x.email ? "Use this when they signed up with a different email. Their details fill in any blanks on their account, and what they are owed carries over." : "TeamUp had no email for them. Add the email they use, and they are connected as soon as they sign up with it (or now, if they already have)." }),
      x.email ? h("label", { class: "f" }, "Their account's email", h("input", { type: "email", id: "tu_account", list: "tu_accounts", oninput: (ev) => { v.account = ev.target.value; } }))
        : h("label", { class: "f" }, "Email", h("input", { type: "email", id: "tu_email", oninput: (ev) => { v.email = ev.target.value; } })),
      h("datalist", { id: "tu_accounts" }, (S.members || []).map((m) => h("option", { value: m.email, text: (m.first_name + " " + m.last_name).trim() }))),
      h("div", { class: "row end" }, h("button", { class: "btn primary", text: x.email ? "Connect" : "Save email", onclick: () => {
        if (x.email) {
          const m = (S.members || []).find((mm) => (mm.email || "").toLowerCase() === v.account.trim().toLowerCase());
          if (!m) { toast("No account with that email yet. They need to sign up first.", true); return; }
          const has = (S.tu ? S.tu.people : []).find((o) => o.linked_user === m.id && o.id !== x.id);
          const go = () => { close(); S.tu = null; act(() => rpc("coach_teamup_link", { p_customer: x.id, p_user: m.id }), "Connected. They confirm their details next time they open the app."); };
          if (!has) { go(); return; }
          ask("Combine with their other TeamUp record?", "That account already has TeamUp history from " + tuWho(has) + ". Connecting " + tuWho(x) + " too merges the two records into one. Only do this if they are the same person.", "Merge and connect")
            .then((yes) => { if (yes) go(); });
        } else {
          if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) { toast("Enter an email.", true); return; }
          close(); S.tu = null; act(() => rpc("coach_teamup_set_email", { p_customer: x.id, p_email: v.email.trim() }), "Email saved.");
        }
      } }))) : null,
    h("details", { class: "tu-merge" }, h("summary", { text: "Same person as another TeamUp record?" }),
      h("p", { class: "muted", text: "Pick the other record to merge them. Suggested pairs are under Possible duplicates." }),
      h("label", { class: "f" }, "Other record (name or email)", h("input", { type: "search", id: "tu_merge_with", list: "tu_people_list", oninput: (ev) => { v.other = ev.target.value; } })),
      h("datalist", { id: "tu_people_list" }, (S.tu ? S.tu.people : []).filter((o) => o.id !== x.id).map((o) => h("option", { value: tuWho(o) }))),
      h("div", { class: "row end" }, h("button", { class: "btn sm", text: "Merge…", onclick: () => {
        const o = (S.tu ? S.tu.people : []).find((p) => p.id !== x.id && tuWho(p) === (v.other || "").trim());
        if (!o) { toast("Choose a record from the list.", true); return; }
        if (o.linked_user && x.linked_user && o.linked_user !== x.linked_user) { toast("They are connected to two different accounts. Disconnect one first.", true); return; }
        close(); tuMerge(x, o);
      } }))),
    h("div", { class: "row between" },
      x.linked_user ? h("button", { class: "btn sm ghost", text: "Disconnect", onclick: async () => {
        if (!(await ask("Disconnect " + (x.name || "them") + "?", "Their TeamUp history no longer shows on that account and they are not connected again automatically. The membership, unused credits and future bookings that came from TeamUp are taken back from that account.", "Disconnect", true))) return;
        close(); S.tu = null; act(() => rpc("coach_teamup_unlink", { p_customer: x.id }), "Disconnected.");
      } }) : h("span"),
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }))]);
}

/* ----- setup ----- */
function setupTab() {
  return [settingsPanel(), TIERS_ON ? tiersPanel() : null, agreementsAdminPanel(), plansPanel(), codesAdminPanel(), venuesPanel(), coachesPanel()].filter(Boolean);
}
/* ----- Discount codes (coaches) ----- */
const CODE_STATUS = { live: ["Live", "good"], scheduled: ["Not started", "blue"], ended: ["Ended", ""], used_up: ["Used up", "warn"], off: ["Off", ""] };
function codesAdminPanel() {
  const codes = S.codes || [];
  const day = (d) => shortDate(Date.parse(d + "T12:00:00"));
  return h("section", { class: "panel", id: "codes" }, h("h2", { text: "Discount codes" }),
    h("p", { class: "sub", text: "Codes are hidden: players only see a box to add one. A code is never used for Olympic Club. Memberships bought with a code are discounted on every renewal while the code lasts; when it ends, they stop renewing at the end of their paid period and the member is emailed 14 days before." }),
    codes.length ? h("div", { class: "list" }, codes.map((c) => {
      const [label, tone] = CODE_STATUS[c.status] || [c.status, ""];
      const forWhat = [c.for_practices ? "Drop-in practices" : null, ...(c.plan_names || [])].filter(Boolean).join(", ");
      return h("div", { class: "li" },
        h("div", {}, h("b", { text: c.code + " · " + c.percent_off + "% off" }),
          h("small", { text: forWhat + " · " + day(c.starts_on) + (c.ends_on ? " to " + day(c.ends_on) : ", no end date") }),
          h("small", { text: "Used " + c.uses + (c.max_uses ? " of " + c.max_uses : "") + " (" + plural(c.drop_in_uses, "drop-in") + ", " + plural(c.membership_uses, "membership") + ")"
            + " · " + plural(c.saved_by, "player") + " added it" + (c.memberships_on_it ? " · " + plural(c.memberships_on_it, "membership") + " renewing with it" : "") + (c.note ? " · " + c.note : "") })),
        h("div", { class: "row" }, h("span", { class: "chip " + tone, text: label }), h("button", { class: "btn sm ghost", text: "Edit", onclick: () => codeForm(c) })));
    })) : h("p", { class: "muted", text: "No codes yet." }),
    h("div", { class: "row end" }, h("button", { class: "btn", text: "New code", onclick: () => codeForm(null) })));
}
function codeForm(c) {
  const plans = S.allPlans.filter((pl) => pl.billing !== "coach");
  const v = { code: c ? c.code : "", pct: c ? String(c.percent_off) : "50", starts: c ? c.starts_on : pacificDate(S.now), ends: c && c.ends_on ? c.ends_on : "",
    max: c && c.max_uses ? String(c.max_uses) : "", practices: c ? c.for_practices : true, plans: new Set(c ? c.plan_ids : []), active: c ? c.active : true, note: c ? c.note : "" };
  const used = c && c.uses > 0;
  const inp = (lab, key, attrs) => h("label", { class: "f" }, lab, h("input", { value: v[key], oninput: (e) => { v[key] = e.target.value; }, ...attrs }));
  const close = modal([h("h3", { text: c ? "Edit " + c.code : "New discount code" }),
    used ? h("p", { class: "muted", text: "People have used this code, so its name, discount and what it is for are fixed. You can change its dates, limit and note, or turn it off." }) : null,
    h("div", { class: "grid2" }, inp("Code", "code", { id: "cd_code", autocapitalize: "characters", disabled: used }), inp("Discount (% off, 1 to 99)", "pct", { id: "cd_pct", type: "number", min: 1, max: 99, disabled: used })),
    h("div", { class: "grid2" }, inp("First day it can be used", "starts", { id: "cd_starts", type: "date" }), inp("Last day (blank = no end)", "ends", { id: "cd_ends", type: "date" })),
    inp("Usage limit (blank = no limit)", "max", { id: "cd_max", type: "number", min: 1 }),
    h("fieldset", { class: "multi" }, h("legend", { text: "What it is for" }),
      h("label", { class: "choice" }, h("input", { type: "checkbox", id: "cd_practices", checked: v.practices, disabled: used, onchange: (e) => { v.practices = e.target.checked; } }), " Drop-in practices"),
      plans.map((pl) => h("label", { class: "choice" }, h("input", { type: "checkbox", checked: v.plans.has(pl.id), disabled: used, onchange: (e) => { e.target.checked ? v.plans.add(pl.id) : v.plans.delete(pl.id); } }), " " + pl.name + " membership"))),
    inp("Note for coaches (who it is for)", "note", { id: "cd_note" }),
    h("label", { class: "choice" }, h("input", { type: "checkbox", id: "cd_active", checked: v.active, onchange: (e) => { v.active = e.target.checked; } }), " On (turn off to end it now)"),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Save code", onclick: () => {
        close();
        act(async () => {
          await rpc("coach_save_discount_code", { p_id: c ? c.id : null, p_code: v.code, p_percent: Math.round(+v.pct || 0), p_starts: v.starts || null, p_ends: v.ends || null,
            p_max_uses: v.max ? Math.round(+v.max) : null, p_practices: !!v.practices, p_plans: [...v.plans], p_active: !!v.active, p_note: v.note });
          // Memberships bought with a code that has now ended must stop renewing; Stripe is told here.
          const r = await fn("discount-sync", {});
          S.codes = null;
          return r || {};
        }, (r) => "Saved " + v.code.trim().toUpperCase() + "." + (r.ended ? " " + plural(r.ended, "membership") + " bought with it will end at the end of the paid period; the members are emailed 14 days before." : "")
          + (r.resumed ? " " + plural(r.resumed, "membership") + " will renew again." : ""));
      } }))]);
}
function settingsPanel() {
  const st = S.settings || {};
  const d = S.draft && S.draft.kind === "settings" ? S.draft : (S.draft = {
    kind: "settings", drop_in: String((st.drop_in_cents || 0) / 100), opens_hours: st.opens_hours, full_refund_hours: st.full_refund_hours, late_refund_pct: st.late_refund_pct,
    cancel_hours: st.cancel_hours, hold_minutes: st.hold_minutes, promo_hold_minutes: st.promo_hold_minutes, field_cap: st.field_cap, goalie_cap: st.goalie_cap,
    default_title: st.default_title || "", default_address: st.default_address || "",
    olympic_club: String((st.olympic_club_cents == null ? 2000 : st.olympic_club_cents) / 100), auto_promote_hours: st.auto_promote_hours,
    quiet_start: (st.quiet_start || "").slice(0, 5), quiet_end: (st.quiet_end || "").slice(0, 5),
    late_booking_hours: st.late_booking_hours ?? 72,
    pack_price: String((st.pack_price_cents ?? 6500) / 100), pack_sessions: st.pack_sessions ?? 4, pack_on_sale: st.pack_on_sale !== false,
    pack_bootcamp: st.pack_bootcamp || "",
  });
  const fld = (lab, key, type, extra) => h("label", { class: "f" }, lab, h("input", { type: type || "text", value: d[key] == null ? "" : d[key], id: "c_" + key, oninput: (e) => { d[key] = e.target.value; }, ...(extra || {}) }));
  return h("section", { class: "panel" }, h("h2", { text: "Prices and rules" }),
    h("p", { class: "sub", text: "Changes apply to practices added from now on. A practice's price and refund rules are locked once someone signs up." }),
    h("div", { class: "grid2" }, fld("Drop-in price ($, 0 = free)", "drop_in", "number", { min: 0, step: "0.5" }), fld("Signups open (hours before)", "opens_hours", "number", { min: 0 })),
    h("div", { class: "grid2" }, fld("Full refund until (hours before)", "full_refund_hours", "number", { min: 0 }), fld("No refund within (hours before)", "cancel_hours", "number", { min: 0 })),
    h("div", { class: "grid2" }, fld("Refund between those two (%)", "late_refund_pct", "number", { min: 0, max: 100 }), fld("Hold while paying (minutes, at least 35)", "hold_minutes", "number", { min: 35 })),
    h("div", { class: "grid2" }, fld("Book a session after it started, for up to (hours; 0 = until it ends)", "late_booking_hours", "number", { min: 0, max: 336 }),
      h("p", { class: "muted", text: "For someone who came without booking. TeamUp allowed 3 days (72 hours)." })),
    h("h3", { text: "Bootcamp pack" }),
    h("div", { class: "grid2" }, fld("Pack price ($)", "pack_price", "number", { min: 1, step: "0.5" }), fld("Bootcamp sessions in a pack", "pack_sessions", "number", { min: 1, max: 50 })),
    h("div", { class: "grid2" }, fld("Bootcamp the pack is for", "pack_bootcamp", "text", { maxLength: 60, placeholder: "Spring 2027" }),
      h("p", { class: "muted", text: "One pack per person per bootcamp. When you name the next bootcamp, everyone can buy one more." })),
    h("label", { class: "check" }, h("input", { type: "checkbox", id: "c_pack_on_sale", checked: d.pack_on_sale, onchange: (e) => { d.pack_on_sale = e.target.checked; } }),
      " On sale (players buy it on their Account page; the sessions never expire)"),
    h("p", { class: "muted", id: "pack-schedule-note", text: S.pack && S.pack.bootcamp_scheduled === false
      ? "No bootcamp is on the schedule, so players don't see the pack. It appears once you add a bootcamp."
      : "Players only see the pack while a bootcamp is on the schedule." }),
    h("div", { class: "grid2" }, fld("Olympic Club price ($)", "olympic_club", "number", { min: 0, step: "0.5" }), h("div", { class: "grid2" }, fld("Field spots", "field_cap", "number", { min: 0 }), fld("Goalie spots", "goalie_cap", "number", { min: 0 }))),
    h("h3", { text: "Waitlist" }),
    h("div", { class: "grid2" }, fld("Time to claim an open spot (minutes)", "promo_hold_minutes", "number", { min: 10 }),
      fld("Sign up covered members automatically when a spot opens more than (hours before)", "auto_promote_hours", "number", { min: 0 })),
    h("div", { class: "grid2" }, fld("Quiet hours start", "quiet_start", "time"), fld("Quiet hours end", "quiet_end", "time")),
    h("p", { class: "muted", text: "During quiet hours, claim windows and cancel cutoffs stop counting, so nobody loses a spot overnight. Leave both blank for none." }),
    h("div", { class: "grid2" }, fld("Default title", "default_title"), fld("Default address", "default_address")),
    h("p", { class: "muted", text: "Members get the practice back when they cancel before the no-refund cutoff." }),
    h("div", { class: "row between" },
      h("small", { class: "muted", text: st.updated_at ? "Last changed " + dt(ms(st.updated_at)) + (st.updated_by ? " by " + pname(st.updated_by) : "") : "" }),
      h("button", { class: "btn primary", text: "Save", onclick: () => act(async () => {
        const n = (x, min) => Math.max(min, Math.round(+x || 0));
        if (n(d.full_refund_hours, 0) < n(d.cancel_hours, 0)) throw new Error("Full refunds must end before (or when) refunds end.");
        await q(sb.from("settings").update({
          drop_in_cents: Math.round(Math.max(0, +d.drop_in || 0) * 100), opens_hours: n(d.opens_hours, 0), cancel_hours: n(d.cancel_hours, 0),
          full_refund_hours: n(d.full_refund_hours, 0), late_refund_pct: Math.min(100, n(d.late_refund_pct, 0)),
          hold_minutes: n(d.hold_minutes, 35), promo_hold_minutes: n(d.promo_hold_minutes, 10), field_cap: n(d.field_cap, 0), goalie_cap: n(d.goalie_cap, 0),
          default_title: d.default_title.trim(), default_address: d.default_address.trim(),
          olympic_club_cents: Math.round(Math.max(0, +d.olympic_club || 0) * 100), auto_promote_hours: n(d.auto_promote_hours, 0),
          quiet_start: d.quiet_start || null, quiet_end: d.quiet_end || null,
          late_booking_hours: Math.min(336, n(d.late_booking_hours, 0)),
          pack_price_cents: Math.max(100, Math.round((+d.pack_price || 0) * 100)), pack_sessions: Math.min(50, n(d.pack_sessions, 1)), pack_on_sale: !!d.pack_on_sale, pack_bootcamp: d.pack_bootcamp.trim().slice(0, 60),
        }).eq("id", 1));
        S.draft = null;
      }, "Saved.") })));
}
function tierSummary(t) {
  if (!t.can_sign_up) return "Cannot sign up";
  return [t.practice_fee_cents == null ? "pays the practice price" : t.practice_fee_cents === 0 ? "practices free" : "practices " + money(t.practice_fee_cents),
    t.practices_per_month ? t.practices_per_month + " a month included" : "",
    t.practice_open_hours != null ? "practices open " + t.practice_open_hours + " h before" : "",
    t.event_open_hours != null ? "events open " + t.event_open_hours + " h before" : "",
    t.auto === "drop_in" ? "automatic without a membership" : t.auto === "member" ? "automatic with a membership" : ""].filter(Boolean).join(" · ");
}
function tiersPanel() {
  const edit = (t) => {
    const blank = (x) => (x == null ? "" : String(x));
    const v = t ? { name: t.name, note: t.note, can: t.can_sign_up, fee: t.practice_fee_cents == null ? "" : String(t.practice_fee_cents / 100), per: blank(t.practices_per_month), po: blank(t.practice_open_hours), eo: blank(t.event_open_hours), sort: String(t.sort) }
      : { name: "", note: "", can: true, fee: "", per: "", po: "", eo: "", sort: String(S.tiers.length + 1) };
    const inp = (lab, key, type, attrs) => h("label", { class: "f" }, lab, h("input", { type: type || "text", value: v[key], id: "tier_" + key, oninput: (e) => { v[key] = e.target.value; }, ...(attrs || {}) }));
    const num = (x) => (String(x).trim() === "" ? null : Math.max(0, Math.round(+x)));
    const close = modal([h("h3", { text: t ? "Edit tier" : "Add tier" }),
      inp("Name", "name"), inp("What it is for (coaches see this)", "note"),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: v.can, onchange: (e) => { v.can = e.target.checked; } }), h("span", { text: "Can sign up" })),
      h("div", { class: "grid2" }, inp("Practice price ($; blank = the practice's price, 0 = free)", "fee", "number", { min: 0, step: "0.5" }), inp("Practices included each month (blank = none)", "per", "number", { min: 1 })),
      h("div", { class: "grid2" }, inp("Practices open (hours before; blank = usual)", "po", "number", { min: 0 }), inp("Events open (hours before; blank = the event's time)", "eo", "number", { min: 0 })),
      t && t.auto ? h("p", { class: "muted", text: t.auto === "member" ? "Everyone with a paid membership is on this tier unless a coach sets another. Their included practices come from their membership." : "Everyone without a membership is on this tier unless a coach sets another." }) : null,
      h("div", { class: "row end" },
        t && !t.auto ? h("button", { class: "btn ghost", text: "Delete", onclick: async () => {
          if (!(await ask("Delete the " + t.name + " tier?", "Anyone on it goes back to automatic (Member or Drop In).", "Delete", true))) return;
          close(); act(() => q(sb.from("tiers").delete().eq("id", t.id)), "Tier deleted.");
        } }) : null,
        h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", { class: "btn primary", text: "Save", onclick: () => {
          const fee = String(v.fee).trim() === "" ? null : Math.round(Math.max(0, +v.fee) * 100);
          const row = { name: v.name.trim(), note: v.note.trim(), can_sign_up: v.can, practice_fee_cents: fee, practices_per_month: num(v.per) || null, practice_open_hours: num(v.po), event_open_hours: num(v.eo), sort: +v.sort || 0 };
          if (!row.name) { toast("Give the tier a name.", true); return; }
          close(); act(() => q(t ? sb.from("tiers").update(row).eq("id", t.id) : sb.from("tiers").insert(row)), "Tier saved.");
        } }))]);
  };
  return h("section", { class: "panel" }, h("h2", { text: "Tiers" }),
    h("p", { class: "sub", text: "Set a player's tier on the Members tab. Tiers decide price, included practices, early access, and who can sign up." }),
    h("div", { class: "list" }, S.tiers.map((t) => h("div", { class: "li" }, h("div", {}, h("b", { text: t.name }), h("small", { text: tierSummary(t) }), t.note ? h("small", { text: t.note }) : null),
      h("button", { class: "btn sm", text: "Edit", onclick: () => edit(t) })))),
    h("div", { class: "row" }, h("button", { class: "btn", text: "Add tier", onclick: () => edit(null) })));
}
const AGREEMENT_KINDS = [["code_of_conduct", "Code of conduct"], ["privacy", "Privacy policy"]];
function agreementsAdminPanel() {
  const form = (kind, a, fix) => {
    const v = { title: a ? a.title : AGREEMENT_KINDS.find((k) => k[0] === kind)[1], body: a ? a.body || "" : "", url: a ? a.url || "" : "" };
    const close = modal([h("h3", { text: fix ? "Fix " + v.title : (a ? "New version of " : "Publish ") + v.title }),
      h("p", { class: "muted", text: fix ? "For typos and small fixes. Nobody is asked to agree again." : "Everyone is asked to agree to the new version before their next signup." }),
      h("label", { class: "f" }, "Title", h("input", { id: "ag_title", value: v.title, oninput: (e) => { v.title = e.target.value; } })),
      h("label", { class: "f" }, "Text", h("textarea", { id: "ag_body", rows: 10, text: v.body, oninput: (e) => { v.body = e.target.value; } })),
      h("label", { class: "f" }, "Or a link to it", h("input", { id: "ag_url", type: "url", value: v.url, placeholder: "https://tsunamipolo.org/…", oninput: (e) => { v.url = e.target.value; } })),
      h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
        h("button", { class: "btn primary", text: fix ? "Save" : "Publish", onclick: () => {
          close();
          act(() => (fix ? rpc("coach_edit_agreement", { p_agreement: a.id, p_title: v.title, p_body: v.body, p_url: v.url })
            : rpc("coach_publish_agreement", { p_kind: kind, p_title: v.title, p_body: v.body, p_url: v.url })), fix ? "Saved." : "Published. Players are asked to agree next time.");
        } }))]);
  };
  return h("section", { class: "panel" }, h("h2", { text: "Agreements" }),
    h("p", { class: "sub", text: "Players agree on their Account page before they can sign up. Each agreement records the version and date." }),
    h("div", { class: "list" }, AGREEMENT_KINDS.map(([kind, t]) => {
      const a = S.agreements.find((x) => x.kind === kind);
      return h("div", { class: "li" },
        h("div", {}, h("b", { text: a ? a.title + " · version " + a.version : t }),
          h("small", { text: a ? "Published " + shortDate(ms(a.published_at)) + (a.body || a.url ? "" : " · no text yet: add it before launch") : "Not used yet" })),
        h("span", { class: "row" }, a ? h("button", { class: "btn sm", text: "Fix text", onclick: () => form(kind, a, true) }) : null,
          h("button", { class: "btn sm", text: a ? "New version" : "Publish", onclick: () => form(kind, a, false) })));
    })));
}
function coachesPanel() {
  const staff = Object.values(S.profiles).filter((p) => p.role === "admin" || p.role === "coach")
    .sort((a, b) => (a.role === b.role ? pname(a.id).localeCompare(pname(b.id)) : a.role === "admin" ? -1 : 1));
  const waiting = S.staffInvites || [];
  const level = (r) => (r === "admin" ? "Admin" : "Coach");
  // Staff added by email before they have an account: the database applies the level once they confirm that email.
  const add = () => {
    const v = { email: "", role: "coach" };
    const close = modal([h("h3", { text: "Add staff by email" }),
      h("p", { class: "muted", text: "Use the email they'll sign up with. They get this access once they sign up and confirm that email. If they already have an account, they get it now." }),
      h("label", { class: "f" }, "Email", h("input", { type: "email", autocomplete: "off", oninput: (e) => { v.email = e.target.value; } })),
      h("label", { class: "f" }, "Access", h("select", { onchange: (e) => { v.role = e.target.value; } },
        h("option", { value: "coach", text: "Coach: rosters, check-in and attendance", selected: true }),
        h("option", { value: "admin", text: "Admin: everything, including payments and settings" }))),
      h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }), h("button", { class: "btn primary", text: "Add", onclick: () => {
        const email = v.email.trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast("Enter an email address.", true); return; }
        close();
        act(() => rpc("coach_invite_staff", { p_email: email, p_role: v.role }), (r) => r === "applied"
          ? "Done. They see their tools after a refresh and two-step sign-in."
          : "Added. " + email + " becomes " + (v.role === "admin" ? "an admin" : "a coach") + " after signing up and confirming that email.");
      } }))]);
  };
  return h("section", { class: "panel" }, h("h2", { text: "Coaches" }),
    staff.length ? h("div", { class: "list" }, staff.map((c) => h("div", { class: "li" }, h("div", {}, h("b", { text: pname(c.id) }), h("small", { text: c.email })),
      h("span", { class: "chip blue", text: level(c.role) })))) : null,
    waiting.length ? h("h3", { text: "Waiting to sign up" }) : null,
    waiting.length ? h("div", { class: "list" }, waiting.map((w) => h("div", { class: "li" },
      h("div", {}, h("b", { text: w.email }), h("small", { text: level(w.role) + " once they sign up and confirm this email" + (w.invited_by_name ? " · added by " + w.invited_by_name : "") })),
      h("button", { class: "btn sm", text: "Cancel", "aria-label": "Cancel staff access waiting for " + w.email,
        onclick: () => act(() => rpc("coach_cancel_staff_invite", { p_email: w.email }), "Cancelled.") })))) : null,
    h("p", { class: "sub", text: "Admins can do everything. Coaches see rosters (with phone, emergency contact and medical notes), mark no-shows and see attendance; they can't see payments or change practices. To change someone's access, open them on the Members tab. To add someone before they have an account, add them by email." }),
    h("div", { class: "row" }, h("button", { class: "btn", text: "Add staff by email", onclick: add })));
}
function plansPanel() {
  const edit = (pl) => {
    const v = pl ? { name: pl.name, price: String(pl.amount_cents / 100), every: String(pl.interval_count), unit: pl.interval, per: String(pl.practices_per_month), sort: String(pl.sort), active: pl.active }
      : { name: "", price: "", every: "1", unit: "month", per: "8", sort: String(S.allPlans.length), active: true };
    const inp = (label, key, type, attrs) => h("label", { class: "f" }, label, h("input", { type: type || "text", value: v[key], oninput: (e) => { v[key] = e.target.value; }, ...(attrs || {}) }));
    const close = modal([h("h3", { text: pl ? "Edit membership" : "Add membership" }), inp("Name (e.g. Monthly)", "name"),
      h("div", { class: "grid2" }, inp("Price ($)", "price", "number", { min: 1, step: "1" }), inp("Practices per month", "per", "number", { min: 1 })),
      h("div", { class: "grid2" }, inp("Billed every", "every", "number", { min: 1 }), h("label", { class: "f" }, "Unit", h("select", { onchange: (e) => { v.unit = e.target.value; } }, ["month", "year"].map((u) => h("option", { value: u, text: u, selected: v.unit === u }))))),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: v.active, onchange: (e) => { v.active = e.target.checked; } }), h("span", { text: "On sale" })),
      h("p", { class: "muted", text: "A price change applies to new members. Existing members keep the price they signed up at until they change plans." }),
      h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }), h("button", { class: "btn primary", text: "Save", onclick: () => {
        const row = { name: v.name.trim(), amount_cents: Math.round(+v.price * 100), interval: v.unit, interval_count: Math.max(1, +v.every || 1), practices_per_month: Math.max(1, +v.per || 1), sort: +v.sort || 0, active: v.active };
        if (!row.name || !(row.amount_cents > 0)) { toast("Add a name and a price.", true); return; }
        close();
        act(() => q(pl ? sb.from("plans").update(row).eq("id", pl.id) : sb.from("plans").insert(row)), "Membership saved.");
      } }))]);
  };
  return h("section", { class: "panel" }, h("h2", { text: "Memberships" }),
    S.allPlans.length ? h("div", { class: "list" }, S.allPlans.map((pl) => pl.billing === "coach"
      ? h("div", { class: "li" }, h("div", {}, h("b", { text: pl.name + " · free" }), h("small", { text: "Given by a coach on the Members tab · " + planCovers(pl) + ", Olympic Club and bootcamps · never for sale" })))
      : h("div", { class: "li" },
        h("div", {}, h("b", { text: pl.name + " · " + money(pl.amount_cents) }), h("small", { text: planEvery(pl) + " · " + planCovers(pl) + (pl.active ? "" : " · not on sale") })),
        h("button", { class: "btn sm", text: "Edit", onclick: () => edit(pl) })))) : h("div", { class: "empty", text: "No memberships yet." }),
    h("div", { class: "row" }, h("button", { class: "btn", text: "Add membership", onclick: () => edit(null) })));
}
function venuesPanel() {
  const edit = (ve) => {
    const v = { name: ve ? ve.name : "", address: ve ? ve.address : "" };
    const close = modal([h("h3", { text: ve ? "Edit pool" : "Add pool" }),
      h("label", { class: "f" }, "Name", h("input", { value: v.name, oninput: (e) => { v.name = e.target.value; } })),
      h("label", { class: "f" }, "Address", h("input", { value: v.address, oninput: (e) => { v.address = e.target.value; } })),
      h("div", { class: "row end" },
        ve ? h("button", { class: "btn ghost", text: "Delete", onclick: () => { close(); act(() => q(sb.from("venues").delete().eq("id", ve.id)), "Pool removed."); } }) : null,
        h("button", { class: "btn primary", text: "Save", onclick: () => { close(); act(() => q(ve ? sb.from("venues").update(v).eq("id", ve.id) : sb.from("venues").insert(v)), "Pool saved."); } }))]);
  };
  return h("section", { class: "panel" }, h("h2", { text: "Pools" }),
    S.venues.length ? h("div", { class: "list" }, S.venues.map((ve) => h("div", { class: "li" }, h("div", {}, h("b", { text: ve.name }), h("small", { text: ve.address })), h("button", { class: "btn sm", text: "Edit", onclick: () => edit(ve) })))) : null,
    h("div", { class: "row" }, h("button", { class: "btn", text: "Add pool", onclick: () => edit(null) })));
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
      if (d.password.length < MIN_PASSWORD) throw new Error(`Use a password of at least ${MIN_PASSWORD} characters.`);
      const { data, error } = await sb.auth.signUp({ email: d.email.trim(), password: d.password, options: { emailRedirectTo: cfg.siteUrl, data: { first_name: d.first.trim(), last_name: d.last.trim(), full_name: (d.first + " " + d.last).trim() } } });
      if (error) throw error;
      if (!data.session) return "Check your email to confirm your account, then sign in.";
      return "Welcome to SF Tsunami.";
    }
    const { error } = await sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
    if (error) throw new Error(error.message === "Invalid login credentials" ? "That email and password do not match." : error.message);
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
function recoveryDialog() {
  const v = { pw: "" };
  const close = modal([h("h3", { text: "Set a new password" }),
    h("label", { class: "f" }, "New password", h("input", { type: "password", autocomplete: "new-password", oninput: (e) => { v.pw = e.target.value; } })),
    h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Save password", onclick: () => { if (v.pw.length < MIN_PASSWORD) { toast(`Use at least ${MIN_PASSWORD} characters.`, true); return; } close(); act(() => q(sb.auth.updateUser({ password: v.pw })), "Password saved."); } }))]);
}

/* ---------- shell ---------- */
function drawMe() {
  const me = $("#me");
  if (!S.session) { me.replaceChildren(); return; }
  const name = S.me ? ((S.me.first_name + " " + (S.me.last_name ? S.me.last_name[0] + "." : "")).trim() || "Menu") : "Menu";
  const member = S.membership && S.membership.active;
  const link = (href, t) => h("a", { href, text: t, onclick: () => { S.menu = false; S.draft = null; setTimeout(drawMe, 0); } });
  me.replaceChildren(
    h("button", { class: "mebtn", "aria-haspopup": "true", "aria-expanded": S.menu, onclick: (e) => { e.stopPropagation(); S.menu = !S.menu; drawMe(); } },
      h("span", { class: "n", text: name }), h("span", { class: "tag" + (isStaffRole() ? " coach" : ""), text: isStaffRole() ? (S.me.role === "admin" ? "Admin" : "Coach") : (S.membership && S.membership.tier) || (member ? "Member" : "Drop In") }), "▾"),
    h("div", { class: "menu" + (S.menu ? " open" : "") }, link("#practices", "Practices"), link("#account", "Account and receipts"), isStaffRole() ? link("#coach", "Coach tools") : null));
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
function render() {
  if (S.editing || (S.view === "checkin" && S.ci?.dragging)) { S.pending = true; return; }
  S.pending = false;
  drawMe();
  const app = $("#app");
  if (!sb) { app.replaceChildren(h("div", { class: "banner bad", text: "This site is not set up yet: add the Supabase URL and anon key to config.js." })); return; }
  if (!S.authKnown) { app.replaceChildren(h("div", { class: "empty", text: "Loading practices…" })); return; }
  if (!S.session) { app.replaceChildren(...[testNotice(), ...authView()].filter(Boolean)); return; }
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
  const v = S.me && S.me.closed_at ? closingView() : S.view === "account" ? accountView() : S.view === "coach" ? coachView() : S.view === "checkin" ? checkinView() : practicesView();
  // Redrawing replaces the whole page (after every tap, and every 15 seconds to pick up other people's signups), so
  // put back what the person had: where they were scrolled to, the button they were on, the sections they opened,
  // and how far they had scrolled a wide table sideways.
  const y = scrollY, keep = S.toTop ? null : remember(app);
  app.replaceChildren(...[testNotice(), loadError, ...v].filter(Boolean));
  if (keep) restore(app, keep);
  if (S.view === "practices" && S.focus) { const el = document.getElementById("p-" + S.focus); if (el) { S.focus = null; el.scrollIntoView({ block: "start" }); } }
  else scrollTo(0, S.toTop ? 0 : y);
  S.toTop = false;
}
// Elements are matched across a redraw by their data-k or id if they have one, otherwise by kind and text, and by
// position among elements that look the same.
function fingerprint(el) {
  if (el.dataset.k) return "k:" + el.dataset.k;
  if (el.id) return "#" + el.id;
  const label = el.tagName === "DETAILS" ? (el.querySelector("summary") || el).textContent : el.textContent;
  return el.tagName + ":" + (el.getAttribute("aria-label") || "") + ":" + label.replace(/\s+/g, " ").trim().slice(0, 80);
}
function locate(root, els) {
  const seen = new Map();
  return els.map((el) => { const f = fingerprint(el), n = seen.get(f) || 0; seen.set(f, n + 1); return f + "#" + n; });
}
function remember(root) {
  const all = [...root.querySelectorAll("details, .scrollx, button, a[href], summary, [tabindex]")];
  const keys = locate(root, all);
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
  const keys = locate(root, all), find = (k) => all[keys.indexOf(k)];
  for (const k of keep.open) { const el = find(k); if (el && !el.open) el.open = true; }
  for (const [k, x] of keep.side) { const el = find(k); if (el) el.scrollLeft = x; }
  if (keep.focus) { const el = find(keep.focus); if (el) el.focus({ preventScroll: true }); }
}
function route() {
  const [x, tab] = location.hash.slice(1).split("/");
  const page = screenKey();
  S.view = ["account", "coach", "checkin"].includes(x) ? x : "practices";
  if (S.view !== "account") S.editDetails = false;
  if (S.view === "checkin" && (!S.ci || S.ci.id !== tab)) {
    S.ci = { id: tab, mode: "checkin", filter: "todo", q: "", open: {}, keep: {}, wrap: false, rows: null, code: null };
  }
  if (/^practice-/.test(x || "")) { S.focus = x.slice(9); S.tab = "all"; }
  S.coachTab = S.view === "coach" && ["members", "payments", "reports", "teamup", "setup"].includes(tab) ? tab : "practices";
  if (screenKey() !== page) { S.toTop = true; S.readyScreen = null; }   // another page starts at the top
  S.draft = null;
  // Going to another page always redraws, even if the cursor is still in a search box on the old one.
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest("#app")) document.activeElement.blur();
  S.editing = false;
  render();
  if (S.session && (screenKey() !== page || !S.readyScreen)) refresh();
}

// Back from Stripe: poll the purchase itself. A signup payment may be for an old session that is no longer on screen.
async function afterCheckout() {
  const u = new URL(location.href);
  const paid = u.searchParams.get("paid"), member = u.searchParams.get("member"), cancelled = u.searchParams.get("checkout");
  const pack = u.searchParams.get("pack");
  const uid = S.session?.user.id, revision = sessionRevision;
  const current = () => revision === sessionRevision;
  if (!uid || (!paid && !member && !cancelled && !pack)) return;
  ["paid", "member", "checkout", "pack"].forEach((k) => u.searchParams.delete(k));
  history.replaceState(null, "", u.pathname + u.search + u.hash);
  if (cancelled && !pack) { toast("Checkout cancelled. Your spot stays held for a little while if you want to pay."); return; }

  if (pack) toast("Thanks! Your bootcamp sessions will show on your Account page in a moment.");
  else { S.confirming = { id: paid, kind: member ? "member" : "practice" }; render(); }

  let result = null, wasOwed;
  for (let i = 0; i < (pack ? 10 : 20) && current(); i++) {
    if (pack) {
      if ((await rpc("my_pack").catch(() => null))?.paid_at) { result = "pack"; break; }
    } else if (member) {
      if ((await rpc("my_membership").catch(() => null))?.active) { result = "member"; break; }
    } else {
      const [signup, payments] = await Promise.all([
        q(sb.from("signups").select("*").eq("user_id", uid).eq("id", paid).maybeSingle()).catch(() => null),
        q(readPayments(uid).eq("signup_id", paid)).catch(() => []),
      ]);
      if (signup) wasOwed = !!signup.added_by || (S.owed || []).some((o) => o.signup_id === paid);
      if (wasOwed !== false && payments.some((x) => x.kind !== "refund")) { result = "owed"; break; }
      if (wasOwed === false && signup?.status === "confirmed") { result = "confirmed"; break; }
      if (wasOwed === false && payments.some((x) => x.kind === "refund")) { result = "refunded"; break; }
    }
    await new Promise((resolve) => setTimeout(resolve, pack ? 2000 : i < 5 ? 1500 : 3000));
  }
  if (!current()) return;
  S.confirming = null;
  await refresh({ replace: true });
  if (!current() || pack) return;
  if (result === "member") toast("Membership active. Welcome!");
  else if (result === "owed") toast("Payment received. Thank you!");
  else if (result === "confirmed") toast("Payment confirmed. You're in!");
  else if (result === "refunded") toast("This spot was no longer available when your payment arrived, so it was refunded in full.", true);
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
  document.addEventListener("focusin", (e) => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.closest("#app")) S.editing = true; });
  document.addEventListener("focusout", (e) => { if (e.target.closest && e.target.closest("#app")) { S.editing = false; if (S.pending) setTimeout(render, 300); } });
  // Make the client before the first draw. The first draw used to come first, when the page could only say "This site is
  // not set up yet" (meant for a missing config.js), so every visit showed that for a second or more (found walking
  // back from Stripe as a new player). Until the sign-in is known, the page says "Loading practices…".
  if (cfg.supabaseUrl && cfg.supabaseAnonKey && !/PASTE/.test(cfg.supabaseAnonKey) && window.supabase) {
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  }
  route();
  if (!sb) return;
  const { data } = await sb.auth.getSession();
  S.session = data.session; S.authKnown = true;
  sb.auth.onAuthStateChange((event, session) => {
    const changed = (S.session && S.session.user.id) !== (session && session.user.id);
    S.session = session;
    if (event === "PASSWORD_RECOVERY") recoveryDialog();
    if (changed) {
      sessionRevision++;
      activeRefresh = null;
      Object.assign(S, {
        readyScreen: null, err: null, me: null, membership: null, aal: null, aalNext: null, mfa: { factors: null, enrolling: null },
        hist: null, teamupLinked: null, payments: [], credit: null, pack: null, myCode: null, owed: [],
        profiles: {}, staffRows: [], coachSignups: [], coachInvites: [], refundIssues: [], usawWarn: {}, managedPractices: [],
        members: null, paymentsList: null, tu: null, rep: null, problems: [], confirming: null,
        mine: {}, myHistory: [], practicePayments: [], manage: {}, open: {}, menu: false, draft: null, editing: false,
      });
      if (S.ci) { S.ci.rows = null; S.ci.code = null; S.ci.err = null; S.ci.undo = null; }
      payChecked = false;
      render();
      setTimeout(async () => { await refresh(); afterCheckout(); }, 0);
    }
  });
  await refresh();
  afterCheckout();
  checkVersion(0);
  // Refetch every 15 seconds (no realtime needed), but not while someone is typing or a dialog is open. Also right
  // away when the page comes back into view: opened from the home screen, Stripe Checkout runs in a separate browser
  // sheet, and closing it returns here without reloading the page.
  const quiet = () => busy || S.ci?.dragging || document.querySelector("#modal .back") || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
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
main();
})();
