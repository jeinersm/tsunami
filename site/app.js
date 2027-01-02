// @ts-check
// SF Tsunami practice signup: browser app on supabase-js.
// Every signup, capacity, waitlist, membership and refund
// decision is made by the database (claim_spot, switch_role, cancel_signup_db, ...) or by the Edge Functions;
// this file only shows data and calls them.
import {
  $,
  busy,
  byId,
  canOpen,
  cfg,
  clearRefCache,
  DIRECTORY_COLUMNS,
  doneWorking,
  featureOn,
  getHelp,
  isActive,
  isAdmin,
  isCoachOnly,
  isIOS,
  isMyBirthdayWeek,
  isPast,
  isStaff,
  isStaffRole,
  isStandalone,
  keepWanted,
  lateOpen,
  leaveFor,
  LEAVING,
  MIN_PASSWORD,
  modal,
  mustAgree,
  nextSession,
  normPractice,
  passwordProblem,
  practiceCutoff,
  readAccepted,
  readAgreements,
  readCoachSignups,
  readPayments,
  readPlans,
  readPractices,
  readRosterProfiles,
  readSettings,
  readTiers,
  readVenues,
  reportProblemButton,
  S,
  screenKey,
  sessionRevision,
  setBusy,
  STAMPED,
  takeWanted,
  toast,
  working,
} from "./app-state.js?v=__BUILD__";
import {
  afterCheckout,
  bookingProblems,
  clubAlertsBanner,
  couldntLoad,
  forgetPayLink,
  installButton,
  listenForInstall,
  openHundred,
  openSeason,
  payFromLink,
  practicesView,
  readClubEvents,
  syncClubAlerts,
} from "./practices-view.js?v=__BUILD__";
import { practicePage } from "./practice-card.js?v=__BUILD__";
import { clearProblems, keepProblems, showProblem, whereTapped } from "./problems.js?v=__BUILD__";
import {
  forgetSchedule,
  noAnswer,
  offlineBanner,
  purgeExpiredOffline,
  savedList,
  savedSchedule,
  savedSignIn,
  saveSchedule,
} from "./saved-schedule.js?v=__BUILD__";
import { authView, ifNew, introFor, recoveryCodeView, recoveryDialog } from "./sign-in-view.js?v=__BUILD__";
import {
  coachCheckin,
  coachData,
  coachLoaded,
  coachMembers,
  coachPayments,
  coachReports,
  coachSetup,
  coachTeamUp,
  coachUsawp,
  coachView,
  loadClub,
  loadClubHome,
  loadCoach,
  loadMembers,
  loadPayments,
  loadReports,
  loadSetup,
  loadTeamUp,
  loadUsawp,
} from "./staff-view.js?v=__BUILD__";
import { allRows, client as sb, initializeSupabase, q, rpc, signOut } from "./supabase-client.js?v=__BUILD__";
import {
  applySavedTheme,
  closeDrops,
  fill,
  h,
  initAppCtx,
  isoDay,
  loadingPage,
  refreshViewHandlers,
} from "./view-helpers.js?v=__BUILD__";

// These pages load when they are opened.
const pages = {};
const readPlaysScreen = async (id) => (pages.plays = await import("./plays.js?v=__BUILD__")).readPlays(id);
// The plan on a practice's page. Without it the rest of the page still works, so a failed read only leaves it out.
const readPagePlan = async (practices, settings, plays) => {
  const id = S.practiceId, p = practices.find((x) => x.id === id);
  if (!p || p.cancelled || !(featureOn("practice_plans", settings) || isStaff())) return { planPractice: null };
  const plan = pages.plan = await import("./practice-plan.js?v=__BUILD__");
  return await plan.readPlan(p, plays);
};
const readPastPlansScreen = async () => {
  const [page, settings] = await Promise.all([import("./past-plans.js?v=__BUILD__"), readSettings()]);
  pages.past = page;
  return { settings, pastPlans: await page.readPastPlans() };
};
const readPastNewsScreen = async () => {
  const [page, settings] = await Promise.all([import("./past-news.js?v=__BUILD__"), readSettings()]);
  pages.pastNews = page;
  return { settings, pastNews: await page.readPastNews() };
};
const readSeasonScreen = async (year) => {
  pages.season = await import("./season-plan.js?v=__BUILD__");
  if (isStaff()) await pages.season.readSeason(year);
  return {};
};
const readSearchScreen = async () => {
  const [page, settings] = await Promise.all([import("./search.js?v=__BUILD__"), readSettings()]);
  pages.search = page;
  return { settings };
};
const readSkillsScreen = async () => ({
  skills: await (pages.skills = await import("./skills.js?v=__BUILD__")).readSkills(),
});

/* ---------- Supabase calls ---------- */
async function signOutHere(scope) {
  await account.alertsOff().catch(() => {}); // 033: a shared device stops getting this person's alerts
  try {
    // The at-home log has no other copy, so it's put away under their name until they sign in here again (home-log.js).
    // If one is there already, both are kept. "local" is someone closing their account, which clears it.
    const log = localStorage.getItem("tsunami.home_program"), away = "tsunami.home_program:" + S.session?.user.id;
    if (scope !== "global") localStorage.removeItem(away);
    else if (log && S.session) {
      localStorage.setItem(away, "[" + [localStorage.getItem(away), log].filter(Boolean).join() + "]");
    }
    for (
      const k of [
        "tsunami.home_program",
        "tsunami_quiz_scores",
        "tsunami.pay",
        "tsunami.recap",
        "tsunami-news-hidden",
        "tsunami-welcome-back-hidden",
        INTRO_STORE,
      ]
    ) {
      localStorage.removeItem(k);
    }
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("tsunami-teamup-run:") || k.startsWith("tsunami-usawp-run:"))) {
        localStorage.removeItem(k);
      }
    }
  } catch (_) {
    // Ignore storage errors in private browsing.
  }
  await signOut(scope);
}

// Someone joining, booking or paying was told no. The reason is counted, without who, and the error offers help.
function stopped(message, place) {
  if (!message || !["practices", "account", "tournaments", "events"].includes(S.view)) return null;
  if (S.session) rpc("count_refusal", { p_message: message }).catch(() => {});
  return () => getHelp(message, place);
}

// close: the window this was started from. It closes once the work is done, so a failed save keeps what was typed.
// closeIfUnsure: it also closes when no answer came, for work that must not be done twice.
async function act(
  work,
  ok,
  { updateRoster = false, doing = null, close = null, closeIfUnsure = false, look = false } = {},
) {
  if (busy) return;
  const place = whereTapped();
  clearProblems(place);
  setBusy(true);
  if (doing) working(doing);
  render({ updatePractices: updateRoster, updateCheckin: true });
  try {
    const r = await work();
    if (r === LEAVING) return;
    if (close) {
      close();
      clearProblems(place); // now what was shown beside the button that opened it
    }
    doneWorking();
    const t = ok ? (typeof ok === "function" ? ok(r) : ok) : null;
    if (t?.err) showProblem(t.text, null, place, stopped(t.text, place));
    else if (t) toast(t.text || t);
  } catch (e) {
    doneWorking();
    const unsure = e.lost || noAnswer(e.message);
    if (closeIfUnsure && unsure) close?.();
    window.TSUNAMI_ERRORS?.caught(e);
    // With no answer, the request may or may not have reached the server.
    showProblem(
      noAnswer(e.message)
        ? "We couldn't reach the server. Check your connection, then check this page before trying again."
        : e.message || "Couldn't save that. Check your connection and try again.",
      e.field,
      place,
      !e.field && !noAnswer(e.message) && stopped(e.message, place),
    );
  } finally {
    setBusy(false);
    // It only asked something, and what it asks next shouldn't wait for the page.
    if (look) render({ updatePractices: updateRoster, updateCheckin: true });
    else {
      if (S.view === "coach" || S.view === "account") clearRefCache();
      tournamentRefreshAt = 0; // it may have added or changed one
      await refresh({ replace: true, updateRoster });
    }
  }
}

async function readIdentity() {
  const [me, membership, level] = await Promise.all([
    rpc("my_profile"),
    rpc("my_membership"),
    sb.auth.mfa.getAuthenticatorAssuranceLevel(),
  ]);
  return { me, membership, aal: level?.data?.currentLevel || null, aalNext: level?.data?.nextLevel || null };
}

// Only onboarding uses the legacy TeamUp response. Remember whether the details came from TeamUp for this sign-in.
const readTeamupLink = () =>
  S.me && !S.me.profile_confirmed_at && S.teamupLinked === null
    ? rpc("my_teamup_history").then((rows) => !!rows?.length).catch(() => null)
    : S.teamupLinked;

const accountQueries = {
  readSettings,
  readPlans,
  readTiers,
  readAgreements,
  readAccepted,
  readTeamupLink,
  readPayments,
};

