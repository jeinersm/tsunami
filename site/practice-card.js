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
  full,
  hasTeams,
  heldNeedsPay,
  isAdmin,
  isCoachOnly,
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
  if (S.teamup?.url && b.mine !== "wait") return S.teamup.chip(p.id, b);
  // As wide as "You're in", so the card keeps its height when the payment comes through.
  if (b.mine === "held" && paymentConfirming(b.me)) return ["Confirming…", "warn"];
  if (b.mine === "held") return ["Pay to confirm", "warn"];
  if (b.mine === "wait") return [b.place ? "Waitlist #" + b.place : "Waitlist", "warn"];
  if (S.bookingErrors?.counts) return ["Availability unavailable", "warn"];
  if (S.now < opensFor(p)) return ["Opens in " + rel(opensFor(p)), ""];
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
  const x = b[role], n = x.taken, isFull = n >= x.cap;
  const mineHere = b.me && b.me.role === role;
  const bookingUnavailable = S.bookingErrors?.counts || S.bookingErrors?.owed || S.bookingErrors?.prices;
  const canTap = !bookingUnavailable && (!S.teamup?.url || S.teamup.canTap(p, isFull)) &&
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
        text: (isFull ? "Join the " + role + " waitlist" : "Reserve a " + role + " spot") + ": ",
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
    { class: "just-in" + (performance.now() - S.justIn.shown < 1500 ? " new" : ""), "data-k": "just-in" },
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
      p.address
        ? h("a", { class: "btn sm", href: directionsUrl(p), target: "_blank", rel: "noopener", text: "Directions" })
        : null,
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
const goalieless = (p, b) => p.goalieCap === 0 && !b.goalie.taken && !b.goalie.waiting;
const tiles = (p, mine) => {
  const b = S.teamup?.url ? S.teamup.counts(p.id, mine) : mine;
  return h(
    "div",
    { class: "tiles" + (goalieless(p, b) ? " one" : "") },
    tile(p, b, "field"),
    goalieless(p, b) ? null : tile(p, b, "goalie"),
  );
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
      opens: isAdmin() ? 0 : opensFor(p),
      started: p.start <= S.now,
      b,
      pay: S.owed?.length ? payOwedButton() : null,
      giveUp: () => cancelMine(b.me),
    });
  }
  const noGoalies = goalieless(p, b);
  const kids = [
    h("div", { class: "eyebrow", text: b.mine ? "Your spot" : "Signups" }),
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
          onclick: () => behind ? S.teamup.giveBack(s.id) : cancelMine(b.me),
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
            text: "All my bookings",
            onclick: () => {
              S.goTo = "calendar-prefs";
            },
          }),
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
      ? "Finish setting up your account on your Account page first (the steps are on this page)."
      : problemOf(p);
    kids.push(
      h(
        "div",
        { class: "pill" },
        pb,
        /Account page/.test(pb) ? [" ", h("a", { href: "#account", text: "Open Account" })] : null,
      ),
    );
    // A new player can hold one spot with a few details (20270106230000_first_spot.sql).
    if (/hold your first spot/.test(pb)) {
      const open = () =>
        import("./first-spot.js?v=__BUILD__").then((m) => m.firstSpotForm(p)).catch(() =>
          toast("Couldn't open the form. Check your connection and try again.", true)
        );
      kids.push(
        h("div", { class: "acts" }, h("button", { class: "btn", text: "Hold your first spot", onclick: open })),
      );
    }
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
          (full(b, "field") || full(b, "goalie") ? ". If a spot list is full, you can't join a waitlist now." : "."),
      );
    } else {once(
        which + " to " + (full(b, "field") || full(b, "goalie") ? "sign up or join a waitlist" : "reserve your spot") +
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
    rows.length ? rows : h("span", {
      class: "eyebrow",
      text: isPast(p) || p.cancelled ? "No one yet" : "No one yet. Someone has to go first.",
    }),
  );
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
    (parts.length ? parts : ["Practice note"]).map((text) => h("small", { text })),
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

export function card(p) {
  const b = build(p), [lab, tone] = openState(p, b), going = S.counts[p.id]?.preview || [];
  const status = h("span", { class: "chip " + tone, "data-k": "status:" + p.id, text: lab });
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
      S.openCards[p.id]
        ? h(
          "div",
          { class: "head-end" },
          status,
          h("button", {
            class: "btn sm ghost",
            "data-k": "card:" + p.id,
            "aria-expanded": "true",
            "aria-label": "Close " + label(p) + " " + dt(p.start),
            text: "⌃",
            onclick: () => openCard(p, false),
          }),
        )
        : status,
    ),
    tagsLine(p),
    p.note ? h("div", { class: "note" }, h("b", { text: "Practice note" }), p.note) : null,
    planBlock(p),
    h(
      "div",
      { class: "going" },
      going.length
        ? h(
          "span",
          { class: "avs" },
          going.slice(0, 3).map((x) => picture(x.user_id, x.display_name, "av tiny")),
        )
        : null,
      h("span", {
        text: noCount(p)
          ? S.teamup?.url ? "Signups are in TeamUp" : "Count unavailable"
          : b.total
          ? b.total + " going"
          : "No one yet",
      }),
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
      pool(p, b, going),
    ),
  ];
  if (S.open[p.id]) {
    kids.push(
      Object.hasOwn(S.roster, p.id) ? rosterBlock(p, b) : h(
        "div",
        { class: "roster", role: "status" },
        S.err || S.bookingErrors?.rosters
          ? "Couldn't load the roster. Check your connection and try again."
          : loading("Loading the roster…"),
        S.err || S.bookingErrors?.rosters
          ? h("button", { class: "btn sm", text: "Retry roster", onclick: () => refresh({ updateRoster: true }) })
          : null,
      ),
    );
  }
  kids.push(spotPanel(p, b), S.afterPractice?.(p) || null);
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
  if (p.cancelled && !isEvent(p) && isStaff()) {
    kids.push(h(
      "div",
      { class: "going" },
      h("button", {
        class: "btn sm",
        text: "Pool closure checklist",
        "aria-label": "Pool closure checklist for " + p.title + " " + dt(p.start),
        onclick: () => openPoolClosureChecklist(p),
      }),
    ));
  }
  if (isAdmin()) {
    kids.push(
      h(
        "div",
        { class: "going" },
        h("button", {
          class: "link",
          "data-k": "manage:" + p.id,
          text: S.manage[p.id] ? "Close Club tools ⌃" : "Club tools ⌄",
          "aria-expanded": String(!!S.manage[p.id]),
          onclick: () => toggleManage(p),
        }),
      ),
    );
    if (S.manage[p.id]) {
      kids.push(
        S.managedPractices.includes(p.id) ? manageBlock(p) : waitingFor("Club tools"),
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
        S.managedPractices.includes(p.id) ? staffBlock(p) : waitingFor("the roster"),
      );
    }
  }
  return h("article", { class: "card" + (isPast(p) ? " past" : ""), id: "p-" + p.id }, kids);
}

