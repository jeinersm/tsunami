// @ts-check
// What Search can find (search.js): the app's pages and the parts of them, and what is in them now, such as practices,
// events, news and drills. Everything comes from the same reads the pages use, so the database decides what someone can
// find, the same as when they open the page. Other players are never here: only an admin can find a person (search.js).
import {
  featureOn,
  isAdmin,
  isPast,
  isStaff,
  isStaffRole,
  label,
  readPractices,
  S,
  typeNames,
} from "./app-state.js?v=__BUILD__";
import { CLASSES, classMinutes } from "./home-classes.js?v=__BUILD__";
import { EXERCISES } from "./home-exercises.js?v=__BUILD__";
import { DESK, LESSONS } from "./lessons.js?v=__BUILD__";
import { GLOSSARY, MORE_CALLS, SIGNALS } from "./new-player-words.js?v=__BUILD__";
import { ASKED, CHANGES, LEVELS, SIGNAL_PARTS } from "./rules-words.js?v=__BUILD__";
import { searchWords } from "./search-words.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { GROUPS } from "./swim-sets.js?v=__BUILD__";
import { dayText, dt, F, isoDay, ms, plural, tournamentDays } from "./view-helpers.js?v=__BUILD__";

/** Something a search can find. at is the heading to go to on its page, and press is the buttons to tap first to get
 * there. more is searched and not shown.
 * @typedef {{ kind: string, title: string, sub: string, href: string, at?: string, press?: string[], more?: string,
 *   name: string[], words: string[] }} Item */
/** @param {string} kind @param {string} title @param {string} sub @param {string} href
 * @param {{ at?: string, press?: string[], more?: string }} [rest] @returns {Item} */
const item = (kind, title, sub, href, rest = {}) => ({
  kind,
  title,
  sub,
  href,
  ...rest,
  name: searchWords(title),
  words: searchWords([title, sub, rest.more].join(" ")),
});

/* ---------- pages, and parts of pages ---------- */
/** @type {(title: string, sub: string, href: string, more?: string, at?: string) => Item} */
const page = (title, sub, href, more, at) => item("Pages", title, sub, href, { more, at });
/** A part of the Account page. @param {string} title @param {string} more @param {string} [at] */
const account = (title, more, at = title) => page(title, "Account", "#account", more, at);
/** @type {(title: string, sub: string, href: string, more?: string, at?: string, press?: string[]) => Item} */
const tool = (title, sub, href, more, at, press) => item("Club tools", title, sub, href, { more, at, press });
const setup = (section, title, more, at = title) =>
  tool(title, "Club tools, Setup", "#coach/setup", more, at, [section]);
const report = (name, title, more, at = title) =>
  tool(title, "Club tools, Reports", "#coach/reports", more, at, [name]);

