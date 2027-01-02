// @ts-check
// The front door: the first page a signed-out person sees, the pages behind its links (I'm new, I used to play here,
// Visiting from another club, How bootcamp works), and the page an account sees until an admin approves it. The
// database decides who waits (20270107300000_approval_door.sql, door()); these pages only show it.
import { $, getHelpButton, S, takeWanted } from "./app-state.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

// Where new people tell us about themselves. The one place to change it.
export const JOIN_FORM =
  "https://docs.google.com/forms/d/e/1FAIpQLSe1tvVUK94LcBxHbtswOZ7xP0BKgH1Bu_kP2zdzFLuqYN6-ZA/viewform";
const CLUB_EMAIL = "info@tsunamipolo.org";

const panel = (title, ...kids) => h("section", { class: "panel" }, h("h2", { text: title }), ...kids);
const p = (text, muted = false) => h("p", { class: muted ? "muted" : null, text });
const flag = () => h("div", { class: "flag", "aria-hidden": "true" });
const go = (href, text, main = false) => h("a", { class: "btn block" + (main ? " primary" : ""), href, text });
const mail = () => h("a", { href: "mailto:" + CLUB_EMAIL, text: CLUB_EMAIL });
const title = (text) => h("h2", { class: "page-title", id: "door-title", tabIndex: -1, text });
// A signed-out person goes back to the first page, someone waiting to theirs, and anyone else to Practices.
const back = () =>
  h("a", {
    class: "link",
    href: "#",
    text: S.session && S.door !== "waiting" ? "← Practices" : "← Back",
    onclick: () => void takeWanted(),
  });
const form = () =>
  h("a", {
    class: "btn primary block",
    href: JOIN_FORM,
    target: "_blank",
    rel: "noopener noreferrer",
    text: "Fill in the form",
  });

const kindOfTeam = () =>
  panel(
    "What kind of team is this?",
    flag(),
    p(
      "Tsunami is a queer team that plays water polo. We use each other's names and pronouns, we celebrate Pride together, and dinner after practice matters as much as the score.",
    ),
  );

// Draws one of these pages once, so drawing the app again doesn't lose a tap or the keyboard's place.
export function show(app, page, drawn = () => {}, also = false) {
  const view = [S.view, S.session?.user.id, S.door, S.me?.first_name, S.closedNotice, also].join();
  if ($("#welcome, #door-title")?.dataset.view === view) return;
  fill(app, ...page().filter(Boolean));
  $("#welcome, #door-title").dataset.view = view;
  drawn();
  scrollTo(0, 0);
  S.toTop = false;
}

function closedGoodbyePanel() {
  return h(
    "section",
    { class: "panel", id: "closed-goodbye", role: "status" },
    h("h2", { text: "Your account is closed" }),
    h("p", {
      class: "sub",
      text: "Thanks for playing with SF Tsunami. You're welcome back anytime.",
    }),
    h("h3", { text: "What was removed" }),
    h(
      "ul",
      { class: "tips" },
      h("li", { text: "Your sign-in and active sessions." }),
      h("li", {
        text:
          "Your profile details: name, email, phone, address, birthday, emergency contacts, medical notes, allergies, the USA Water Polo details on your profile, and cap numbers.",
      }),
      h("li", { text: "Your saved card, any renewing membership, and any unused session credits." }),
      h("li", { text: "Your imported TeamUp history (a one-way code keeps future imports from adding it back)." }),
      h("li", { text: "Your notifications, event RSVPs, volunteer shifts, and notes about your skills." }),
    ),
    h("h3", { text: "What the club keeps" }),
    h("p", { class: "muted", text: "Without your name or email:" }),
    h(
      "ul",
      { class: "tips" },
      h("li", { text: "Payment, refund, and account credit records, for club accounting." }),
      h("li", { text: "Past practice signups." }),
      h("li", { text: "Tournament spots and payments." }),
      h("li", { text: "Club agreements you accepted." }),
      h("li", { text: 'Club activity log entries, with your name and email replaced by "Closed account".' }),
    ),
    h("p", {
      class: "muted",
      text:
        "Your entry in the club's USA Water Polo membership list, which includes your name, birthday and member number.",
    }),
  );
}

export const firstPage = () => [
  S.closedNotice ? closedGoodbyePanel() : null,
  h(
    "section",
    { class: "door-hero", id: "welcome" },
    flag(),
    h("h2", { text: "San Francisco's LGBTQ+ water polo team" }),
    h("p", { text: "Trans and nonbinary players belong here, and allies are welcome." }),
  ),
  panel(
    "I'm new",
    p("See what we're like and how to join. You don't need an account.", true),
    go("#im-new", "Start here", true),
  ),
  panel(
    "I play with Tsunami",
    p("First time in The Pod? Use the email you use on TeamUp.", true),
    go("#sign-in", "Sign in"),
    go("#set-up", "Set up my account"),
  ),
  h(
    "div",
    { class: "row" },
    h("a", { href: "#played-before", text: "I used to play here" }),
    h("a", { href: "#visiting", text: "Visiting from another club" }),
  ),
  h("p", { class: "muted" }, "Stuck? ", getHelpButton()),
];