const openCard = (p, open) => {
  S.openCards[p.id] = open;
  render();
};
// The practices after the next one, a row each, so several fit on a phone. The whole row is one button that opens the
// full card in its place. What it says on the right is what they'd do there, or where they stand.
export function rowCard(p) {
  const b = /** @type {any} */ (build(p)), [state, tone] = openState(p, b), price = S.prices[p.id];
  const goalies = !isEvent(p) && !isPast(p) && p.goalieCap > 0 && b.goalie.taken < Math.min(2, p.goalieCap);
  const going = noCount(p) ? null : (b.total ? b.total + " going" : "No one yet") + (goalies ? ", needs goalies" : "");
  const can = !b.mine && !isPast(p) && !p.cancelled && !S.bookingErrors?.counts &&
    (S.teamup?.url || S.now >= opensFor(p));
  return h(
    "article",
    { class: "card short row-card" + (isPast(p) ? " past" : ""), id: "p-" + p.id },
    h(
      "button",
      { type: "button", "data-k": "card:" + p.id, "aria-expanded": "false", onclick: () => openCard(p, true) },
      dateBox(p),
      h(
        "span",
        { class: "about" },
        h("b", { text: label(p) }),
        h("span", {
          class: "t",
          text: whenText(p) + (can && !S.teamup?.url && price?.via === "stripe" ? " · " + money(price.amount) : ""),
        }),
        p.types.length || p.cohort
          ? h("small", { text: [...typeNames(p), cohortDay(p)].filter(Boolean).join(" · ") })
          : null,
        going ? h("small", { text: going }) : null,
        S.afterPractice?.(p, true) || null,
      ),
      can
        ? h("span", {
          class: "btn sm",
          text: S.teamup?.url ? state === "Full" ? "Waitlist" : "Sign up" : state === "Full" ? "Waitlist" : "Book",
        })
        : h("span", { class: "chip " + tone, text: state }),
    ),
  );
}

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
      focus ? h("a", { href: "#plan/" + p.id, text: "The plan: " + focus }) : null,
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
      h("button", {
        class: "btn sm",
        "data-k": "card:" + p.id,
        "aria-expanded": "false",
        "aria-label": "See everything about " + label(p) + " " + dt(p.start),
        text: "See everything",
        onclick: () => openCard(p, true),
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

// A practice that hasn't opened for signups, with nothing on it for this player: one short row, not a full card, so the
// next week isn't buried under twelve weeks of cards. Coaches keep full cards (they add players and edit).
export const notOpenYet = (p) =>
  !S.teamup?.url && !isStaff() && !isPast(p) && S.now < opensFor(p) && !S.mine[p.id] && !S.invites[p.id] &&
  !(S.counts[p.id]?.field_taken || S.counts[p.id]?.goalie_taken) &&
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
        p.types.length || p.cohort
          ? h("div", { class: "a", text: [...typeNames(p), cohortDay(p)].filter(Boolean).join(" · ") })
          : null,
        named(p) && p.name ? h("div", { class: "a", text: p.title }) : null,
        ...[].concat(line || []).map((l) => h("div", { class: "a", text: l })),
      ),
      h("span", { class: "chip " + chip[1], "data-k": "status:" + p.id, text: chip[0] }),
    ),
  );
}
// On a day that starts with another cohort, the time shown is when it opens to everyone else.
const opensForMe = (p) => (p.cohort && opensFor(p) > p.opensAt ? "to everyone " : "");
export function laterRow(p) {
  return shortCard(
    p,
    ["Opens in " + rel(opensFor(p)), ""],
    "Signups open " + opensForMe(p) + dt(opensFor(p)) + "." + (p.note ? " Practice note: " + p.note : ""),
  );
}
export const canceledRow = (p) => shortCard(p, ["Canceled", "bad"], canceledLines(p));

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
// The booking hints already shown on the schedule being drawn (see spotPanel).
export const shownHints = new Set();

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
