// SF Tsunami practice signup: browser app on supabase-js.
// Rendering is ported from prototype/artifact-index.html. Every signup, capacity, waitlist, membership and refund
// decision is made by the database (claim_spot, switch_role, cancel_signup_db, ...) or by the Edge Functions;
// this file only shows data and calls them.
(() => {
"use strict";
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
  view: "practices", tab: "all", open: {}, manage: {}, filter: "all", menu: false, now: Date.now(),
  loaded: false, err: null, confirming: null, authMode: "signin", draft: null, recovery: false,
};
let sb = null;
let busy = false;

/* ---------- time and money ---------- */
const F = (ms, o) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...o }).format(new Date(ms));
const tm = (ms) => F(ms, { hour: "numeric", minute: "2-digit" });
const dt = (ms) => F(ms, { weekday: "short", month: "short", day: "numeric" }) + " at " + tm(ms);
function range(p) { const a = tm(p.start), b = tm(p.end); return (a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a) + "–" + b; }
function rel(ms) {
  const d = Math.max(0, ms - S.now), days = Math.floor(d / 864e5), hrs = Math.floor(d % 864e5 / 36e5), mins = Math.max(1, Math.floor(d % 36e5 / 6e4));
  return days ? days + "d " + hrs + "h" : hrs ? hrs + "h " + mins + "m" : mins + "m";
}
const money = (cents) => "$" + (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));
const ms = (iso) => (iso ? Date.parse(iso) : 0);
const roleName = (r) => (r === "goalie" ? "Goalie" : "Field");

/* ---------- Supabase calls ---------- */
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
  busy = true; render();
  try { const r = await work(); if (ok) toast(typeof ok === "function" ? ok(r) : ok); }
  catch (e) { toast(e.message || "Could not save. Try again.", true); }
  finally { busy = false; await refresh(); }
}

/* ---------- loading ---------- */
const normPractice = (r) => ({
  id: r.id, title: r.title, address: r.address, start: ms(r.starts_at), end: ms(r.ends_at), fieldCap: r.field_cap,
  goalieCap: r.goalie_cap, fee: r.fee_cents, opensAt: ms(r.opens_at), cancelBy: ms(r.cancel_by), note: r.note, cancelled: r.cancelled, raw: r,
});
const isCoach = () => !!(S.me && S.me.role === "coach");
const isPast = (p) => p.end < S.now;

async function refresh() {
  if (!sb || !S.session) { render(); return; }
  const uid = S.session.user.id;
  S.now = Date.now();
  try {
    const since = new Date(Date.now() - 21 * 864e5).toISOString();
    const [me, settings, practices, plans, venues, membership, payments] = await Promise.all([
      q(sb.from("profiles").select("*").eq("id", uid).maybeSingle()),
      q(sb.from("settings").select("*").maybeSingle()),
      q(sb.from("practices").select("*").gte("ends_at", since).order("starts_at")),
      q(sb.from("plans").select("*").order("sort").order("amount_cents")),
      q(sb.from("venues").select("*").order("sort").order("name")),
      rpc("my_membership"),
      q(sb.from("payments").select("*").eq("user_id", uid).order("created_at", { ascending: false })),
    ]);
    S.me = me; S.settings = settings || {}; S.practices = practices.map(normPractice);
    S.allPlans = plans; S.plans = plans.filter((p) => p.active); S.venues = venues; S.membership = membership; S.payments = payments;
    const ids = S.practices.map((p) => p.id);
    const [roster, mine] = ids.length ? await Promise.all([
      q(sb.from("practice_roster").select("*").in("practice_id", ids)),
      q(sb.from("signups").select("*").eq("user_id", uid).in("practice_id", ids)),
    ]) : [[], []];
    S.roster = {};
    for (const r of roster) (S.roster[r.practice_id] = S.roster[r.practice_id] || []).push(r);
    S.myHistory = mine;
    S.mine = {};
    for (const s of mine) if (isActive(s)) S.mine[s.practice_id] = s;
    // What would I pay? Asked of the database for the practices I could sign up for now.
    const priceable = S.practices.filter((p) => !p.cancelled && !isPast(p) && !S.mine[p.id] && (S.now >= p.opensAt || isCoach()));
    const prices = await Promise.all(priceable.map((p) => rpc("my_price", { p_practice: p.id }).catch(() => null)));
    S.prices = {};
    priceable.forEach((p, i) => { S.prices[p.id] = prices[i]; });
    if (isCoach() && ids.length) {
      const [all, profiles, issues] = await Promise.all([
        q(sb.from("signups").select("*").in("practice_id", ids).in("status", ["pending", "confirmed", "waitlist"])),
        q(sb.from("profiles").select("id, email, first_name, last_name, phone, usaw_number, usaw_expires, emergency_name, emergency_relationship, emergency_phone, role")),
        q(sb.from("signups").select("*").eq("paid_via", "stripe").is("refunded_at", null).eq("status", "cancelled").in("practice_id", ids)),
      ]);
      S.coachSignups = all;
      S.profiles = Object.fromEntries(profiles.map((p) => [p.id, p]));
      S.refundIssues = issues.filter((s) => s.refund_status === "failed" || !s.late_cancel);
    }
    S.err = null; S.loaded = true;
  } catch (e) {
    S.err = e.message; S.loaded = true;
  }
  render();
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
  const { url } = await fn("create-checkout", { signup_id: signupId });
  location.assign(url);
  return "Opening secure checkout…";
}

function claim(p, role) {
  act(async () => {
    const s = await rpc("claim_spot", { p_practice: p.id, p_role: role });
    if (s.status === "pending") return await startCheckout(s.id);
    if (s.status === "waitlist") return "You are on the " + role + " waitlist. If a spot opens you get first chance at it.";
    return s.paid_via === "membership" ? "You're in. Covered by your membership." : "You're in.";
  }, (m) => m);
}
const pay = (s) => act(() => startCheckout(s.id), (m) => m);
const switchRole = (s) => act(() => rpc("switch_role", { p_signup: s.id }), "Switched to " + (s.role === "goalie" ? "field" : "goalie") + ".");