const guide = () =>
  panel(
    "New player guide",
    p("What to bring, what happens at a first practice, and the whistles.", true),
    h("a", { class: "linkish", href: "#new-player", text: "Read the guide" }),
  );

const imNew = () => [
  title("We'd love to meet you"),
  kindOfTeam(),
  panel(
    "How to join",
    h(
      "ol",
      { class: "tips" },
      h("li", { text: "Fill in our form." }),
      h("li", { text: "Someone from the team reads it and emails you." }),
      h(
        "li",
        {},
        h("b", { text: "Never played?" }),
        " You'll start at ",
        h("a", { href: "#bootcamp", text: "bootcamp" }),
        ".",
        h("br"),
        h("b", { text: "Played before?" }),
        " We'll invite you to a practice.",
      ),
    ),
    S.door === "open" ? null : form(),
    S.session ? null : p("You'll make your account after we email you.", true),
  ),
  guide(),
];

const playedBefore = () => [
  title("Welcome back"),
  panel(
    "You probably have an account already",
    p("We kept your history from TeamUp, so use the email you used there."),
    p("The first time you open The Pod, you set up a password.", true),
    go("#set-up", "Set up my account", true),
    go("#sign-in", "Sign in"),
  ),
  panel(
    "Can't get into that email?",
    h("p", {}, "Write to ", mail(), " with your name and roughly when you played. We'll connect your old account."),
  ),
];

const visiting = () => [
  title("Visiting from another club"),
  panel(
    "Come play with us",
    p("You're welcome at our indoor practices. A drop-in spot is $15."),
    h(
      "ol",
      { class: "tips" },
      h("li", {}, "Email ", mail(), " with your club, proof of your membership there and the dates you're in town."),
      h("li", {
        text:
          "Before you get in the water, you need an active USA Water Polo Athlete membership. If you've never had one, you can use the free 14-day trial once. Sign up for it at least two days before your first practice.",
      }),
    ),
    h("a", { class: "link", href: "#new-player", text: "Pool locations and what to bring" }),
  ),
];

const bootcamp = () => [
  title("How bootcamp works"),
  panel(
    "For people who have never played",
    p("Bootcamp is a set of practices for beginners. You learn to tread water, pass, shoot and play a game."),
    p("Everyone there is learning too. Regular practices open to you after it."),
  ),
  panel(
    "How to get in",
    p("Fill in our form and say you haven't played before. We'll email you when the next bootcamp opens."),
    S.door === "open" || S.door === "bootcamp" ? null : form(),
  ),
  guide(),
];

const PAGES = { "im-new": imNew, "played-before": playedBefore, visiting, bootcamp };
/** @param {string} view */
export const doorPage = (view) => [back(), ...PAGES[view]()];

/** @param {{ signOut: () => void, connect: () => void }} who */
export const waitingPage = ({ signOut, connect }) => [
  title((S.me?.first_name ? "Hi, " + S.me.first_name + ". " : "") + "You're almost in."),
  h(
    "div",
    { class: "banner info", role: "status" },
    h(
      "div",
      {},
      h("b", { text: "Someone from the team needs to approve your account." }),
      h("p", { text: "We'll email you when it's done." }),
    ),
  ),
  panel(
    "Have you filled in our form?",
    p("It's how we get to know you. We can't approve you without it.", true),
    form(),
  ),
  panel(
    "While you wait",
    h(
      "nav",
      { class: "door-links", "aria-label": "While you wait" },
      h("a", { href: "#new-player", text: "New player guide" }),
      h("a", { href: "#im-new", text: "What kind of team is this?" }),
      h("a", { href: "#bootcamp", text: "How bootcamp works" }),
      h("a", { href: "#safety", text: "Safety and helplines" }),
    ),
  ),
  panel(
    "Already play with us?",
    p("Your TeamUp account may use a different email.", true),
    h(
      "div",
      { class: "row" },
      h("button", { class: "linkish", text: "Tell us and we'll connect it", onclick: connect }),
    ),
  ),
  h(
    "div",
    { class: "row" },
    h("a", { href: "#account", text: "My account" }),
    getHelpButton(),
    h("button", { class: "linkish", text: "Sign out", onclick: signOut }),
  ),
];