async function readManagedPractices(managed) {
  if (!managed.length) {
    return { managedPractices: [], staffRows: [], profiles: {}, coachSignups: [], coachInvites: [], usawWarn: {} };
  }
  const roster = rpc("staff_roster", { p_practices: managed });
  if (!isAdmin()) return { staffRows: await roster || [], managedPractices: managed };
  const [staffRows, coachSignups, coachInvites, warnings, venues] = await Promise.all([
    roster,
    readCoachSignups(managed),
    q(sb.from("invites").select("*").in("practice_id", managed)),
    rpc("coach_usaw_warnings", { p_practices: managed }).catch(() => []),
    readVenues(),
  ]);
  const rosterIds = new Set(coachSignups.map((s) => s.user_id));
  const inviteIds = [...new Set(coachInvites.map((i) => i.user_id))].filter((id) => !rosterIds.has(id));
  const [profiles, inviteNames] = await Promise.all([
    readRosterProfiles([...rosterIds]),
    inviteIds.length
      ? allRows(() => sb.from("profiles").select(DIRECTORY_COLUMNS).in("id", inviteIds).order("id"))
      : [],
  ]);
  return {
    staffRows: staffRows || [],
    coachSignups,
    profiles: byId([...profiles, ...inviteNames]),
    coachInvites,
    venues,
    usawWarn: Object.fromEntries((warnings || []).map((w) => [w.signup_id, w.warning])),
    managedPractices: managed,
  };
}

// Golden Gate mode follows Olympic Club dates and big tournament weeks in Pacific time.
// Olympic Club days are kept on the phone so the next visit starts with the right colors.
const GATE = "tsunami.gate";
let gateDays = [];
try {
  gateDays = JSON.parse(localStorage.getItem(GATE)) || [];
} catch { /* storage off: the colors come with the practices */ }
function rememberGate(practices) {
  const today = isoDay(S.now);
  gateDays = [
    ...new Set(
      practices.filter((p) => p.kind === "olympic_club" && !p.cancelled).map((p) => isoDay(p.start)),
    ),
  ].filter((day) => day >= today);
  try {
    localStorage.setItem(GATE, JSON.stringify(gateDays));
  } catch { /* as above */ }
}
// seasonal.js and its styles load only while a holiday, a milestone, a birthday week or a first practice is on.
// HOLIDAYS is the days a holiday can fall on, Pacific time; seasonal.js knows which of them it is.
const HOLIDAYS =
  /^(03-(1[6-9]|2.|3.)|04-..|05-([01].|2[0-8])|06-..|07-(19|2.|3.)|09-(1[7-9]|2.|3.)|10-(0.|1[0-4]|2[5-9]|3.)|11-(1[4-9]|2[05-9]|30)|12-01)$/;
let dressing;
function dressUp(gate) {
  if (S.seasonal) return S.seasonal.dress(gate);
  if (
    dressing || !S.session ||
    !(S.season?.first || S.season?.lifetime || S.season?.shared || S.splish || isMyBirthdayWeek() ||
      HOLIDAYS.test(isoDay(S.now).slice(5)) ||
      S.tournaments?.some((t) => /montr[eé]al/i.test(t.name + t.pool_name)))
  ) return;
  // Room for the icing.
  if (isMyBirthdayWeek()) document.documentElement.classList.add("iced");
  dressing = import("./seasonal.js?v=__BUILD__").then(async (m) => {
    await m.styled();
    S.seasonal = m;
    render();
  }).catch(() => dressing = null);
}
function goldenGate() {
  const day = isoDay(S.now), root = document.documentElement;
  const olympic = !(S.authKnown && !S.session) && gateDays.includes(day);
  const tournament = !!S.session &&
    !!S.tournaments?.some(({ golden_gate_from, ends_on }) =>
      golden_gate_from && golden_gate_from <= day && day <= ends_on
    );
  const on = olympic || tournament;
  const subtitle = $(".brand small");
  dressUp(on);
  const label = olympic ? "Olympic Club day" : S.session && S.seasonal?.label() ||
    (tournament ? "Tournament week" : "Team app");
  if (subtitle.textContent !== label) subtitle.textContent = label;
  if (root.classList.contains("gate") === on) return;
  root.classList.toggle("gate", on);
  // The phone's status bar.
  const bars = /** @type {NodeListOf<HTMLMetaElement>} */ (document.querySelectorAll('meta[name="theme-color"]'));
  for (const bar of bars) {
    bar.dataset.usual ||= bar.content;
    bar.content = on ? (bar.media.includes("dark") ? "#9c2b22" : "#c0362c") : bar.dataset.usual;
  }
}

// Set once someone has been to enough practices not to need "If you're new" (introFor).
const INTRO_STORE = "tsunami-intro-done";
function introDone() {
  try {
    return !!localStorage.getItem(INTRO_STORE);
  } catch (_) {
    return true; // storage off: it would be asked every time
  }
}
const finishIntro = () => {
  try {
    localStorage.setItem(INTRO_STORE, "1");
  } catch (_) { /* storage off */ }
};

// Every practice they have been to takes a while to count, so it's only asked about someone who may be new, and the
// practices don't wait long for it: a slow answer leaves the card for the next visit.
function readIntro(season) {
  if (introDone()) return null;
  if (season?.recap?.practices >= 3) {
    finishIntro();
    return null;
  }
  return Promise.race([
    rpc("my_history").then((history) => {
      S.came = history?.totals?.came ?? null;
      return introFor(history, finishIntro);
    }).catch(() => null),
    new Promise((done) => setTimeout(done, 1500, null)),
  ]);
}

// Starts the practice page's reads. "spots" needs the list of practices, so it starts as soon as that is here. The slowest
// reads (the season, above all) are waited for only at the end, so they don't hold up the rest.
function readPracticeBatch1(uid) {
  const settings = readSettings(), practices = readPractices();
  const spots = Promise.all([settings, practices]).then(([settings, practices]) => {
    const ids = practices.map((p) => p.id);
    const priceable = practices.filter((p) => !p.cancelled && (!isPast(p) || lateOpen(p, settings))).map((p) => p.id);
    return Promise.all([
      ids.length ? q(sb.from("signups").select("*").eq("user_id", uid).in("practice_id", ids)) : [],
      priceable.length ? rpc("my_prices", { p_practices: priceable }).catch(() => null) : {},
      ids.length
        ? allRows(() => sb.rpc("practice_card_summaries", { p_practices: ids }).order("practice_id")).then(
          async (rows) => {
            if (rows.some((c) => c.hello)) {
              S.hellos ||= (await import("./blessing.js?v=__BUILD__").catch(() => null))?.hellos;
            }
            return rows;
          },
        ).catch(() => null)
        : [],
    ]);
  });
  const core = Promise.all([
    settings,
    practices,
    readTiers(),
    readAgreements(),
    readAccepted(uid),
    q(sb.from("invites").select("practice_id").eq("user_id", uid)),
  ]);
  // A failure is reported by whoever waits for these. Without this, one nobody waited for would count as an error too.
  for (const reading of [spots, core]) reading.catch(() => {});
  return {
    core,
    spots,
    owed: rpc("my_owed").catch(() => null),
    season: rpc("my_season").catch(() => null),
    plays: rpc("my_plays").catch(() => false),
  };
}

async function readPracticeScreen(uid, managed, opened, current, started) {
  const batch1 = started || readPracticeBatch1(uid);
  const [settings, practices, tiers, agreements, accepted, invites] = await batch1.core;
  if (!current()) return {};
  rememberGate(practices);
  const ids = practices.map((p) => p.id);
  const rosterIds = opened.filter((id) => ids.includes(id));
  const [
    rows,
    [myHistory, prices, counts],
    owed,
    season,
    plays,
    staff,
    news,
    lifecycle,
    teamupLinked,
    paymentRequired,
    clubEvents,
    superlatives,
    afterPractice,
    boardFaces,
    intro,
    toConfirm,
    plan,
  ] = await Promise.all([
    rosterIds.length
      ? allRows(() =>
        sb.from("practice_roster").select("*").in("practice_id", rosterIds)
          .order("practice_id").order("role").order("created_at").order("user_id").order("display_name")
      ).catch(() => null)
      : [],
    batch1.spots,
    batch1.owed,
    batch1.season,
    batch1.plays,
    readManagedPractices(isStaff() ? managed.filter((id) => ids.includes(id)) : []),
    featureOn("club_notices", settings)
      ? import("./team-news.js?v=__BUILD__").then((tn) => tn.readPinnedNews(render)).catch(() => null)
      : null,
    ["alumni_mode", "waitlist_intake", "comeback_practice"].some((key) => featureOn(key, settings))
      ? import("./lifecycle.js?v=__BUILD__").then((m) => m.readCards(act, render, settings)).catch(() => null)
      : null,
    readTeamupLink(),
    agreements.some((a) => a.kind === "payment" && !accepted[a.id])
      ? rpc("my_payment_agreement_required").catch(() => false)
      : false,
    readClubEvents(settings),
    featureOn("superlatives", settings)
      ? import("./superlatives.js?v=__BUILD__").then((m) => m.readLine(render)).catch(() => null)
      : null,
    featureOn("after_practice", settings)
      ? import("./after-practice.js?v=__BUILD__").then((m) => m.readAfterPractice(act)).catch(() => null)
      : null,
    featureOn("board_page", settings) && !introDone()
      ? import("./board.js?v=__BUILD__").then((m) => m.boardFaces()).catch(() => null)
      : null,
    S.intro || batch1.season.then(readIntro),
    isStaff() ? rpc("staff_attendance_to_confirm").catch(() => null) : null,
    S.practiceId ? readPagePlan(practices, settings, batch1.plays).catch(() => ({ failed: true })) : null,
  ]);
  if (!current()) return {};
  const mine = Object.fromEntries(myHistory.filter(isActive).map((s) => [s.practice_id, s]));
  const paidIds = myHistory.filter((s) => s.paid_via === "stripe" && s.stripe_payment_intent).map((s) =>
    s.stripe_payment_intent
  );
  const practicePayments = paidIds.length ? await q(readPayments(uid).in("stripe_id", paidIds)).catch(() => []) : [];
  // A card refund that failed may have been given back as account credit.
  const failedIds = myHistory.filter((s) => s.status === "cancelled" && s.refund_status === "failed").map((s) => s.id);
  const refundCredits = {};
  if (failedIds.length) {
    const credits = await q(
      sb.from("account_credit").select("signup_id, cents, payment_id").eq("user_id", uid).eq("reason", "refund")
        .in("signup_id", failedIds),
    ).catch(() => []);
    // Without a payment, it's the credit they booked with coming back, not the card refund.
    for (const c of credits.filter((c) => c.payment_id)) {
      refundCredits[c.signup_id] = (refundCredits[c.signup_id] || 0) + c.cents;
    }
  }
  const roster = rows ? Object.fromEntries(rosterIds.map((id) => [id, []])) : {};
  for (const row of rows || []) roster[row.practice_id].push(row);
  return {
    settings,
    practices,
    tiers,
    agreements,
    accepted,
    teamupLinked,
    paymentRequired: !!paymentRequired,
    owed: owed || [],
    season,
    plays: plays || null,
    invites: Object.fromEntries(invites.map((i) => [i.practice_id, true])),
    roster,
    counts: Object.fromEntries((counts || []).map((c) => [c.practice_id, c])),
    myHistory,
    news,
    ...clubEvents,
    lifecycle,
    superlatives,
    afterPractice,
    boardFaces,
    intro,
    toConfirm,
    mine,
    prices: prices || {},
    practicePayments,
    refundCredits,
    ...staff,
    ...(plan && "failed" in plan ? null : plan),
    bookingErrors: {
      owed: owed === null,
      prices: prices === null,
      counts: counts === null,
      rosters: rows === null,
      events: clubEvents.events === false,
      plan: !!plan && ("failed" in plan || (plays === false && !!plan.planPractice)),
    },
  };
}