export function pages() {
  const on = featureOn;
  return [
    page("Practices", "Book a spot, pay for it, and see who's going", "#practices", "home schedule sign up signup"),
    page(
      "Cancel your spot or leave the waitlist",
      "Open the practice you signed up for",
      "#practices",
      "refund money back can't come cannot make it",
    ),
    page("Training", "Plays, drills, swim sets and home workouts", "#training", "learn practice"),
    page("In the water", "Training", "#training/water", "pool swim drills practice plans"),
    page("On land", "Training", "#training/land", "gym strength stretching workouts injuries"),
    page("Learn the game", "Training", "#training/learn", "beginner rules skills plays lessons"),
    page("Your position", "Training", "#training/position", "what do i play center wing flat point goalie guides"),
    page("Tournaments", "See what's coming up and say you want to go", "#tournaments", "travel compete roster"),
    page("Team", "Events, news, awards and the board", "#team", "the current club community social"),
    page("Team news", "Announcements, our website and Instagram", "#news", "social media socials announcement"),
    page("Past team news", "Earlier announcements and newsletters", "#past-news", "archive newsletter"),
    on("club_events") && page("Team events", "Socials, trips and fundraisers", "#events", "club party calendar"),
    page("Plays & quizzes", "Step through our plays and test yourself", "#plays", "playbook diagram quiz"),
    page("Past practice plans", "Search what we worked on at earlier practices", "#past-plans", "archive"),
    page("Skills checklist", "How to do each skill, and how it's going", "#skills", "progress levels goalie learn"),
    page("Game lessons", "Watch a play move, then make the call", "#lessons", "tactics strategy fundamentals quiz"),
    page(
      "Rules guide",
      "Watch a play and make the call",
      "#rules",
      "referee ref foul exclusion penalty whistle official",
    ),
    page("New for 2027", "Rules guide", "#rules/2027", "rule changes new rules"),
    page(
      "When we play abroad",
      "Rules guide",
      "#rules/abroad",
      "world aquatics fina international igla masters travel",
    ),
    page("Before you referee a scrimmage", "Rules guide", "#rules/scrimmage", "ref whistle how to referee"),
    page("Train at home", "Home workouts and a 12-week program", "#at-home", "gym strength fitness exercise ski"),
    page("Swim sets & drills", "Swims with a timer, drills and scrimmages", "#sets", "workout laps stopwatch clock"),
    page(
      "For trans and nonbinary players",
      "Train at home",
      "#at-home",
      "binding binder tucking hormones testosterone estrogen surgery top surgery transgender enby nb queer lgbtq",
      "For trans and nonbinary players",
    ),
    page(
      "Goalie guide",
      "Where to stand, what to shout, and a game",
      "#goalie",
      "goalkeeper keeper saves lob penalty one on one 5 on 6 counterattack workout test",
    ),
    page("Wing guide", "How to get rebounds, pass in and shoot", "#wing", "1 5 position outside perimeter advanced"),
    page("Flat guide", "How to shoot, drive and set a pick", "#flat", "2 4 driver position outside perimeter advanced"),
    page("Point guide", "How to run the offense and get back first", "#point", "3 position outside perimeter advanced"),
    ...[
      ["drive", "Drive", "driving get free inside water ball side"],
      ["press", "Press", "pressing defense passing lane"],
      ["stop", "Stop a driver", "defend drive defense"],
      ["counter", "Counterattack", "fast break transition"],
    ].map(([id, title, more]) => page(title, "Flat guide", "#flat/" + id, more)),
    page("Set a pick", "Flat guide", "#flat/pick", "screen switch"),
    page("Shooting guide", "What's open from where you are", "#shooting", "shot shoot score goal corner advanced"),
    ...[
      ["goalie", "Read the goalie's hands", "where to shoot"],
      ["where", "From where you are", "far corner near corner angle"],
      ["fakes", "Fakes", "pump fake hesitation"],
      ["block", "Around the block", "blocker shot block hand"],
      ["skip", "Skip shot", "bounce"],
      ["lob", "Lob", "lobbing"],
      ["extra", "With an extra player", "6 on 5 power play man up kickout"],
      ["fouled", "Right after a foul", "direct shot free throw 6 meters"],
    ].map(([id, title, more]) => page(title, "Shooting guide", "#shooting/" + id, more)),
    page("Watch a game like a player", "One thing to look for in each quarter", "#watch", "video full game youtube"),
    page(
      "Swim to San Diego Pride",
      "Our yards move the narwhal down the coast",
      "#san-diego",
      "team yards miles map total distance",
    ),
    page("Level up", "Games, a plan and teammates to get better with", "#level-up", "advanced experienced improve"),
    ...[
      [
        "play-it-live",
        "Play it live",
        "game simulator get open drive kickout lob press drop six on five defense foul challenges",
      ],
      ["beat-the-goalie", "Beat the goalie", "shooting game where to shoot read hands fake corner advanced"],
      ["weekly", "Weekly challenge", "leaderboard scores ten plays this week"],
      ["test", "Test yourself", "pool tests fitness sprint jump throwing speed radar timer results progress"],
      ["numbers", "What the numbers say", "statistics stats studies percent goals shots kickouts counterattack"],
      [
        "six-weeks",
        "Six weeks to one goal",
        "training plan program beat a press center forward shooting defense counterattack",
      ],
      ["watch", "Watch one thing for me", "feedback advice ask a teammate coach me"],
    ].map(([id, title, more]) => page(title, "Level up", "#level-up/" + id, more)),
    page(
      "Two seconds",
      "A play stops, and you decide before time's up",
      "#two-seconds",
      "game decision quiz advanced experienced reading the defense drop press m zone counterattack",
    ),
    page(
      "Center forward guide",
      "How to hold your position, pick a shot and earn a kickout",
      "#center-forward",
      "hole set two meter 2 meter offense advanced experienced position",
    ),
    ...[
      ["spot", "Win the spot", "hold position seal legs eggbeater 2 meter line"],
      ["shots", "Three shots", "sweep backhand layout shooting shoulder lefty left-handed"],
      ["turn", "Turn", "quarter turn spin penalty"],
      ["kickouts", "Earn the kickout", "exclusion ejection draw foul simulation faking"],
      ["fronted", "When they're in front of you", "fronting counter rotation drop double team"],
      ["driver", "If you usually drive", "post up posting up learning set fast speed sprinter second center new to"],
    ].map(([id, title, more]) => page(title, "Center forward guide", "#center-forward/" + id, more)),
    page(
      "Center defender guide",
      "How to guard center forward without getting kicked out",
      "#center-defender",
      "hole d two meter 2 meter defense guard advanced experienced position",
    ),
    ...[
      ["front", "Get in front", "fronting press ball side"],
      ["behind", "Play behind", "zone drop"],
      ["which-side", "Which side to give away", "shoulder backhand sweep post"],
      ["kickouts", "Spend your kickouts well", "exclusion ejection fouls penalty"],
    ].map(([id, title, more]) => page(title, "Center defender guide", "#center-defender/" + id, more)),
    page(
      "Body care",
      "What to do for each part, and when to see a doctor",
      "#body-care",
      "injury sore pain hurt shoulder knee back neck ears swimmer's ear concussion head elbow fingers hips throwing shots physical therapist cramps eat drink",
    ),
    page(
      "New player guide",
      "What to bring, what happens at a first practice, and the whistles",
      "#new-player",
      "beginner cost locker room lobby first time what to wear",
    ),
    page("What to bring", "New player guide", "#new-player/bring", "pack bag swimsuit goggles towel"),
    page(
      "The pool and the positions",
      "New player guide",
      "#new-player/pool",
      "lines 2 meter 5 meter 6 meter numbers wing",
    ),
    (on("board_page") || isAdmin()) &&
    page("Meet the board", "Who runs Tsunami", "#board", "president contact leaders"),
    on("superlatives") && page("Season superlatives", "Vote for the team's awards", "#superlatives", "awards vote"),
    on("award_jar") && page("Award jar", "Write down moments that deserve an award", "#award-jar", "awards"),
    on("member_feedback") &&
    page(
      "Questions, comments and concerns",
      "Send the board a message",
      "#feedback",
      "contact help feedback complaint idea",
    ),
    on("incident_reporting") &&
    page(
      "Safety and conduct",
      "Report a problem or talk to someone",
      "#safety",
      "harassment incident safesport abuse bullying injury discrimination homophobia transphobia racism",
    ),
    page("What you can do here", "A short tour of the app", "#intro", "help about tour"),

    page(
      "Get help",
      "Stuck joining, booking or paying",
      "#account",
      "contact support problem bug stuck error",
      "Your data",
    ),
    page("Account", "Your details, membership and receipts", "#account", "profile settings payments"),
    account("Your details", "name phone address birthday emergency contact medical allergies usa water polo number"),
    account("Your picture", "photo avatar face"),
    account("Pronouns on rosters", "they she he gender"),
    account("Drag name", "persona alter ego"),
    account("Cap numbers", "jersey favorite tournament"),
    account("Agreements", "sign privacy conduct"),
    account("Membership", "join plan monthly price cancel tier discount code financial aid scholarship"),
    account("Notifications", "push phone turn on off"),
    account("Practice reminders", "notification before practice"),
    account("Club news", "notifications tournaments events schedule changes"),
    account("Calendar", "google apple ics add subscribe link"),
    S.me?.card_charge_ok_at && account("Paying when you didn't sign up", "saved card charge"),
    S.membership?.active && account("Team WhatsApp", "group chat join link"),
    account("Your season", "recap stats milestones how many practices"),
    account("Practice history", "attendance past how many practices"),
    account("Payment history", "receipt refund invoice paid money"),
    account("Sign-in", "password email change"),
    account("Your data", "download delete close account privacy"),

    ...(isStaffRole()
      ? [tool("Club tools", "Run practices and look after the club", "#coach", "admin coach pdc roster check in")]
      : []),
    ...(isStaff() ? [tool("Season plan", "What each month focuses on", "#season-plan", "focus month calendar")] : []),
    ...(isAdmin() ? adminPages() : []),
  ].filter((x) => !!x);
}

