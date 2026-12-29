// @ts-check
// The player's schedule: practice cards, booking, paying, cancelling, the waitlist banners, calendar files, the
// install button, and the return from Stripe Checkout. Every booking decision is the database's (claim_spot,
// switch_role, cancel_signup_db, ...); this file shows what it answers.
import { agreementName } from "./account-details.js?v=__BUILD__";
import { client as sb, fn, q, rpc } from "./supabase-client.js?v=__BUILD__";
import {
  ask,
  bookingCloses,
  build,
  busy,
  cfg,
  checkinOpen,
  checkinOpens,
  checkinShown,
  copyText,
  full,
  hasTeams,
  heldNeedsPay,
  hue,
  initials,
  isAdmin,
  isCoachOnly,
  isEvent,
  isIOS,
  isPast,
  isStaff,
  isStaffRole,
  isStandalone,
  label,
  lateOpen,
  leaveFor,
  missingAgreements,
  modal,
  named,
  opensFor,
  pausedNote,
  problemOf,
  refuseIfPaused,
  rel,
  roleName,
  S,
  sessionRevision,
  teamChip,
  tierName,
  toast,
  until,
  what,
  working,
} from "./app-state.js?v=__BUILD__";
import { dismissClubAlert, manageBlock, staffBlock } from "./staff-view.js?v=__BUILD__";
import {
  add,
  countWord,
  dateBox,
  dt,
  F,
  getAppCtx,
  h,
  loading,
  money,
  ms,
  pacificDate,
  plural,
  requiredAgreement,
  tabKeys,
  tm,
  usawPrompting,
  whenText,
} from "./view-helpers.js?v=__BUILD__";

// The app's frozen startup helpers (bound once in app.js via initAppCtx).
const act = (...a) => getAppCtx().act(...a);
const refresh = (...a) => getAppCtx().refresh(...a);
const render = (...a) => getAppCtx().render(...a);
const account = new Proxy({}, { get: (_, k) => getAppCtx().account[k] });

let clubAlerts = [], alertRefreshAt = 0, alertRequest = 0;
export async function syncClubAlerts(force = false) {
  if (!sb || (!force && Date.now() < alertRefreshAt)) return;
  alertRefreshAt = Date.now() + 15_000;
  const request = ++alertRequest;
  try {
    const rows = await q(
      sb.from("club_alerts").select("id,title,pivot_note,pin_until")
        .gte("pin_until", new Date().toISOString()).order("pin_until").order("id"),
    );
    if (request !== alertRequest || JSON.stringify(rows || []) === JSON.stringify(clubAlerts)) return;
    clubAlerts = rows || [];
    render();
  } catch (_) {
    // Keep a currently pinned alert while offline. Its expiry still applies.
  }
}

export function clubAlertsBanner() {
  return clubAlerts.filter((a) => ms(a.pin_until) > Date.now()).map((a) =>
    h(
      "div",
      { class: "banner bad", role: "alert", "data-k": "closure:" + a.id },
      h("strong", { text: a.title }),
      a.pivot_note ? h("span", { text: a.pivot_note }) : null,
      isStaff() ? h("button", { class: "btn sm", text: "Dismiss alert", onclick: () => dismissClubAlert(a.id) }) : null,
    )
  );
}

// Its "You're in!" shows on the practice's card. "show" brings that card into view, when the tap was somewhere else.
function youreIn(signupId, show = false) {
  S.justIn = { id: signupId };
  const at = show && S.practices.find((p) => S.mine[p.id]?.id === signupId);
  if (at && S.view === "practices") S.focus = at.id;
}
async function startCheckout(signupId, practiceId) {
  refuseIfPaused();
  const price = S.prices[practiceId];
  working(price && price.credit >= price.amount ? "Paying with your credit…" : "Opening secure checkout…");
  const r = await fn("create-checkout", { signup_id: signupId });
  if (r.paid) youreIn(signupId);
  if (r.paid) return "Paid from your account credit. You're in."; // 029: no Checkout needed
  return leaveFor(r.url);
}