const readCoachPractices = (current) =>
  coachData.loadCoachPractices(current, {
    readPractices,
    readSettings,
    readVenues,
    readTiers,
    readCoachSignups,
  });

const setupQueries = {
  readSettings,
  readVenues,
  readPlans,
  readTiers,
  readAgreements,
  byId,
  readStaff: () => q(sb.from("profiles").select(DIRECTORY_COLUMNS).in("role", ["coach", "admin"])),
  readEditor: (id) => q(sb.from("profiles").select(DIRECTORY_COLUMNS).eq("id", id).maybeSingle()),
};

// The PDC sees one report. Older links call it Reports.
const ATTENDANCE = ["attendance", "reports"];
async function readCoachScreen(tab, background, current) {
  const home = await loadClubHome();
  if (isStaff() && (isCoachOnly() ? !ATTENDANCE.includes(tab) : tab === "plan")) {
    const [settings, data] = await Promise.all([readSettings(), home.readPlanning(readPractices())]);
    return { settings, ...data };
  }
  if (isCoachOnly()) {
    await loadReports();
    S.settings ||= await readSettings().catch(() => null); // which lists are switched on
    return { rep: background && S.rep?.weeks ? S.rep : await coachReports.read(S.now, "attendance") };
  }
  if (!isAdmin()) return {};

  const problems = tab !== "reports" || (background && S.rep?.problems)
    ? rpc("coach_problems").catch(() => null)
    : null;
  let data;
  switch (tab) {
    case "reports":
      await loadReports();
      S.settings ||= await readSettings(); // which reports are switched on
      data = { rep: background && S.rep ? S.rep : await coachReports.read(S.now) };
      break;
    case "members": {
      const [members, tiers, settings] = await Promise.all([
        loadMembers().then((m) => m.readCoachMembers(S.membersDays)),
        readTiers(),
        S.settings || readSettings(),
      ]);
      data = { members, tiers, settings };
      break;
    }
    case "payments":
      data = await (await loadPayments()).readCoachPayments();
      break;
    case "setup":
      data = await (await loadSetup()).readCoachSetup(current, setupQueries);
      break;
    case "teamup": {
      const mod = await loadTeamUp();
      data = { tu: await mod.readCoachTeamUp(coachTeamUp.latestRun()) };
      break;
    }
    case "usawp": {
      const mod = await loadUsawp();
      data = { usawp: await mod.readCoachUsawp(coachUsawp.latestRun()) };
      break;
    }
    case "club":
      data = await (await loadClub()).readCoachClub({ ...setupQueries, featureOn });
      break;
    case "practices":
      data = await readCoachPractices(current);
      break;
    case "home":
      data = await home.readClubHome(readPractices(), readSettings());
      break;
    default:
      data = { settings: S.settings || await readSettings() };
  }
  const reported = await problems;
  if (reported && data.rep?.problems) data.rep = { ...data.rep, problems: reported };
  data.problems = reported || data.rep?.problems || S.problems;
  return data;
}

const checkinQueries = {
  readSettings,
  normPractice,
  readPractice: (id) => q(sb.from("practices").select("*").eq("id", id).gte("ends_at", practiceCutoff()).maybeSingle()),
};

let tournamentRefreshAt = 0, tournamentsPage;
function syncTournamentWeeks() {
  if (!S.session || Date.now() < tournamentRefreshAt) return;
  const revision = sessionRevision;
  const retryAt = tournamentRefreshAt = Date.now() + 60_000;
  rpc("tournament_calendar").then((rows) => {
    if (revision !== sessionRevision || retryAt !== tournamentRefreshAt) return;
    S.tournaments = rows;
    S.tournamentsFailed = false;
    goldenGate();
    if (S.view === "practices") render({ updatePractices: true });
  }, () => {
    if (revision !== sessionRevision || retryAt !== tournamentRefreshAt) return;
    tournamentRefreshAt = 0; // the next refresh asks again
    S.tournamentsFailed = true;
    if (S.view === "practices") render({ updatePractices: true });
  });
}

let eventsPage = null;
async function readEventsScreen() {
  const [feature, settings] = await Promise.all([import("./events-view.js?v=__BUILD__"), readSettings()]);
  eventsPage = feature.eventsPage;
  return { settings, events: await feature.readEvents() };
}
let superlativesPage = null;
async function readSuperlativesScreen() {
  const [feature, settings] = await Promise.all([import("./superlatives.js?v=__BUILD__"), readSettings()]);
  superlativesPage = feature.superlativesPage;
  return { settings, superlativesFeed: await feature.readSuperlatives() };
}
async function readTeamScreen() {
  const [page, settings] = await Promise.all([import("./team.js?v=__BUILD__"), readSettings()]);
  pages.team = page;
  return { settings, team: await page.readTeam(settings) };
}
async function readBoardScreen() {
  pages.board = await import("./board.js?v=__BUILD__");
  const [settings, board] = await Promise.all([readSettings(), pages.board.readBoard()]);
  return { settings, board };
}
let awardJarPage = null;
async function readAwardJarScreen() {
  const [feature, settings] = await Promise.all([import("./award-jar.js?v=__BUILD__"), readSettings()]);
  awardJarPage = feature.awardJarPage;
  return { settings, awardJar: await feature.readAwardJar() };
}
// The Account page's sections for features an admin has switched on.
async function readExtras() {
  const settings = S.settings || await readSettings().catch(() => null);
  const read = (key, load) => featureOn(key, settings) ? load().catch(() => null) : null;
  return Promise.all([
    read("self_service_pause", () => import("./lifecycle.js?v=__BUILD__").then((m) => m.readMyPause(act))),
    read("volunteer_ledger", () => import("./volunteers.js?v=__BUILD__").then((m) => m.readMyShifts(act))),
  ]);
}
async function readTournamentScreen() {
  const [feature, tournaments, tournamentRosters, settings] = await Promise.all([
    import("./tournaments.js?v=__BUILD__").then(async (m) => {
      await m.readExtras();
      return m;
    }),
    rpc("tournament_calendar"),
    rpc("tournament_rosters"),
    readSettings(),
  ]);
  tournamentsPage = feature.tournamentsPage;
  feature.paymentReturn(tournaments, () => refresh({ background: true }), toast);
  return { tournaments, tournamentRosters, settings, tournamentsFailed: false };
}

async function readFeedbackScreen() {
  const [settings, feedbackReaders] = await Promise.all([
    readSettings(),
    import("./feedback.js?v=__BUILD__").then((page) => page.readReaders()),
  ]);
  return { settings, feedbackReaders };
}

// These pages open without reading anything. If one is the first page someone opens, the account button and the bar
// still need to know who they are. Without an answer, the page stays as it is.
let readingWho = null;
function readWhoFirst() {
  const revision = sessionRevision;
  if (readingWho === revision) return;
  readingWho = revision;
  Promise.all([readIdentity(), S.settings || readSettings().catch(() => null)]).then(([identity, settings]) => {
    if (revision !== sessionRevision || S.me) return;
    Object.assign(S, identity, { settings: S.settings || settings });
    drawMe();
    const bar = $(".primary-nav");
    if (bar) bar.replaceWith(...[primaryNav()].filter(Boolean));
  }).catch(() => {}).finally(() => {
    if (readingWho === revision) readingWho = null;
  });
}

