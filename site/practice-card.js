// @ts-check
// One practice on the schedule: its card, the spot buttons and prices, the player's own spot, and the short rows.
import {
  bookingCloses,
  build,
  busy,
  checkinOpen,
  checkinOpens,
  checkinShown,
  cohortDay,
  contactBoard,
  featureOn,
  full,
  hasTeams,
  heldNeedsPay,
  isAdmin,
  isEvent,
  isIOS,
  isPast,
  isStaff,
  label,
  lateOpen,
  named,
  opensFor,
  picture,
  problemOf,
  rel,
  roleName,
  S,
  teamChip,
  tierName,
  toast,
  typeNames,
  until,
  what,
  whyNoNames,
} from "./app-state.js?v=__BUILD__";
import {
  cancelMine,
  claim,
  claimHeld,
  claimOpen,
  downloadIcs,
  firstToClaim,
  googleCalUrl,
  openForMe,
  pay,
  paymentConfirming,
  payOwedButton,
  quietBookingReminders,
  reminderPicker,
  selfCheckIn,
  setupTodo,
  switchRole,
  WELCOME,
  welcomeBack,
} from "./booking.js?v=__BUILD__";
import { manageBlock, openPoolClosureChecklist, staffBlock } from "./staff-view.js?v=__BUILD__";
import {
  add,
  dateBox,
  dt,
  F,
  fill,
  getAppCtx,
  h,
  loading,
  money,
  ms,
  pacificDate,
  plural,
  tm,
  usawPrompting,
  whenText,
} from "./view-helpers.js?v=__BUILD__";

// The app's frozen startup helpers (bound once in app.js via initAppCtx).
const account = new Proxy({}, { get: (_, k) => getAppCtx().account[k] });
const refresh = (...a) => getAppCtx().refresh(...a);
const render = (...a) => getAppCtx().render(...a);
// While signups are in TeamUp, the numbers here leave out everyone who signed up there, unless they're being copied.
const noCount = (p) => S.bookingErrors?.counts || (S.teamup && !S.teamup.live(p.id));