function adminPages() {
  const on = featureOn;
  return [
    tool("Members", "Club tools", "#coach/members", "people players roster emails blocked", "Members"),
    tool("USA Water Polo", "Club tools", "#coach/usawp", "usawp import membership expired", ""),
    tool("TeamUp", "Club tools", "#coach/teamup", "import move old accounts", ""),
    (on("voting_standing") || on("compliance_tracker")) &&
    tool("Club records", "Club tools", "#coach/club", "meeting minutes bylaws nonprofit", ""),
    on("voting_standing") &&
    tool("Voting members", "Club tools, Club records", "#coach/club", "quorum meeting vote", "Voting members"),
    on("compliance_tracker") &&
    tool("Club deadlines", "Club tools, Club records", "#coach/club", "tax filing insurance due", "Club deadlines"),
    tool("Payments", "Club tools", "#coach/payments", "refund stripe charge receipts", "Payments"),
    tool("Still owed", "Club tools, Payments", "#coach/payments", "debt unpaid owe waive", "Still owed"),

    report("Problems", "Problems", "errors review failed"),
    report("Problems", "Money check", "compare stripe reconcile"),
    report("Player problems", "Player problems", "help stuck declined case bug report"),
    report("Player problems", "Why people were stopped", "refused turned away errors count"),
    report("Money", "Money", "revenue income refunds month"),
    report("Treasurer (501c3)", "Treasurer (501c3)", "financial aid scholarship deferred revenue taxes"),
    report("Treasurer (501c3)", "What practices cost", "pool rental lifeguard budget"),
    report("Board summary", "Board summary", "monthly meeting share"),
    report("Attendance", "Attendance", "how many came weeks sessions no-show"),
    report("Members", "Renewals coming up", "membership ending expiring"),
    report("Members", "Birthdays", "birthday list"),
    report("Members", "Account credit", "balance", "Account credit"),
    report("Activity", "Changes by the PDC and admins", "activity log audit history who changed downloaded"),

    setup("Prices and booking", "Pause bookings and payments", "stop close emergency"),
    setup("Prices and booking", "Practice signups in TeamUp", "book pay there small group"),
    setup("Prices and booking", "Copy from TeamUp", "mirror sync who's going counts waitlist"),
    setup("Prices and booking", "Prices and rules", "drop-in price refund hours late cancel waitlist booking window"),
    setup("Features", "Features", "turn on off switch"),
    setup("Players", "Who sees names", "roster privacy"),
    setup("Players", "What new accounts can book", "approve new players"),
    setup("Players", "Cohort days", "nauti nymphs merthems otters"),
    setup("Players", "When a player is blocked", "banned suspended"),
    setup("Players", "Safety and new players", "report form drop-in limit financial aid email"),
    setup("Players", "Agreements", "waiver privacy policy conduct edit"),
    on("tiers") && setup("Players", "Tiers", "access early sign up"),
    setup("Memberships", "Memberships", "plans price monthly"),
    setup("Memberships", "Discount codes", "promo coupon"),
    setup("Memberships", "Team WhatsApp", "group chat invite link"),
    setup("Pools and staff", "Pools", "venue address location"),
    setup("Pools and staff", "Who has access", "admin pdc coach role staff invite"),
  ].filter((x) => !!x);
}