let activeRefresh = null;
function refresh({ background = false, replace = false, updateRoster = false } = {}) {
  if (S.authKnown) syncClubAlerts(replace);
  if (S.view !== "tournaments") syncTournamentWeeks();
  if (
    !sb || !S.authKnown || !S.session || S.view === "training" || S.view === "sets" || S.view === "at-home" ||
    S.view === "visit" || GUIDES.includes(S.view)
  ) {
    render();
    if (sb && S.authKnown && S.session && !S.me) readWhoFirst();
    // A kept sign-in the server hasn't confirmed yet. Once it does, onAuthStateChange in main() loads the page.
    if (sb && S.authKnown && !S.session && savedSignIn()) sb.auth.getSession().catch(() => {});
    return Promise.resolve();
  }
  const uid = S.session?.user.id, revision = sessionRevision;
  const screen = screenKey();
  const { view, coachTab, ci, playId } = S;
  const managed = Object.keys(S.manage).filter((id) => S.manage[id]).sort();
  const opened = Object.keys(S.open).filter((id) => S.open[id]).sort();
  // Two entry points can ask for the same refresh. Match their screen and options, including any expanded tools.
  const key = JSON.stringify([
    revision,
    screen,
    view === "practices" ? [managed, opened, S.practiceId] : [],
    view === "coach" ? [...(coachReports?.requestKey() || []), S.membersDays] : [],
  ]);
  if (!replace && activeRefresh?.key === key) return activeRefresh.promise;
  const request = { key };
  activeRefresh = request;
  const current = () => activeRefresh === request && revision === sessionRevision && screen === screenKey();
  S.now = Date.now();
  request.promise = (async () => {
    try {
      const coachCode = view === "coach" || view === "checkin" ? loadCoach() : null; // alongside the sign-in check
      if (view === "coach" && coachTab === "reports") loadReports().catch(() => {}); // readCoachScreen waits for it
      const accountCode = view === "account" ? loadAccount() : null;
      const practiceBatch1 = view === "practices" && !S.me?.closed_at ? readPracticeBatch1(uid) : null;
      const identity = await readIdentity();
      if (!current()) return;
      Object.assign(S, identity);
      if (view === "coach" && coachTab === "attendance") loadReports().catch(() => {});
      if (coachCode) {
        await coachCode;
        if (!current()) return;
      } else if (isStaffRole()) loadCoach().catch(() => {}); // ready for the coach buttons, without holding up the page
      if (!isStaff() && S.staffRows) {
        Object.assign(S, {
          profiles: {},
          staffRows: [],
          managedPractices: [],
          coachSignups: [],
          coachInvites: [],
          usawWarn: {},
        });
      }
      let data = {};
      if (identity.me?.closed_at) {
        await loadAccount();
        if (!current()) return;
      } else {
        if (view === "account") {
          const [accData, extras, boardCard] = await Promise.all([
            (accountCode || loadAccount()).then(({ readAccount }) => readAccount(uid, current, accountQueries)),
            readExtras(),
            rpc("board").then(async (board) =>
              board?.members.some((m) => m.id === uid) &&
              (await import("./board.js?v=__BUILD__")).accountCard(board.members, act)
            ).catch(() => null),
          ]);
          data = { ...accData, extras, boardCard };
        } else if (view === "coach") data = await readCoachScreen(coachTab, background, current);
        else if (view === "checkin") data = await coachCheckin.readScreen(ci, current, checkinQueries);
        else if (view === "plays") data = await readPlaysScreen(playId);
        else if (view === "past-plans") data = await readPastPlansScreen();
        else if (view === "past-news") data = await readPastNewsScreen();
        else if (view === "season-plan") data = await readSeasonScreen(S.seasonYear);
        else if (view === "search") data = await readSearchScreen();
        else if (view === "skills") data = await readSkillsScreen();
        else if (view === "tournaments") data = await readTournamentScreen();
        else if (view === "safety") data = { settings: await readSettings() };
        else if (view === "feedback") data = await readFeedbackScreen();
        else if (view === "events") data = await readEventsScreen();
        else if (view === "superlatives") data = await readSuperlativesScreen();
        else if (view === "award-jar") data = await readAwardJarScreen();
        else if (view === "board") data = await readBoardScreen();
        else if (view === "team") data = await readTeamScreen();
        else if (view === "news" || view === "hello") data = S.settings ? {} : { settings: await readSettings() };
        else data = await readPracticeScreen(uid, managed, opened, current, practiceBatch1);
      }
      if (!current()) return;
      Object.assign(S, data, { readyScreen: screen, err: null, loadedAt: S.now });
      if (isStaff()) coachCheckin?.resumeCheckins(); // the server answers, so send check-ins that were waiting
      if (data.tournaments) tournamentRefreshAt = Date.now() + 60_000;
      if (view === "practices" && data.practices) saveSchedule(data.practices);
      if (view === "practices") {
        setTimeout(() => {
          if (revision === sessionRevision && S.view === "practices") payFromLink();
        }, 0);
      }
    } catch (e) {
      window.TSUNAMI_ERRORS?.caught(e);
      const message = e.message || "Request failed.";
      if (view === "checkin" && noAnswer(message) && current()) {
        await loadCoach().catch(() => {});
        const saved = current() && coachCheckin?.readSaved(ci, S.practices.find((p) => p.id === ci?.id), message);
        if (saved) Object.assign(S, saved, { readyScreen: screen });
      }
      if (current()) S.err = { screen, message };
    } finally {
      if (current()) {
        activeRefresh = null;
        render({
          updatePractices: (background || updateRoster) && view === "practices" && !!uid,
          updateCheckin: view === "checkin",
        });
        S.goTo = null; // the page is all there, so a section that isn't won't come
      }
    }
  })();
  return request.promise;
}

/* ---------- shell ---------- */
function drawMe(updateInPlace = false) {
  const me = $("#me");
  if (!S.session) {
    fill(me);
    return;
  }
  const name = S.me
    ? ((S.me.first_name + " " + (S.me.last_name ? S.me.last_name[0] + "." : "")).trim() || "Menu")
    : "Menu";
  const member = S.membership && S.membership.active;
  const link = (href, t) =>
    h("a", {
      href,
      text: t,
      onclick: () => {
        S.menu = false;
        coachSetup?.clearDraft();
        account.clearDraft();
        setTimeout(drawMe, 0);
      },
    });
  const find = link("#search", "");
  find.className = "find";
  find.setAttribute("aria-label", "Search");
  const content = [
    find,
    h(
      "button",
      {
        class: "mebtn",
        "data-k": "account-menu",
        "aria-controls": "account-menu",
        "aria-expanded": S.menu,
        onclick: (e) => {
          e.stopPropagation();
          S.menu = !S.menu;
          drawMe();
        },
      },
      h("span", { class: "n", text: name }),
      h("span", {
        class: "tag" + (isStaffRole() ? " coach" : ""),
        text: isStaffRole()
          ? (S.me.role === "admin" ? "Admin" : "PDC")
          : (S.membership && S.membership.tier) || (member ? "Member" : "Drop In"),
      }),
      "▾",
    ),
    h(
      "div",
      { class: "menu" + (S.menu ? " open" : ""), id: "account-menu" },
      // Not here: what is in the bar on every page (primaryNav), or one tap away on Team.
      link("#account", "Account"),
      featureOn("incident_reporting") ? link("#safety", "Safety and conduct") : null,
      h("button", {
        type: "button",
        text: "Sign out",
        onclick: async () => {
          S.menu = false;
          await signOutHere("global");
          location.hash = "#practices"; // the sign-in screen, from a page that opens without signing in too
        },
      }),
    ),
  ];
  if (updateInPlace) updatePracticeChildren(me, content);
  else fill(me, ...content);
}
// A page left open (a tab for days, or the app on a phone's home screen) keeps running the version it loaded. Every
// few minutes, and on coming back to it, ask which version is published; if it's newer, offer a reload. The stamped
// file addresses make that reload fetch the new files rather than cached ones.
const TEAM_PAGES = new Set([
  "team",
  "news",
  "past-news",
  "superlatives",
  "award-jar",
  "board",
  "feedback",
  "safety",
]);
// The bar is on every page once someone is signed in. It marks the section a page belongs to, which is also where that
// page's back link goes. Account and "What you can do here" open from the menu and belong to no section, so they have
// neither. The browser test "navigation" goes through every page (docs/design-system.md, "Navigation").
function primaryNav() {
  if (!S.session || S.me?.closed_at) return null;
  const items = [
    ["#practices", "Schedule", ["practices", "checkin", "hello", "tournaments", "events"].includes(S.view)],
    [
      "#training",
      "Training",
      [
        "training",
        "past-plans",
        "plays",
        "skills",
        "sets",
        "at-home",
        ...GUIDES,
      ]
        .includes(
          S.view,
        ),
    ],
    ["#team", "Team", TEAM_PAGES.has(S.view)],
  ];
  if (isStaffRole()) items.push(["#coach", "Club", ["coach", "season-plan"].includes(S.view)]);
  return h(
    "nav",
    { class: "primary-nav", "aria-label": "Primary" },
    items.map(([href, text, active]) =>
      h("a", {
        href,
        text,
        "aria-current": active ? "page" : null,
        onclick: () => {
          S.menu = false;
          coachSetup?.clearDraft();
          account.clearDraft();
          setTimeout(drawMe, 0);
        },
      })
    ),
  );
}
const top = () => [...clubAlertsBanner(), primaryNav()].filter(Boolean);
const checkVersion = (/** @type {number} */ minAgeMs) =>
  STAMPED && import("./new-version.js?v=__BUILD__").then((m) => m.checkVersion(minAgeMs)).catch(() => {});
