// @ts-check
// Player Account screen and its actions. Membership, credit, and close-account decisions come from the server.
import { createAccountDetails } from "./account-details.js?v=__BUILD__";
import { createAccountMembership } from "./account-membership.js?v=__BUILD__";
import { APP_NAME, ask, getHelpButton, notificationHelpButton, S, teamOf } from "./app-state.js?v=__BUILD__";
import { neutralCalendarTitle, reminderPicker, setNeutralCalendarTitle } from "./booking.js?v=__BUILD__";
import { calendarLinkPart } from "./calendar-link.js?v=__BUILD__";
import { newsPanel } from "./club-news.js?v=__BUILD__";
import { payRow, sessionsBlock, teamupMemberships } from "./history-view.js?v=__BUILD__";
import { fieldError } from "./problems.js?v=__BUILD__";
import { client as sb, fn, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { add, F, h, isoDay, money, ms, plural } from "./view-helpers.js?v=__BUILD__";

export async function readAccount(uid, current, {
  readSettings,
  readPlans,
  readTiers,
  readAgreements,
  readAccepted,
  readTeamupLink,
  readPayments,
}) {
  const [
    plans,
    tiers,
    agreements,
    accepted,
    terms,
    myCode,
    hist,
    pastTeams,
    credit,
    pack,
    teamupLinked,
    season,
    settings,
    chat,
    calendarLink,
    paymentRequired,
    picturePanel,
    positionsPanel,
  ] = await Promise
    .all([
      readPlans(),
      readTiers(),
      readAgreements(),
      readAccepted(uid),
      rpc("my_membership_terms").catch(() => ({})),
      rpc("my_discount_code").catch(() => null),
      rpc("my_history").catch(() => null),
      rpc("my_past_teams").catch(() => []),
      rpc("my_account_credit").catch(() => null),
      rpc("my_pack").catch(() => null),
      readTeamupLink(),
      rpc("my_season").catch(() => null),
      readSettings(),
      // The WhatsApp invite, which only current members get. Its code loads only for them.
      rpc("my_team_chat_link").then(async (link) => {
        if (!link) return null;
        const { chatPanel } = await import("./team-chat.js?v=__BUILD__");
        return () => chatPanel(link);
      }).catch(() => null),
      rpc("my_calendar_link").catch(() => undefined),
      rpc("my_payment_agreement_required").catch(() => false),
      import("./my-picture.js?v=__BUILD__").then((m) => m.readPicturePanel(uid)).catch(() => null),
      import("./positions.js?v=__BUILD__").then((m) => m.readPositionsPanel(uid)).catch(() => null),
    ]);
  if (!current()) return {};
  // The history RPC normally provides receipts for both apps. Keep the local payments fallback.
  const payments = hist ? [] : await q(readPayments(uid).order("created_at", { ascending: false }));
  return {
    settings,
    tiers,
    agreements,
    accepted,
    teamupLinked,
    paymentRequired: !!paymentRequired,
    myCode,
    season,
    accountData: {
      plans: plans.filter((p) => p.active),
      terms: terms || {},
      hist,
      pastTeams,
      credit,
      pack,
      payments,
      chat,
      calendarLink,
      picturePanel,
      positionsPanel,
    },
  };
}

// The words for notifications name what the reader is holding, and how to allow them there (Apple, Google and Mozilla
// each keep it somewhere else).
const thisDevice = () => {
  const agent = navigator.userAgent;
  if (/iPhone|iPod/.test(agent)) return "iPhone";
  if (/iPad/.test(agent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(agent)) return /Mobile/.test(agent) ? "phone" : "tablet";
  return "computer";
};
// People who added the app before it was called The Pod may still see its old name there.
const LISTED = APP_NAME + " (it may still say Tsunami)";
function howToAllow(ios, installed) {
  const agent = navigator.userAgent, android = /Android/.test(agent), site = location.host;
  const safari = /Macintosh/.test(agent) && /Version\/.*Safari\//.test(agent);
  if (ios) return "Open the Settings app, tap Notifications, then " + LISTED + ", and turn on Allow Notifications.";
  if (android && installed) {
    return "Press and hold the icon for " + LISTED +
      " on your Home Screen, tap App info, then Notifications, and turn them on.";
  }
  if (android) return "Tap the icon left of the web address, then Permissions, then Notifications, and turn them on.";
  if (safari && installed) {
    return "Open System Settings, click Notifications, then " + LISTED + ", and allow notifications.";
  }
  if (safari) {
    return "In the menu bar, open Safari, Settings, Websites, then Notifications. Choose Allow next to " + site + ".";
  }
  if (/Firefox\//.test(agent)) {
    return "Click the permissions icon in the address bar and remove the block next to Send Notifications.";
  }
  return (installed ? "Open " + site + " in your browser. " : "") +
    "Click the icon left of the web address and turn on Notifications.";
}

export function createAccount({
  act,
  modal,
  render,
  refresh,
  toast,
  isBusy,
  setBusy,
  signOutHere,
  leaveFor,
  onClosed,
  isIOS,
  isStandalone,
  installButton,
  openSeason,
  openHundred,
  vapidPublicKey,
  minimumPassword,
  passwordProblem,
  reportProblemButton,
}) {
  const initialView = () => ({
    draft: null,
    capDraft: null,
    editDetails: false,
    detailsStep: 0,
    ticks: {},
    trialChoice: {},
    waiver: { name: "", ticks: new Set() },
    codeOpen: false,
    histView: { filter: "all", shown: 25 },
    payFilter: "all",
    payShown: 25,
    pushOn: undefined,
  });
  let ui = initialView();

  function clearDraft(leaving = false) {
    ui.draft = null;
    ui.detailsStep = 0;
    if (leaving) {
      ui.editDetails = false;
      ui.capDraft = null;
    }
  }

  function startEditing() {
    clearDraft();
    ui.editDetails = true;
    ui.detailsStep = 0;
  }

  const {
    usawStatusNotice,
    usawChoiceCard,
    detailsPanel,
    agreementsPanel,
    capNumbersPanel,
    pronounsPanel,
    dragNamePanel,
  } = createAccountDetails({
    act,
    render,
    ui: () => ui,
    startEditing,
  });
  const { membershipPanel, creditPanel, packPanel } = createAccountMembership({ act, ui: () => ui, isBusy, leaveFor });

  // 033: notifications (web push) for this device. Needs the club's public alert key in config.js (vapidPublicKey).
  const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const keyBytes = (s) =>
    Uint8Array.from(
      atob((s + "===".slice((s.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/")),
      (c) => c.charCodeAt(0),
    );
  async function pushSub() {
    if (!pushSupported()) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function alertsOn() {
    const state = ui;
    const perm = await Notification.requestPermission(); // first, while the tap still counts as the player's
    if (perm !== "granted") {
      throw new Error(
        perm === "denied"
          ? "Notifications are blocked on this " + thisDevice() + ". The steps to allow them are under the checkbox."
          : "Notifications are still off. Check the box again, then choose Allow when you're asked.",
      );
    }
    await navigator.serviceWorker.register("sw.js");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey) });
    const j = sub.toJSON();
    await rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    state.pushOn = true;
    return "Notifications are on for this " + thisDevice() + ".";
  }
  async function alertsOff() {
    const state = ui;
    const sub = await pushSub();
    if (sub) {
      await rpc("remove_push_subscription", { p_endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe();
    }
    state.pushOn = false;
    return "Notifications are off for this " + thisDevice() + ".";
  }
  const DISCREET_CACHE = "tsunami-prefs", DISCREET_KEY = "/__prefs/discreet-push";
  async function getDiscreetPush() {
    try {
      const c = await caches.open(DISCREET_CACHE);
      return Boolean(await c.match(DISCREET_KEY));
    } catch (_) {
      return false;
    }
  }
  async function setDiscreetPush(on) {
    const c = await caches.open(DISCREET_CACHE);
    if (on) await c.put(DISCREET_KEY, new Response("1"));
    else await c.delete(DISCREET_KEY);
  }
  function alertsPanel() {
    if (!vapidPublicKey) return null;
    const box = h("section", { class: "panel", id: "phone-alerts" }, h("h2", { text: "Notifications" }));
    const device = thisDevice();
    if (!pushSupported()) {
      add(
        box,
        isIOS() && !isStandalone()
          ? [
            h("p", {
              class: "sub",
              text: "Add the app to your Home Screen first, then turn them on there.",
            }),
            installButton(),
            h("p", {
              class: "muted",
              text: "There's nothing to download from the App Store. Open " + APP_NAME +
                " from its new icon to turn them on.",
            }),
            notificationHelpButton(),
          ]
          : h("p", {
            class: "muted",
            text: isIOS()
              ? "Notifications need iOS or iPadOS 16.4 or later. Update your " + device + ", then turn them on here."
              : "This browser can't show notifications. Chrome, Edge, Firefox and Safari can.",
          }),
      );
      return box;
    }
    const state = ui;
    if (state.pushOn === undefined) {
      state.pushOn = null;
      state.pushDiscreet = null;
      const update = (enabled, discreet) => {
        if (ui !== state) return;
        state.pushOn = enabled;
        state.pushDiscreet = discreet;
        render();
      };
      Promise.all([pushSub().then((s) => !!s, () => false), getDiscreetPush()]).then(([on, d]) => update(on, d));
    }
    add(
      box,
      h("p", {
        class: "sub",
        text: "These pop up on your screen. They don't use your phone number.",
      }),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          id: "push_on",
          checked: !!state.pushOn,
          disabled: isBusy() || state.pushOn === null,
          onchange: (e) => {
            e.target.blur(); // the page isn't redrawn while a field has focus, and a refusal has to clear the check
            act(e.target.checked ? alertsOn : alertsOff, (x) => x);
          },
        }),
        " Show notifications on this " + device +
          " when a spot opens for you, a practice you're in is canceled or moved, or a payment fails.",
      ),
      state.pushOn
        ? h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            id: "push_discreet",
            checked: !!state.pushDiscreet,
            disabled: isBusy() || state.pushDiscreet === null,
            onchange: (e) =>
              act(async () => {
                const on = e.target.checked;
                await setDiscreetPush(on);
                state.pushDiscreet = on;
                return on ? 'Notifications will say only "Practice update".' : "Notifications will show the details.";
              }, (x) => x),
          }),
          ' Hide the details on my lock screen. Notifications say only "Practice update" until you open ' + APP_NAME +
            ".",
        )
        : null,
      Notification.permission === "denied"
        ? h("p", {
          class: "muted",
          text: "Notifications are blocked on this " + device + ". " + howToAllow(isIOS(), isStandalone()) +
            " Then check the box again.",
        })
        : null,
      notificationHelpButton(),
    );
    return box;
  }
  function reminderPanel() {
    return h(
      "section",
      { class: "panel", id: "reminders" },
      h("h2", { text: "Practice reminders" }),
      h("p", {
        class: "sub",
        text: "You get a notification, or an email if notifications are off.",
      }),
      notificationHelpButton(),
      reminderPicker("remind_hours"),
    );
  }
  function calendarPanel(link) {
    const on = neutralCalendarTitle();
    return h(
      "section",
      { class: "panel", id: "calendar-prefs" },
      h("h2", { text: "Calendar" }),
      calendarLinkPart(link, act),
      h("h3", { text: "Practices you add one at a time" }),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          id: "cal_neutral",
          checked: on,
          "aria-describedby": "cal-neutral-help",
          onchange: (e) => {
            const next = e.target.checked;
            e.target.blur();
            if (!setNeutralCalendarTitle(next)) {
              e.target.checked = neutralCalendarTitle();
              toast("This browser won't save this setting, so calendar entries will use the default.", true);
              render();
              return;
            }
            toast(
              next
                ? 'Calendar entries on this device will use "Pool".'
                : 'Calendar entries on this device will use "SF Tsunami practice".',
            );
            render();
          },
        }),
        h("span", { text: 'Use "Pool" as the calendar title instead of "SF Tsunami practice".' }),
      ),
      h("small", {
        class: "muted",
        id: "cal-neutral-help",
        text:
          "Applies to this device only, and only to practices added from now on. Also leaves the team name and app link out of the calendar entry.",
      }),
    );
  }
  // Milestones and the season recap (20261225040000). The numbers come from my_season.
  function seasonPanel(season) {
    if (!season) return null;
    const recap = season.recap;
    return h(
      "section",
      { class: "panel", id: "season" },
      h("h2", { text: "Your season" }),
      recap
        ? h(
          "div",
          { class: "row" },
          h("span", { text: plural(recap.practices, "practice") + " in " + recap.season + "." }),
          h("button", { class: "btn", text: "See your season", onclick: openSeason }),
        )
        : null,
      season.hundred
        ? h(
          "div",
          { class: "row" },
          h("span", { text: "You've reached " + season.hundred.practices + " practices." }),
          h("button", { class: "btn", text: "See your poster", onclick: openHundred }),
        )
        : null,
      seasonToggle(
        "season_on",
        season.on,
        "set_my_season_notes",
        "Show milestones, a welcome back after a break, and your private season recap.",
        "Milestones and your season recap",
      ),
      season.on
        ? seasonToggle(
          "season_match_on",
          season.match_on !== false,
          "set_my_season_match",
          "Include my first name and last initial in practice matches.",
          "Practice matches",
        )
        : null,
      season.on
        ? seasonToggle(
          "shared_practices_on",
          season.shared_on,
          "set_my_shared_practices",
          "Show a teammate and me each other's names when we reach 10, 25 or 50 practices together. We both have to turn this on.",
          "Shared practices",
        )
        : null,
    );
  }
  function seasonToggle(id, checked, action, label, name) {
    return h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        id,
        checked: !!checked,
        onchange: (event) => {
          const on = event.target.checked;
          event.target.blur();
          act(() => rpc(action, { p_on: on }), name + (on ? " are on." : " are off."));
        },
      }),
      h("span", { text: label }),
    );
  }
  // Whether coaches may write to them when they stop coming (the check-in radar, 20270103020000).
  const checkInsPanel = (me) =>
    me
      ? h(
        "section",
        { class: "panel", id: "check-ins" },
        h("h2", { text: "Check-ins" }),
        h("p", { class: "sub", text: "If you stop coming for a while, a board member may reach out to say hello." }),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: !!me.no_check_ins,
            onchange: (event) => {
              const no = event.target.checked;
              event.target.blur();
              act(
                () => rpc("set_my_no_check_ins", { p_no: no }),
                no ? "We won't reach out if you stop coming." : "A board member may reach out to say hello.",
              );
            },
          }),
          h("span", { text: "Please don't contact me if I stop coming" }),
        ),
      )
      : null;
  // Under a practice: the player's team that day, which opens to who else was on it.
  function pastTeam(x, pastTeams) {
    const t = x.source === "app" && x.status === "came" &&
      pastTeams.find((t) => ms(t.starts_at) === ms(x.starts_at) && t.venue === x.venue);
    if (!t) return null;
    const team = [(teamOf(t.team)?.[1] || t.team) + " caps", t.name].filter(Boolean).join(" · ");
    return t.with?.length
      ? h(
        "details",
        { class: "more-info" },
        h("summary", { text: team }),
        h("small", { text: "With " + new Intl.ListFormat("en-US").format(t.with) }),
      )
      : h("small", { text: team });
  }
  function practiceHistoryPanel(hist, pastTeams) {
    if (!hist) return null;
    return h(
      "section",
      { class: "panel", id: "history" },
      h("h2", { text: "Practice history" }),
      h("p", {
        class: "sub",
        text: (hist.totals || {}).from_teamup
          ? "Every practice you signed up for, here and in TeamUp."
          : "Every practice you signed up for.",
      }),
      ...sessionsBlock(hist, ui.histView, render, (x) => pastTeam(x, pastTeams || [])),
      teamupMemberships(hist),
    );
  }
  function historyPanel(hist, payments) {
    // From my_history (app and TeamUp together); if that could not load, this app's payments alone.
    const all = hist
      ? hist.payments || []
      : payments.map((x) => ({ ...x, source: "app", at: x.created_at, status: "paid", refunded_cents: 0 }));
    const t = hist && hist.totals ? hist.totals : {
      paid_cents: all.filter((x) => x.kind !== "refund").reduce((a, x) => a + x.amount_cents, 0),
      refunded_cents: all.filter((x) => x.kind === "refund").reduce((a, x) => a - x.amount_cents, 0),
    };
    const rows = all.filter((x) =>
      ui.payFilter === "all" ||
      (ui.payFilter === "refunded" ? x.kind === "refund" || x.refunded_cents > 0 : x.kind !== "refund")
    );
    return h(
      "section",
      { class: "panel", id: "payments" },
      h("h2", { text: "Payment history" }),
      h("p", {
        class: "sub",
        text: all.some((x) => x.source === "teamup")
          ? "Every payment and refund, here and in TeamUp."
          : "Every payment and refund, with Stripe receipts.",
      }),
      h(
        "div",
        { class: "stat" },
        h("div", {}, h("b", { text: money(t.paid_cents || 0) }), h("span", { text: "Paid" })),
        h("div", {}, h("b", { text: money(t.refunded_cents || 0) }), h("span", { text: "Refunded" })),
      ),
      h(
        "div",
        { class: "seg", role: "group", "aria-label": "Filter payments" },
        [["all", "All"], ["paid", "Paid"], ["refunded", "Refunded"]].map(([k, l]) =>
          h("button", {
            text: l,
            "aria-pressed": ui.payFilter === k,
            onclick: () => {
              ui.payFilter = k;
              ui.payShown = 25;
              render();
            },
          })
        ),
      ),
      rows.length
        ? h("div", { class: "list" }, rows.slice(0, ui.payShown).map(payRow))
        : h("div", { class: "empty", text: "Nothing here yet. Your payments will show up here." }),
      rows.length > ui.payShown
        ? h("button", {
          class: "link",
          "data-k": "more-payments",
          text: "Show more (" + (rows.length - ui.payShown) + " more)",
          onclick: () => {
            ui.payShown += 50;
            render();
          },
        })
        : null,
    );
  }
  function signInPanel({ email, staffRole, staff }) {
    const d = { pw: "" };
    return h(
      "section",
      { class: "panel", id: "sign-in" },
      h("h2", { text: "Sign-in" }),
      h("p", { class: "sub", text: "Signed in as " + (email || "") }),
      staffRole
        ? h(
          "p",
          { class: "sub" },
          staff ? "Two-step sign-in: done for this session." : "Two-step sign-in: needed for Club tools. ",
          staff ? null : h("a", { href: "#coach", text: "Do it now" }),
        )
        : null,
      h(
        "div",
        { class: "grid2" },
        h(
          "label",
          { class: "f" },
          "New password",
          h("input", {
            type: "password",
            autocomplete: "new-password",
            minLength: minimumPassword,
            oninput: (e) => {
              d.pw = e.target.value;
            },
          }),
        ),
        h(
          "div",
          { class: "row low" },
          h("button", {
            class: "btn",
            text: "Change password",
            onclick: () =>
              act(async () => {
                const problem = await passwordProblem(d.pw);
                if (problem) throw fieldError(problem, "New password");
                await q(sb.auth.updateUser({ password: d.pw })).catch((e) => {
                  throw /reauth/i.test(e.message)
                    ? new Error("For safety, sign out and sign in again, then change your password.")
                    : e;
                });
              }, "Password changed."),
          }),
        ),
      ),
    );
  }
  // The page is a list of rows, each saying where things stand. Tapping one opens its sections in place. One that needs
  // something starts open.
  /** @param {string} key @param {string} name @param {any[]} body @param {{ status?: any, tone?: string, open?: any }} [more] */
  function row(
    key,
    name,
    body,
    { status = null, tone = "", open = false } = {},
  ) {
    const inside = body.filter(Boolean);
    if (!inside.length) return null;
    return h(
      "details",
      { class: "fold", "data-k": "account:" + key, open: !!open },
      h(
        "summary",
        {},
        h("span", { text: name }),
        status ? h("span", { class: tone ? "chip " + tone : "muted", text: status }) : null,
      ),
      h("div", { class: "fold-body" }, inside),
    );
  }
  const group = (name, rows) => {
    const shown = rows.filter(Boolean);
    return shown.length
      ? [
        h("h3", { class: "eyebrow", text: name }),
        h("section", { class: "account-rows", "aria-label": name }, shown),
      ]
      : [];
  };
  const PLAYING = [
    ["active", "Playing", "You get reminders about practices."],
    [
      "break",
      "Taking a break",
      "No reminders about practices or USA Water Polo. You still hear about socials and tournaments.",
    ],
    [
      "social_only",
      "Socials only, or alumni",
      "No reminders about practices or USA Water Polo. You still see team news, socials and tournaments.",
    ],
  ];
  // Take a break (#account/break): whether you're playing, and pausing what you pay, on one page.
  function breakPage({ me, membership, pausePanel }) {
    const now = me?.member_status || "active";
    return [
      h("a", { class: "link", href: "#account", text: "← Account" }),
      h("h2", { class: "page-title", text: "Take a break" }),
      h(
        "section",
        { class: "panel", id: "playing" },
        h("h3", { text: "Playing" }),
        h(
          "div",
          { class: "row", role: "group", "aria-label": "Playing" },
          PLAYING.map(([status, text]) =>
            h("button", {
              class: "btn sm" + (status === now ? " primary" : ""),
              "aria-pressed": String(status === now),
              "data-k": "playing:" + status,
              text,
              onclick: () =>
                status === now ? null : act(() => rpc("set_my_member_status", { p_status: status }), "Saved."),
            })
          ),
        ),
        h("p", { class: "muted", text: PLAYING.find(([status]) => status === now)?.[2] || "" }),
        h("p", { class: "muted", text: "Practices you already signed up for stay. Cancel any you can't make." }),
      ),
      pausePanel || h(
        "section",
        { class: "panel" },
        h("h3", { text: "Paying" }),
        h("p", {
          text: membership?.active
            ? "Your membership can't be paused here. Ask an admin."
            : "You pay per practice, so there's nothing to pause.",
        }),
      ),
    ];
  }
  const shortDay = (at) => F(ms(at), { month: "short", day: "numeric" });
  function accountView(context, data) {
    const { me, now, teamupLinked, agreements, accepted, admin, mustAgree } = context;
    if (context.page === "break") return breakPage(context);
    const { hist, pastTeams, payments, credit, pack } = data;
    const confirmed = me?.profile_confirmed_at;
    const toAgree = agreements.filter((a) => mustAgree(a) && !accepted[a.id]).length;
    const plan = context.membership?.active ? context.membership.tier || "Active" : null;
    const came = hist?.totals?.came;
    const agreementsRow = row("agreements", "Agreements", [
      agreementsPanel(agreements, accepted, confirmed && !ui.editDetails, mustAgree),
    ], { status: toAgree ? toAgree + " to do" : "Agreed", tone: toAgree ? "warn" : "", open: toAgree });
    return [
      h("h2", { class: "page-title", text: "Account" }),
      usawStatusNotice(me),
      usawChoiceCard(me),
      toAgree ? agreementsRow : null,
      ...group("I want to", [
        h(
          "a",
          { class: "fold", "data-k": "account:break", href: "#account/break" },
          h("span", { text: "Take a break" }),
          h("span", {
            class: "muted",
            text: { break: "Taking a break", social_only: "Socials only" }[me?.member_status] || "",
          }),
        ),
        row("payments", "Fix a payment or get a receipt", [historyPanel(hist, payments)]),
        row("membership", "Change my membership", [membershipPanel(context, data)], { status: plan }),
        row("details", "Update my details", [detailsPanel(me, now, teamupLinked)], {
          status: confirmed ? "Confirmed " + shortDay(confirmed) : "To do",
          tone: confirmed ? "" : "warn",
          open: !confirmed || ui.editDetails,
        }),
        row("reminders", "Choose what you tell me", [
          alertsPanel(),
          reminderPanel(),
          newsPanel(act),
          calendarPanel(data.calendarLink),
        ]),
        row("help", "Get help", [helpPanel(context.safety)]),
      ]),
      ...group("Everything else", [
        row("history", "Where I've been", [practiceHistoryPanel(hist, pastTeams), seasonPanel(context.season)], {
          status: came ? plural(came, "practice") : null,
        }),
        row("credit", "Credit and bootcamp pack", [creditPanel(credit), packPanel(pack, credit)]),
        row("picture", "Picture, pronouns and drag name", [
          data.picturePanel?.(me, act, !!context.boardCard),
          pronounsPanel(me),
          dragNamePanel(me),
          context.boardCard,
        ]),
        row("caps", "Cap numbers and positions", [capNumbersPanel(me), data.positionsPanel?.(act)], {
          status: me?.cap_numbers?.join(", "),
        }),
        toAgree ? null : agreementsRow,
        row("charges", "Paying when you didn't sign up", [
          cardChargePanel(me, agreements.some((a) => a.kind === "payment" && mustAgree(a))),
        ]),
        row("more", "Check-ins and volunteering", [
          context.checkIns ? checkInsPanel(me) : null,
          ...context.extras,
        ]),
        row("chat", "Team WhatsApp", [data.chat?.()]),
        row("sign-in", "Email and password", [signInPanel(context)]),
        row("data", "Privacy and your data", [dataPanel(me, admin)]),
      ]),
      h(
        "div",
        { class: "row" },
        h("button", {
          class: "btn ghost",
          text: "Sign out",
          onclick: () => signOutHere("global"),
        }),
      ),
    ].filter(Boolean);
  }
  // Download what the app holds about you, or close your account (015_my_data.sql and the close-account
  // function).
  function helpPanel(safety) {
    return h(
      "section",
      { class: "panel", id: "help" },
      h("p", { class: "sub", text: "Ask the board a question, or tell us something isn't working." }),
      h(
        "div",
        { class: "row" },
        getHelpButton(),
        reportProblemButton(),
        safety ? h("a", { class: "btn ghost", href: "#safety", text: "Safety and conduct" }) : null,
      ),
    );
  }
  function dataPanel(me, admin) {
    if (!me) return null;
    return h(
      "section",
      { class: "panel", id: "your-data" },
      h("h2", { text: "Your data" }),
      h("p", { class: "sub", text: "Download what this app holds about you, or close your account." }),
      h(
        "div",
        { class: "row" },
        h("button", { class: "btn", text: "Download my data", onclick: downloadMyData }),
        admin ? null : h("button", { class: "btn ghost", text: "Close my account…", onclick: closeAccountDialog }),
      ),
    );
  }
  async function downloadMyData() {
    if (isBusy()) return;
    setBusy(true);
    render();
    try {
      const data = await rpc("my_data");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const a = h("a", { href: url, download: "sf-tsunami-my-data-" + isoDay(Date.now()) + ".json" });
      add(document.body, a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast("Your data is downloading. Look in your downloads.");
    } catch (e) {
      toast(e.message || "Couldn't download your data. Check your connection and try again.", true);
    } finally {
      setBusy(false);
      render();
    }
  }
  async function closeAccountDialog() {
    let chk;
    try {
      chk = await rpc("my_account_closing");
    } catch (e) {
      toast(e.message || "Couldn't check your account. Check your connection and try again.", true);
      return;
    }
    const blockers = chk.blockers || [], warnings = chk.warnings || [];
    if (blockers.length) {
      const close = modal([
        h("h3", { text: "Before you close your account" }),
        h("ul", { class: "plain" }, blockers.map((b) => h("li", { text: b }))),
        h("div", { class: "row end" }, h("button", { class: "btn primary", text: "OK", onclick: () => close() })),
      ]);
      return;
    }
    let go = null;
    const close = modal([
      h("h3", { text: "Close your account?" }),
      h("p", {
        text:
          "This can't be undone. You'll be signed out, and your profile details, saved card, TeamUp history, notifications, and notes are removed.",
      }),
      warnings.length ? h("ul", { class: "plain" }, warnings.map((w) => h("li", { text: w }))) : null,
      h("p", {
        class: "muted",
        text:
          "Without your name or email, the club keeps payment, refund, and credit records, past practice signups, tournament spots and payments, agreements you accepted, and club activity log entries for its accounts. The club also keeps your entry in the club's USA Water Polo membership list, which includes your name, birthday and member number. Download your data first if you want a copy.",
      }),
      h(
        "label",
        { class: "f" },
        "Type CLOSE to confirm",
        h("input", {
          id: "close_confirm",
          autocomplete: "off",
          oninput: (e) => {
            go.disabled = e.target.value.trim().toUpperCase() !== "CLOSE";
          },
        }),
      ),
      h(
        "div",
        { class: "row end" },
        h("button", { class: "btn ghost", text: "Keep my account", onclick: () => close() }),
        go = h("button", {
          class: "btn danger",
          text: "Close my account",
          disabled: true,
          onclick: () => {
            close();
            finishClosing();
          },
        }),
      ),
    ]);
  }
  // Also used when a closing stopped partway (the profile is already closed): pressing the button again finishes it.
  async function finishClosing() {
    if (isBusy()) return;
    setBusy(true);
    render();
    try {
      const id = S.session?.user.id;
      await fn("close-account", {});
      // Level up's plan and test results are kept under their id, or under the bare name from before they signed in (kept-as.js).
      for (const k of ["six-weeks", "pool-tests", "goalie-tests"]) {
        localStorage.removeItem(k + ":" + id);
        localStorage.removeItem(k);
      }
      onClosed();
      setBusy(false);
      await signOutHere("local"); // closing already ended every session of the deleted sign-in
    } catch (e) {
      toast(e.message || "Couldn't close your account. Try again, or email secretary@tsunamipolo.org.", true);
      setBusy(false);
      await refresh({ replace: true });
    }
  }
  function closingView() {
    return [
      h(
        "section",
        { class: "panel" },
        h("h2", { text: "Your account is closing" }),
        h("p", {
          text:
            "Closing your account stopped partway. Your details are already deleted. Finish closing to remove your sign-in and saved card.",
        }),
        h(
          "div",
          { class: "row end" },
          h("button", { class: "btn danger", text: "Finish closing", onclick: finishClosing }),
        ),
      ),
    ];
  }
  // Players agree when they join that Tsunami can charge their saved card (the payment agreement, under Agreements). Card
  // network rules let them take it back.
  function cardChargePanel(me, required) {
    if (!me?.card_charge_ok_at) return null;
    return h(
      "section",
      { class: "panel", id: "card-charges" },
      h("h2", { text: "Paying when you didn't sign up" }),
      h("p", {
        text: "On " + F(ms(me.card_charge_ok_at), { month: "short", day: "numeric", year: "numeric" }) +
          ", you agreed that if you come to a practice or event without signing up, Tsunami can charge what you owe " +
          "to your saved card. You'll get an email receipt each time.",
      }),
      h("button", {
        class: "btn sm ghost",
        text: "Take back my agreement",
        onclick: async () => {
          if (
            await ask(
              "Take back your payment agreement?",
              "Tsunami won't charge your card when you come without signing up. " +
                (required
                  ? "You'll need to agree again before you sign up for another practice."
                  : "We'll email you a link to pay instead."),
              "Take it back",
            )
          ) {
            act(
              () => rpc("set_card_charge_ok", { p_ok: false }),
              "Done. Tsunami can no longer charge your saved card.",
            );
          }
        },
      }),
    );
  }

  return {
    accountView,
    closingView,
    alertsOff,
    startEditing,
    clearDraft,
    reset: () => {
      ui = initialView();
    },
  };
}
