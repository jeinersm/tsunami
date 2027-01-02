// @ts-check
// Club (#coach): what needs someone first, then the tools in four groups. The PDC's first page, and #coach/plan for
// admins, is Plan practices: the month's focus, and who leads and what's planned for each practice ahead. Loaded when
// Club opens.
import { featureOn, isAdmin, isPast, label, S, sectionTitle } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { dateBox, F, getAppCtx, h, ms, pacificDate, rowLinks, whenText } from "./view-helpers.js?v=__BUILD__";

/** @typedef {import("./view-helpers.js").RowLink} RowLink */
/** Where a tool is: its address, the buttons to tap there, and the heading to go to (goTo in search.js).
 * @typedef {[title: string, desc: string, href: string, press?: string, at?: string]} Tool */

const day = (/** @type {any} */ at) => F(at, { weekday: "long", month: "long", day: "numeric" });
const ahead = (/** @type {any[]} */ practices) =>
  practices.filter((p) => p.kind === "practice" && !p.cancelled && !isPast(p)).sort((a, b) => a.start - b.start);

/* ---------- plan practices ---------- */
/** @param {Promise<any[]>} practices */
export async function readPlanning(practices) {
  const year = Number(pacificDate(S.now).slice(0, 4)), list = await practices, ids = ahead(list).map((p) => p.id);
  const missed = /** @type {string[]} */ ([]);
  const [plays, cards, months, toConfirm] = await Promise.all([
    rpc("my_plays"),
    ids.length ? rpc("practice_card_summaries", { p_practices: ids }) : [],
    rpc("coach_season_plan", { p_year: year }).catch(() => (missed.push("this month's focus"), null)),
    rpc("staff_attendance_to_confirm").catch(() => (missed.push("who came"), null)),
  ]);
  return {
    practices: list,
    planning: { plays, leads: Object.fromEntries(cards.map((c) => [c.practice_id, c.lead_name])), months, missed },
    toConfirm,
  };
}

/** What a practice's plan is about, or null while there isn't one. @param {any} p */
function planOf(p) {
  const { sessions, plans, plays } = S.planning.plays, session = sessions?.[p.id], picked = plans?.[p.id] || [];
  if (!session && !picked.length) return null;
  const about = (session?.skills || []).map((/** @type {any} */ x) => x.title);
  const names = picked.map((/** @type {string} */ id) => plays.find((/** @type {any} */ x) => x.id === id)?.title);
  return [...about, ...names].filter(Boolean).join(", ") || "Planned";
}

const couldntCheck = (/** @type {string[]} */ missed) =>
  missed.length
    ? h(
      "div",
      { class: "banner" },
      h("span", { text: "Couldn't check " + missed.join(", ") + "." }),
      h("button", { class: "btn sm", text: "Try again", onclick: () => getAppCtx().refresh({ replace: true }) }),
    )
    : null;

const SOON = 8;
export function planningPage() {
  const list = ahead(S.practices), shown = S.allLater ? list : list.slice(0, SOON);
  const month = (S.planning.months || []).find((/** @type {any} */ m) =>
    m.month.slice(0, 7) === pacificDate(S.now).slice(0, 7)
  );
  return [
    isAdmin() ? back("in-practices") : null,
    isAdmin() ? h("h2", { class: "page-title", text: "Plan practices" }) : sectionTitle("Plan practices", "club"),
    couldntCheck(S.planning.missed),
    h(
      "section",
      { class: "panel", id: "month-focus" },
      h("div", { class: "eyebrow", text: F(S.now, { month: "long" }) + "'s focus" }),
      h("h3", {
        text: month?.focus ||
          (S.planning.missed.includes("this month's focus") ? "Couldn't load it" : "Not chosen yet"),
      }),
      h(
        "div",
        { class: "row" },
        h("a", { class: "btn sm", href: "#season-plan", text: "Change it, or see other months" }),
      ),
    ),
    !featureOn("practice_plans")
      ? h("p", { class: "muted", text: "Practice plans are switched off in Setup, Features." })
      : null,
    shown.length ? shown.map(planRow) : h("div", { class: "empty", text: "No practices on the schedule yet." }),
    list.length > shown.length
      ? h("button", {
        class: "linkish",
        "data-k": "all-planning",
        text: "See all " + list.length + " practices",
        onclick: (/** @type {any} */ e) => {
          S.allLater = true;
          e.target.replaceWith(...list.slice(SOON).map(planRow));
        },
      })
      : null,
    isAdmin() ? null : rowLinks("After practice", [
      ...confirmRows(),
      { href: "#coach/attendance", title: "Attendance", desc: "Who hasn't been around, no-shows and birthdays" },
    ]),
  ];
}