// While Stripe is in test mode (testers before launch), say so on every page and give the test card.
const testNotice = () =>
  cfg.stripeMode !== "test" ? null : h(
    "div",
    { class: "banner info", id: "test-notice" },
    h(
      "span",
      {},
      h("b", { text: "Test version: no real money is taken. " }),
      "To pay at Stripe's checkout, use card 4242 4242 4242 4242 with any future expiration date and any 3-digit security code.",
    ),
  );
// Training's guides and games.
const outside = () => import("./outside-guide.js?v=__BUILD__"), center = () => import("./center-guide.js?v=__BUILD__");
const GUIDE = {
  goalie: () => import("./goalie-guide.js?v=__BUILD__"),
  "center-forward": center,
  "center-defender": center,
  shooting: outside,
  wing: outside,
  flat: outside,
  point: outside,
  watch: () => import("./watch-game.js?v=__BUILD__"),
  "two-seconds": () => import("./two-seconds.js?v=__BUILD__"),
  "level-up": () => import("./level-up.js?v=__BUILD__"),
  "body-care": () => import("./body-care.js?v=__BUILD__"),
  lessons: () => import("./game-lessons.js?v=__BUILD__"),
  rules: () => import("./rules-guide.js?v=__BUILD__"),
  "new-player": () => import("./new-player.js?v=__BUILD__"),
  "san-diego": () => import("./san-diego.js?v=__BUILD__"),
};
const GUIDES = Object.keys(GUIDE);
const PRIDE_SCREENS = new Set([
  "practices",
  "training",
  "past-plans",
  "plays",
  "skills",
  "sets",
  "at-home",
  ...GUIDES,
  "news",
  "tournaments",
  "events",
  "superlatives",
  "award-jar",
  "board",
  "search",
]);
function showJunePride() {
  const visible = S.session && !S.me?.closed_at && !S.recovery && location.hash !== "#reset-password" &&
    PRIDE_SCREENS.has(S.view) && isoDay(S.now).slice(5, 7) === "06";
  $("header.top")?.classList.toggle("pride-accent", Boolean(visible));
}

// Someone whose sign-in is kept on this phone also sees the schedule saved here: the server couldn't be asked.
function signInPage(app) {
  const kept = savedSignIn(), saved = kept ? savedSchedule() : null, list = savedList(saved);
  const offline = kept || navigator.onLine === false ? offlineBanner(list && saved.at, () => refresh()) : null;
  fill(app, ...[testNotice(), offline, ...authView(), list].filter(Boolean));
  keepProblems();
}
// What coaches have read, and the month's focus. The sets and the at-home program open without them too.
const readCoachMarks = () =>
  import("./coach-reads.js?v=__BUILD__").then((reads) => reads.readMarks(act)).catch(() => undefined);
const monthFocus = () =>
  Promise.race([rpc("month_focus").catch(() => null), new Promise((done) => setTimeout(done, 1500, null))]);