/* ---------- practices view ---------- */
function openState(p, b) {
  if (p.cancelled) return ["Canceled", "bad"];
  if (isPast(p)) return ["Done", ""];
  if (b.mine === "going") return ["✓ You're in", "good"];
  // Someone who signs up here waits until it opens here.
  const notYet = S.now < opensFor(p), soon = notYet && S.teamup?.behind;
  if (S.teamup?.url && b.mine !== "wait" && !soon) return S.teamup.chip(p, b);
  // As wide as "You're in", so the card keeps its height when the payment comes through.
  if (b.mine === "held" && paymentConfirming(b.me)) return ["Confirming…", "warn"];
  if (b.mine === "held") return ["Pay to confirm", "warn"];
  if (b.mine === "wait") return [b.place ? "Waitlist #" + b.place : "Waitlist", "warn"];
  if (S.bookingErrors?.counts) return ["Availability unavailable", "warn"];
  if (notYet) return ["Opens in " + rel(opensFor(p)), ""];
  if (full(b, "field") && full(b, "goalie")) return ["Full", "warn"];
  return ["Open", "blue"];
}
export function priceLine(p, role, b) {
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
  const x = b[role], n = x.taken, isFull = full(b, role);
  const mineHere = b.me && b.me.role === role;
  const bookingUnavailable = S.bookingErrors?.counts || S.bookingErrors?.owed || S.bookingErrors?.prices;
  const canTap = !bookingUnavailable && (!S.teamup?.url || S.teamup.canTap(p, isFull, role)) &&
    (S.now >= opensFor(p) || isAdmin()) &&
    (!isPast(p) || lateOpen(p)) &&
    !p.cancelled && !b.mine && !busy && !problemOf(p) &&
    !(p.start <= S.now && isFull); // 028: no waitlist once it has started
  const price = !canTap ? null : S.teamup?.url ? "Sign up" : priceLine(p, role, b);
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
      S.bookingErrors?.counts ? h("span", { text: "Availability unavailable" }) : noCount(p) ? null : h(
        "span",
        {},
        h("b", { text: n + "/" + x.cap }),
        h("em", {
          text: isFull ? (x.waiting ? " · " + x.waiting + " waiting" : " · full") : " · " + (x.cap - n) + " left",
        }),
      ),
    ),
    noCount(p) ? null : h(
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
        text: (isFull ? "Join the " + role + " waitlist" : "Sign up for a " + role + " spot") + ": ",
      }),
    );
  }
  return h(canTap ? "button" : "div", {
    class: "tile" + (mineHere ? " you" : ""),
    "data-k": "spot:" + p.id + ":" + role,
    onclick: canTap ? () => S.teamup?.url ? S.teamup.book(p.id, role) : claim(p, role) : null,
  }, inner);
}
const owesFor = (s) => s.status === "confirmed" && !!s.owed_since && !s.paid_via && s.amount_cents > 0;
function paidLine(s) {
  if (owesFor(s)) {
    return h(
      "div",
      { class: "msg warn" },
      h("b", { text: "You owe " + money(s.amount_cents) }),
      h(
        "span",
        {},
        "You were added to this practice and haven't paid yet. If you shouldn't owe this, ",
        contactBoard(),
        ".",
      ),
      h("div", { class: "acts" }, payOwedButton()),
    );
  }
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
  if (s.paid_via === "manual") return h("div", { class: "msg" }, h("b", { text: "Marked as paid ✓" }));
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

const directionsUrl = (p) =>
  (isIOS() ? "https://maps.apple.com/?daddr=" : "https://www.google.com/maps/dir/?api=1&destination=") +
  encodeURIComponent([p.title, p.address].filter(Boolean).join(", "));
const wave = () => h("div", { class: "wave", "aria-hidden": "true" });
// One line under "You're in!", the same one each time that practice is drawn.
const BOOKED = [
  "Hydrate, diva.",
  "Moisturize after. Chlorine is not a skincare routine.",
  "Hair is optional. Caps are not.",
];
const bookedLine = (p) => BOOKED[[...String(p.id)].reduce((sum, c) => sum + c.charCodeAt(0), 0) % BOOKED.length];
// Just booked, paid for or claimed: good news first, then what people do next.
function justInBlock(p, s) {
  const won = !!s.promoted_at, spot = p.goalieCap === 0 ? "Your spot" : roleName(s.role);
  // The wave rolls once, not again each time the page is drawn.
  S.justIn.shown ??= performance.now();
  return h(
    "div",
    {
      class: "just-in" + (performance.now() - S.justIn.shown < 1500 ? " new" : ""),
      id: "just-in",
      "data-k": "just-in",
    },
    wave(),
    h("h4", { text: won ? "You got the spot!" : "You're in!" }),
    h("p", { text: spot + " at " + label(p) + ", " + F(p.start, { weekday: "long" }) + " at " + tm(p.start) + "." }),
    welcomeBack() ? h("p", { text: "Welcome back! " + WELCOME }) : null,
    s.role === "goalie" ? h("p", { text: "Thank you for playing goalie. We can't play without you." }) : null,
    welcomeBack() || s.role === "goalie" || isEvent(p) ? null : h("p", { text: bookedLine(p) }),
    h(
      "div",
      { class: "acts" },
      h("button", { class: "btn sm", text: "Add to calendar", onclick: () => downloadIcs(p, s) }),
      h("a", { class: "btn sm", href: googleCalUrl(p, s), target: "_blank", rel: "noopener", text: "Google Calendar" }),
    ),
    S.me?.practice_reminder_hours == null ? reminderPicker("remind_new") : null,
    S.justIn.offer?.(),
  );
}
// James's rule: 15 people make a full scrimmage, six in the field and one in goal a side and a rotating referee. Any mix
// counts, since field players can play goal and goalies field. The counts include spots held while people pay, so it
// says "so far". Events and bootcamps aren't scrimmages.
const FULL = 15;
const isScrimmage = (p) => !isEvent(p) && p.kind !== "bootcamp" && !noCount(p);
function gameOn(p, b) {
  if (!isScrimmage(p) || b.total < FULL) return null;
  return h(
    "div",
    { class: "msg game" },
    h("b", { text: "We have enough for a full scrimmage" }),
    b.total + " signed up so far.",
  );
}
// The pool fills up: water under the count, which reaches the top and breaks into a wave at 15. The avatars of people
// whose names you can see float in it. It moves only when the count changes while the card is on screen.
const drawn = {}, RISE = 900;
function pool(p, b, going) {
  if (!isScrimmage(p)) return null;
  const at = Math.min(1, b.total / FULL), was = drawn[p.id];
  if (was?.at !== at) drawn[p.id] = { at, from: was?.at ?? at, since: performance.now() };
  const { from, since } = drawn[p.id], gone = Math.round(performance.now() - since);
  return h(
    "div",
    {
      class: "filling" + (at === 1 ? " full" : "") + (b.mine === "going" ? " in" : "") +
        (from !== at && gone < RISE ? " moving" : ""),
      "aria-hidden": "true",
      style: "--at:" + at + ";--from:" + from + ";--gone:-" + gone + "ms",
    },
    h("div", {}, going.filter((x) => x.user_id).map((x) => picture(x.user_id, x.display_name, "swimmer"))),
    h("i", {}),
  );
}
// For players with a spot: what to know at this pool, how to share it today, and what the club is working on this month.
function deckNote(p) {
  const { deck_notes: notes, focus } = S.counts[p.id] || {};
  if (!notes && !focus && !p.neighborNote) return null;
  return h(
    "div",
    { class: "msg info", "data-k": "deck:" + p.id },
    notes ? [h("b", { text: "At the pool" }), notes] : null,
    p.neighborNote ? [h("b", { text: "Good neighbors" }), p.neighborNote] : null,
    focus ? [h("b", { text: F(p.start, { month: "long" }) + " focus" }), focus] : null,
  );
}
// Says they're skipping something at this practice. Once they have, the card says what (going-easy.js, by S.hellos).
const easyButton = (p, s) =>
  isEvent(p) || p.cancelled || S.counts[p.id]?.hello?.easy ? null : h("button", {
    class: "btn sm",
    text: "Going easy?",
    onclick: () => import("./going-easy.js?v=__BUILD__").then((m) => m.chooseEasy(s.id)).catch(() => null),
  });
const goalieless = (b) => !b.goalie.cap && !b.goalie.taken && !b.goalie.waiting;
const tiles = (p, mine) => {
  const b = S.teamup?.url ? S.teamup.counts(p.id, mine) : mine;
  return h(
    "div",
    { class: "tiles" + (goalieless(b) ? " one" : "") },
    tile(p, b, "field"),
    goalieless(b) ? null : tile(p, b, "goalie"),
  );
};
// A new player can hold one spot with a few details (20270106230000_first_spot.sql).
const firstSpot = (p, b) => {
  const roles = S.teamup?.roles(p, b, opensFor(p));
  return roles?.length === 0 || !/hold your first spot/.test(problemOf(p) || "") ? null : h("button", {
    class: "btn",
    text: "Hold your first spot",
    onclick: () =>
      import("./first-spot.js?v=__BUILD__").then((m) => m.firstSpotForm(p, roles)).catch(() =>
        toast("Couldn't open the form. Check your connection and try again.", true)
      ),
  });
};
function spotPanel(p, b) {
  if (S.teamup?.url && !p.cancelled && b.mine !== "going" && !paymentConfirming(b.me || {})) {
    return S.teamup.signUp({
      id: p.id,
      label: label(p),
      over: isPast(p),
      mine: b.mine,
      tiles: noCount(p) ? null : tiles(p, b),
      problem: problemOf(p),
      first: firstSpot(p, b),
      opens: isAdmin() ? 0 : opensFor(p),
      started: p.start <= S.now,
      b,
      pay: S.owed?.length ? payOwedButton() : null,
      giveUp: () => cancelMine(b.me),
    });
  }
  const noGoalies = goalieless(b);
  const kids = [
    h("div", { class: "eyebrow", text: b.mine ? "Your spot" : "Sign up" }),
    noCount(p) && b.mine
      ? h("b", { text: noGoalies ? "You have a spot" : roleName(b.me.role) + " spot" })
      : tiles(p, b),
  ];
  const pill = (t) => kids.push(h("div", { class: "pill", text: t }));
  if (p.cancelled) {
    pill([].concat(canceledLines(p)).join(" "));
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
    const behind = s.from_teamup && S.teamup?.behind;
    const there = s.from_teamup && !behind && S.teamup?.cancel(label(p), p.id, s.role);
    if (justIn) kids.push(justInBlock(p, s)); // under the tiles, so they stay where they were tapped
    kids.push(gameOn(p, b), S.hellos?.(p));
    kids.push(deckNote(p));
    kids.push(
      h(
        "div",
        { class: "acts" },
        !noCount(p) && !there && !behind && !full(b, other)
          ? h("button", {
            class: "btn sm",
            text: "Switch to " + roleName(other) + " · Free",
            onclick: () => switchRole(s),
          })
          : null,
        // The database won't cancel a spot they still owe for.
        easyButton(p, s),
        owesFor(s) || there || (behind && p.start <= S.now) ? null : h("button", {
          class: "btn sm out",
          text: "Cancel spot",
          onclick: () => behind ? S.teamup.giveBack(s.id, p) : cancelMine(b.me),
        }),
      ),
    );
    kids.push(myCheckinLine(p, s));
    if (!there && !behind) kids.push(paidLine(s));
    if (!owesFor(s)) kids.push(behind ? S.teamup.kept(p) : there || refundLine(p, s));
    if (!justIn) {
      kids.push(
        h(
          "div",
          { class: "cal" },
          h("span", { text: "Add to calendar: " }),
          h("button", { class: "linkish", text: "Apple or Outlook", onclick: () => downloadIcs(p, s) }),
          " · ",
          h("a", { href: googleCalUrl(p, s), target: "_blank", rel: "noopener", text: "Google" }),
          " · ",
          h("a", {
            href: "#account",
            text: "All my practices",
            onclick: () => {
              S.goTo = "calendar-prefs";
            },
          }),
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
        waitlistRules(p),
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
        openForMe(p) ? h("button", { class: "btn sm", text: "Claim spot", onclick: () => claimOpen(s) }) : null,
        (S.owed || []).length ? payOwedButton() : null,
      ),
    );
  } else if (S.bookingErrors?.owed || S.bookingErrors?.prices || S.bookingErrors?.counts) {
    pill("Booking details are unavailable. Try reloading them above.");
  } else if (problemOf(p)) {
    // The database names the first thing missing. A new player usually has several, listed in the banner at the top,
    // so say that here rather than naming one ("Accept the code of conduct" when their details are missing too).
    const pb = /Account page/.test(problemOf(p)) && setupTodo().length > 1
      ? "Finish setting up your account first. Your steps are on the Account page."
      : problemOf(p);
    kids.push(
      h(
        "div",
        { class: "pill" },
        pb,
        /Account page/.test(pb) ? [" ", h("a", { href: "#account", text: "Open Account" })] : null,
      ),
    );
    const first = firstSpot(p, b);
    if (first) kids.push(h("div", { class: "acts" }, first));
    if (/^You owe /.test(pb) && (S.owed || []).length) kids.push(h("div", { class: "acts" }, payOwedButton()));
  } else if (S.now < opensFor(p) && !isAdmin()) {
    pill("Signups open " + opensForMe(p) + dt(opensFor(p)));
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
    if (isPast(p)) pill("Went to this? Sign up until " + dt(bookingCloses(p)) + ". " + which + how + ".");
    else if (p.start <= S.now) {
      pill(
        "It has started. " + which + " to sign up" + how +
          (full(b, "field") || full(b, "goalie") ? ". If a spot list is full, you can't join a waitlist now." : "."),
      );
    } else {pill(
        which + " to " + (full(b, "field") || full(b, "goalie") ? "sign up or join a waitlist" : "sign up") +
          how,
      );}
  }
  return h("div", { class: "spot" }, kids);
}
// How the waitlist works, from the coaches' settings: what happens if a spot opens now, then what changes closer in.
function waitlistRules(p) {
  if (openForMe(p)) return "A spot is open. The first person to claim it gets it.";
  if (firstToClaim(p)) return "If a spot opens, we tell everyone waiting. The first person to claim it gets it.";
  const st = S.settings || {}, autoH = st.auto_promote_hours || 0;
  const lateH = st.late_claim_hours ?? 3,
    lateMins = st.late_claim_minutes ?? 15,
    openMins = st.open_claim_minutes ?? 30;
  const last = openMins ? " In the last " + openMins + " minutes, it goes to the first person to claim it." : "";
  if (p.start - S.now <= lateH * 36e5) {
    return "If a spot opens, the next person gets " + lateMins +
      " minutes to claim it (and pay, if it is not covered)." +
      last + " Check back here.";
  }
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
    : "If a spot opens, members are signed up automatically. Everyone else gets ";
  const late = lateH ? " In the last " + plural(lateH, "hour") + ", you get " + lateMins + "." : "";
  return auto + (st.promo_hold_minutes || 30) + " minutes to claim it (and pay, if it is not covered)." + quiet + late +
    last + " Check back here.";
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
  for (const name of typeNames(p)) t.push([name, "blue"]);
  if (p.cohort) t.push([cohortDay(p), "blue"]);
  if (p.eligibility === "invite") t.push(["Invite only", "warn"]);
  if (p.eligibility === "tiers") t.push([p.eligibleTiers.map(tierName).join(", ") + " only", "warn"]);
  if (p.refundPolicy === "none") t.push(["No refunds", ""]);
  if (S.invites[p.id]) t.push(["You're invited", "good"]);
  return t.length ? h("div", { class: "tags" }, t.map(([x, c]) => h("span", { class: "chip " + c, text: x }))) : null;
}
function rosterBlock(p, b) {
  const rows = [];
  const listed = [...b.field.going, ...b.goalie.going, ...b.field.wait, ...b.goalie.wait];
  const alone = !isStaff() && listed.every((x) => x.user_id && x.user_id === S.session?.user.id);
  const hidden = alone && b.total + b.field.waiting + b.goalie.waiting > listed.length;
  const row = (x, detail) => {
    // Unlinked TeamUp bookings expose no account ID or private identifying details.
    const key = x.user_id ? "player:" + x.user_id : JSON.stringify(["teamup", x.display_name, x.role, x.created_at]);
    const you = S.session && x.user_id === S.session.user.id ? " (you)" : "";
    const name = x.display_name + (x.pronouns ? " (" + x.pronouns + ")" : "");
    return h(
      "div",
      { class: "r", "data-k": key },
      h(
        "span",
        { class: "who" },
        picture(x.user_id, x.display_name, "av"),
        h("span", { text: name + (x.drag_name ? ", a.k.a. " + x.drag_name : "") + you }),
      ),
      h("span", { text: detail }),
    );
  };
  for (const r of ["field", "goalie"]) {
    for (const x of b[r].going) rows.push(row(x, roleName(r, p) + (x.status === "pending" ? " · paying" : "")));
  }
  for (const r of ["field", "goalie"]) {
    for (const x of b[r].wait) rows.push(row(x, roleName(r, p) + " waitlist #" + x.place));
  }
  if (hidden) {
    rows.push(h("p", {
      class: "muted",
      "data-k": "no-names",
      text: isPast(p) ? "Players can't see names once it's over." : whyNoNames(),
    }));
  }
  return h(
    "div",
    { class: "roster" },
    rows,
  );
}
function toggleManage(p) {
  S.manage[p.id] = !S.manage[p.id];
  render();
  if (S.manage[p.id]) refresh();
}

const waitingFor = (what) =>
  h(
    "div",
    { class: "manage" },
    S.err ? "Couldn't load " + what + ". " : "Loading " + what + "…",
    S.err ? h("button", { class: "btn sm", text: "Try again", onclick: () => refresh() }) : null,
  );

// A practice's own page (#practice-<id>): what to do about it first, then who's going, the plan, and the tools for the
// people who run it. plan is what practice-plan.js draws, once it's here.
/** @param {any} p @param {any[] | null} plan */
export function practicePage(p, plan) {
  const b = build(p), past = isPast(p), lead = S.counts[p.id]?.lead_name;
  const going = S.counts[p.id]?.preview || [], today = isStaff() && !p.cancelled && checkinShown(p);
  const gone = p.cancelled && !isStaff() && !lostSpot(p);
  const part = (/** @type {string} */ title, /** @type {any[]} */ ...kids) =>
    h("section", { class: "card part" }, h("h3", { class: "part-title", text: title }), kids);
  return h(
    "div",
    { class: "practice-page", id: "p-" + p.id },
    h(
      "div",
      { class: "practice-top" },
      dateBox(p),
      h(
        "div",
        {},
        h("h2", { class: "page-title", text: label(p), tabindex: -1 }),
        h("div", {
          class: "t",
          text: (pacificDate(p.start) === pacificDate(p.end) ? F(p.start, { weekday: "long" }) + ", " : "") +
            whenText(p),
        }),
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null,
        lead ? h("div", { class: "a", text: "Led by " + lead }) : null,
      ),
    ),
    p.address
      ? h(
        "div",
        { class: "row between practice-place" },
        h("span", { text: p.address }),
        h("a", {
          class: "btn sm",
          href: directionsUrl(p),
          target: "_blank",
          rel: "noopener",
          text: "Directions",
        }),
      )
      : null,
    tagsLine(p),
    p.note ? h("div", { class: "note" }, h("b", { text: "Practice note" }), p.note) : null,
    today ? runTonight(p, true, !plan?.some((x) => x?.querySelector?.(".timer-go"))) : null,
    gone
      ? h(
        "div",
        { class: "banner" },
        h("span", { text: "This " + what(p) + " is canceled. Anyone who paid gets a refund." }),
      )
      : h("article", { class: "card" + (past ? " past" : "") }, spotPanel(p, b), S.afterPractice?.(p) || null),
    isStaff() && !past && !p.cancelled && b.mine !== "going" && S.counts[p.id]?.deck_notes
      ? h("div", { class: "msg info" }, h("b", { text: "At the pool" }), S.counts[p.id].deck_notes)
      : null,
    gone ? null : part(
      past ? "Who came" : "Who's going",
      h(
        "div",
        { class: "going" },
        h("span", {
          text: noCount(p)
            ? S.teamup?.url ? "Signups are in TeamUp" : "Count unavailable"
            : b.total
            ? b.total + (past ? " signed up" : " going")
            : past
            ? "No one signed up"
            : p.cancelled
            ? "No one yet"
            : "No one yet. Someone has to go first.",
        }),
        pool(p, b, going),
      ),
      names(p, b),
    ),
    plan?.length ? h("section", { class: "practice-plan", id: "practice-plan" }, plan) : null,
    past || p.cancelled || isEvent(p) ? null : h(
      "a",
      { class: "play-link", href: "#at-home/snap" },
      h("b", { text: "Warm up before you get in" }),
      h("small", { text: "Bend and Snap, 6 minutes on the pool deck" }),
    ),
    isStaff() ? staffTools(p) : null,
  );
}

// Everyone on the list, a few at first when it's long.
const FEW_NAMES = 10;
function names(p, b) {
  if (!Object.hasOwn(S.roster, p.id)) {
    const failed = S.err || S.bookingErrors?.rosters;
    return h(
      "div",
      { class: "roster", role: "status" },
      failed ? "Couldn't load the roster. Check your connection and try again." : loading("Loading the roster…"),
      failed
        ? h("button", { class: "btn sm", text: "Retry roster", onclick: () => refresh({ updateRoster: true }) })
        : null,
    );
  }
  const list = rosterBlock(p, b), rows = [...list.children];
  if (S.allNames === p.id || rows.length <= FEW_NAMES + 2) return list;
  rows.slice(FEW_NAMES).forEach((row) => row.remove());
  add(
    list,
    h("button", {
      class: "linkish",
      "data-k": "all-names:" + p.id,
      text: "See all " + rows.length,
      onclick: () => {
        S.allNames = p.id;
        render();
      },
    }),
  );
  return list;
}

// On the day, for whoever runs practice: first on Schedule and on the practice's page.
/** @param {any} p @param {boolean} [here] on the practice's own page @param {boolean} [main] the page's main button */
export function runTonight(p, here = false, main = true) {
  const open = checkinOpen(p), today = pacificDate(p.start) === pacificDate(S.now);
  const evening = Number(F(p.start, { hour: "numeric", hourCycle: "h23" })) >= 16;
  const day = isPast(p)
    ? F(p.start, { weekday: "long" }) + "'s practice"
    : today
    ? (evening ? "Tonight's practice" : "Today's practice")
    : "Tomorrow's practice";
  return h(
    "section",
    { class: "card run", "data-k": "run:" + p.id },
    h("b", { text: day }),
    h("small", {
      class: "muted",
      text: (here ? "" : label(p) + ", " + whenText(p) + ". ") +
        (isPast(p)
          ? "You can fix check-ins until a day after."
          : open
          ? "Check-in is open."
          : "Check-in opens " + tm(checkinOpens(p)) + "."),
    }),
    h(
      "div",
      { class: "acts" },
      h("a", {
        class: "btn sm" + (open && main && !isPast(p) ? " primary" : ""),
        href: "#checkin/" + p.id,
        text: open ? "Open check-in" : "Teams and check-in",
      }),
      here ? null : h("a", { class: "btn sm", href: "#practice-" + p.id, text: "Practice page" }),
      here || !featureOn("practice_plans") || isPast(p)
        ? null
        : h("a", { class: "btn sm", href: "#practice-" + p.id + "/plan", text: "Plan" }),
    ),
  );
}

// Under everything else on a practice's page: the roster, and changing or canceling it.
function staffTools(p) {
  const text = isAdmin() ? "Club tools" : "Roster and attendance";
  return h(
    "section",
    { class: "card part", "data-k": "staff:" + p.id },
    h("h3", { class: "part-title", text: isAdmin() ? "For the PDC and admins" : "For the PDC" }),
    h(
      "div",
      { class: "going" },
      h("button", {
        class: "btn sm",
        "data-k": "manage:" + p.id,
        text: (S.manage[p.id] ? "Close " : "") + (S.manage[p.id] ? text[0].toLowerCase() + text.slice(1) : text),
        "aria-expanded": String(!!S.manage[p.id]),
        onclick: () => toggleManage(p),
      }),
      p.cancelled && !isEvent(p)
        ? h("button", {
          class: "btn sm",
          text: "Pool closure checklist",
          "aria-label": "Pool closure checklist for " + p.title + " " + dt(p.start),
          onclick: () => openPoolClosureChecklist(p),
        })
        : null,
    ),
    !S.manage[p.id]
      ? null
      : !S.managedPractices.includes(p.id)
      ? waitingFor("the roster")
      : isAdmin()
      ? manageBlock(p)
      : staffBlock(p),
  );
}

// A practice in the list. On the right is what they'd do there, or where they stand.
export function rowCard(p) {
  const b = /** @type {any} */ (build(p)), [state, tone] = openState(p, b), price = S.prices[p.id];
  const { goalie } = S.teamup?.url ? S.teamup.counts(p.id, b) : b;
  const goalies = !isEvent(p) && !isPast(p) && goalie.taken < Math.min(2, goalie.cap);
  const going = noCount(p) || p.cancelled
    ? null
    : (b.total ? b.total + (isPast(p) ? " signed up" : " going") : "No one yet") + (goalies ? ", needs goalies" : "");
  const late = lateOpen(p) && !S.teamup?.url, free = !b.mine && !p.cancelled && !S.bookingErrors?.counts;
  const can = free &&
    (isPast(p) ? late : S.teamup?.url ? S.teamup.offers(p, opensFor(p)) : S.now >= opensFor(p));
  // Full only here: no waitlist to join.
  const shut = S.teamup?.url && state === "Full" && !S.teamup.waits(p.id);
  const held = !S.teamup?.url && b.mine === "held" && !paymentConfirming(b.me) && !isPast(p) && !p.cancelled;
  return row({
    id: "p-" + p.id,
    href: "#practice-" + p.id,
    start: p.start,
    past: isPast(p),
    title: label(p),
    when: whenText(p) + (can && !S.teamup?.url && price?.via === "stripe" ? " · " + money(price.amount) : ""),
    lines: [
      [...typeNames(p), p.cohort ? cohortDay(p) : null].filter(Boolean).join(" · "),
      going,
      S.afterPractice?.(p, true),
    ],
    go: held
      ? (heldNeedsPay(b.me) ? "Pay" : "Claim")
      : can && !shut
      ? (state === "Full" ? "Waitlist" : "Sign up")
      : null,
    state,
    tone,
  });
}
// One line of the schedule, whatever it is. go is something to do there; without it, state is where they stand.
/** @param {{ id: string, href: string, start: number, past?: boolean, title: string, when: string, lines: any[],
 * go?: string | null, state?: string, tone?: string }} x */
export const row = (x) =>
  h(
    "article",
    { class: "card short row-card" + (x.past ? " past" : ""), id: x.id },
    h(
      "a",
      { "data-k": "row:" + x.id, href: x.href },
      dateBox(x),
      h(
        "span",
        { class: "about" },
        h("b", { text: x.title }),
        h("span", { class: "t", text: x.when }),
        x.lines.filter(Boolean).map((line) => typeof line === "string" ? h("small", { text: line }) : line),
      ),
      x.go
        ? h("span", { class: "btn sm", text: x.go })
        : x.state
        ? h("span", { class: "chip " + (x.tone || ""), text: x.state })
        : null,
    ),
  );

// The next practice they booked: what they need to know on the way there. "See everything" opens the full card.
export function nextCard(p) {
  const b = /** @type {any} */ (build(p)),
    s = b.me,
    session = S.plays?.sessions?.[p.id];
  const lead = S.counts[p.id]?.lead_name,
    focus = session?.skills?.map((/** @type {any} */ x) => x.title).join(", ");
  const spots = (/** @type {"field" | "goalie"} */ role) =>
    h(
      "span",
      {},
      (p.goalieCap ? roleName(role) + (role === "goalie" ? "s " : " ") : "Spots ") + b[role].taken + "/" + b[role].cap,
      s.role === role ? h("span", { class: "sr", text: " (you)" }) : null,
    );
  return h(
    "article",
    { class: "card next-card", id: "p-" + p.id },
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
      ),
      h("span", {
        class: "chip good",
        "data-k": "status:" + p.id,
        text: "✓ You're in",
      }),
    ),
    h(
      "div",
      { class: "next-facts" },
      h("span", {
        text: [
          p.goalieCap ? "You're " + (s.role === "goalie" ? "a goalie" : "in the field") : null,
          noCount(p) ? null : b.total + " going",
          lead ? "Led by " + lead : null,
        ].filter(Boolean).join(" · "),
      }),
      focus ? h("a", { href: "#practice-" + p.id + "/plan", text: "The plan: " + focus }) : null,
      p.note ? h("span", {}, h("b", { text: "Practice note: " }), p.note) : null,
      S.now < p.fullRefundBy && !(s.from_teamup && S.teamup)
        ? h("small", {
          class: "muted",
          text: "Cancel for free until " + dt(p.fullRefundBy),
        })
        : null,
    ),
    h(
      "div",
      { class: "acts" },
      p.address
        ? h("a", {
          class: "btn sm",
          href: directionsUrl(p),
          target: "_blank",
          rel: "noopener",
          text: "Directions",
        })
        : null,
      h("a", {
        class: "btn sm",
        href: "#practice-" + p.id,
        "aria-label": "See everything about " + label(p) + " " + dt(p.start),
        text: "See everything",
      }),
      easyButton(p, s),
    ),
    S.hellos?.(p) || null,
    S.afterPractice?.(p) || null,
    noCount(p) ? null : h(
      "div",
      { class: "strip" },
      spots("field"),
      p.goalieCap ? spots("goalie") : null,
    ),
  );
}