/** @param {any} p */
function planRow(p) {
  const plan = planOf(p), lead = S.planning.leads[p.id];
  return h(
    "article",
    { class: "card short planning", id: "planning-" + p.id },
    dateBox(p),
    h(
      "div",
      { class: "about" },
      h("b", { text: plan || "No plan yet" }),
      h("small", { text: (lead ? "Led by " + lead : "Nobody is leading yet") + " · " + label(p) + ", " + whenText(p) }),
    ),
    h("a", {
      class: "btn sm",
      href: "#practice-" + p.id + "/plan",
      text: plan ? "Open the plan" : "Make a plan",
      "aria-label": (plan ? "Open the plan" : "Make a plan") + " for " + day(p.start),
    }),
  );
}

const confirmRows = () =>
  (S.toConfirm || []).map((/** @type {any} */ x) => ({
    href: "#checkin/" + x.practice_id,
    title: "Confirm who came on " + day(ms(x.starts_at)),
    desc: (x.missing === 1 ? "1 person" : x.missing + " people") + " didn't check in",
  }));

/* ---------- what needs an admin, and the tools ---------- */
/** @param {Promise<any[]>} practices @param {Promise<any>} asked the settings */
export async function readClubHome(practices, asked) {
  const settings = await asked, on = (/** @type {string} */ key) => featureOn(key, settings);
  const list = await practices, soon = ahead(list).filter((p) => p.start < S.now + 14 * 864e5).map((p) => p.id);
  const missed = /** @type {string[]} */ ([]); // what couldn't be read, so the page never says "Nothing" about it
  const read = (/** @type {string} */ name, /** @type {Promise<any>} */ asked) =>
    asked.catch(() => (missed.push(name), null));
  const [waiting, clear, refunds, failed, owed, toConfirm, cards, messages, cases] = await Promise.all([
    on("waitlist_intake") ? read("people waiting to join", rpc("coach_new_players")) : null,
    (settings?.new_account_booking || "any") !== "any" ? read("new accounts", rpc("coach_accounts_to_clear")) : null,
    read("refunds", rpc("coach_refunds_due")),
    read("failed payments", rpc("coach_failed_payments", { p_days: 30 })),
    read("who owes", rpc("coach_owed")),
    read("who came", rpc("staff_attendance_to_confirm")),
    soon.length ? read("who is leading", rpc("practice_card_summaries", { p_practices: soon })) : [],
    on("member_feedback") ? read("messages to the board", rpc("admin_feedback")) : null,
    read("player problems", rpc("admin_problem_cases")),
  ]);
  return { settings, toConfirm, clubHome: { waiting, clear, refunds, failed, owed, cards, messages, cases, missed } };
}

const some = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many) =>
  n === 1 ? "1 " + one : n + " " + many;
/** @returns {RowLink[]} */
function needs() {
  const c = S.clubHome, out = /** @type {any[]} */ ([]);
  /** @param {any} n @param {string} one @param {string} many @param {string} desc @param {string} href @param {string} [press] */
  const add = (n, one, many, desc, href, press) => n && out.push(open([some(n, one, many), desc, href, press]));
  const applied = (c.waiting?.people || []).filter((/** @type {any} */ x) => x.stage === "applied").length;
  add(
    applied,
    "person is waiting to join",
    "people are waiting to join",
    "Invite them to a practice",
    "#coach/members",
  );
  add(
    c.clear?.length,
    "new account to clear",
    "new accounts to clear",
    "So they can sign up for any practice",
    "#coach/members",
  );
  add(
    c.cases?.filter((/** @type {any} */ x) => !x.closed_at).length,
    "player needs help",
    "players need help",
    "Joining, signing up or paying",
    "#coach/reports",
    "Player problems",
  );
  add(
    c.messages?.filter((/** @type {any} */ x) => !x.done_on).length,
    "message to the board",
    "messages to the board",
    "Questions, comments and concerns",
    "#coach/reports",
    "Questions and concerns",
  );
  add(
    c.refunds?.length,
    "refund hasn't gone through",
    "refunds haven't gone through",
    "See each one, and send them again",
    "#coach/practices",
  );
  add(c.failed?.length, "payment failed", "payments failed", "In the last 30 days", "#coach/payments");
  add(c.owed?.length, "person still owes", "people still owe", "For practices they came to", "#coach/payments");
  out.push(...confirmRows());
  add(
    c.cards?.filter((/** @type {any} */ x) => !x.lead_name).length,
    "practice needs someone to lead",
    "practices need someone to lead",
    "In the next two weeks. The PDC can see this too",
    "#coach/plan",
  );
  return out;
}