function render({ updatePractices = false, updateCheckin = false } = {}) {
  goldenGate();
  showJunePride();
  if (S.editing || (S.view === "checkin" && S.ci?.dragging)) {
    S.pending = true;
    return;
  }
  S.pending = false;
  const app = $("#app");
  const asking = !!app.querySelector("#ci-wrap"), teams = !asking && S.ci?.mode === "teams";
  const checkinList = asking ? "#ci-wrap" : teams ? "#ci-teams" : "#ci_list";
  const checkinRows = checkinList + (asking ? " .ci-ns" : teams ? " [data-player]" : " .ci-row");
  const checkinInPlace = updateCheckin && S.view === "checkin" && S.readyScreen === screenKey() && isStaff() &&
    app.querySelector(checkinList);
  const inPlace = !!S.session && !S.me?.closed_at && !S.toTop &&
    (checkinInPlace || (updatePractices && S.readyScreen === "practices"));
  drawMe(inPlace);
  // Behind sign-in (OPEN_TO in app-state.js). The same page opens once they have signed in.
  if (sb && !canOpen()) {
    if (S.authKnown) {
      keepWanted();
      signInPage(app);
    } else fill(app, loadingPage("Loading…", { rows: false }));
    return;
  }
  if (location.hash === "#styleguide") {
    import("./styleguide.js?v=__BUILD__").then((guide) => {
      if (location.hash === "#styleguide" && canOpen() && !$(".guide")) fill(app, ...guide.styleguideView());
    });
    return;
  }
  if (S.view === "training") {
    import("./training.js?v=__BUILD__").then((tr) => tr.show(app, top));
    return;
  }
  if (S.view === "sets") {
    const link = () => location.hash.split("/")[1] || "", drawn = () => $("#swim-sets")?.dataset.open === link();
    if (drawn()) return;
    Promise.all([import("./swim-sets.js?v=__BUILD__"), readCoachMarks()]).then(async ([sets, mark]) => {
      await sets.styled();
      if (S.view === "sets" && !drawn() && canOpen()) {
        fill(app, ...top(), ...sets.swimSetsView({ mark, open: link(), who: S.session?.user.id }));
      }
    });
    return;
  }
  if (S.view === "at-home") {
    import("./home-training.js?v=__BUILD__").then(async (home) => {
      await home.styled();
      if (!canOpen("at-home")) {
        if (S.view === "at-home" && canOpen() && !$("#trans-page")) {
          fill(app, ...home.transPage());
          scrollTo(0, 0);
        }
        return;
      }
      const link = () => location.hash.split("/")[1] || "";
      const drawn = () => $("#at-home")?.dataset.open === link() && !home.putAway(S.session?.user.id);
      if (drawn()) return;
      const who = S.session?.user.id;
      const [mark, month] = await Promise.all([readCoachMarks(), who ? monthFocus() : null]);
      if (S.view === "at-home" && who === S.session?.user.id && !drawn() && canOpen()) {
        fill(app, ...top(), ...home.homeTrainingView({ who, open: link(), mark, month }));
      }
    });
    return;
  }
  if (
    GUIDES.includes(S.view) && (S.authKnown || /^[brt]/.test(S.view)) // the others differ when signed in
  ) {
    Promise.all([GUIDE[S.view](), canOpen("training") ? readCoachMarks() : undefined]).then(async ([page, mark]) => {
      await page.styled();
      const [view, open = ""] = location.hash.slice(1).split("/");
      if (S.view !== view || !canOpen() || $("#guide")?.dataset.open === view + "/" + open) return;
      const moved = !!$("#guide");
      fill(app, ...top(), page.view({ open, mark, act }));
      scrollTo(0, 0);
      if (moved) app.querySelector("h2")?.focus({ preventScroll: true });
    });
    return;
  }
  if (!sb) {
    fill(
      app,
      h("div", {
        class: "banner bad",
        text: "This site isn't set up yet: add the Supabase URL and anon key to config.js.",
      }),
    );
    return;
  }
  if (S.view === "visit") {
    renderLetter(app);
    return;
  }
  if (!S.authKnown) {
    fill(app, loadingPage("Loading practices…", { rows: false }));
    return;
  }
  if (location.hash === "#reset-password") {
    fill(app, recoveryCodeView());
    keepProblems();
    return;
  }
  if (S.view === "safety" && (!S.session || S.readyScreen === "safety")) {
    renderSafety(app);
    return;
  }
  if (!S.session) {
    signInPage(app);
    return;
  }
  if ((S.view === "coach" || S.view === "checkin") && !coachLoaded()) {
    fill(app, ...[S.me ? primaryNav() : null, loadingPage("Loading…")].filter(Boolean));
    loadCoach().then(() => render(), () => {});
    return;
  }
  const screen = screenKey(), error = S.err?.screen === screen ? S.err.message : null;
  // With nothing loaded yet, the practices screen falls back to the schedule saved on this phone.
  const ready = S.readyScreen === screen, offline = noAnswer(error);
  const saved = !ready && S.view === "practices" ? savedSchedule() : null, list = savedList(saved, !offline);
  const loadError = offline ? offlineBanner(ready ? S.loadedAt : list && saved.at, () => refresh()) : error
    ? h(
      "div",
      { class: "banner bad", role: "status" },
      h("span", { text: "Couldn't load this page (" + error + ")." }),
      h("button", { class: "btn sm", text: "Try again", onclick: () => refresh() }),
    )
    : null;
  if (!ready) {
    const words = {
      practices: "Loading the schedule…",
      account: "Loading your account…",
      coach: "Loading Club tools…",
      checkin: "Loading check-in…",
      plays: "Loading plays…",
      skills: "Loading skills…",
      search: "Loading search…",
      "past-plans": "Loading past practice plans…",
      "season-plan": "Loading the season plan…",
      news: "Loading announcements…",
      "past-news": "Loading past team news…",
      tournaments: "Loading tournaments…",
      safety: "Loading…",
      hello: "Loading…",
      feedback: "Loading…",
      events: "Loading events…",
      superlatives: "Loading superlatives…",
      "award-jar": "Loading the award jar…",
      board: "Loading the board…",
      team: "Loading the team page…",
    };
    const back = S.me
      ? primaryNav()
      : ["practices", "team"].includes(S.view)
      ? null
      : h("a", { href: "#practices", class: "link", text: "← Schedule" });
    fill(
      app,
      ...[
        ...clubAlertsBanner(),
        testNotice(),
        back,
        loadError || loadingPage(words[S.view], { rows: S.view !== "practices", shapes: !list }),
        ...(offline && S.view === "checkin" && (!S.me || isStaff()) ? coachCheckin.savedPanels() : []),
        list,
      ]
        .filter(Boolean),
    );
    return;
  }
  if (S.view === "news" && !S.me?.closed_at) {
    renderTeamNews(app);
    return;
  }
  if (S.view === "hello" && !S.me?.closed_at) {
    renderHello(app);
    return;
  }
  if (S.view === "feedback" && !S.me?.closed_at) {
    renderFeedback(app);
    return;
  }
  if ((S.me?.closed_at || S.view === "account") && !accountInst) {
    fill(
      app,
      ...[...clubAlertsBanner(), testNotice(), primaryNav(), loadingPage("Loading your account…")].filter(Boolean),
    );
    loadAccount().then(() => render(), () => {});
    return;
  }
  const v = S.me?.closed_at ? account.closingView() : S.view === "account"
    ? account.accountView({
      me: S.me,
      now: S.now,
      teamupLinked: S.teamupLinked,
      agreements: S.agreements,
      accepted: S.accepted,
      mustAgree,
      membership: S.membership,
      tiers: S.tiers,
      myCode: S.myCode,
      teamup: S.teamup?.url ? S.teamup : null,
      aidEmail: featureOn("financial_aid_signpost")
        ? S.settings?.financial_aid_email || "secretary@tsunamipolo.org"
        : null,
      safety: featureOn("incident_reporting"),
      season: S.season,
      checkIns: featureOn("attrition_radar"),
      page: S.itemId,
      pausePanel: S.extras?.[0]?.(),
      extras: (S.extras || []).slice(1).map((draw) => draw?.()),
      boardCard: S.boardCard ? S.boardCard() : null,
      email: S.session.user.email,
      staffRole: isStaffRole(),
      staff: isStaff(),
      admin: isAdmin(),
    }, S.accountData)
    : S.view === "coach"
    ? coachView()
    : S.view === "checkin"
    ? coachCheckin.view(S.ci, S.practices.find((p) => p.id === S.ci?.id))
    : S.view === "plays"
    ? pages.plays.playsPage(act)
    : S.view === "past-plans"
    ? pages.past.pastPlansPage()
    : S.view === "past-news"
    ? pages.pastNews.pastNewsPage(act)
    : S.view === "season-plan" && isStaff()
    ? pages.season.seasonPage(act)
    : S.view === "season-plan"
    ? coachView()
    : S.view === "search"
    ? pages.search.searchPage()
    : S.view === "skills"
    ? pages.skills.skillsPage(act)
    : S.view === "tournaments"
    ? tournamentsPage(S.tournaments || [], act, S.itemId)
    : S.view === "events"
    ? eventsPage(S.events, act, render, S.itemId)
    : S.view === "superlatives"
    ? superlativesPage(S.superlativesFeed, act)
    : S.view === "award-jar"
    ? awardJarPage(S.awardJar, act)
    : S.view === "board"
    ? pages.board.boardPage(S.board, act)
    : S.view === "team"
    ? pages.team.teamPage()
    : S.practiceId
    ? practiceView()
    : practicesView(ifNew);
  // Flat, because the update in place below adds each piece by itself.
  const content = [...clubAlertsBanner(), testNotice(), primaryNav(), loadError, ...v].flat(Infinity).filter(Boolean);
  if (inPlace) {
    updateRosterView(app, content, checkinInPlace ? checkinRows : null, Boolean(checkinInPlace && teams));
    arrive(app);
    return;
  }
  // For full redraws, preserve focus, open sections and the place on the page unless navigation reset them. The place
  // is the part being read, not the distance from the top: a banner that appears above must not move it. After a
  // reload, the place saved when the page was hidden comes back once the screen has loaded.
  const savedPlace = firstDraw ? takeSavedPlace() : null;
  firstDraw = false;
  const y = scrollY, keep = S.toTop ? null : remember(app), place = savedPlace || (S.toTop ? null : placeOf(app));
  fill(app, ...content);
  keepProblems();
  if (keep) restore(app, keep);
  const skill = S.view === "skills" && S.skillId && S.toTop;
  if (!arrive(app)) {
    if (skill) document.getElementById("skill-" + S.skillId)?.scrollIntoView({ block: "start" });
    else if (place) backTo(app, place, savedPlace || S.toTop ? 0 : y);
    else scrollTo(0, S.toTop ? listPlace() : y);
  }
  if (S.view === "search" && S.toTop) pages.search.startTyping();
  if (S.toTop || drawn !== screen) comeIn(app);
  drawn = screen;
  S.toTop = false;
}
// From a step in the "needs you" area, or a message: straight to that section. It may not be there until the page has
// loaded, so S.goTo waits for it until the refresh ends.
function arrive(app) {
  const section = S.goTo &&
    (document.getElementById(S.goTo) || app.querySelector(`[data-k="account:${S.goTo}"]`));
  if (!section) return false;
  const closed = section.closest("details");
  if (closed) closed.open = true;
  section.scrollIntoView({ block: "start" });
  S.goTo = null;
  return true;
}
function renderSafety(app) {
  import("./safety.js?v=__BUILD__").then((page) => {
    if (S.view !== "safety" || !page.showSafety(app, [clubAlertsBanner(), primaryNav()])) return;
    if (S.toTop) scrollTo(0, 0);
    S.toTop = false;
  });
}
// A visiting player's letter, by its link. It works signed out.
function renderLetter(app) {
  import("./visitor-letter.js?v=__BUILD__").then((page) => {
    if (S.view === "visit") page.showLetter(app, location.hash.split("/")[1] || "");
  });
}
// Where a player answers a coach's check-in message.
function renderHello(app) {
  import("./hello.js?v=__BUILD__").then((page) => {
    if (S.view === "hello") page.showHello(app, [...clubAlertsBanner(), primaryNav()].filter(Boolean), act);
  });
}
function renderFeedback(app) {
  import("./feedback.js?v=__BUILD__").then((page) => {
    if (S.view !== "feedback" || !page.showFeedback(app, () => [clubAlertsBanner(), primaryNav()])) return;
    if (S.toTop) scrollTo(0, 0);
    S.toTop = false;
  });
}
function renderTeamNews(app) {
  const revision = sessionRevision;
  import("./team-news.js?v=__BUILD__").then((tn) => {
    if (S.view === "news" && revision === sessionRevision && !$("#team-news")) {
      fill(app, ...[...clubAlertsBanner(), primaryNav(), ...tn.teamNewsView(act)].filter(Boolean));
    }
  });
}
// A screen that has just changed fades in, unless the phone is set to reduce motion. Redraws of the same screen don't.
// It only fades: sliding it would shift what someone is reading or about to tap.
let drawn = null;
function comeIn(app) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  app.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
}
// The element being read: the highest one with a stable key (an id or data-k) that is on screen, and how far it is
// from the top of the window.
const PLACE_KEYS = "[id], [data-k]";
const placeKey = (el) => (el.dataset.k ? "k:" + el.dataset.k : "#" + el.id);
function placeOf(root) {
  if (scrollY < 1) return null;
  let best = null;
  for (const el of root.querySelectorAll(PLACE_KEYS)) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= innerHeight || (!r.width && !r.height)) continue;
    // The first one that starts on screen; failing that, the innermost one that covers the top edge.
    if (r.top >= 0) {
      if (!best || best.top < 0 || r.top < best.top) best = { key: placeKey(el), top: r.top };
    } else if (!best || best.top < 0) best = { key: placeKey(el), top: r.top };
  }
  return best;
}
function backTo(root, place, y) {
  const el = [...root.querySelectorAll(PLACE_KEYS)].find((e) => placeKey(e) === place.key);
  scrollTo(0, y);
  if (el) {
    const target = scrollY + el.getBoundingClientRect().top - place.top;
    if (Math.abs(scrollY - target) >= 1) scrollTo(0, target);
  }
}
let firstDraw = true; // the first full draw after the page loads is the one that puts a saved place back
// Kept for a reload of the same screen within half an hour: the phone dropping the app while it was in the
// background, or Back from Stripe Checkout.
const PLACE_STORE = "tsunami-place";
function savePlace() {
  const place = S.readyScreen === screenKey() ? placeOf($("#app")) : null;
  try {
    if (place) {
      sessionStorage.setItem(PLACE_STORE, JSON.stringify({ ...place, hash: location.hash, at: Date.now() }));
    } else sessionStorage.removeItem(PLACE_STORE);
  } catch (_) { /* private browsing can refuse storage */ }
}
function takeSavedPlace() {
  let place = null;
  try {
    place = JSON.parse(sessionStorage.getItem(PLACE_STORE) || "null");
    sessionStorage.removeItem(PLACE_STORE);
  } catch (_) { /* nothing saved */ }
  return place && place.hash === location.hash && Date.now() - place.at < 30 * 60e3 ? place : null;
}
// Practices and live Check-in refreshes use this patch. Match cards and controls by their stable keys; unkeyed
// controls match their visible target so a different action cannot inherit keyboard focus.
function practiceNodeKey(node) {
  if (node.nodeType !== Node.ELEMENT_NODE) return node.nodeType;
  const { localName, id, dataset } = node;
  if (id || dataset.k) return JSON.stringify([localName, id || dataset.k]);
  const action = ["a", "button", "summary"].includes(localName);
  return JSON.stringify([
    localName,
    node.className.replace(/ ?\bprimary\b/, ""), // the same button when it becomes, or stops being, the main one
    action ? node.getAttribute("href") : null,
    action ? node.getAttribute("aria-label") || node.textContent : null,
  ]);
}