/* ---------- what doesn't change between visits ---------- */
function training() {
  return [
    // The old sets are only for practice plans that have them. Train at home has the exercises people do on land.
    ...GROUPS.filter((g) => !g.old).flatMap((g) =>
      g.sets.map((s) =>
        item(
          "Training",
          s.title,
          "Swim sets & drills, " + g.label,
          "#sets/" + (g.id === "team" || g.id === "solo" ? s.id : g.id),
          {
            at: s.title,
            more: s.steps.join(" "),
          },
        )
      )
    ),
    item("Training", "A swim set to read out", "Swim sets & drills, for whoever is leading practice", "#sets", {
      more: "written list coach sprints endurance 100s laps",
    }),
    item("Training", "Make your own swim set", "Swim sets & drills, for whoever is leading practice", "#sets/make", {
      more: "build create custom write own sprints list ideas coach",
    }),
    item(
      "Training",
      "Photo Finish",
      "Swim sets & drills, a race where everyone finishes together",
      "#sets/photo-finish",
      {
        more: "handicap head start sprint race relay fun game speed",
      },
    ),
    item("Training", "I missed practice", "Swim sets & drills, one swim with a bit of everything", "#sets/solo", {
      more: "makeup make up missed swim alone on my own laps",
    }),
    item("Training", "Extra swims, six weeks", "Swim sets & drills, on your own", "#sets/solo-extra", {
      more: "plan program faster endurance sprints want extra alone",
    }),
    item("Training", "Swim with Tsunami Swim", "Swim sets & drills, on your own", "#sets/solo", {
      at: "Rather not swim alone?",
      more: "masters usms coach laps hamilton garfield sava king ccsf schedule",
    }),
    ...CLASSES.map((c) =>
      item("Training", c.name, "Home class, " + c.kind + ", " + classMinutes(c) + " min", "#at-home/" + c.id, {
        more: c.about + (c.ski ? " ski" : "") + (c.easy ? " easy" : ""),
      })
    ),
    ...Object.values(EXERCISES).map((x) =>
      item("Training", x.name, "Home exercise", "#at-home", { press: ["Exercises"], at: x.name, more: x.kit })
    ),
    ...[...LESSONS, { ...DESK, part: "At the desk" }].map((l) =>
      item("Training", l.title, "Game lesson: " + l.line, "#lessons/" + l.id, { more: l.part })
    ),
    ...SIGNALS.map((x) =>
      item("Training", x.name, "New player guide: " + x.means, "#new-player/whistles", {
        press: [x.name],
        at: x.name,
        more: ["whistle referee", x.hear, x.you].join(" "),
      })
    ),
    ...[["whistles", MORE_CALLS], ["words", GLOSSARY]].flatMap(([chapter, terms]) =>
      /** @type {string[][]} */ (terms).map(([term, meaning]) =>
        item("Training", term, "New player guide: " + meaning, "#new-player/" + chapter, { at: term })
      )
    ),
    // After the word cards, so a search for a word finds what it means first.
    ...LEVELS.flatMap((l) =>
      l.plays.map((x) =>
        item("Training", x.title, "Rules guide: " + x.what, `#rules/${l.id}/${x.id}`, { more: x.why + " " + x.rule })
      )
    ),
    ...SIGNAL_PARTS.flatMap((x) => x.signals).map((x) =>
      item("Training", x.name, "Referee signal: " + x.see, "#rules/signals", {
        press: [x.name],
        at: x.name,
        more: "whistle referee " + x.means,
      })
    ),
    ...ASKED.map((x) => item("Training", x.q, "Ask the referee: " + x.a, "#rules/ask", { at: x.q })),
    ...CHANGES.map((x) => item("Training", x.title, "New for 2027: " + x.text, "#rules/2027", { at: x.title })),
  ];
}