// A practice that hasn't opened for sign-up, with nothing on it for this player. The list folds these into one line, so
// next week isn't buried under twelve weeks of rows.
export const notOpenYet = (p) =>
  (!S.teamup?.url || S.teamup.behind) && !p.cancelled && !isPast(p) && S.now < opensFor(p) && !S.mine[p.id] &&
  !S.invites[p.id] &&
  !(S.counts[p.id]?.field_taken || S.counts[p.id]?.goalie_taken) &&
  !(S.counts[p.id]?.field_waitlist || S.counts[p.id]?.goalie_waitlist);
// On a day that starts with another cohort, the time shown is when it opens to everyone else.
const opensForMe = (p) => (p.cohort && opensFor(p) > p.opensAt ? "to everyone " : "");

// The spot or waitlist place this player had when the club canceled the practice, the newest if there were several.
export const lostSpot = (p) =>
  p.cancelled
    ? S.myHistory.filter((s) => s.practice_id === p.id && s.cancel_reason === "practice_cancelled")
      .sort((a, b) => ms(b.cancelled_at) - ms(a.cancelled_at))[0]
    : undefined;
// Card money still owed to the player: Stripe hasn't confirmed the refund, and the club hasn't given it as credit.
export const refundWaiting = (s) =>
  s.paid_via === "stripe" && s.refund_owed_cents > 0 && s.refund_status !== "refunded" &&
  !(S.refundCredits[s.id] >= s.refund_owed_cents);