function updatePracticeChildren(parent, content, teamPlayers) {
  const previous = Array.from(parent.childNodes);
  const available = new Map();
  for (const node of previous) {
    const key = practiceNodeKey(node);
    if (!available.has(key)) available.set(key, []);
    available.get(key).push(node);
  }
  const matches = content.map((next) =>
    available.get(practiceNodeKey(next))?.shift() || teamPlayers?.get(next.dataset?.player)
  );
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
  for (const attr of Array.from(node.attributes)) {
    if (!next.hasAttribute(attr.name) && attr.name !== "open") node.removeAttribute(attr.name);
  }
  for (const attr of next.attributes) {
    if (node.getAttribute(attr.name) !== attr.value) node.setAttribute(attr.name, attr.value);
  }
  if (node.matches('#ci-wrap input[type="checkbox"]') && node.checked !== next.checked) node.checked = next.checked;
  refreshViewHandlers(node, next);
  if (node.matches(".team-board")) {
    teamPlayers = new Map([...node.querySelectorAll("[data-player]")].map((player) => [player.dataset.player, player]));
  }
  updatePracticeChildren(node, Array.from(next.childNodes), teamPlayers);
}

function updateRosterView(app, content, checkinRows, teams) {
  const active = app.contains(document.activeElement)
    ? /** @type {(HTMLElement | SVGElement) & { disabled?: boolean }} */ (document.activeElement)
    : null;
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
  keepProblems(); // before the place on the page is worked out below, so an error on a card moves nothing
  if (active && (active !== document.activeElement || active.disabled)) {
    const nextRow = neighbors.find((row) => row.isConnected && !row.disabled);
    const selectedPlayer = movingPlayer &&
      [...app.querySelectorAll("[data-player]")].find((player) =>
        player.dataset.player === movingPlayer && !player.disabled
      );
    const fallback = teams
      ? selectedPlayer || nextRow ||
        app.querySelector('.team-person:not(:disabled), [role="tab"][aria-selected="true"]')
      : checkinRows
      ? nextRow?.querySelector(".ci-name, input") || app.querySelector('#ci-wrap-save, .ci-filter[aria-pressed="true"]')
      : app.querySelector('.show-only [aria-pressed="true"], .practice-page .page-title');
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
  return el.tagName + ":" + (el.getAttribute("aria-label") || "") + ":" +
    label.replace(/\s+/g, " ").trim().slice(0, 80);
}
function locate(els) {
  const seen = new Map();
  return els.map((el) => {
    const f = fingerprint(el), n = seen.get(f) || 0;
    seen.set(f, n + 1);
    return f + "#" + n;
  });
}
function remember(root) {
  const all = [...root.querySelectorAll("details, .scrollx, button, a[href], summary, [tabindex]")];
  const keys = locate(all);
  const at = (pick) => all.map((el, i) => pick(el) ? keys[i] : null).filter(Boolean);
  const a = document.activeElement;
  return {
    open: at((el) => el.tagName === "DETAILS" && el.open),
    side: all.map((el, i) => (el.classList.contains("scrollx") && el.scrollLeft ? [keys[i], el.scrollLeft] : null))
      .filter(Boolean),
    focus: a && root.contains(a) && all.includes(a) ? keys[all.indexOf(a)] : null,
  };
}
function restore(root, keep) {
  const all = [...root.querySelectorAll("details, .scrollx, button, a[href], summary, [tabindex]")];
  const keys = locate(all), find = (k) => all[keys.indexOf(k)];
  for (const k of keep.open) {
    const el = find(k);
    if (el && !el.open) el.open = true;
  }
  for (const [k, x] of keep.side) {
    const el = find(k);
    if (el) el.scrollLeft = x;
  }
  if (keep.focus) {
    const el = find(keep.focus);
    if (el) el.focus({ preventScroll: true });
  }
}

// A page and the one thing on it: another practice is another page, though what they read is the same.
const pageKey = () => [screenKey(), S.practiceId || S.itemId].filter(Boolean).join(":");
const COACH_TABS = [
  "plan",
  "attendance",
  "practices",
  "members",
  "payments",
  "reports",
  "teamup",
  "usawp",
  "club",
  "setup",
];
// Going back to the schedule from something on it keeps the place in the list.
const LIST_PAGES = ["practices", "tournaments", "events", "checkin"];
let listY = 0, backToList = false;
const listPlace = () => backToList ? listY : 0;

let opened = false;
// Every practice, tournament and event has one address. These are the others, from links sent before they had a page.
function sameThing() {
  const [x, tab] = location.hash.slice(1).split("/"), paid = new URL(location.href).searchParams.get("tournament");
  const go = (hash) => history.replaceState(null, "", location.pathname + location.search + hash);
  // Only when the app opens. Left in the address, it would send every later link to Tournaments there too.
  const back = opened ? null : paid;
  opened = true;
  if (x === "plan") go(tab ? "#practice-" + tab + "/plan" : "#practices");
  else if (x === "tournaments" && !tab) {
    if (back) go("#tournaments/" + back);
    else showing("tournament", go);
  } else if (x === "events" && !tab) showing("social", go);
  else if (x === "intro") go("#practices");
  else if (x === "training" && (tab === "water" || tab === "land")) go("#training/work");
  else if (x === "level-up" && !tab) go("#training/play");
}
const showing = (tab, go) => {
  S.tab = tab;
  go("#practices");
};

// One practice. It may have left the schedule, which goes back three weeks.
function practiceView() {
  const from =
    { coach: ["#coach/plan", "Plan practices"], "season-plan": ["#coach/plan", "Plan practices"] }[S.cameFrom] ||
    ["#practices", "Schedule"];
  const back = h("a", { class: "link", href: from[0], text: "← " + from[1] });
  const p = S.practices.find((x) => x.id === S.practiceId);
  if (!p) {
    return [
      back,
      h(
        "div",
        { class: "empty" },
        "That practice isn't on the schedule anymore. ",
        featureOn("practice_plans")
          ? h("a", { class: "link", href: "#past-plans/" + S.practiceId, text: "Look for its plan" })
          : null,
      ),
    ];
  }
  return [
    back,
    ...bookingProblems(false),
    practicePage(
      p,
      S.bookingErrors?.plan
        ? [h("h3", { class: "part-title", text: "The plan" }), couldntLoad("the plan")]
        : S.planPractice?.id === p.id
        ? pages.plan?.planSection(p, act)
        : null,
    ),
  ];
}

function route() {
  sameThing();
  const [x, tab] = location.hash.slice(1).split("/");
  const page = screenKey(), before = pageKey();
  if (before === "practices") listY = scrollY;
  const from = S.view;
  S.view = [
      "account",
      "coach",
      "checkin",
      "training",
      "past-plans",
      "season-plan",
      "plays",
      "skills",
      "sets",
      "at-home",
      ...GUIDES,
      "news",
      "past-news",
      "tournaments",
      "safety",
      "feedback",
      "events",
      "hello",
      "visit",
      "superlatives",
      "award-jar",
      "board",
      "team",
      "search",
    ]
      .includes(x)
    ? x
    : "practices";
  if (S.view === "coach" || S.view === "checkin") loadCoach().catch(() => {}); // start now, while signing in
  if (S.view === "coach") loadClubHome().catch(() => {});
  account.clearDraft(S.view !== "account");
  // "#account/membership" and "#practice-<id>/plan" open at that part of the page. Messages link to them.
  const part = /^[\w-]+/.exec(tab || "")?.[0];
  S.practiceId = /^practice-/.test(x || "") ? x.slice(9) : null;
  S.itemId = ["tournaments", "events"].includes(S.view) || (S.view === "account" && part === "break")
    ? part || null
    : null;
  if (S.view === "account" && !S.itemId) S.goTo = part || S.goTo;
  else S.goTo = !S.practiceId ? null : part === "plan" ? "practice-plan" : S.justIn ? "just-in" : null;
  if (S.practiceId) {
    // Its names load with it, and only its own. The way back is to where they came from.
    S.open = { [S.practiceId]: true };
    S.manage = S.manage[S.practiceId] ? { [S.practiceId]: true } : {};
  }
  // Where a page's link back goes, when it can be opened from more than one place.
  if (!LIST_PAGES.includes(from)) S.cameFrom = from;
  else if (before === "practices") S.cameFrom = null;
  if (S.view === "checkin" && (!S.ci || S.ci.id !== tab)) {
    S.ci = { id: tab, mode: "checkin", filter: "todo", q: "", open: {}, rows: null, code: null };
  }
  S.pastPlanId = S.view === "past-plans" ? tab || null : null;
  S.skillId = S.view === "skills" ? tab || null : null;
  S.seasonYear = S.view === "season-plan" ? tab || null : null;
  S.playId = S.view === "plays" ? tab || null : null;
  S.coachTab = S.view === "coach" && (COACH_TABS.includes(tab) || /^in-(practices|people|money|setup)$/.test(tab))
    ? tab
    : "home";
  if (pageKey() !== before) {
    clearProblems();
    if (S.justIn && S.mine[S.practiceId]?.id !== S.justIn.id) S.justIn = null;
    S.toTop = true;
    backToList = pageKey() === "practices" && LIST_PAGES.includes(from);
    if (screenKey() !== page) S.readyScreen = null;
  } // another page starts at the top
  coachSetup?.clearDraft();
  // Going to another page always redraws, even if the cursor is still in a search box on the old one.
  const focused = document.activeElement;
  if ((focused instanceof HTMLElement || focused instanceof SVGElement) && focused.closest("#app")) focused.blur();
  S.editing = false;
  render();
  if (S.session && ((pageKey() !== before && !(backToList && S.readyScreen)) || !S.readyScreen)) refresh();
}

async function main() {
  const fonts = $("#fonts"); // index.html: loaded without holding up the first draw
  if (fonts) fonts.media = "all";
  purgeExpiredOffline();
  goldenGate();
  listenForInstall();
  // The app puts the page back itself (render() and savePlace()): the browser's own attempt runs before the
  // practices load, so it would land on a short page.
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  addEventListener("pagehide", savePlace);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") savePlace();
  });
  addEventListener("hashchange", route);
  addEventListener("click", closeDrops);
  addEventListener("keydown", closeDrops);
  const closeMenu = () => {
    S.menu = false;
    drawMe();
  };
  addEventListener("click", () => S.menu && closeMenu());
  addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !S.menu) return;
    closeMenu();
    $(".mebtn")?.focus();
  });
  // iPhones only show a pressed button (:active in styles.css) on a page that listens for touches.
  document.addEventListener("touchstart", () => {}, { passive: true });
  const editingField = (el) => el?.matches("input, textarea, select") && !el.matches('#ci-wrap input[type="checkbox"]');
  document.addEventListener("focusin", (e) => {
    if (e.target instanceof Element && editingField(e.target) && e.target.closest("#app")) S.editing = true;
  });
  document.addEventListener("focusout", (e) => {
    if (e.target instanceof Element && e.target.closest("#app")) {
      S.editing = false;
      if (S.pending) setTimeout(render, 300);
    }
  });
  // Make the client before the first draw. The first draw used to come first, when the page could only say "This site
  // is not set up yet" (meant for a missing config.js), so every visit showed that for a second or more (found walking
  // back from Stripe as a new player). Until the sign-in is known, the page says "Loading practices…".
  initializeSupabase({ supabaseUrl: cfg.supabaseUrl, supabaseAnonKey: cfg.supabaseAnonKey });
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
    const had = S.session, changed = (had && had.user.id) !== (session && session.user.id);
    S.session = session;
    showRecovery();
    if (changed) {
      nextSession();
      tournamentRefreshAt = 0;
      S.tournaments = S.tournamentRosters = null;
      S.tournamentsFailed = false;
      if (had) S.tab = "all"; // signing in keeps the part of Schedule a link asked for
      account.reset();
      coachMembers?.reset();
      coachPayments?.reset();
      coachReports?.reset();
      coachSetup?.clearDraft();
      coachTeamUp?.reset();
      coachUsawp?.reset();
      activeRefresh = null;
      forgetSchedule(); // a shared device keeps nothing of the last person's
      $("#team-news, #guide, #trans-page")?.remove();
      Object.assign(S, {
        readyScreen: null,
        err: null,
        me: null,
        came: null,
        allPractices: false,
        team: null,
        signUpSent: null,
        membership: null,
        aal: null,
        aalNext: null,
        mfa: { factors: null, enrolling: null },
        accountData: null,
        setupData: null,
        teamupLinked: null,
        paymentRequired: false,
        myCode: null,
        owed: [],
        season: null,
        plays: null,
        play: null,
        profiles: {},
        staffRows: [],
        coachSignups: [],
        coachInvites: [],
        refundIssues: [],
        usawWarn: {},
        managedPractices: [],
        members: null,
        paymentsList: null,
        failedPayments: [],
        coachOwed: [],
        tu: null,
        usawp: null,
        club: null,
        intro: null,
        toConfirm: null,
        splish: null,
        news: null,
        rep: null,
        problems: [],
        confirming: null,
        mine: {},
        myHistory: [],
        justIn: null,
        practicePayments: [],
        refundCredits: {},
        manage: {},
        open: {},
        menu: false,
        editing: false,
      });
      if (S.ci) {
        S.ci.rows = null;
        S.ci.code = null;
        S.ci.err = null;
        S.ci.undo = null;
      }
      forgetPayLink();
      if (session) goWhereWanted();
      render();
      setTimeout(async () => {
        await refresh();
        afterCheckout();
      }, 0);
    }
  });
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  S.authKnown = true;
  if (S.session) goWhereWanted();
  showRecovery();
  if (S.session && S.view === "practices") render(); // the practices saved on this phone, while today's load
  await refresh();
  afterCheckout();
  checkVersion(0);
  // Keeps the offline page on this phone (sw.js). Unstamped copies (local, tests) skip it.
  if (STAMPED) navigator.serviceWorker?.register("sw.js").catch(() => {});
  // Refetch every 15 seconds (no realtime needed), but not while someone is typing or a dialog is open. Also right
  // away when the page comes back into view: opened from the home screen, Stripe Checkout runs in a separate browser
  // sheet, and closing it returns here without reloading the page.
  const quiet = () =>
    busy || S.ci?.dragging || document.querySelector("#modal .back") || editingField(document.activeElement);
  if (isStandalone()) {
    import("./pull.js?v=__BUILD__").then((pull) => pull.watchPull({ quiet, refresh: () => refresh({ replace: true }) }))
      .catch(() => {}); // the page still refreshes by itself
  }
  setInterval(() => {
    S.now = Date.now();
    if (document.visibilityState === "hidden") return;
    checkVersion(5 * 60e3);
    goldenGate();
    showJunePride();
    syncClubAlerts();
    const live = S.view === "practices" || S.view === "checkin" ||
      (S.view === "coach" && S.coachTab === "practices" && isAdmin());
    if (!quiet() && live) refresh({ background: true });
    else syncTournamentWeeks();
  }, 15000);
  // Say so as soon as the connection drops, and load again as soon as it's back.
  for (const change of ["online", "offline"]) {
    addEventListener(change, () => {
      if (!quiet()) refresh({ background: true });
    });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    S.now = Date.now();
    purgeExpiredOffline(S.now);
    goldenGate();
    showJunePride();
    checkVersion(60e3);
    if (!quiet()) refresh({ background: true });
  });
}
// Someone who followed a link, then signed in through an email or a reset code, goes to the page they asked for.
function goWhereWanted() {
  if (location.hash === "#reset-password") return; // recoveryCodeView goes there
  const front = location.hash === "", to = takeWanted();
  if (front && to) location.replace(to);
}
let accountMod = null, accountInst = null, accountLoading = null, pendingStartEditing = false;
function loadAccount() {
  if (accountInst) return Promise.resolve({ account: accountInst, readAccount: accountMod.readAccount });
  if (!accountLoading) {
    accountLoading = import("./account.js?v=__BUILD__").then((mod) => {
      accountMod = mod;
      accountInst = mod.createAccount({
        act,
        modal,
        render,
        refresh,
        toast,
        isBusy: () => busy,
        setBusy,
        signOutHere,
        leaveFor,
        onClosed: () => {
          S.closedNotice = true;
        },
        isIOS,
        isStandalone,
        installButton,
        openHundred,
        openSeason,
        vapidPublicKey: cfg.vapidPublicKey,
        minimumPassword: MIN_PASSWORD,
        passwordProblem,
        reportProblemButton,
      });
      if (pendingStartEditing) {
        pendingStartEditing = false;
        accountInst.startEditing();
      }
      return { account: accountInst, readAccount: mod.readAccount };
    }).catch((err) => {
      accountLoading = null;
      throw err;
    });
  }
  return accountLoading;
}
const account = {
  clearDraft: (all) => {
    pendingStartEditing = false;
    accountInst?.clearDraft(all);
  },
  reset: () => {
    pendingStartEditing = false;
    accountInst?.reset();
  },
  startEditing: () => {
    if (accountInst) accountInst.startEditing();
    else {
      pendingStartEditing = true;
      loadAccount().catch(() => {});
    }
  },
  alertsOff: async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    const { account: inst } = await loadAccount();
    return inst.alertsOff();
  },
  closingView: () => accountInst?.closingView() || [],
  accountView: (...args) => accountInst?.accountView(...args) || [],
};
initAppCtx({ act, refresh, render, account });
applySavedTheme();
main();
