// @ts-check
// The player's schedule: the list of practices, club alerts, booking again, the season note, the install button, and the
// return from Stripe Checkout. The cards are in practice-card.js, and what a tap does is in booking.js.
import {
  APP_NAME,
  ask,
  build,
  cfg,
  checkinOpen,
  copyText,
  featureOn,
  isAdmin,
  isEvent,
  isIOS,
  isPast,
  isStaff,
  isStaffRole,
  isStandalone,
  label,
  lateOpen,
  opensFor,
  problemOf,
  roleName,
  S,
  sectionName,
  sessionRevision,
  toast,
} from "./app-state.js?v=__BUILD__";
import {
  claim,
  isFirstRun,
  needsYou,
  paymentConfirming,
  quietBookingReminders,
  startCheckout,
  statusBanners,
  WELCOME,
  welcomeBack,
  youreIn,
} from "./booking.js?v=__BUILD__";
import {
  canceledRow,
  card,
  laterRow,
  lostSpot,
  nextCard,
  notOpenYet,
  priceLine,
  refundWaiting,
  rowCard,
  shownHints,
} from "./practice-card.js?v=__BUILD__";
import { dismissClubAlert } from "./staff-view.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { F, getAppCtx, h, ms, pacificDate, tabKeys, tm } from "./view-helpers.js?v=__BUILD__";

// The app's frozen startup helpers (bound once in app.js via initAppCtx).
const act = (...a) => getAppCtx().act(...a);
const refresh = (...a) => getAppCtx().refresh(...a);
const render = (...a) => getAppCtx().render(...a);

let clubAlerts = [], alertRefreshAt = 0, alertRequest = 0;
export async function syncClubAlerts(force = false) {
  if (!S.session) return void (clubAlerts = []); // for people who have signed in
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
  if (!S.session) return []; // the ones read before someone signed out may still be here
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
// For a day after a practice, next week's at the same time and pool is offered without the three weeks.
const DAY = 864e5;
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
    if (!last) continue;
    const justWent = S.now - last[0].end < DAY && tm(last[0].start) === tm(p.start);
    if (!justWent && (!weeksAgo(2).length || !weeksAgo(3).length)) continue;
    const role = last[1].role, b = S.teamup?.url ? S.teamup.counts(p.id, build(p)) : build(p);
    // While TeamUp has the signups, only someone who can sign up from here is asked, and TeamUp has the price.
    if (S.teamup?.url && !(S.teamup.live(p.id) && S.teamup.canTap(p, false))) continue;
    if (b[role].taken < b[role].cap) {
      return { p, role, justWent, price: S.teamup?.url ? null : priceLine(p, role, b) };
    }
  }
  return null;
}
// For the person who led a practice, and admins: someone who had a spot didn't check in, so were they there?
const confirmRows = () =>
  (S.toConfirm || []).filter((x) => x.remind && S.practices.some((p) => p.id === x.practice_id)).map((x) =>
    h(
      "div",
      { class: "need again", "data-k": "confirm:" + x.practice_id },
      h(
        "div",
        {},
        h("b", { text: "Confirm who came on " + F(ms(x.starts_at), { weekday: "long" }) + "." }),
        " ",
        h("span", { text: (x.missing === 1 ? "1 person" : x.missing + " people") + " didn't check in." }),
      ),
      h("a", { class: "btn sm", href: "#checkin/" + x.practice_id, text: "Confirm" }),
    )
  );