function claim(p, role, show) {
  act(
    async () => {
      refuseIfPaused();
      const s = await rpc("claim_spot", { p_practice: p.id, p_role: role });
      if (s.status === "pending") return await startCheckout(s.id, p.id);
      if (s.status === "waitlist") {
        return "You're on the " + role + " waitlist. If a spot opens you get first chance at it.";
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
const quietBookingReminders = () => ["break", "social_only"].includes(S.me?.member_status);
function rebook() {
  if (quietBookingReminders()) return null;
  if (S.bookingErrors?.counts || S.bookingErrors?.owed || S.bookingErrors?.prices || S.owed?.length) return null;
  const went = S.myHistory.filter((s) => s.status === "confirmed" && !s.no_show)
    .map((s) => [S.practices.find((p) => p.id === s.practice_id), s]).filter(([p]) => p && !p.cancelled && isPast(p));
  for (const p of S.practices) {
    if (isPast(p) || p.start <= S.now || p.cancelled || isEvent(p) || S.now < opensFor(p) || problemOf(p)) continue;
    // Booked already, waiting, or cancelled: they have made up their mind.
    if (S.myHistory.some((s) => s.practice_id === p.id)) continue;
    const weeksAgo = (n) => {
      const day = new Date(pacificDate(p.start) + "T12:00:00Z");
      day.setUTCDate(day.getUTCDate() - 7 * n);
      return went.filter(([x]) => pacificDate(x.start) === day.toISOString().slice(0, 10));
    };
    const last = weeksAgo(1).find(([x]) => x.title === p.title && x.kind === p.kind);
    if (!last || !weeksAgo(2).length || !weeksAgo(3).length) continue;
    const role = last[1].role, b = build(p);
    if (b[role].taken < b[role].cap) return { p, role, price: priceLine(p, role, b) };
  }
  return null;
}
function rebookRow() {
  const again = rebook();
  if (!again) return null;
  const { p, role, price } = again, day = F(p.start, { weekday: "long" });
  const spot = (p.goalieCap === 0 ? "A spot" : roleName(role)) + " at " + label(p);
  const when = F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " at " + tm(p.start);
  return h(
    "div",
    { class: "need again", "data-k": "again:" + p.id },
    h("div", {}, h("b", { text: "Same as last " + day + "?" }), " ", h("span", { text: spot + ", " + when + "." })),
    h("button", {
      class: "btn sm",
      text: "Book it",
      "aria-label": "Book it: " + spot + ", " + when,
      onclick: async () => {
        const revision = sessionRevision;
        const yes = await ask(
          "Book " + day + "?",
          spot + ", " + when + ". " + (price ? price + "." : ""),
          "Book it",
          false,
          "Not now",
        );
        if (yes && revision === sessionRevision) claim(p, role, true);
      },
    }),
  );
}
// Milestones and the season recap (F47), from my_season: one quiet line at most, and none once the recap was opened.
const RECAP_STORE = "tsunami.recap";
export async function openSeason() {
  const recap = S.season?.recap;
  if (!recap) return;
  try {
    localStorage.setItem(RECAP_STORE, String(recap.season));
  } catch (_) { /* private mode */ }
  try {
    await (await import("./season.js?v=__BUILD__")).seasonRecap(recap);
    render();
  } catch (_) {
    toast("Couldn't load your season. Check your connection and try again.", true);
  }
}
function recapSeen(season) {
  try {
    return localStorage.getItem(RECAP_STORE) === String(season);
  } catch (_) {
    return false;
  }
}
// Booked again after 60 days away (my_season's back): in "You're in!" as it happens, then a quiet line until they've been.
const WELCOME = "It's good to have you in the water again.";
const welcomeBack = () =>
  !!S.season?.back && S.practices.some((p) => !p.cancelled && !isPast(p) && S.mine[p.id]?.status === "confirmed");
function seasonRow() {
  const { milestone, recap } = S.season || {};
  if (welcomeBack()) {
    return S.justIn ? null : h(
      "div",
      { class: "need again", "data-k": "back" },
      h("div", {}, h("b", { text: "Welcome back!" }), " ", h("span", { text: WELCOME })),
    );
  }
  if (milestone) {
    return h(
      "div",
      { class: "need again", "data-k": "milestone" },
      h(
        "div",
        {},
        h("b", { text: "Your " + milestone + "th practice this season." }),
        " ",
        h("span", { text: "Nice work." }),
      ),
    );
  }
  if (!recap?.ready || recap.practices < 3 || recapSeen(recap.season)) return null;
  return h(
    "div",
    { class: "need again", "data-k": "recap" },
    h(
      "div",
      {},
      h("b", { text: "Your " + recap.season + " season." }),
      " ",
      h("span", { text: recap.practices + " practices, and a shareable recap." }),
    ),
    h("button", {
      class: "btn sm",
      text: "See it",
      "aria-label": "See your " + recap.season + " season",
      onclick: openSeason,
    }),
  );
}
// A spot opened for you and your membership, Complimentary plan or a credit covers it: claim it before the window ends.
const claimHeld = (s, show) =>
  act(
    async () => {
      refuseIfPaused();
      await rpc("claim_held_spot", { p_signup: s.id });
      youreIn(s.id, show);
    },
    "You're in.",
    { doing: "Saving your spot…" },
  );
const pay = (s) => act(() => startCheckout(s.id, s.practice_id), (m) => m);
const switchRole = (s) =>
  act(() => {
    refuseIfPaused();
    return rpc("switch_role", { p_signup: s.id });
  }, "Switched to " + (s.role === "goalie" ? "field" : "goalie") + ".");

async function cancelMine(s) {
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
    "The refund amount is unavailable. If you cancel, the club’s cancellation rules will still apply.";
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
// One event per signup. Downloading it again after a coach changes the time updates it (same UID, higher SEQUENCE).
function calEvent(p, s) {
  const url = (cfg.siteUrl || location.origin + location.pathname).replace(/\/$/, "") + "/#practice-" + p.id;
  const role = p.goalieCap === 0
    ? ""
    : "You're signed up as " + (s.role === "goalie" ? "a goalie" : "a field player") + ". ";
  return {
    title: named(p) && p.name ? p.name + " · SF Tsunami" : "SF Tsunami " + what(p) + " · " + p.title,
    start: p.start,
    end: p.end,
    place: [p.title, p.address].filter(Boolean).join(", "),
    details: role + "To cancel or switch, open " + url,
    url,
    uid: s.id + "@" + (location.hostname || "tsunami"),
    seq: Math.floor((ms(p.raw.updated_at) || ms(p.raw.created_at) || 0) / 1000) % 2147483647,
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
function icsFor(p, s) {
  const e = calEvent(p, s);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SF Tsunami//Practice signup//EN",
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
    "DESCRIPTION:" + icsText(e.details),
    "URL:" + e.url,
    "END:VEVENT",
    "END:VCALENDAR",
  ].map(icsFold).join("\r\n") + "\r\n";
}
function downloadIcs(p, s) {
  const url = URL.createObjectURL(new Blob([icsFor(p, s)], { type: "text/calendar" }));
  const a = h("a", { href: url, download: "sf-tsunami-" + pacificDate(p.start) + ".ics" });
  add(document.body, a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function googleCalUrl(p, s) {
  const e = calEvent(p, s);
  return "https://calendar.google.com/calendar/render?" +
    new URLSearchParams({
      action: "TEMPLATE",
      text: e.title,
      dates: icsDate(e.start) + "/" + icsDate(e.end),
      details: e.details,
      location: e.place,
    });
}

let installPrompt = null;
let installedHere = false;

// The browser offers to install the app (Android Chrome), or says it has been installed (main() calls this once).
export function listenForInstall() {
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
}
// In an app installed from the old address (config.js, movedFrom). Browsers there have already been sent on.
function movedNotice() {
  if (!cfg.movedFrom || location.origin !== cfg.movedFrom) return null;
  return h(
    "div",
    { class: "banner info", "data-k": "moved" },
    h("span", {
      text: "Tsunami has a new address: " + new URL(cfg.siteUrl).host +
        ". Open it in your browser, sign in and install it from there, then delete this app. If you use phone alerts, turn them on again in the new one.",
    }),
    h("button", {
      class: "btn sm",
      text: "Copy link",
      onclick: () => copyText(cfg.siteUrl, "Link copied. Paste it into your browser."),
    }),
  );
}
export function installButton() {
  if (installedHere || isStandalone() || (!installPrompt && !isIOS() && !/Android/.test(navigator.userAgent))) {
    return null;
  }
  return h("button", {
    type: "button",
    class: "btn",
    text: "Install Tsunami",
    onclick: async () => {
      if (installPrompt) {
        const prompt = installPrompt;
        installPrompt = null;
        try {
          if ((await prompt.prompt()).outcome === "accepted") installedHere = true;
          render();
          return;
        } catch (_) { /* use the browser menu if the prompt is no longer available */ }
      }
      try {
        (await import("./install-help.js?v=__BUILD__")).installHelp();
      } catch (_) {
        toast("Couldn't load the steps. Check your connection and try again.", true);
      }
    },
  });
}

/* ---------- practices view ---------- */
function openState(p, b) {
  if (p.cancelled) return ["Canceled", "bad"];
  if (isPast(p)) return ["Done", ""];
  if (b.mine === "going") return ["✓ You're in", "good"];
  // As wide as "You're in", so the card keeps its height when the payment comes through.
  if (b.mine === "held" && paymentConfirming(b.me)) return ["Confirming…", "warn"];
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
  if (pr.credit > 0) {
    return money(pr.amount - pr.credit) + " + " + money(pr.credit) + " credit" + (pr.code ? " with " + pr.code : "");
  }
  return money(pr.amount) + (pr.code ? " with " + pr.code : "") +
    (usedUp(pr) ? " · all " + pr.allowance + " used" : " · pay now");
}
// A member past their practices for the month pays the drop-in price; say why, or it looks like the membership stopped.
const usedUp = (pr) => pr && pr.via === "stripe" && pr.allowance != null && pr.used >= pr.allowance;
function tile(p, b, role) {
  const x = b[role], n = x.taken, isFull = n >= x.cap;
  const mineHere = b.me && b.me.role === role;
  const bookingUnavailable = S.bookingErrors?.counts || S.bookingErrors?.owed || S.bookingErrors?.prices;
  const canTap = !bookingUnavailable && (S.now >= opensFor(p) || isAdmin()) && (!isPast(p) || lateOpen(p)) &&
    !p.cancelled && !b.mine && !busy && !problemOf(p) &&
    !(p.start <= S.now && isFull); // 028: no waitlist once it has started
  const price = canTap ? priceLine(p, role, b) : null;
  const inner = [
    h(
      "span",
      { class: "l" },
      h(
        "span",
        {},
        role === "goalie" ? "Goalies" : p.goalieCap === 0 ? "Spots" : "Field",
        mineHere
          ? h("span", { class: "you-tag", text: b.mine === "wait" ? "WAITLIST" : b.mine === "held" ? "HELD" : "YOU" })
          : null,
      ),
      S.bookingErrors?.counts ? h("span", { text: "Availability unavailable" }) : h(
        "span",
        {},
        h("b", { text: n + "/" + x.cap }),
        h("em", {
          text: isFull ? (x.waiting ? " · " + x.waiting + " waiting" : " · full") : " · " + (x.cap - n) + " left",
        }),
      ),
    ),
    S.bookingErrors?.counts ? null : h(
      "span",
      { class: "bar" },
      h("i", { class: isFull ? "full" : "", style: "width:" + (x.cap ? Math.min(100, n / x.cap * 100) : 0) + "%" }),
    ),
    price ? h("span", { class: "price", text: price }) : null,
  ];
  // The button's name starts with what it does, then reads what's on it, so screen readers and voice control both
  // match.
  if (canTap) {
    inner.unshift(
      h("span", {
        class: "sr",
        text: (isFull ? "Join the " + role + " waitlist" : "Reserve a " + role + " spot") + ": ",
      }),
    );
  }
  return h(canTap ? "button" : "div", {
    class: "tile" + (mineHere ? " you" : ""),
    "data-k": "spot:" + p.id + ":" + role,
    onclick: canTap ? () => claim(p, role) : null,
  }, inner);
}
function paidLine(s) {
  if (s.paid_via === "stripe") {
    const pay = S.practicePayments.find((x) =>
      x.signup_id === s.id && x.kind === "drop_in" && x.stripe_id === s.stripe_payment_intent
    );
    return h(
      "div",
      { class: "msg" },
      h("b", { text: "Paid " + money(s.amount_cents) + " ✓" }),
      pay && pay.receipt_url
        ? h("a", { href: pay.receipt_url, target: "_blank", rel: "noopener", text: "Receipt" })
        : "Your receipt is under Account.",
    );
  }
  if (s.paid_via === "membership") return h("div", { class: "msg" }, h("b", { text: "Covered by your membership ✓" }));
  if (s.paid_via === "credit_account") {
    return h(
      "div",
      { class: "msg" },
      h("b", { text: "Paid " + money(s.credit_cents) + " from your account credit ✓" }),
    );
  }
  if (s.paid_via === "manual") return h("div", { class: "msg" }, h("b", { text: "Marked paid by a coach ✓" }));
  if (s.paid_via === "comp") return h("div", { class: "msg" }, h("b", { text: "Complimentary: free for you ✓" }));
  if (s.paid_via === "credit") return h("div", { class: "msg" }, h("b", { text: "Paid with a credit ✓" }));
  if (s.paid_via === "teamup") {
    return h("div", { class: "msg" }, h("b", { text: "Booked in TeamUp ✓" }), "Carried over when the team moved here.");
  }
  return h(
    "div",
    { class: "msg info" },
    h("b", { text: "Free " + what(S.practices.find((x) => x.id === s.practice_id) || {}) }),
  );
}
function paymentConfirming(signup) {
  return S.confirming?.kind === "practice" &&
    (S.confirming.id === (signup.signup_id || signup.id) || S.confirming.id === signup.stripe_session_id);
}

const directionsUrl = (p) =>
  (isIOS() ? "https://maps.apple.com/?daddr=" : "https://www.google.com/maps/dir/?api=1&destination=") +
  encodeURIComponent([p.title, p.address].filter(Boolean).join(", "));
const wave = () => h("div", { class: "wave", "aria-hidden": "true" });
// Just booked, paid for or claimed: good news first, then what people do next.
function justInBlock(p, s) {
  const won = !!s.promoted_at, spot = p.goalieCap === 0 ? "Your spot" : roleName(s.role);
  // The wave rolls once, not again each time the page is drawn.
  S.justIn.shown ??= performance.now();
  return h(
    "div",
    { class: "just-in" + (performance.now() - S.justIn.shown < 1500 ? " new" : ""), "data-k": "just-in" },
    wave(),
    h("h4", { text: won ? "You got the spot!" : "You're in!" }),
    h("p", { text: spot + " at " + label(p) + ", " + F(p.start, { weekday: "long" }) + " at " + tm(p.start) + "." }),
    welcomeBack() ? h("p", { text: "Welcome back! " + WELCOME }) : null,
    s.role === "goalie" ? h("p", { text: "Thank you for playing goalie. We can't play without you." }) : null,
    h(
      "div",
      { class: "acts" },
      h("button", { class: "btn sm", text: "Add to calendar", onclick: () => downloadIcs(p, s) }),
      h("a", { class: "btn sm", href: googleCalUrl(p, s), target: "_blank", rel: "noopener", text: "Google Calendar" }),
      p.address
        ? h("a", { class: "btn sm", href: directionsUrl(p), target: "_blank", rel: "noopener", text: "Directions" })
        : null,
    ),
  );
}
// James's rule: 15 people make a full scrimmage, six in the field and one in goal a side and a rotating referee. Any mix
// counts, since field players can play goal and goalies field. The counts include spots held while people pay, so it
// says "so far". Events and bootcamps aren't scrimmages.
function gameOn(p, b) {
  if (isEvent(p) || p.kind === "bootcamp" || S.bookingErrors?.counts || b.total < 15) return null;
  return h(
    "div",
    { class: "msg game" },
    h("b", { text: "We have enough for a full scrimmage" }),
    b.total + " signed up so far.",
  );
}
// For players with a spot: what to know at this pool, and what the club is working on this month.
function deckNote(p) {
  const { deck_notes: notes, focus } = S.counts[p.id] || {};
  if (!notes && !focus) return null;
  return h(
    "div",
    { class: "msg info", "data-k": "deck:" + p.id },
    notes ? [h("b", { text: "At the pool" }), notes] : null,
    focus ? [h("b", { text: F(p.start, { month: "long" }) + " focus" }), focus] : null,
  );
}
function spotPanel(p, b) {
  const noGoalies = p.goalieCap === 0 && !b.goalie.taken && !b.goalie.waiting;
  const kids = [
    h("div", { class: "eyebrow", text: b.mine ? "Your spot" : "Signups" }),
    h(
      "div",
      { class: "tiles" + (noGoalies ? " one" : "") },
      tile(p, b, "field"),
      noGoalies ? null : tile(p, b, "goalie"),
    ),
  ];
  const pill = (t) => kids.push(h("div", { class: "pill", text: t }));
  if (p.cancelled) {
    pill(p.fee > 0 ? "Canceled · everyone who paid is refunded" : "This " + what(p) + " is canceled");
    return h("div", { class: "spot" }, kids);
  }
  if (isPast(p) && !(lateOpen(p) && (!b.mine || b.mine === "held"))) {
    pill(isEvent(p) ? "Event is over" : "Practice is over");
    return h("div", { class: "spot" }, kids);
  }
  const s = b.me;
  const warn = quietBookingReminders() ? null : S.prices[p.id]?.warning;
  // The expiry warning is fixed by editing the date; the status warning is fixed at USA Water Polo, so no link then.
  if (warn) {
    kids.push(
      h(
        "div",
        { class: "msg warn" },
        h("b", { text: "USA Water Polo" }),
        warn,
        " ",
        usawPrompting(S.me?.usaw_status) ? null : h("a", {
          href: "#account",
          text: "Update your expiration date",
          onclick: /** @type {any} */ (account).startEditing,
        }),
      ),
    );
  }
  if (b.mine === "going") {
    const other = s.role === "goalie" ? "field" : "goalie", justIn = S.justIn?.id === s.id;
    if (justIn) kids.push(justInBlock(p, s)); // under the tiles, so they stay where they were tapped
    kids.push(gameOn(p, b));
    kids.push(deckNote(p));
    kids.push(
      h(
        "div",
        { class: "acts" },
        !S.bookingErrors?.counts && !full(b, other)
          ? h("button", {
            class: "btn sm",
            text: "Switch to " + roleName(other) + " · Free",
            onclick: () => switchRole(s),
          })
          : null,
        h("button", { class: "btn sm out", text: "Cancel spot", onclick: () => cancelMine(b.me) }),
      ),
    );
    kids.push(myCheckinLine(p, s));
    kids.push(paidLine(s));
    kids.push(refundLine(p, s));
    if (!justIn) {
      kids.push(
        h(
          "div",
          { class: "cal" },
          h("span", { text: "Add to calendar: " }),
          h("button", { class: "linkish", text: "Apple or Outlook", onclick: () => downloadIcs(p, s) }),
          " · ",
          h("a", { href: googleCalUrl(p, s), target: "_blank", rel: "noopener", text: "Google" }),
          p.address ? " · " : null,
          p.address ? h("a", { href: directionsUrl(p), target: "_blank", rel: "noopener", text: "Directions" }) : null,
        ),
      );
    }
  } else if (b.mine === "held" && S.bookingErrors?.owed && !paymentConfirming(s)) {
    kids.push(h("button", { class: "btn sm out", text: "Give up spot", onclick: () => cancelMine(s) }));
  } else if (b.mine === "held" && paymentConfirming(s)) {
    kids.push(h("div", { class: "msg info", text: "Waiting for Stripe to confirm this spot’s payment." }));
  } else if (b.mine === "held") {
    const payIt = heldNeedsPay(s), spot = p.goalieCap === 0 ? "spot" : roleName(s.role).toLowerCase() + " spot";
    // 027: while they owe for a session, the database won't let them claim or pay for it: pay what they owe first.
    const owes = (S.owed || []).length > 0, won = s.promoted_at && !owes;
    const left = Math.round((ms(s.hold_expires_at) - S.now) / 60000);
    kids.push(
      h(
        "div",
        { class: "pay" },
        won ? wave() : null,
        h(
          "div",
          { class: "top" },
          h("b", {
            text: owes
              ? "Pay what you owe first"
              : won
              ? "It's your turn!"
              : payIt
              ? "Pay " + money(s.amount_cents)
              : "Claim your spot",
          }),
          h("span", { class: "chip warn", text: s.promoted_at ? "A spot opened for you" : "Held for you" }),
        ),
        h("small", {
          text: "Your " + spot + " is held until " + until(ms(s.hold_expires_at)) + ". " +
            (owes
              ? "Pay what you owe, then " + (payIt ? "pay for" : "claim") + " it before then."
              : (payIt ? "Pay" : "Claim it") + " before then to keep it.") +
            (won && left > 0 && left < 120 ? " That's " + plural(left, "minute") + " from now." : ""),
        }),
        h(
          "div",
          { class: "acts" },
          h("button", { class: "btn sm out", text: "Give up spot", onclick: () => cancelMine(b.me) }),
          owes
            ? payOwedButton()
            : payIt
            ? h("button", { class: "btn sm", text: "Pay " + money(s.amount_cents), onclick: () => pay(s) })
            : h("button", {
              class: "btn sm",
              text: "Claim spot",
              onclick: () => claimHeld(s),
            }),
        ),
      ),
    );
  } else if (b.mine === "wait") {
    kids.push(
      h(
        "div",
        { class: "msg warn" },
        h("b", {
          text: (b.place ? "You are #" + b.place + " on the " : "You are on the ") +
            (p.goalieCap === 0 ? "" : roleName(s.role).toLowerCase() + " ") + "waitlist",
        }),
        waitlistRules(),
        (S.owed || []).length
          ? h("p", {
            class: "owed-note",
            text: "While you owe for a session, open spots go to the next person. Pay what you owe to keep your turn.",
          })
          : null,
      ),
      h(
        "div",
        { class: "acts" },
        h("button", { class: "btn sm out", text: "Leave waitlist", onclick: () => cancelMine(b.me) }),
        (S.owed || []).length ? payOwedButton() : null,
      ),
    );
  } else if (S.bookingErrors?.owed || S.bookingErrors?.prices || S.bookingErrors?.counts) {
    pill("Booking details are unavailable. Try reloading them above.");
  } else if (problemOf(p)) {
    // The database names the first thing missing. A new player usually has several, listed in the banner at the top,
    // so say that here rather than naming one ("Accept the code of conduct" when their details are missing too).
    const pb = /Account page/.test(problemOf(p)) && setupTodo().length > 1
      ? "Finish setting up your account on your Account page first (the steps are listed at the top)."
      : problemOf(p);
    kids.push(
      h(
        "div",
        { class: "pill" },
        pb,
        /Account page/.test(pb) ? [" ", h("a", { href: "#account", text: "Open Account" })] : null,
      ),
    );
    if (/^You owe /.test(pb) && (S.owed || []).length) kids.push(h("div", { class: "acts" }, payOwedButton()));
  } else if (S.now < opensFor(p) && !isAdmin()) {
    pill("Signups open " + dt(opensFor(p)));
  } else {
    const pr = S.prices[p.id];
    const how = !pr
      ? ""
      : pr.via === "stripe"
      ? " and pay " + money(pr.amount) + (pr.code ? " (with your code " + pr.code + ")" : "") +
        (pr.dropins?.used < pr.dropins?.limit
          ? ". It will be drop-in " + (pr.dropins.used + 1) + " of " + pr.dropins.limit + " for new players"
          : "") +
        (usedUp(pr)
          ? ". Your membership's " + pr.allowance + " practices for " + F(p.start, { month: "long" }) + " are used up"
          : "")
      : pr.via === "membership"
      ? " (covered by your membership)"
      : pr.via === "comp"
      ? " (Complimentary)"
      : pr.via === "credit"
      ? " (uses a credit)"
      : " (free)";
    const which = p.goalieCap === 0 ? "Tap Spots" : "Tap Field or Goalies";
    // Say how to book once per list: a card whose hint matches one shown above it on this screen shows none.
    const once = (t) => {
      if (!shownHints.has(t)) {
        shownHints.add(t);
        pill(t);
      }
    };
    if (isPast(p)) once("Went to this? Book it until " + dt(bookingCloses(p)) + ". " + which + how + ".");
    else if (p.start <= S.now) {
      once(
        "It has started. " + which + " to book it" + how +
          (full(b, "field") || full(b, "goalie") ? "; a full list takes no waitlist now." : "."),
      );
    } else {once(
        which + " to " + (full(b, "field") || full(b, "goalie") ? "sign up or join a waitlist" : "reserve your spot") +
          how,
      );}
  }
  return h("div", { class: "spot" }, kids);
}
// Pay what is owed from a practice card: one thing owed opens Checkout, several go to the list at the top.
function payOwedButton() {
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
    onclick: () => {
      if (!S.allNeeds) {
        S.allNeeds = true;
        render();
      }
      const el = document.querySelector(".need.owed");
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        const b = el.querySelector("button");
        if (b) b.focus({ preventScroll: true });
      }
    },
  });
}
// How the waitlist works, from the coaches' settings.
function waitlistRules() {
  const st = S.settings || {}, mins = st.promo_hold_minutes || 30, autoH = st.auto_promote_hours || 0;
  const hhmm = (t) => {
    if (!t) return "";
    const [hh, mm] = t.split(":").map(Number);
    return ((hh % 12) || 12) + (mm ? ":" + String(mm).padStart(2, "0") : "") + (hh < 12 ? " AM" : " PM");
  };
  const quiet = st.quiet_start && st.quiet_end
    ? " The clock pauses overnight (" + hhmm(st.quiet_start) + " to " + hhmm(st.quiet_end) + ")."
    : "";
  const auto = autoH
    ? "If a spot opens more than " + plural(autoH, "hour") +
      " before the start and your membership, Complimentary or a credit covers it, you are signed up automatically. Otherwise you get "
    : "If a spot opens, members are signed up automatically; everyone else gets ";
  return auto + mins + " minutes to claim it" + " (and pay, if it is not covered)." + quiet + " Check back here.";
}
function refundLine(p, s) {
  if (s.paid_via === "teamup") {
    return h(
      "div",
      { class: "msg" },
      h("b", { text: "Can't make it?" }),
      "Cancel so someone else can play" +
        (S.now < p.fullRefundBy ? " (before " + dt(p.fullRefundBy) + " to avoid a late cancel)." : "."),
    );
  }
  const pay = s.paid_via === "stripe";
  if (pay && p.refundPolicy === "none") {
    return h(
      "div",
      { class: "msg warn" },
      h("b", { text: "No refunds for this " + what(p) }),
      "Can't make it? Cancel anyway so someone else can play.",
    );
  }
  if (S.now < p.fullRefundBy) {
    const partial = pay && p.latePct > 0 && p.cancelBy > p.fullRefundBy
      ? " Then " + p.latePct + "% back until " + dt(p.cancelBy) + "."
      : "";
    return h(
      "div",
      { class: "msg" },
      h("b", { text: (pay ? "Full refund" : "Free cancellation") + " until " + dt(p.fullRefundBy) }),
      "Can't make it? Cancel early so someone else can play." + partial,
    );
  }
  if (S.now < p.cancelBy) {
    const head = pay && p.latePct > 0
      ? p.latePct + "% back if you cancel before " + dt(p.cancelBy)
      : s.paid_via === "membership"
      ? "Cancel before " + dt(p.cancelBy) + " to keep the practice in your allowance"
      : "Late cancel window";
    return h(
      "div",
      { class: "msg warn" },
      h("b", { text: head }),
      "Canceling frees your spot for someone on the waitlist.",
    );
  }
  return h(
    "div",
    { class: "msg warn" },
    h("b", { text: "Refunds have ended" }),
    "Canceling now does not refund you, but it frees your spot.",
  );
}
// Small labels under a card's heading: event, who can sign up, refunds, invites.
function tagsLine(p) {
  const t = [];
  if (p.kind !== "practice") {
    t.push([{ event: "Event", olympic_club: "Olympic Club", bootcamp: "Bootcamp" }[p.kind] || p.kind, "blue"]);
  }
  if (p.eligibility === "invite") t.push(["Invite only", "warn"]);
  if (p.eligibility === "tiers") t.push([p.eligibleTiers.map(tierName).join(", ") + " only", "warn"]);
  if (p.refundPolicy === "none") t.push(["No refunds", ""]);
  if (S.invites[p.id]) t.push(["You're invited", "good"]);
  return t.length ? h("div", { class: "tags" }, t.map(([x, c]) => h("span", { class: "chip " + c, text: x }))) : null;
}
function rosterBlock(p, b) {
  const rows = [];
  const row = (x, detail) => {
    // Unlinked TeamUp bookings expose no account ID or private identifying details.
    const key = x.user_id ? "player:" + x.user_id : JSON.stringify(["teamup", x.display_name, x.role, x.created_at]);
    const you = S.session && x.user_id === S.session.user.id ? " (you)" : "";
    return h(
      "div",
      { class: "r", "data-k": key },
      h("span", { text: x.display_name + you }),
      h("span", { text: detail }),
    );
  };
  for (const r of ["field", "goalie"]) {
    for (const x of b[r].going) rows.push(row(x, roleName(r, p) + (x.status === "pending" ? " · paying" : "")));
  }
  for (const r of ["field", "goalie"]) {
    for (const x of b[r].wait) rows.push(row(x, roleName(r, p) + " waitlist #" + x.place));
  }
  return h("div", { class: "roster" }, rows.length ? rows : h("span", { class: "eyebrow", text: "No one yet" }));
}
// The plan in short; it opens practice-plan.js. my_plays leaves out plays the person may not see.
function planBlock(p) {
  const { plays, plans, sessions } = S.plays || {};
  const names = (plans?.[p.id] || []).map((id) => plays.find((x) => x.id === id)?.title).filter(Boolean);
  const session = sessions?.[p.id];
  if ((!names.length && !session) || p.cancelled) return null;
  const today = pacificDate(p.start) === pacificDate(S.now);
  const evening = Number(F(p.start, { hour: "numeric", hourCycle: "h23" })) >= 16;
  const parts = [
    session?.skills.length ? "Focus: " + session.skills.map((x) => x.title).join(", ") : null,
    session?.sets.length
      ? session.sets.length + (session.sets.length > 1 ? " sets and drills" : " set or drill")
      : null,
    names.length ? "Plays: " + names.join(", ") : null,
  ].filter(Boolean);
  return h(
    "a",
    { class: "play-link plan-note", "data-k": "plan:" + p.id, href: "#plan/" + p.id },
    h("b", { text: today ? (evening ? "Plan for tonight" : "Plan for today") : "The plan" }),
    (parts.length ? parts : ["Coach note"]).map((text) => h("small", { text })),
  );
}
// After practice, for a day: one tap for each skill the coach chose.
const focusNeeds = () =>
  S.practices.filter((p) => S.plays?.sessions?.[p.id]?.check).map((p) =>
    need(
      "focus:" + p.id,
      "",
      "How did practice go?",
      "Rate yourself on " + S.plays.sessions[p.id].skills.map((x) => x.title).join(", ") + ".",
      h("a", { class: "btn sm", href: "#plan/" + p.id, text: "Rate" }),
    )
  );

function toggleManage(p) {
  S.manage[p.id] = !S.manage[p.id];
  render();
  if (S.manage[p.id]) refresh();
}

function card(p) {
  const b = build(p), [lab, tone] = openState(p, b), going = S.counts[p.id]?.preview || [];
  const kids = [
    h(
      "div",
      { class: "head" },
      dateBox(p),
      h(
        "div",
        {},
        h("h3", { text: label(p) }),
        h("div", { class: "t", text: whenText(p) }),
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null,
        p.address ? h("div", { class: "a", text: p.address }) : null,
        S.counts[p.id]?.lead_name ? h("div", { class: "a", text: "Led by " + S.counts[p.id].lead_name }) : null,
      ),
      h("span", { class: "chip " + tone, "data-k": "status:" + p.id, text: lab }),
    ),
    tagsLine(p),
    p.note ? h("div", { class: "note" }, h("b", { text: "Coach note" }), p.note) : null,
    planBlock(p),
    h(
      "div",
      { class: "going" },
      going.length
        ? h(
          "span",
          { class: "avs" },
          going.slice(0, 3).map((x) =>
            h("span", {
              class: "av",
              style: "background:" + hue(x.user_id || x.display_name),
              text: initials(x.display_name),
            })
          ),
        )
        : null,
      h("span", { text: S.bookingErrors?.counts ? "Count unavailable" : b.total ? b.total + " going" : "No one yet" }),
      h("button", {
        class: "link",
        "data-k": "roster:" + p.id,
        text: S.open[p.id] ? "Hide roster ⌃" : "See roster ⌄",
        "aria-expanded": String(!!S.open[p.id]),
        onclick: () => {
          S.open[p.id] = !S.open[p.id];
          render();
          if (S.open[p.id]) refresh({ updateRoster: true });
        },
      }),
    ),
  ];
  if (S.open[p.id]) {
    kids.push(
      Object.hasOwn(S.roster, p.id) ? rosterBlock(p, b) : h(
        "div",
        { class: "roster", role: "status" },
        S.bookingErrors?.rosters
          ? "Couldn't load the roster. Check your connection and try again."
          : loading("Loading the roster…"),
        S.bookingErrors?.rosters
          ? h("button", { class: "btn sm", text: "Retry roster", onclick: () => refresh({ updateRoster: true }) })
          : null,
      ),
    );
  }
  kids.push(spotPanel(p, b));
  if (isStaff() && checkinShown(p)) {
    kids.push(
      h(
        "div",
        { class: "going ci-open" },
        h("a", {
          class: "btn sm dark",
          href: "#checkin/" + p.id,
          text: checkinOpen(p) ? "Open check-in" : "Teams and check-in",
        }),
        h("small", {
          class: "muted",
          text: S.now < checkinOpens(p)
            ? "Check-in opens " + tm(checkinOpens(p))
            : isPast(p)
            ? "Fix check-ins until a day after"
            : "Check-in is open",
        }),
      ),
    );
  }
  if (isAdmin()) {
    kids.push(
      h(
        "div",
        { class: "going" },
        h("button", {
          class: "link",
          "data-k": "manage:" + p.id,
          text: S.manage[p.id] ? "Close coach tools ⌃" : "Coach tools ⌄",
          "aria-expanded": String(!!S.manage[p.id]),
          onclick: () => toggleManage(p),
        }),
      ),
    );
    if (S.manage[p.id]) {
      kids.push(
        S.managedPractices.includes(p.id)
          ? manageBlock(p)
          : h("div", { class: "manage", text: "Loading coach tools…" }),
      );
    }
  } else if (isCoachOnly()) {
    kids.push(
      h(
        "div",
        { class: "going" },
        h("button", {
          class: "link",
          "data-k": "manage:" + p.id,
          text: S.manage[p.id] ? "Close roster and attendance ⌃" : "Roster and attendance ⌄",
          "aria-expanded": String(!!S.manage[p.id]),
          onclick: () => toggleManage(p),
        }),
      ),
    );
    if (S.manage[p.id]) {
      kids.push(
        S.managedPractices.includes(p.id) ? staffBlock(p) : h("div", { class: "manage", text: "Loading the roster…" }),
      );
    }
  }
  return h("article", { class: "card" + (isPast(p) ? " past" : ""), id: "p-" + p.id }, kids);
}

// A practice that hasn't opened for signups, with nothing on it for this player: one short row, not a full card, so the
// next week isn't buried under twelve weeks of cards. Coaches keep full cards (they add players and edit).
const notOpenYet = (p) =>
  !isStaff() && !isPast(p) && S.now < opensFor(p) && !S.mine[p.id] && !S.invites[p.id] &&
  !(S.counts[p.id]?.preview || []).length &&
  !(S.counts[p.id]?.field_waitlist || S.counts[p.id]?.goalie_waitlist);
// The short row: date, name, time, and one line under it. Also used for the schedule people see before signing in.
export function shortCard(p, chip, line) {
  return h(
    "article",
    { class: "card short", id: "p-" + p.id },
    h(
      "div",
      { class: "head" },
      dateBox(p),
      h(
        "div",
        {},
        h("h3", { text: label(p) }),
        h("div", { class: "t", text: whenText(p) }),
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null,
        ...[].concat(line || []).map((l) => h("div", { class: "a", text: l })),
      ),
      h("span", { class: "chip " + chip[1], "data-k": "status:" + p.id, text: chip[0] }),
    ),
  );
}
function laterRow(p) {
  return shortCard(
    p,
    p.cancelled ? ["Canceled", "bad"] : ["Opens in " + rel(opensFor(p)), ""],
    p.cancelled
      ? "This " + what(p) + " is canceled."
      : "Signups open " + dt(opensFor(p)) + "." + (p.note ? " Coach note: " + p.note : ""),
  );
}

// What is happening, with nothing to do about it.
function statusBanners() {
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
const owedNeeds = () =>
  (S.owed || []).filter((o) => !paymentConfirming(o)).map((o, i) =>
    need(
      "owed:" + o.signup_id,
      "bad owed",
      "You owe " + money(o.amount) + ".",
      i ? "For " + o.label + "." : "A coach added you to " + o.label + ". Pay it to sign up for more.",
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
      h("button", {
        class: "btn sm",
        text: "See it",
        onclick: () => {
          S.tab = "all";
          render();
          const el = document.getElementById("p-" + p.id);
          if (el) el.scrollIntoView({ behavior: "smooth" });
        },
      }),
    )
  );
function needsYou() {
  const steps = setupSteps();
  // The welcome back card (lifecycle.js) already lists the agreements.
  const todo = steps.filter((x) => !x.done && !(S.lifecycle?.back && x.section === "agreements"));
  const rows = [
    ...heldNeeds(),
    ...owedNeeds(),
    ...membershipNeeds(),
    ...(todo.length && isFirstRun()
      ? [firstRun(steps)]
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
    ...S.agreements.filter(requiredAgreement).map((a) => ({
      section: "agreements",
      name: "Agree to the " + agreementName(a),
      done: !missing.includes(a),
      button: () => toAccount("agreements", "Read", agreementName(a)),
    })),
  ];
}
const setupTodo = () => setupSteps().filter((x) => !x.done);
// Someone who finished setting up before a new version of an agreement came out has only that left: no checklist.
function isFirstRun() {
  if (S.myHistory.length) return false;
  const confirmed = S.me.profile_confirmed_at;
  return !confirmed || missingAgreements().some((a) => ms(a.published_at) <= ms(confirmed));
}
// The first-run checklist: every step on one card, done or not.
function firstRun(steps) {
  const all = [{ name: "Create your account", done: true }, ...steps];
  return h(
    "div",
    { class: "first-steps", id: "first-run" },
    h("h3", {
      text: (S.teamupLinked ? "Before you sign up here: " : "Before your first practice: ") +
        all.filter((x) => x.done).length + " of " + all.length + " done",
    }),
    h(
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
    ),
  );
}
// The booking hints already shown on the schedule being drawn (see spotPanel).
const shownHints = new Set();
export function practicesView() {
  shownHints.clear();
  const practices = isStaff() ? S.practices : S.practices.filter((p) => !p.cancelled);
  const up = practices.filter((p) => !isPast(p)), past = practices.filter(isPast).reverse();
  const mineOf = (p) => !!S.mine[p.id] || S.myHistory.some((s) => s.practice_id === p.id && s.status === "confirmed");
  // Supabase signs out a user who has an authenticator app but does not enter its code within 15 minutes of signing in
  // (Authentication, Multi-Factor, "Limit duration of AAL1 sessions"), so say so.
  const lock = isStaffRole() && !isStaff()
    ? h(
      "div",
      { class: "banner" },
      h("span", {
        text: S.aalNext === "aal2"
          ? "Enter your two-step code to open coach tools. Do it within 15 minutes of signing in, or you will be signed out. "
          : "Coach tools are locked until you finish two-step sign-in. ",
      }),
      h("a", { href: "#coach", text: "Open coach tools" }),
    )
    : null;
  const tabs = h(
    "div",
    { class: "tabs", role: "tablist", "aria-label": "Which practices", onkeydown: tabKeys },
    ["all", "mine"].map((t) =>
      h("button", {
        role: "tab",
        "data-k": "practice-tab:" + t,
        "aria-selected": S.tab === t,
        text: t === "all" ? "All" : "Mine",
        onclick: () => {
          S.tab = t;
          render();
        },
      })
    ),
  );
  const install = installButton();
  const missingDetails = Object.entries({ owed: "outstanding payments", prices: "prices", counts: "availability" })
    .filter(([key]) => S.bookingErrors?.[key]).map(([, label]) => label);
  const bookingWarning = missingDetails.length
    ? h(
      "div",
      { class: "banner", "data-k": "booking-load-error" },
      h("span", { text: "Couldn't load " + missingDetails.join(", ") + "." }),
      h("button", { class: "btn sm", text: "Reload booking details", onclick: () => refresh({ replace: true }) }),
    )
    : null;
  const out = [
    lock,
    movedNotice(),
    bookingWarning,
    ...statusBanners(),
    ...(S.news?.() || []),
    ...(S.lifecycle?.view() || []),
    needsYou(),
    rebookRow(),
    seasonRow(),
    install ? h("div", { class: "practice-tabs" }, tabs, install) : tabs,
  ];
  const list = S.tab === "all" ? up : up.filter(mineOf);
  out.push(h("div", { class: "eyebrow", text: S.tab === "all" ? "Upcoming" : "You're signed up for" }));
  if (list.length) out.push(...list.map((p) => (notOpenYet(p) ? laterRow(p) : card(p))));
  else {out.push(h(
      "div",
      { class: "empty" },
      S.tab === "all"
        ? (isAdmin() ? "No practices yet. Add one in Coach tools." : "No practices up yet. Check back soon.")
        : "You're not signed up for anything yet. Pick a practice under All.",
    ));}
  // 028: sessions that ended in the last 3 days, which the player can still book (or is paying for).
  const late = past.filter((p) => lateOpen(p) && (!S.mine[p.id] || S.mine[p.id].status === "pending"));
  if (S.tab === "all" && late.length) {
    out.push(h("div", { class: "eyebrow", text: "Book a session you went to" }));
    out.push(...late.map(card));
  }
  const rest = S.tab === "all" ? past.filter((p) => !late.includes(p)) : past;
  const pl = S.tab === "all" ? rest.slice(0, isStaff() ? rest.length : 3) : rest.filter(mineOf);
  if (pl.length) {
    out.push(h("div", { class: "eyebrow", text: "Past" }));
    out.push(...pl.map(card));
  }
  return out;
}

// A player's own signup: their cap colour, and checking themselves in with the pool code.
function myCheckinLine(p, s) {
  const canSelf = !s.checked_in_at && S.now >= checkinOpens(p) && S.now <= p.end;
  const showTeam = hasTeams(p) && s.role !== "goalie" && (s.team || checkinShown(p));
  if (!showTeam && !s.checked_in_at && !canSelf) return null;
  return h(
    "div",
    { class: "acts myci" },
    showTeam ? teamChip(s.team, "Your team · ") || h("span", { class: "chip", text: "Not assigned yet" }) : null,
    s.checked_in_at ? h("span", { class: "chip good", text: "Checked in " + tm(ms(s.checked_in_at)) }) : null,
    canSelf ? h("button", { class: "btn sm", text: "I'm here", onclick: () => selfCheckIn(p) }) : null,
  );
}
function selfCheckIn(p) {
  const v = { code: "" };
  const go = () => {
    close();
    act(
      () => rpc("self_check_in", { p_practice: p.id, p_code: v.code }),
      "You're checked in. Have a good " + what(p) + "!",
    );
  };
  const close = modal([
    h("h3", { text: "Check in" }),
    h("p", { class: "muted", text: "Enter the 4-digit code from the coach's check-in screen." }),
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
// The Pay link in a coach's message or email: /?pay=<signup>. It survives signing in, then opens Checkout.
let payChecked = false;
// A new sign-in may pay from the link again.
export const forgetPayLink = () => {
  payChecked = false;
};
export function payFromLink() {
  const u = new URL(location.href), id = u.searchParams.get("pay");
  if (id) {
    try {
      localStorage.setItem("tsunami.pay", id);
    } catch (_) { /* private mode */ }
    u.searchParams.delete("pay");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
  }
  if (!S.session || S.readyScreen !== "practices" || S.err?.screen === "practices" || payChecked) return;
  let want = id;
  try {
    want = want || localStorage.getItem("tsunami.pay");
    localStorage.removeItem("tsunami.pay");
  } catch (_) { /* private mode */ }
  if (!want) return;
  payChecked = true;
  if ((S.owed || []).some((o) => o.signup_id === want)) act(() => startCheckout(want), (r) => r);
  else toast("Nothing to pay here. It's already paid, or the link was for another account.");
}
// Back from Stripe: poll the purchase itself. A signup payment may be for an old session that is no longer on screen.
export async function afterCheckout() {
  const u = new URL(location.href);
  const paid = u.searchParams.get("paid"), cancelled = u.searchParams.get("checkout");
  let member = u.searchParams.get("member"), pack = u.searchParams.get("pack");
  const uid = S.session?.user.id, revision = sessionRevision;
  const current = () => revision === sessionRevision;
  if (!uid || (!paid && !member && !cancelled && !pack)) return;
  if (pack === "paid" || member === "1") {
    if (pack === "paid") {
      u.searchParams.delete("pack");
      pack = null;
    }
    if (member === "1") {
      u.searchParams.delete("member");
      member = null;
    }
    history.replaceState(null, "", u.pathname + u.search + u.hash);
    if (!pack && !member && !paid && !cancelled) {
      toast("That link is too old to confirm a payment. Your Account page shows what you've paid.", true);
      return;
    }
  }
  if (cancelled && !pack) {
    u.searchParams.delete("checkout");
    history.replaceState(null, "", u.pathname + u.search + u.hash);
    toast("No payment taken. We'll hold your spot a little longer: tap Pay when you're ready.");
    return;
  }

  if (pack) {
    S.confirming = { id: pack, kind: "pack" };
    render();
  } else {
    S.confirming = { id: member || paid, kind: member ? "member" : "practice" };
    render();
  }

  let result = null;
  for (let i = 0; i < (pack ? 10 : 20) && current(); i++) {
    if (pack) {
      const status = await rpc("checkout_status", { p_kind: "pack", p_ref: pack }).catch(() => null);
      if (status?.status === "confirmed") {
        result = "pack";
        break;
      }
      if (["refunded", "failed", "refund_failed"].includes(status?.status)) {
        result = status.status;
        break;
      }
    } else if (member) {
      const status = await rpc("checkout_status", { p_kind: "membership", p_ref: member }).catch(() => null);
      if (status?.status === "confirmed") {
        result = "member";
        break;
      }
      if (["refunded", "partially_refunded", "failed", "refund_failed"].includes(status?.status)) {
        result = status.status;
        break;
      }
    } else {
      const status = await rpc("checkout_status", { p_kind: "practice", p_ref: paid }).catch(() => null);
      if (status?.status === "confirmed") {
        result = status.owed || (S.owed || []).some((o) => o.signup_id === paid) ? "owed" : "confirmed";
        break;
      }
      if (status?.status === "refunded") {
        result = status.full ? "refunded" : "partially_refunded";
        break;
      }
      if (status?.status === "refund_failed") {
        result = "refund_failed";
        break;
      }
      if (status?.status === "failed") {
        result = "not_confirmed";
        break;
      }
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
  const booked = result === "confirmed" && Object.values(S.mine).find(paymentConfirming);
  S.confirming = null;
  if (booked) youreIn(booked.id, true);
  await refresh({ replace: true });
  if (!current()) return;
  if (result === "refund_failed") {
    toast(
      "We took your payment but the refund didn't go through. Email secretary@tsunamipolo.org before you pay again.",
      true,
    );
  } else if (pack && result === "pack") toast("Your bootcamp pack is ready. Go book a session.");
  else if (pack && result === "refunded") {
    toast(
      "That pack was gone by the time your payment arrived, so we refunded it. You can still book sessions one at a time.",
      true,
    );
  } else if (pack && result === "failed") toast("Your pack didn't go through. Try again from your Account page.", true);
  else if (pack) toast("Still confirming your pack. Refresh in a minute; you won't be charged twice.", true);
  else if (result === "member") toast("Your membership is on. Welcome! Go book a practice.");
  else if (result === "owed") toast("Got it, thank you! That one's paid.");
  else if (result === "confirmed") toast("You're in! See you at the pool.");
  else if (member && result === "failed") {
    toast("Your membership payment didn't go through. Try again from your Account page.", true);
  } else if (member && result === "refunded") {
    toast("We refunded your membership payment. Your Account page has the details.", true);
  } else if (member && result === "partially_refunded") {
    toast("We refunded part of your membership payment. Your Account page has the details.", true);
  } else if (result === "refunded") {
    toast(
      "That spot was gone by the time your payment arrived, so we refunded you in full. Pick another practice, or join the waitlist.",
      true,
    );
  } else if (result === "partially_refunded") {
    toast(
      "That spot was gone, and only part of your payment came back. Email secretary@tsunamipolo.org and we'll fix it.",
      true,
    );
  } else if (result === "not_confirmed") {
    toast(
      "We couldn't confirm that spot. Your Account page shows whether you paid and what you're signed up for.",
      true,
    );
  } else {toast(
      member
        ? "Still confirming your membership. Refresh in a minute; you won't be charged twice."
        : "Still confirming your payment. Refresh in a minute; you won't be charged twice.",
      true,
    );}
}