// What happened to this player's own payment. Never what happened to everyone's: each refund settles by itself.
function canceledLines(p) {
  const s = lostSpot(p), canceled = "This " + what(p) + " is canceled.";
  if (!s) return canceled;
  const out = [canceled], credit = S.refundCredits[s.id] || 0;
  if (s.paid_via === "stripe") {
    const owed = money(s.refund_owed_cents ?? s.amount_cents);
    if (s.refund_status === "refunded") {
      out.push(owed + " was refunded to your card. Your bank can take 5 to 10 business days to show it.");
    } else if (credit) {
      out.push(money(credit) + " is back as account credit.");
      if (refundWaiting(s)) out.push("The club still owes you " + money(s.refund_owed_cents - credit) + ".");
    } else if (s.refund_status === "failed") {
      out.push("Your " + owed + " refund hasn't gone through yet. The club can see it and will get it back to you.");
    } else if (refundWaiting(s)) out.push("Your " + owed + " refund is on its way to your card.");
  }
  if (s.paid_via === "membership") out.push("The practice is back on your membership.");
  if (s.paid_via === "credit") out.push("Your credit is back.");
  if (s.paid_via === "manual" && !s.owed_since) {
    out.push("You paid the club directly, so contact the board about a refund.");
  }
  if (s.credit_cents > 0) out.push("Your " + money(s.credit_cents) + " of account credit is back.");
  return out;
}

// The playful name beside the cap color, once its file is here.
let campButton = null;
function campLine(p, team) {
  const line = h("span", { class: "row" }), write = () => fill(line, campButton(p, team));
  if (campButton) write();
  else {import("./team-names.js?v=__BUILD__").then((m) => {
      campButton = m.campButton;
      write();
    }).catch(() => {});}
  return line;
}
// A player's own signup: their cap color, and checking themselves in with the pool code.
function myCheckinLine(p, s) {
  const canSelf = !s.checked_in_at && S.now >= checkinOpens(p) && S.now <= p.end;
  const showTeam = hasTeams(p) && s.role !== "goalie" && (s.team || checkinShown(p));
  if (!showTeam && !s.checked_in_at && !canSelf) return null;
  return h(
    "div",
    { class: "acts myci" },
    showTeam ? teamChip(s.team, "Your team · ") || h("span", { class: "chip", text: "Not assigned yet" }) : null,
    showTeam && s.team ? campLine(p, s.team) : null,
    s.checked_in_at ? h("span", { class: "chip good", text: "Checked in " + tm(ms(s.checked_in_at)) }) : null,
    canSelf ? h("button", { class: "btn sm", text: "I'm here", onclick: () => selfCheckIn(p) }) : null,
  );
}