/** After a practice they had a spot in: a stretch for the pool deck, and a longer one for once they're home. */
function stretchRow() {
  const p = S.practices.find((p) =>
    !p.cancelled && !isEvent(p) && S.now > p.end - 10 * 6e4 && S.now < p.end + 5 * 36e5 && S.stretched !== p.id &&
    S.myHistory.some((s) => s.practice_id === p.id && s.status === "confirmed" && !s.no_show)
  );
  if (!p) return null;
  const deck = S.now < p.end + 30 * 6e4;
  return h(
    "div",
    { class: "need again", "data-k": "stretch:" + p.id },
    h(
      "div",
      {},
      h("b", { text: deck ? "Stretch before you leave" : "Stretch after practice" }),
      deck ? "Wring Out takes 8 minutes on the pool deck." : "Long and Loose takes 15 minutes at home.",
    ),
    h("a", {
      class: "btn sm",
      href: "#at-home/" + (deck ? "wring" : "loose"),
      text: "Open the stretch",
      onclick: () => S.stretched = p.id,
    }),
  );
}
function rebookRow() {
  const again = rebook();
  if (!again) return null;
  const { p, role, justWent, price } = again, day = F(p.start, { weekday: "long" });
  const spot = (p.goalieCap === 0 ? "A spot" : roleName(role)) + " at " + label(p);
  const when = F(p.start, { weekday: "short", month: "short", day: "numeric" }) + " at " + tm(p.start);
  return h(
    "div",
    { class: "need again", "data-k": "again:" + p.id },
    h(
      "div",
      {},
      h("b", { text: (justWent ? "Same time next " : "Same as last ") + day + "?" }),
      " ",
      h("span", { text: spot + ", " + when + "." }),
    ),
    h("button", {
      class: "btn sm",
      text: "Book it",
      "aria-label": "Book it: " + spot + ", " + when,
      onclick: async () => {
        const revision = sessionRevision;
        // Nothing to pay means one tap is enough: it can be canceled for a full refund.
        const covered = !S.teamup?.url && ["membership", "free", "comp", "credit"].includes(S.prices[p.id]?.via);
        const yes = (justWent && covered) || await ask(
          "Book " + day + "?",
          spot + ", " + when + ". " + (price ? price + "." : ""),
          "Book it",
          false,
          "Not now",
        );
        if (!yes || revision !== sessionRevision) return;
        if (S.teamup?.url) S.teamup.book(p.id, role, true);
        else claim(p, role, true);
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
// The poster for every 100 practices. Someone already past 100 gets the line once; Account keeps the button.
const HUNDRED_STORE = "tsunami.hundred";
export async function openHundred() {
  const hundred = S.season?.hundred;
  if (!hundred) return;
  try {
    localStorage.setItem(HUNDRED_STORE, String(hundred.practices));
  } catch (_) { /* private mode */ }
  const { first_name: first, last_name: last } = S.me;
  try {
    await (await import("./season.js?v=__BUILD__")).hundredPoster(hundred, first + (last ? " " + last[0] + "." : ""));
    render();
  } catch (_) {
    toast("Couldn't load your poster. Check your connection and try again.", true);
  }
}
function hundredSeen(practices) {
  try {
    return localStorage.getItem(HUNDRED_STORE) === String(practices);
  } catch (_) {
    return false;
  }
}
function recapSeen(season) {
  try {
    return localStorage.getItem(RECAP_STORE) === String(season);
  } catch (_) {
    return false;
  }
}
// Practices this season. Lifetime ones are a card with a narwhal (seasonal.js), which this line gives way to.
const MILESTONES = {
  5: "Back in the habit.",
  10: "Your towel hasn't been dry in weeks.",
  25: "Save some practices for the rest of us.",
  50: "This is a lifestyle now.",
  75: "Chlorine is your signature scent.",
  100: "Two a week. Unhinged. We love it.",
  150: "Three a week. Do you have a job?",
  200: "Blink twice if you need a ride home.",
};
function seasonRow() {
  const { milestone, recap } = S.season || {};
  if (welcomeBack()) {
    return S.justIn ? null : h(
      "div",
      { class: "need again", "data-k": "back" },
      h("div", {}, h("b", { text: "Welcome back!" }), " ", h("span", { text: WELCOME })),
    );
  }
  if (S.season?.lifetime) return null;
  if (milestone) {
    return h(
      "div",
      { class: "need again", "data-k": "milestone" },
      h(
        "div",
        {},
        h("b", { text: "Your " + milestone + "th practice this season." }),
        " ",
        h("span", { text: MILESTONES[milestone] || "Nice work." }),
      ),
    );
  }
  if (!recap?.ready || recap.practices < 3 || recapSeen(recap.season)) return hundredRow();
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

function hundredRow() {
  const practices = S.season?.hundred?.practices;
  if (!practices || hundredSeen(practices)) return null;
  return h(
    "div",
    { class: "need again", "data-k": "hundred" },
    h(
      "div",
      {},
      h("b", { text: "You've reached " + practices + " practices." }),
      " ",
      h("span", { text: "There's a poster for that." }),
    ),
    h("button", { class: "btn sm", text: "See poster", onclick: openHundred }),
  );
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
        ". Open it in your browser, sign in and install it from there, then delete this app. If you use notifications, turn them on again in the new one.",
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
    text: "Install " + APP_NAME,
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
export async function readClubEvents(settings) {
  if (!featureOn("club_events", settings)) return { nextClubEvent: null, splish: null };
  // The feed is ordered by start time. Keep only the information the Practices card uses.
  const events = await rpc("club_events_feed").catch(() => []);
  const card = (/** @type {any} */ e) =>
    e
      ? {
        title: e.title,
        starts_at: e.starts_at,
        ends_at: e.ends_at,
        place: e.place,
        count: e.count,
        link_url: e.link_url,
      }
      : null;
  const on = (events || []).filter((e) => !e.cancelled && ms(e.ends_at) > S.now);
  return {
    nextClubEvent: card(on.find((e) => ms(e.starts_at) > S.now)),
    splish: card(on.find((e) => /splish/i.test(e.title))),
  };
}

function nextClubEventRow(seasonal) {
  const event = S.nextClubEvent, start = ms(event?.starts_at);
  if (!event || !featureOn("club_events") || start <= S.now) return null;
  if (seasonal.some((c) => c.id === "splish-card") && event.starts_at === S.splish?.starts_at) return null;
  return h(
    "div",
    { class: "need again", id: "next-club-event" },
    h(
      "div",
      {},
      h("b", { text: event.title }),
      " ",
      h("span", {
        text: "Team event, " + F(start, { weekday: "short", month: "short", day: "numeric" }) + ", " + tm(start) +
          (event.place ? " at " + event.place : "") + (event.count ? ". " + event.count + " going." : "."),
      }),
    ),
    h("a", { class: "btn sm", href: "#events", text: "See it", "aria-label": "See it: " + event.title }),
  );
}

const FIRST_FEW = 3;
// Every section starts with its name over its drawing. Here it's a low one, so the first practice stays in view.
const practicesTop = (fresh) =>
  h(
    "div",
    { class: "section-top practices low", id: fresh ? "first-welcome" : null },
    h("h2", { class: "page-title" }, "Practices ", sectionName("practices")),
    fresh ? h("p", { text: "Welcome to Tsunami. We're an LGBTQ+ water polo team, and we're glad you're here." }) : null,
  );

// ifNew draws the "If you're new" cards (sign-in-view.js). It comes from app.js, because that file loads this one.
/** @param {(faces?: any) => any[]} ifNew */
export function practicesView(ifNew) {
  shownHints.clear();
  // Players see a canceled practice only if they had a spot in it: until it would have ended, or their refund arrives.
  const practices = isStaff() ? S.practices : S.practices.filter((p) => {
    const lost = lostSpot(p);
    return !p.cancelled || (lost && (!isPast(p) || refundWaiting(lost)));
  });
  const up = practices.filter((p) => !isPast(p)), past = practices.filter(isPast).reverse();
  const mineOf = (p) =>
    !!S.mine[p.id] || !!lostSpot(p) || S.myHistory.some((s) => s.practice_id === p.id && s.status === "confirmed");
  // Supabase signs out a user who has an authenticator app but does not enter its code within 15 minutes of signing in
  // (Authentication, Multi-Factor, "Limit duration of AAL1 sessions"), so say so.
  const lock = isStaffRole() && !isStaff()
    ? h(
      "div",
      { class: "banner" },
      h("span", {
        text: S.aalNext === "aal2"
          ? "Enter your two-step code to open Club tools. Do it within 15 minutes of signing in, or you will be signed out. "
          : "Club tools are locked until you finish two-step sign-in. ",
      }),
      h("a", { href: "#coach", text: "Open Club tools" }),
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
  const seasonal = S.seasonal?.cards(openHundred) || [];
  // Someone who has never booked: the practices come first, then what they need before getting in the water.
  const fresh = !isStaffRole() && !S.teamupLinked && !S.myHistory.length && !Object.keys(S.mine).length &&
    S.tab === "all" && !S.focus && (S.came === 0 || (!!S.me && !S.came && isFirstRun()));
  const needs = needsYou();
  // One notice, plus pinned news and an event this week.
  const news = S.news?.() || [], event = nextClubEventRow(seasonal);
  const soon = event && ms(S.nextClubEvent.starts_at) < S.now + 7 * DAY;
  const notice = soon ? event : news.length ? null : S.superlatives?.() || event;
  const out = [
    lock,
    movedNotice(),
    bookingWarning,
    ...statusBanners(),
    practicesTop(fresh),
    ...(fresh ? [] : [
      ...news,
      ...(S.lifecycle?.view() || []),
      ...confirmRows(),
      needs,
      stretchRow(),
      rebookRow(),
      seasonRow(),
      ...seasonal,
      notice,
      install ? h("div", { class: "practice-tabs" }, tabs, install) : tabs,
    ]),
  ];
  // Under Mine, canceled ones come after what the player is signed up for.
  const lost = S.tab === "mine" && !isStaff() ? up.filter((p) => p.cancelled) : [];
  const list = S.tab === "all" ? up : up.filter((p) => mineOf(p) && !lost.includes(p));
  // The next practice they booked, or for staff the one check-in is open for, is a full card at the top. So is anything
  // waiting for an answer. The rest are rows until tapped.
  const next = list.find((p) =>
    !p.cancelled && (S.mine[p.id]?.status === "confirmed" || (isStaff() && checkinOpen(p)))
  );
  if (S.focus) S.openCards[S.focus] = true;
  const whole = (p) =>
    S.openCards[p.id] || S.manage[p.id] || S.open[p.id] ||
    S.mine[p.id]?.status === "pending" ||
    !!S.invites[p.id] ||
    (p === next && checkinOpen(p)) ||
    (!!S.justIn && S.justIn.id === S.mine[p.id]?.id);
  const row = (p) =>
    p.cancelled && !isStaff()
      ? canceledRow(p)
      : notOpenYet(p)
      ? laterRow(p)
      : whole(p)
      ? card(p)
      : p === next
      ? nextCard(p)
      : rowCard(p);
  if (fresh) {
    const few = S.allPractices ? list : list.slice(0, FIRST_FEW);
    out.push(
      h("div", { class: "eyebrow", text: "Pick your first practice" }),
      ...few.map(row),
      list.length ? null : h("div", { class: "empty", text: "Nothing on the schedule yet. Check back soon." }),
      list.length > few.length
        ? h("button", {
          class: "linkish",
          "data-k": "all-practices",
          text: "See all " + list.length + " practices",
          onclick: () => {
            S.allPractices = true;
            render();
          },
        })
        : null,
      ...ifNew(S.boardFaces),
      needs,
      install,
      ...news,
      ...(S.lifecycle?.view() || []),
      ...seasonal,
      event,
    );
  } else {
    const rest = list.filter((p) => p !== next);
    if (next) {
      out.push(
        h("div", {
          class: "eyebrow",
          text: S.mine[next.id]?.status === "confirmed" ? "Your next practice" : "Check-in is open",
        }),
        row(next),
      );
    }
    if (rest.length || !next) {
      out.push(
        S.tab === "all"
          ? h("div", { class: "eyebrow", text: "Upcoming practices" })
          : h("div", { class: "eyebrow", text: next ? "Also signed up for" : "You're signed up for" }),
      );
    }
    if (rest.length) out.push(...rest.map(row));
    else if (!next) {
      out.push(h(
        "div",
        { class: "empty" },
        S.tab === "all"
          ? (isAdmin()
            ? "No practices yet. Add one in Club tools."
            : "Nothing on the schedule. Go touch up your roots.")
          : "Your dance card is empty. Pick a practice under All.",
      ));
    }
    if (lost.length) out.push(h("div", { class: "eyebrow", text: "Canceled by the club" }), ...lost.map(row));
    out.push(...(S.intro?.(S.boardFaces) || []));
  }
  // 028: sessions that ended in the last 3 days, which the player can still book (or is paying for).
  const late = S.teamup?.url
    ? []
    : past.filter((p) => lateOpen(p) && (!S.mine[p.id] || S.mine[p.id].status === "pending"));
  if (S.tab === "all" && late.length) {
    out.push(h("div", { class: "eyebrow", text: "Book a session you went to" }));
    out.push(...late.map(card));
  }
  const rest = S.tab === "all" ? past.filter((p) => !late.includes(p)) : past;
  const pl = S.tab === "all" ? rest.slice(0, isStaff() ? rest.length : 3) : rest.filter(mineOf);
  if (pl.length) {
    out.push(h("div", { class: "eyebrow", text: "Past" }));
    out.push(...pl.map(row));
  }
  return out;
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
  else if (pack) toast("Still confirming your pack. Refresh in a minute. You won't be charged twice.", true);
  else if (result === "member") {
    const link = await rpc("my_team_chat_link").catch(() => null);
    const chat = link ? await import("./team-chat.js?v=__BUILD__").catch(() => null) : null;
    if (current() && !chat?.offerChat(link)) toast("Your membership is on. Welcome! Go book a practice.");
  } else if (result === "owed") toast("Got it, thank you! That one's paid.");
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
        ? "Still confirming your membership. Refresh in a minute. You won't be charged twice."
        : "Still confirming your payment. Refresh in a minute. You won't be charged twice.",
      true,
    );}
}