/* ---------- what is in the app now ---------- */
/** @param {number} at */
const when = (at) => F(at, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
/** Each kind of thing from the database. One that fails is null, and the rest can still be found.
 * @returns {Promise<{ items: Item[], missed: boolean }>} */
export async function readIndex() {
  let missed = false;
  /** @template T @param {Promise<T>} read @returns {Promise<T | null>} */
  const get = (read) =>
    read.catch((e) => {
      missed ||= !/are off/.test(e?.message); // a feature that was just switched off has nothing to find
      return null;
    });
  const [practices, plays, skills, tournaments, events, news, pastNews, pastPlans] = await Promise.all([
    get(readPractices()),
    get(rpc("my_plays")),
    get(rpc("my_skills")),
    get(rpc("tournament_calendar")),
    featureOn("club_events") ? get(rpc("club_events_feed")) : null,
    get(rpc("team_news_feed")),
    get(rpc("past_team_news")),
    featureOn("practice_plans") ? get(rpc("past_practice_plans")) : null,
  ]);
  const drills = new Map(GROUPS.flatMap((g) => g.sets).map((s) => [s.id, s.title]));
  const names = (ids, list) => (ids || []).map((id) => (list || []).find((x) => x.id === id)?.title);
  const today = isoDay(Date.now()), tomorrow = isoDay(Date.now() + 864e5);
  const coming = (practices || []).filter((p) => !isPast(p)).map((p) => {
    const plan = plays?.sessions?.[p.id], day = isoDay(p.start);
    return item(
      "Practices",
      label(p),
      dt(p.start) + (p.cancelled ? " · Canceled" : ""),
      "#practice-" + p.id,
      {
        more: [
          when(p.start),
          day === today ? "today tonight" : day === tomorrow ? "tomorrow" : "",
          p.title,
          p.kind.replace("_", " "),
          ...typeNames(p),
          plan?.note,
          ...(plan?.skills || []).map((s) => s.title),
          ...(plan?.sets || []).map((id) => drills.get(id)),
          ...names(plays?.plans?.[p.id], plays?.plays),
        ].join(" "),
      },
    );
  });
  const items = [
    ...coming,
    ...(tournaments || []).map((t) =>
      item("Tournaments and events", t.name, tournamentDays(t) + " · " + t.pool_name, "#tournaments", {
        at: t.name,
        more: "tournament " + when(ms(t.starts_on + "T12:00:00Z")),
      })
    ),
    ...(events || []).map((e) =>
      item(
        "Tournaments and events",
        e.title,
        dt(ms(e.starts_at)) + (e.cancelled ? " · Canceled" : e.place ? " · " + e.place : ""),
        "#events",
        { at: e.title, more: ["event", e.kind, when(ms(e.starts_at)), e.details].join(" ") },
      )
    ),
    ...(news || []).map((n) => item("News", n.title, "Team news", "#news", { at: n.title, more: n.body })),
    ...(pastNews || []).map((n) =>
      item("News", n.title, "Past team news, " + dayText(n.posted_on), "#past-news", {
        at: n.title,
        more: when(ms(n.posted_on + "T12:00:00Z")) + " " + n.body,
      })
    ),
    ...(plays?.allowed ? plays.plays : []).map((p) =>
      item("Training", p.title, "Play", "#plays/" + p.id, {
        more: p.kind === "steps" ? plural(p.steps, "step") : "",
      })
    ),
    ...(skills?.skills || []).map((s) =>
      item("Training", s.title, "Skill, " + s.category, "#skills/" + s.id, { at: s.title, more: s.summary })
    ),
    ...training(),
    ...(pastPlans?.allowed ? pastPlans.plans : []).map((p) =>
      item("Past practice plans", when(ms(p.starts_at)), label(p), "#past-plans/" + p.id, {
        more: [
          p.note,
          ...typeNames(p),
          ...names(p.skills, pastPlans.skills),
          ...names(p.plays, pastPlans.plays),
          ...p.sets.map((id) => drills.get(id)),
        ].join(" "),
      })
    ),
  ];
  return { items, missed };
}