async function cancelMine(p, b) {
  const s = b.me, wait = s.status === "waitlist", held = s.status === "pending", late = S.now > p.cancelBy && s.status === "confirmed";
  const body = wait ? "You will lose your place in line."
    : held ? "You have not paid yet, so nothing is charged. Your spot goes to the next person."
    : late ? "Free cancellation ended " + dt(p.cancelBy) + ", so " + (s.paid_via === "stripe" ? "your payment is not refunded" : s.paid_via === "membership" ? "this still counts toward your monthly practices" : "it counts as a late cancel") + ". It still frees your spot."
    : s.paid_via === "stripe" ? "Your " + money(s.amount_cents) + " is refunded to your card." : s.paid_via === "membership" ? "The practice goes back into your monthly allowance." : "Your spot goes to the next person in line.";
  const ok = await ask(wait ? "Leave the waitlist?" : held ? "Give up this spot?" : "Cancel your spot?", body, wait ? "Leave waitlist" : "Cancel spot", true);
  if (!ok) return;
  act(() => fn("cancel-signup", { signup_id: s.id }), (r) => r.message || (r.refunded ? "Spot cancelled. Your refund is on its way." : "Spot cancelled."));
}

/* ---------- dialogs ---------- */
function modal(content) {
  const close = () => back.remove();
  const back = h("div", { class: "back", onclick: (e) => { if (e.target === back) close(); } }, h("div", { class: "sheet", role: "dialog", "aria-modal": "true" }, content));
  $("#modal").append(back);
  const f = back.querySelector("input,select,textarea,button");
  if (f) f.focus();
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

/* ---------- practices view ---------- */
function openState(p, b) {
  if (p.cancelled) return ["Cancelled", "bad"];
  if (isPast(p)) return ["Done", ""];
  if (b.mine === "going") return ["✓ You're in", "good"];
  if (b.mine === "held") return ["Pay to confirm", "warn"];
  if (b.mine === "wait") return [b.place ? "Waitlist #" + b.place : "Waitlist", "warn"];
  if (S.now < p.opensAt) return ["Opens in " + rel(p.opensAt), ""];
  if (full(b, "field") && full(b, "goalie")) return ["Full", "warn"];
  return ["Open", "blue"];
}
function priceLine(p, role, b) {
  const pr = S.prices[p.id];
  if (!pr) return null;
  if (full(b, role)) return "Join waitlist";
  if (pr.via === "membership") return "Membership · " + (pr.allowance - pr.used) + " left this month";
  if (pr.via === "free") return "Free";
  return money(pr.amount) + " · pay now";
}
function tile(p, b, role) {
  const x = b[role], n = x.going.length, isFull = n >= x.cap;
  const mineHere = b.me && b.me.role === role;
  const canTap = (S.now >= p.opensAt || isCoach()) && !isPast(p) && !p.cancelled && !b.mine && !busy;
  const price = canTap ? priceLine(p, role, b) : null;
  const inner = [
    h("span", { class: "l" },
      h("span", {}, role === "goalie" ? "Goalies" : "Field", mineHere ? h("span", { class: "you-tag", text: b.mine === "wait" ? "WAITLIST" : b.mine === "held" ? "HELD" : "YOU" }) : null),
      h("span", {}, h("b", { text: n + "/" + x.cap }), h("em", { text: isFull ? (x.wait.length ? " · " + x.wait.length + " waiting" : " · full") : " · " + (x.cap - n) + " left" }))),
    h("span", { class: "bar" }, h("i", { class: isFull ? "full" : "", style: "width:" + (x.cap ? Math.min(100, n / x.cap * 100) : 0) + "%" })),
    price ? h("span", { class: "price", text: price }) : null,
  ];
  return h(canTap ? "button" : "div", {
    class: "tile" + (mineHere ? " you" : ""), onclick: canTap ? () => claim(p, role) : null,
    "aria-label": canTap ? (isFull ? "Join the " + role + " waitlist" : "Reserve a " + role + " spot") : null,
  }, inner);
}
function paidLine(s) {
  if (s.paid_via === "stripe") {
    const pay = S.payments.find((x) => x.signup_id === s.id && x.kind === "drop_in" && x.stripe_id === s.stripe_payment_intent);
    return h("div", { class: "msg" }, h("b", { text: "Paid " + money(s.amount_cents) + " ✓" }),
      pay && pay.receipt_url ? h("a", { href: pay.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" }) : "Your receipt is under Account.");
  }
  if (s.paid_via === "membership") return h("div", { class: "msg" }, h("b", { text: "Covered by your membership ✓" }));
  if (s.paid_via === "manual") return h("div", { class: "msg" }, h("b", { text: "Marked paid by a coach ✓" }));
  return h("div", { class: "msg info" }, h("b", { text: "Free practice" }));
}
function spotPanel(p, b) {
  const kids = [h("div", { class: "eyebrow", text: b.mine ? "Your spot" : "Signups" }), h("div", { class: "tiles" }, tile(p, b, "field"), tile(p, b, "goalie"))];
  const pill = (t) => kids.push(h("div", { class: "pill", text: t }));
  if (p.cancelled) { pill("This practice is cancelled"); return h("div", { class: "spot" }, kids); }
  if (isPast(p)) { pill("Practice is over"); return h("div", { class: "spot" }, kids); }
  const s = b.me;
  if (b.mine === "going") {
    const other = s.role === "goalie" ? "field" : "goalie";
    kids.push(h("div", { class: "acts" },
      !full(b, other) ? h("button", { class: "btn sm", disabled: busy, text: "Switch to " + roleName(other) + " · Free", onclick: () => switchRole(s) }) : null,
      h("button", { class: "btn sm out", disabled: busy, text: "Cancel spot", onclick: () => cancelMine(p, b) })));
    kids.push(paidLine(s));
    kids.push(S.now < p.cancelBy
      ? h("div", { class: "msg" }, h("b", { text: "Free cancellation until " + dt(p.cancelBy) }), "Can't make it? Cancel early so someone else can play.")
      : h("div", { class: "msg warn" }, h("b", { text: "Free cancellation has ended" }), "Cancelling now does not refund you, but it frees your spot."));
  } else if (b.mine === "held") {
    kids.push(h("div", { class: "pay" },
      h("div", { class: "top" }, h("b", { text: "Pay " + money(s.amount_cents) }), h("span", { class: "chip warn", text: s.promoted_at ? "A spot opened for you" : "Held for you" })),
      h("small", { text: "Your " + roleName(s.role).toLowerCase() + " spot is held until " + tm(ms(s.hold_expires_at)) + ". Pay before then to keep it." }),
      h("div", { class: "acts" },
        h("button", { class: "btn sm out", disabled: busy, text: "Give up spot", onclick: () => cancelMine(p, b) }),
        h("button", { class: "btn sm pay", disabled: busy, text: "Pay " + money(s.amount_cents), onclick: () => pay(s) }))));
  } else if (b.mine === "wait") {
    const hrs = Math.round(((S.settings && S.settings.promo_hold_minutes) || 120) / 60);
    kids.push(h("div", { class: "msg warn" }, h("b", { text: (b.place ? "You are #" + b.place + " on the " : "You are on the ") + roleName(s.role).toLowerCase() + " waitlist" }),
      "If a spot opens you move up automatically. Members are confirmed straight away; everyone else gets " + hrs + " hour" + (hrs === 1 ? "" : "s") + " to pay. Check back here."),
      h("div", { class: "acts" }, h("button", { class: "btn sm out", disabled: busy, text: "Leave waitlist", onclick: () => cancelMine(p, b) })));
  } else if (S.now < p.opensAt && !isCoach()) {
    pill("Signups open " + dt(p.opensAt));
  } else {
    const pr = S.prices[p.id];
    const how = !pr ? "" : pr.via === "stripe" ? " and pay " + money(pr.amount) : pr.via === "membership" ? " (covered by your membership)" : " (free)";
    pill("Tap Field or Goalies to " + (full(b, "field") || full(b, "goalie") ? "sign up or join a waitlist" : "reserve your spot") + how);
  }
  return h("div", { class: "spot" }, kids);
}
function rosterBlock(p, b) {
  const rows = [];
  const you = (r) => (S.session && r.user_id === S.session.user.id ? " (you)" : "");
  for (const r of ["field", "goalie"]) for (const x of b[r].going) rows.push(h("div", { class: "r" }, h("span", { text: x.display_name + you(x) }), h("span", { text: roleName(r) + (x.status === "pending" ? " · paying" : "") })));
  for (const r of ["field", "goalie"]) for (const x of b[r].wait) rows.push(h("div", { class: "r" }, h("span", { text: x.display_name + you(x) }), h("span", { text: roleName(r) + " waitlist #" + x.place })));
  return h("div", { class: "roster" }, rows.length ? rows : h("span", { class: "eyebrow", text: "No one yet" }));
}
const hues = ["#0a6f86", "#2f8f5b", "#b86a14", "#7a4fb0", "#c0392b", "#3b6fb6"];
const hue = (id) => hues[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length];
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

function card(p) {
  const b = build(p), [lab, tone] = openState(p, b), going = [...b.field.going, ...b.goalie.going];
  const kids = [
    h("div", { class: "head" },
      h("div", { class: "date" }, h("span", { class: "d", text: F(p.start, { weekday: "short" }) }), h("span", { class: "n", text: F(p.start, { day: "numeric" }) }), h("span", { class: "d", text: F(p.start, { month: "short" }) })),
      h("div", {}, h("h3", { text: p.title }), h("div", { class: "t", text: range(p) }), p.address ? h("div", { class: "a", text: p.address }) : null),
      h("span", { class: "chip " + tone, text: lab })),
    p.note ? h("div", { class: "note" }, h("b", { text: "Coach note" }), p.note) : null,
    h("div", { class: "going" },
      going.length ? h("span", { class: "avs" }, going.slice(0, 3).map((x) => h("span", { class: "av", style: "background:" + hue(x.user_id), text: initials(x.display_name) }))) : null,
      h("span", { text: going.length ? going.length + " going" : "No one yet" }),
      h("button", { class: "link", text: S.open[p.id] ? "Hide roster ⌃" : "See roster ⌄", "aria-expanded": !!S.open[p.id], onclick: () => { S.open[p.id] = !S.open[p.id]; render(); } })),
  ];
  if (S.open[p.id]) kids.push(rosterBlock(p, b));
  kids.push(spotPanel(p, b));
  if (isCoach()) {
    kids.push(h("div", { class: "going", style: "border-top:1px solid var(--line)" }, h("button", { class: "link", text: S.manage[p.id] ? "Close coach tools ⌃" : "Coach tools ⌄", onclick: () => { S.manage[p.id] = !S.manage[p.id]; render(); } })));
    if (S.manage[p.id]) kids.push(manageBlock(p));
  }
  return h("article", { class: "card" + (isPast(p) ? " past" : ""), id: "p-" + p.id }, kids);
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
    out.push(h("div", { class: "banner" },
      h("span", {}, h("b", { text: s.promoted_at ? "A spot opened, pay to claim it. " : "Finish paying to keep your spot. " }),
        roleName(s.role) + " spot at " + p.title + ", " + F(p.start, { weekday: "short", month: "short", day: "numeric" }) + ". Held until " + tm(ms(s.hold_expires_at)) + "."),
      h("div", { class: "row" },
        h("button", { class: "btn sm primary", disabled: busy, text: "Pay " + money(s.amount_cents), onclick: () => pay(s) }),
        h("button", { class: "btn sm ghost", disabled: busy, text: "Give it up", onclick: () => cancelMine(p, build(p)) }))));
  }
  if (S.me && !S.me.code_of_conduct_at) {
    out.push(h("div", { class: "banner" }, h("span", {}, "Before you can sign up, accept the team code of conduct on your ", h("a", { href: "#account", text: "Account page" }), ".")));
  }
  return out;
}
function practicesView() {
  const up = S.practices.filter((p) => !isPast(p)), past = S.practices.filter(isPast).reverse();
  const mineOf = (p) => !!S.mine[p.id] || S.myHistory.some((s) => s.practice_id === p.id && s.status === "confirmed");
  const out = [...heldBanners(), h("div", { class: "tabs", role: "tablist" },
    ["all", "mine"].map((t) => h("button", { role: "tab", "aria-selected": S.tab === t, text: t === "all" ? "All" : "My practices", onclick: () => { S.tab = t; render(); } })))];
  const list = S.tab === "all" ? up : up.filter(mineOf);
  out.push(h("div", { class: "eyebrow", text: S.tab === "all" ? "Upcoming" : "Your upcoming practices" }));
  if (list.length) out.push(...list.map(card));
  else out.push(h("div", { class: "empty" }, S.tab === "all" ? (isCoach() ? "No practices yet. Add one in Coach tools." : "No practices posted yet. Check back soon.") : "You are not signed up for anything. Pick a practice under All."));
  const pl = S.tab === "all" ? past.slice(0, 3) : past.filter(mineOf);
  if (pl.length) { out.push(h("div", { class: "eyebrow", text: "Past" })); out.push(...pl.map(card)); }
  return out;
}

/* ---------- account view ---------- */
function field(label, d, key, type, extra) {
  return h("label", { class: "f" }, label, h("input", { type: type || "text", value: d[key] == null ? "" : d[key], id: "a_" + key, oninput: (e) => { d[key] = e.target.value; }, ...(extra || {}) }));
}
function profilePanel() {
  const p = S.me || {};
  const keys = ["first_name", "last_name", "phone", "usaw_number", "usaw_expires", "birthday", "emergency_name", "emergency_relationship", "emergency_phone"];
  const d = S.draft && S.draft.kind === "profile" ? S.draft : (S.draft = { kind: "profile", coc: !!p.code_of_conduct_at, ...Object.fromEntries(keys.map((k) => [k, p[k] || ""])) });
  const save = () => act(async () => {
    const row = Object.fromEntries(keys.map((k) => [k, (d[k] || "").trim() || null]));
    row.first_name = row.first_name || ""; row.last_name = row.last_name || "";
    row.code_of_conduct_at = d.coc ? (p.code_of_conduct_at || new Date().toISOString()) : null;
    await q(sb.from("profiles").update(row).eq("id", S.session.user.id));
    S.draft = null;
  }, "Profile saved.");
  return h("section", { class: "panel" }, h("h2", { text: "Profile" }), h("p", { class: "sub", text: "Teammates see your first name and last initial. Only coaches see your phone number and club details." }),
    h("div", { class: "grid2" }, field("First name", d, "first_name", "text", { autocomplete: "given-name" }), field("Last name", d, "last_name", "text", { autocomplete: "family-name" })),
    h("div", { class: "grid2" }, field("Phone", d, "phone", "tel", { autocomplete: "tel" }), field("USA Water Polo member #", d, "usaw_number")),
    h("div", { class: "grid2" }, field("USAWP membership expires", d, "usaw_expires", "date"), field("Birthday", d, "birthday", "date")),
    h("div", { class: "grid2" }, field("Emergency contact", d, "emergency_name"), h("label", { class: "f" }, "Relationship",
      h("select", { id: "a_emergency_relationship", onchange: (e) => { d.emergency_relationship = e.target.value; } },
        ["", "Spouse / partner", "Parent", "Child", "Sibling", "Friend", "Other"].map((o) => h("option", { value: o, selected: o === d.emergency_relationship, text: o || "Select…" }))))),
    field("Emergency phone", d, "emergency_phone", "tel"),
    h("label", { class: "check" }, h("input", { type: "checkbox", id: "a_coc", checked: d.coc, onchange: (e) => { d.coc = e.target.checked; } }), h("span", { text: "I have read and agree to the team code of conduct." })),
    h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Save profile", disabled: busy, onclick: save })));
}
function membershipPanel() {
  const m = S.membership || {};
  const kids = [h("h2", { text: "Membership" })];
  if (m.active) {
    const used = m.used || 0, allow = m.allowance || 0;
    kids.push(h("p", { class: "sub", text: (m.plan || "Membership") + (m.renews ? (m.ends ? " · ends " : " · renews ") + F(ms(m.renews), { month: "short", day: "numeric", year: "numeric" }) : "") }),
      h("div", {}, h("b", { text: used + " of " + allow + " practices used this month" }), h("div", { class: "meter", style: "margin-top:8px" }, h("i", { style: "width:" + (allow ? Math.min(100, used / allow * 100) : 0) + "%" }))),
      h("p", { class: "muted", text: "Past " + allow + " in a calendar month, practices are charged at the drop-in price. Cancel in time and the practice goes back into your allowance." }),
      h("div", { class: "row end" }, h("button", { class: "btn", disabled: busy, text: "Manage billing", onclick: () => act(async () => { const { url } = await fn("billing-portal", {}); location.assign(url); return "Opening billing…"; }, (x) => x) })));
  } else {
    if (m.status && m.status !== "canceled") kids.push(h("div", { class: "banner", text: "Your membership is " + m.status.replace(/_/g, " ") + ". Open Manage billing to fix your payment." }));
    kids.push(h("p", { class: "sub", text: S.plans.length ? "Each membership covers " + (S.plans[0].practices_per_month) + " practices a month while it is active." : "Memberships are not on sale yet." }));
    if (S.plans.length) {
      kids.push(h("div", { class: "plans" }, S.plans.map((pl) => h("div", { class: "plan" },
        h("span", { class: "eyebrow", text: pl.name }), h("b", { text: money(pl.amount_cents) }),
        h("small", { text: "every " + (pl.interval_count > 1 ? pl.interval_count + " " : "") + pl.interval + (pl.interval_count > 1 ? "s" : "") + " · " + pl.practices_per_month + " practices a month" }),
        h("button", { class: "btn sm primary", disabled: busy, text: "Join", onclick: () => act(async () => { const { url } = await fn("create-checkout", { plan_id: pl.id }); location.assign(url); return "Opening secure checkout…"; }, (x) => x) })))));
    }
    if (S.me && S.me.stripe_customer_id) kids.push(h("div", { class: "row end" }, h("button", { class: "btn sm ghost", disabled: busy, text: "Manage billing", onclick: () => act(async () => { const { url } = await fn("billing-portal", {}); location.assign(url); return "Opening billing…"; }, (x) => x) })));
  }
  return h("section", { class: "panel", id: "membership" }, kids);
}
function historyPanel() {
  const rows = S.payments.filter((x) => S.filter === "all" || (S.filter === "refunded" ? x.kind === "refund" : x.kind !== "refund"));
  const paid = S.payments.filter((x) => x.kind !== "refund").reduce((a, x) => a + x.amount_cents, 0);
  const refunded = S.payments.filter((x) => x.kind === "refund").reduce((a, x) => a - x.amount_cents, 0);
  const practices = S.myHistory.filter((s) => s.status === "confirmed").length;
  return h("section", { class: "panel" }, h("h2", { text: "Payment history" }), h("p", { class: "sub", text: "Every payment and refund, with Stripe receipts." }),
    h("div", { class: "stat" }, h("div", {}, h("b", { text: money(paid) }), h("span", { text: "Paid" })), h("div", {}, h("b", { text: money(refunded) }), h("span", { text: "Refunded" })), h("div", {}, h("b", { text: String(practices) }), h("span", { text: "Practices booked" }))),
    h("div", { class: "seg", role: "group", "aria-label": "Filter payments" }, [["all", "All"], ["paid", "Paid"], ["refunded", "Refunded"]].map(([k, l]) => h("button", { text: l, "aria-pressed": S.filter === k, onclick: () => { S.filter = k; render(); } }))),
    rows.length ? h("div", { class: "list" }, rows.map((x) => h("div", { class: "li" },
      h("div", {}, h("b", { text: x.description || (x.kind === "membership" ? "Membership" : "Practice") }), h("small", { text: F(ms(x.created_at), { month: "short", day: "numeric", year: "numeric" }) })),
      h("div", { class: "row" }, h("b", { text: (x.amount_cents < 0 ? "−" : "") + money(Math.abs(x.amount_cents)) }),
        h("span", { class: "chip " + (x.kind === "refund" ? "blue" : "good"), text: x.kind === "refund" ? "Refunded" : "Paid" }),
        x.receipt_url ? h("a", { href: x.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" }) : null)))) : h("div", { class: "empty", text: "Nothing here yet." }));
}
function signInPanel() {
  const d = { pw: "" };
  return h("section", { class: "panel" }, h("h2", { text: "Sign-in" }), h("p", { class: "sub", text: "Signed in as " + (S.session.user.email || "") }),
    h("div", { class: "grid2" }, h("label", { class: "f" }, "New password", h("input", { type: "password", autocomplete: "new-password", minLength: 8, oninput: (e) => { d.pw = e.target.value; } })),
      h("div", { class: "row", style: "align-items:flex-end" }, h("button", { class: "btn", disabled: busy, text: "Change password", onclick: () => act(async () => { if (d.pw.length < 8) throw new Error("Use at least 8 characters."); await q(sb.auth.updateUser({ password: d.pw })); }, "Password changed.") }))),
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Sign out", onclick: async () => { await sb.auth.signOut(); } })));
}
function accountView() {
  return [h("a", { href: "#practices", class: "link", text: "← Practices" }), profilePanel(), membershipPanel(), historyPanel(), signInPanel()];
}

/* ---------- coach tools ---------- */
const stripeUrl = (pi) => "https://dashboard.stripe.com/" + (cfg.stripeMode === "live" ? "" : "test/") + "payments/" + pi;
const pname = (id) => { const p = S.profiles[id]; return p ? ((p.first_name + " " + p.last_name).trim() || p.email) : "Player"; };

function manageBlock(p) {
  const rows = S.coachSignups.filter((s) => s.practice_id === p.id).sort((a, b) => (a.role > b.role ? 1 : a.role < b.role ? -1 : ms(a.created_at) - ms(b.created_at)));
  const noShows = (uid) => S.coachSignups.filter((s) => s.user_id === uid && s.no_show).length;
  const hasAny = rows.length > 0;
  return h("div", { class: "manage" },
    h("div", { class: "row between" }, h("span", { class: "eyebrow", text: "Coach tools" }),
      h("span", { class: "row" },
        h("button", { class: "btn sm", text: "Edit practice", onclick: () => practiceForm(p) }),
        p.cancelled ? h("button", { class: "btn sm", disabled: busy, text: "Reopen", onclick: () => act(() => q(sb.from("practices").update({ cancelled: false }).eq("id", p.id)), "Practice reopened. Signups stay cancelled.") })
          : h("button", { class: "btn sm", disabled: busy, text: "Cancel practice", onclick: () => cancelPractice(p) }),
        !hasAny ? h("button", { class: "btn sm", disabled: busy, text: "Delete", onclick: () => deletePractice(p) }) : null)),
    rows.length ? rows.map((s) => {
      const pr = S.profiles[s.user_id] || {};
      const chip = s.status === "waitlist" ? ["Waitlist", "warn"] : s.status === "pending" ? ["Paying (held)", "warn"] : s.paid_via === "stripe" ? ["Paid " + money(s.amount_cents), "good"] : s.paid_via === "membership" ? ["Member", "blue"] : s.paid_via === "manual" ? ["Marked paid", "good"] : ["Free", "blue"];
      const ns = noShows(s.user_id);
      return h("div", { class: "mrow" },
        h("div", { class: "who" }, h("b", { text: pname(s.user_id) }), h("span", {}, h("span", { class: "chip " + chip[1], text: chip[0] }), " ", h("span", { class: "chip", text: roleName(s.role) }))),
        h("small", { text: [pr.phone, pr.emergency_name ? "Emergency: " + pr.emergency_name + (pr.emergency_relationship ? " (" + pr.emergency_relationship + ")" : "") + (pr.emergency_phone ? " " + pr.emergency_phone : "") : "", pr.usaw_number ? "USAWP " + pr.usaw_number + (pr.usaw_expires ? " exp " + pr.usaw_expires : "") : "", ns ? ns + " no-show" + (ns > 1 ? "s" : "") : ""].filter(Boolean).join(" · ") || pr.email || "" }),
        h("div", { class: "btns" },
          s.status !== "confirmed" ? h("button", { class: "btn sm primary", disabled: busy, text: "Mark paid", onclick: () => act(() => rpc("coach_mark_paid", { p_signup: s.id }), "Marked paid.") }) : null,
          isPast(p) && s.status === "confirmed" ? h("button", { class: "btn sm", disabled: busy, text: s.no_show ? "Undo no-show" : "No-show", onclick: () => act(() => rpc("coach_set_no_show", { p_signup: s.id, p_value: !s.no_show })) }) : null,
          s.stripe_payment_intent ? h("a", { class: "btn sm", href: stripeUrl(s.stripe_payment_intent), target: "_blank", rel: "noopener", text: "Stripe" }) : null,
          !isPast(p) ? h("button", { class: "btn sm", disabled: busy, text: "Remove", onclick: () => removePlayer(s) }) : null));
    }) : h("small", { text: "No signups yet." }));
}
async function removePlayer(s) {
  const paid = s.status === "confirmed" && s.paid_via === "stripe";
  if (!(await ask("Remove " + pname(s.user_id) + "?", "They lose their spot and the next person in line moves up." + (paid ? " Their " + money(s.amount_cents) + " payment is refunded." : ""), "Remove", true))) return;
  act(() => fn("cancel-signup", { signup_id: s.id, force_refund: true }), (r) => r.message || (r.refunded ? "Removed and refunded." : "Removed."));
}
async function cancelPractice(p) {
  if (!(await ask("Cancel this practice?", "Everyone signed up is cancelled. Card payments are refunded and members get the practice back.", "Cancel practice", true))) return;
  act(() => fn("cancel-practice", { practice_id: p.id }), (r) => "Practice cancelled. " + r.refunded + " refund" + (r.refunded === 1 ? "" : "s") + " sent." + (r.failed && r.failed.length ? " " + r.failed.length + " failed; see Needs attention." : ""));
}
async function deletePractice(p) {
  if (await ask("Delete this practice?", "Nobody has signed up, so it is simply removed.", "Delete", true)) act(() => q(sb.from("practices").delete().eq("id", p.id)), "Practice deleted.");
}

function practiceForm(p) {
  const st = S.settings || {}, pad = (n) => String(n).padStart(2, "0");
  const local = (msv) => { const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(msv)).map((x) => [x.type, x.value])); return { date: parts.year + "-" + parts.month + "-" + parts.day, time: parts.hour + ":" + parts.minute }; };
  const v = p ? {
    title: p.title, address: p.address, date: local(p.start).date, from: local(p.start).time, to: local(p.end).time, fc: p.fieldCap, gc: p.goalieCap,
    fee: p.fee == null ? "" : String(p.fee / 100), opens: String(Math.round((p.start - p.opensAt) / 36e5)), cancel: String(Math.round((p.start - p.cancelBy) / 36e5)), note: p.note || "",
  } : { title: st.default_title || "", address: st.default_address || "", date: "", from: "18:45", to: "20:30", fc: st.field_cap || 28, gc: st.goalie_cap || 4, fee: "", opens: "", cancel: "", note: "" };
  const inp = (label, key, type, attrs) => h("label", { class: "f" }, label, h("input", { type: type || "text", value: v[key], id: "p_" + key, oninput: (e) => { v[key] = e.target.value; }, ...(attrs || {}) }));
  const err = h("p", { class: "banner bad", style: "display:none" });
  const venuePick = S.venues.length ? h("label", { class: "f" }, "Venue", h("select", { id: "p_venue", onchange: (e) => { const ve = S.venues.find((x) => x.id === e.target.value); if (ve) { v.title = ve.name; v.address = ve.address; $("#p_title").value = ve.name; $("#p_address").value = ve.address; } } },
    h("option", { value: "", text: "Pick a pool…" }), S.venues.map((ve) => h("option", { value: ve.id, text: ve.name, selected: ve.name === v.title })))) : null;
  const close = modal([h("h3", { text: p ? "Edit practice" : "Add practice" }), venuePick, inp("Title", "title"), inp("Address", "address"),
    h("div", { class: "grid2" }, inp("Date", "date", "date"), h("div", { class: "grid2" }, inp("Start", "from", "time"), inp("End", "to", "time"))),
    h("div", { class: "grid2" }, inp("Field spots", "fc", "number", { min: 0 }), inp("Goalie spots", "gc", "number", { min: 0 })),
    inp("Price ($). Blank uses the drop-in price, " + money(st.drop_in_cents || 0) + "; 0 is free", "fee", "number", { min: 0, step: "0.5" }),
    h("div", { class: "grid2" }, inp("Signups open (hours before). Blank: " + (st.opens_hours || 0), "opens", "number", { min: 0 }), inp("Free cancel until (hours before). Blank: " + (st.cancel_hours || 0), "cancel", "number", { min: 0 })),
    h("label", { class: "f" }, "Coach note", h("textarea", { id: "p_note", oninput: (e) => { v.note = e.target.value; }, text: v.note })), err,
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: p ? "Save changes" : "Add practice", onclick: async () => {
        const start = pacificToUtc(v.date, v.from), end = pacificToUtc(v.date, v.to);
        if (!v.title.trim() || !start || !end || end <= start) { err.textContent = "Add a title, a date, and a start time before the end time."; err.style.display = "block"; return; }
        const hoursBefore = (x) => (String(x).trim() === "" ? null : new Date(start - Math.max(0, +x) * 36e5).toISOString());
        const row = {
          title: v.title.trim(), address: v.address.trim(), starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
          field_cap: Math.max(0, +v.fc || 0), goalie_cap: Math.max(0, +v.gc || 0),
          fee_cents: String(v.fee).trim() === "" ? null : Math.round(Math.max(0, +v.fee) * 100),
          opens_at: hoursBefore(v.opens), cancel_by: hoursBefore(v.cancel), note: v.note.trim(),
        };
        close();
        act(() => q(p ? sb.from("practices").update(row).eq("id", p.id) : sb.from("practices").insert(row)), p ? "Practice updated." : "Practice added.");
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

function coachView() {
  if (!isCoach()) return [h("a", { href: "#practices", class: "link", text: "← Practices" }), h("div", { class: "empty", text: "Coach tools are for coaches." })];
  const st = S.settings || {};
  const d = S.draft && S.draft.kind === "settings" ? S.draft : (S.draft = {
    kind: "settings", drop_in: String((st.drop_in_cents || 0) / 100), opens_hours: st.opens_hours, cancel_hours: st.cancel_hours, hold_minutes: st.hold_minutes,
    promo_hold_minutes: st.promo_hold_minutes, field_cap: st.field_cap, goalie_cap: st.goalie_cap, default_title: st.default_title || "", default_address: st.default_address || "", coachEmail: "",
  });
  const fld = (label, key, type, extra) => h("label", { class: "f" }, label, h("input", { type: type || "text", value: d[key] == null ? "" : d[key], id: "c_" + key, oninput: (e) => { d[key] = e.target.value; }, ...(extra || {}) }));
  const issues = S.refundIssues.map((s) => {
    const p = S.practices.find((x) => x.id === s.practice_id);
    return h("div", { class: "li" }, h("div", {}, h("b", { text: pname(s.user_id) }), h("small", { text: (s.refund_status === "failed" ? "Refund failed" : "Refund not recorded") + " · " + money(s.amount_cents) + (p ? " · " + F(p.start, { month: "short", day: "numeric" }) + " " + p.title : "") })),
      h("a", { class: "btn sm primary", href: stripeUrl(s.stripe_payment_intent), target: "_blank", rel: "noopener", text: "Refund in Stripe" }));
  });
  const holds = S.coachSignups.filter((s) => s.status === "pending");
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("section", { class: "panel" }, h("h2", { text: "Needs attention" }),
      issues.length ? h("div", { class: "list" }, issues) : h("div", { class: "empty", text: "Nothing waiting. Failed refunds show up here." }),
      holds.length ? h("p", { class: "muted", text: holds.length + " spot" + (holds.length === 1 ? " is" : "s are") + " held while players pay. Unpaid holds are released automatically." }) : null,
      issues.length ? h("p", { class: "muted", text: "Refunding in Stripe records it here automatically." }) : null),
    h("section", { class: "panel" }, h("h2", { text: "Practices" }), h("div", { class: "row" }, h("button", { class: "btn primary", text: "Add practice", onclick: () => practiceForm(null) })),
      S.practices.length ? h("div", { class: "list" }, S.practices.filter((p) => !isPast(p)).map((p) => h("div", { class: "li" },
        h("div", {}, h("b", { text: F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " · " + range(p) }), h("small", { text: p.title + " · " + (p.fee == null ? "drop-in price" : p.fee ? money(p.fee) : "free") + (p.cancelled ? " · cancelled" : "") })),
        h("button", { class: "btn sm", text: "Edit", onclick: () => practiceForm(p) })))) : null),
    plansPanel(),
    venuesPanel(),
    h("section", { class: "panel" }, h("h2", { text: "Prices and rules" }),
      h("p", { class: "sub", text: "Changes apply to practices added from now on (prices: to signups from now on)." }),
      h("div", { class: "grid2" }, fld("Drop-in price ($, 0 = free)", "drop_in", "number", { min: 0, step: "0.5" }), fld("Signups open (hours before)", "opens_hours", "number", { min: 0 })),
      h("div", { class: "grid2" }, fld("Free cancellation until (hours before)", "cancel_hours", "number", { min: 0 }), fld("Hold while paying (minutes, at least 35)", "hold_minutes", "number", { min: 35 })),
      h("div", { class: "grid2" }, fld("Waitlist promotion hold (minutes)", "promo_hold_minutes", "number", { min: 31 }), h("div", { class: "grid2" }, fld("Field spots", "field_cap", "number", { min: 0 }), fld("Goalie spots", "goalie_cap", "number", { min: 0 }))),
      h("div", { class: "grid2" }, fld("Default title", "default_title"), fld("Default address", "default_address")),
      h("div", { class: "row end" }, h("button", { class: "btn primary", disabled: busy, text: "Save", onclick: () => act(async () => {
        const n = (x, min) => Math.max(min, Math.round(+x || 0));
        await q(sb.from("settings").update({
          drop_in_cents: Math.round(Math.max(0, +d.drop_in || 0) * 100), opens_hours: n(d.opens_hours, 0), cancel_hours: n(d.cancel_hours, 0),
          hold_minutes: n(d.hold_minutes, 35), promo_hold_minutes: n(d.promo_hold_minutes, 31), field_cap: n(d.field_cap, 0), goalie_cap: n(d.goalie_cap, 0),
          default_title: d.default_title.trim(), default_address: d.default_address.trim(),
        }).eq("id", 1));
        S.draft = null;
      }, "Saved.") }))),
    h("section", { class: "panel" }, h("h2", { text: "Coaches" }), h("p", { class: "sub", text: "Give coach tools to someone who already has an account." }),
      h("div", { class: "grid2" }, fld("Their email", "coachEmail", "email"), h("div", { class: "row", style: "align-items:flex-end" },
        h("button", { class: "btn", disabled: busy, text: "Make coach", onclick: () => act(() => rpc("coach_set_role", { p_email: d.coachEmail, p_role: "coach" }), "Done. They see Coach tools after a refresh.") }),
        h("button", { class: "btn ghost", disabled: busy, text: "Remove coach", onclick: () => act(() => rpc("coach_set_role", { p_email: d.coachEmail, p_role: "player" }), "Coach access removed.") })))),
  ];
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
    S.allPlans.length ? h("div", { class: "list" }, S.allPlans.map((pl) => h("div", { class: "li" },
      h("div", {}, h("b", { text: pl.name + " · " + money(pl.amount_cents) }), h("small", { text: "every " + pl.interval_count + " " + pl.interval + (pl.interval_count > 1 ? "s" : "") + " · " + pl.practices_per_month + " practices a month" + (pl.active ? "" : " · not on sale") })),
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
      const { data, error } = await sb.auth.signUp({ email: d.email.trim(), password: d.password, options: { emailRedirectTo: cfg.siteUrl, data: { first_name: d.first.trim(), last_name: d.last.trim(), full_name: (d.first + " " + d.last).trim() } } });
      if (error) throw error;
      if (!data.session) return "Check your email to confirm your account, then sign in.";
      return "Welcome to SF Tsunami.";
    }
    const { error } = await sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
    if (error) throw new Error(error.message === "Invalid login credentials" ? "That email and password do not match." : error.message);
    return null;
  }, (m) => m);
  return [h("section", { class: "panel auth" },
    h("h2", { text: creating ? "Create account" : "Sign in" }),
    h("p", { class: "sub", text: "Sign up for SF Tsunami practices and pay online." }),
    cfg.google ? h("button", { class: "btn block google", onclick: () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: cfg.siteUrl } }) }, "Continue with Google") : null,
    cfg.google ? h("div", { class: "or", text: "or" }) : null,
    creating ? h("div", { class: "grid2" }, inp("First name", "first", "text", "given-name"), inp("Last name", "last", "text", "family-name")) : null,
    inp("Email", "email", "email", "email"), inp("Password", "password", "password", creating ? "new-password" : "current-password"),
    h("button", { class: "btn primary block", disabled: busy, text: creating ? "Create account" : "Sign in", onclick: submit }),
    h("div", { class: "row between" },
      h("button", { class: "linkish", text: creating ? "I already have an account" : "Create an account", onclick: () => { S.authMode = creating ? "signin" : "signup"; render(); } }),
      !creating ? h("button", { class: "linkish", text: "Forgot password?", onclick: () => act(async () => { if (!d.email.trim()) throw new Error("Enter your email first."); await q(sb.auth.resetPasswordForEmail(d.email.trim(), { redirectTo: cfg.siteUrl })); }, "Check your email for a reset link.") }) : null))];
}
function recoveryDialog() {
  const v = { pw: "" };
  const close = modal([h("h3", { text: "Set a new password" }),
    h("label", { class: "f" }, "New password", h("input", { type: "password", autocomplete: "new-password", oninput: (e) => { v.pw = e.target.value; } })),
    h("div", { class: "row end" }, h("button", { class: "btn primary", text: "Save password", onclick: () => { if (v.pw.length < 8) { toast("Use at least 8 characters.", true); return; } close(); act(() => q(sb.auth.updateUser({ password: v.pw })), "Password saved."); } }))]);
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
      h("span", { class: "n", text: name }), h("span", { class: "tag" + (isCoach() ? " coach" : ""), text: isCoach() ? "Coach" : member ? "Member" : "Drop-in" }), "▾"),
    h("div", { class: "menu" + (S.menu ? " open" : "") }, link("#practices", "Practices"), link("#account", "Account and receipts"), isCoach() ? link("#coach", "Coach tools") : null));
}
function render() {
  if (S.editing) { S.pending = true; return; }
  S.pending = false;
  drawMe();
  const app = $("#app");
  if (!sb) { app.replaceChildren(h("div", { class: "banner bad", text: "This site is not set up yet: add the Supabase URL and anon key to config.js." })); return; }
  if (!S.session) { app.replaceChildren(...authView()); return; }
  if (!S.loaded) { app.replaceChildren(h("div", { class: "empty", text: "Loading practices…" })); return; }
  const v = S.view === "account" ? accountView() : S.view === "coach" ? coachView() : practicesView();
  const y = scrollY;
  app.replaceChildren(...[S.err ? h("div", { class: "banner bad", text: "Could not load everything (" + S.err + "). Check your connection and reload." }) : null, ...v].filter(Boolean));
  if (S.view !== "practices") scrollTo(0, y);
}
function route() { const x = location.hash.slice(1); S.view = ["account", "coach"].includes(x) ? x : "practices"; S.draft = null; render(); }

// Back from Stripe: the webhook confirms the payment a few seconds later, so poll until the database says so.
async function afterCheckout() {
  const u = new URL(location.href);
  const paid = u.searchParams.get("paid"), member = u.searchParams.get("member"), cancelled = u.searchParams.get("checkout");
  if (!paid && !member && !cancelled) return;
  ["paid", "member", "checkout"].forEach((k) => u.searchParams.delete(k));
  history.replaceState(null, "", u.pathname + u.search + u.hash);
  if (cancelled) { toast("Checkout cancelled. Your spot stays held for a little while if you want to pay."); return; }
  S.confirming = { id: paid, kind: member ? "member" : "practice" };
  render();
  for (let i = 0; i < 20; i++) {
    await refresh();
    const done = member ? S.membership && S.membership.active
      : S.myHistory.some((s) => s.id === paid && s.status === "confirmed") || S.payments.some((x) => x.signup_id === paid && x.kind === "refund");
    if (done) break;
    await new Promise((r) => setTimeout(r, i < 5 ? 1500 : 3000));
  }
  const s = S.myHistory.find((x) => x.id === paid);
  S.confirming = null;
  if (member) toast(S.membership && S.membership.active ? "Membership active. Welcome!" : "Still confirming your membership. Refresh in a minute.", !(S.membership && S.membership.active));
  else if (s && s.status === "confirmed") toast("Payment confirmed. You're in!");
  else if (S.payments.some((x) => x.signup_id === paid && x.kind === "refund")) toast("This spot was no longer available when your payment arrived, so it was refunded in full.", true);
  else toast("Still confirming your payment. Refresh in a minute; you will not be charged twice.", true);
  render();
}

async function main() {
  addEventListener("hashchange", route);
  addEventListener("click", () => { if (S.menu) { S.menu = false; drawMe(); } });
  document.addEventListener("focusin", (e) => { if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && e.target.closest("#app")) S.editing = true; });
  document.addEventListener("focusout", (e) => { if (e.target.closest && e.target.closest("#app")) { S.editing = false; if (S.pending) setTimeout(render, 300); } });
  route();
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || /PASTE/.test(cfg.supabaseAnonKey) || !window.supabase) { render(); return; }
  sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange((event, session) => {
    const changed = (S.session && S.session.user.id) !== (session && session.user.id);
    S.session = session;
    if (event === "PASSWORD_RECOVERY") recoveryDialog();
    if (!session) { S.loaded = false; S.me = null; S.membership = null; render(); }
    else if (changed) { S.loaded = false; render(); setTimeout(refresh, 0); }
  });
  await refresh();
  afterCheckout();
  // Refetch every 15 seconds (no realtime needed), but not while someone is typing or a dialog is open.
  setInterval(() => {
    S.now = Date.now();
    if (busy || document.querySelector("#modal .back") || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))) return;
    refresh();
  }, 15000);
}
main();
})();