/** @type {() => Record<string, { title: string, tools: (Tool | false)[] }>} */
const GROUPS = () => {
  const reports = "#coach/reports", setup = "#coach/setup";
  return {
    practices: {
      title: "Practices",
      tools: [
        ["Plan practices", "Each month's focus, who leads, and the plans", "#coach/plan"],
        ["Practices and refunds", "Add one or a whole season, edit many, and see refunds", "#coach/practices"],
        ["Add a tournament", "To change one, open it on Schedule", "#tournaments/new"],
        featureOn("club_events") && ["Add a social or team event", "To change one, open it on Schedule", "#events/new"],
        ["What practices cost", "Pool rental and lifeguards", reports, "Treasurer (501c3)", "What practices cost"],
      ],
    },
    people: {
      title: "People",
      tools: [
        ["Members", "Find someone, and do everything for them there", "#coach/members"],
        featureOn("waitlist_intake") &&
        ["Waiting to join", "New players to invite", "#coach/members", "", "New player waitlist"],
        ["USA Water Polo", "Who has run out, and the membership list", "#coach/usawp"],
        ["TeamUp", "Accounts and history from TeamUp", "#coach/teamup"],
        ["Attendance", "Who hasn't been around, and no-shows", reports, "Attendance"],
        ["Renewals and birthdays", "What's coming up, and account credit", reports, "Members"],
        ["Players who got stuck", "Joining, signing up or paying", reports, "Player problems"],
        featureOn("member_feedback") &&
        ["Messages to the board", "Questions, comments and concerns", reports, "Questions and concerns"],
        featureOn("superlatives") && ["Awards", "Start a vote, or share who won", "#superlatives"],
        featureOn("volunteer_ledger") && ["Volunteers", "Finished shifts and certificates", reports, "Volunteers"],
      ],
    },
    money: {
      title: "Money",
      tools: [
        ["Payments", "Charges, refunds, and what people owe", "#coach/payments"],
        ["Money each month", "What came in and what was refunded", reports, "Money"],
        ["For the treasurer", "Financial aid, and money for later practices", reports, "Treasurer (501c3)"],
        ["Board summary", "One month, to share with the board", reports, "Board summary"],
        ["Money check", "Stripe against this app", reports, "Problems", "Money check"],
      ],
    },
    setup: {
      title: "Setup",
      tools: [
        [
          "Prices and rules",
          "Refund hours, waitlist, when sign-up opens",
          setup,
          "Prices and booking",
          "Prices and rules",
        ],
        [
          "Pause all payments",
          "Stops sign-ups and payments for everyone",
          setup,
          "Prices and booking",
          "Pause bookings and payments",
        ],
        ["Features", "What's switched on", setup, "Features"],
        ["Memberships and discount codes", "Plans, codes and the WhatsApp link", setup, "Memberships"],
        ["Who sees names", "And what new accounts can do", setup, "Players", "Who sees names"],
        ["Agreements", "The waiver and the code of conduct", setup, "Players", "Agreements"],
        ["Pools, and who has access", "The PDC, admins and two-step sign-in", setup, "Pools and staff"],
        (featureOn("voting_standing") || featureOn("compliance_tracker")) &&
        ["Club records", "Voting members, deadlines and filings", "#coach/club"],
        ["Problems in the app", "Things to review", reports, "Problems"],
        ["Activity log", "Who changed, opened or downloaded what", reports, "Activity"],
      ],
    },
  };
};
/** @param {Tool} tool @returns {RowLink} */
const open = ([title, desc, href, press, at]) => ({
  href,
  title,
  desc,
  ...(press || at
    ? {
      onclick: () =>
        void import("./search.js?v=__BUILD__").then((m) => m.goTo({ href, at, press: press ? [press] : [] })).catch(
          () => {},
        ),
    }
    : {}),
});

/** The group each page belongs to, for its link back. @type {Record<string, string>} */
const PART_OF = {
  practices: "practices",
  members: "people",
  usawp: "people",
  teamup: "people",
  payments: "money",
  setup: "setup",
  club: "setup",
};
/** The link above a page in Club. @param {string} tab */
export function back(tab) {
  const group = tab.startsWith("in-") ? tab.slice(3) : PART_OF[tab];
  const at = group && GROUPS()[group];
  return h("a", { class: "link", href: at ? "#coach/in-" + group : "#coach", text: "← " + (at ? at.title : "Club") });
}
/** One group's tools. @param {string} name */
export function groupPage(name) {
  const group = GROUPS()[name] || GROUPS().practices;
  return [
    h("a", { class: "link", href: "#coach", text: "← Club" }),
    h("h2", { class: "page-title", text: group.title }),
    ...rowLinks(group.title, group.tools.filter((x) => !!x).map((x) => open(/** @type {Tool} */ (x)))).slice(1),
  ];
}
export function clubHome() {
  const waiting = needs(), missed = S.clubHome.missed;
  return [
    sectionTitle("Club", "club"),
    couldntCheck(missed),
    waiting.length
      ? rowLinks("Needs you", waiting)
      : missed.length
      ? null
      : [h("h3", { class: "eyebrow", text: "Needs you" }), h("p", { class: "muted", text: "Nothing right now." })],
    rowLinks(
      "Tools",
      Object.entries(GROUPS()).map(([key, { title, tools }]) => {
        const names = tools.filter((x) => !!x).map((x) => /** @type {Tool} */ (x)[0]);
        return { href: "#coach/in-" + key, title, desc: names.slice(0, 4).join(", ") };
      }),
    ),
  ];
}
