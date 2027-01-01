// @ts-check
// What the app is for, for visitors and new players, and the signed-out screens: sign-in and sign-up, the emailed code, the public schedule, two-step codes and a new password.
import {
  APP_NAME,
  busy,
  cfg,
  featureOn,
  getHelpButton,
  isStaffRole,
  modal,
  normPractice,
  passwordProblem,
  rel,
  S,
  sectionName,
} from "./app-state.js?v=__BUILD__";
import { shortCard } from "./practice-card.js?v=__BUILD__";
import { installButton } from "./practices-view.js?v=__BUILD__";
import { clearProblems, fieldError, showProblem } from "./problems.js?v=__BUILD__";
import { noAnswer, saveSchedule } from "./saved-schedule.js?v=__BUILD__";
import { client as sb, q } from "./supabase-client.js?v=__BUILD__";
import { getAppCtx, h, money } from "./view-helpers.js?v=__BUILD__";

// The app's frozen startup helpers (bound once in app.js via initAppCtx).
const act = (...a) => getAppCtx().act(...a);
const render = (...a) => getAppCtx().render(...a);

/* ---------- what the app is for ---------- */
const PITCH =
  "SF Tsunami is an LGBTQ+ water polo team in San Francisco. Trans and nonbinary players belong here, and allies are " +
  "welcome. " + APP_NAME +
  " is our app, where we sign up for practices, learn the game, plan tournaments and keep up with each other.";
const GOALS = [
  ["Practices", "Pick a day, book your spot and pay online."],
  ["Training", "Learn our plays, find drills and swim sets, and work out at home."],
  ["Tournaments", "See which tournaments are coming up and tell us you want to go."],
  ["Team", "Hear about socials and team news, and meet the people who run the team."],
];
const whatYouCanDo = () =>
  h(
    "section",
    { class: "panel", id: "what-you-can-do" },
    h("h2", { text: "What you can do here" }),
    h(
      "div",
      { class: "list" },
      GOALS.map(([title, about]) =>
        h("div", { class: "li" }, h("div", {}, h("b", { text: title }), h("p", { text: about })))
      ),
    ),
    h("p", { text: "The app works in your browser. You don't have to download anything." }),
    h("a", { class: "link", href: "#new-player", text: "What to expect at your first practice →" }),
  );

// The same with links, signed in: a page in the account menu (#intro) for everyone. Someone new also has the "If you're
// new" cards from it on Practices, until they have been to three. Here and not in a file of its own, so that a new
// player's first screen doesn't wait for one more file.
const NEW_UNTIL = 3;

/** @typedef {[href: string, title: string, section: any, about: string]} Goal */
// One card for each section, with the bar's names in the bar's order (primaryNav in app.js).
/** @returns {Goal[]} */
const goals = () => [
  ["#practices", "Practices", "practices", "Book a spot, pay for it, and see who's going."],
  ["#training", "Training", "training", "Learn our plays, find drills and swim sets, and work out at home."],
  ["#tournaments", "Tournaments", "tournaments", "See which tournaments are coming up and tell us you want to go."],
  [
    "#team",
    "Team",
    "team",
    (featureOn("club_events") ? "Say you're coming to socials and trips, read" : "Read") +
    " team news, and find the people who run the team.",
  ],
  ...(isStaffRole()
    ? [/** @type {Goal} */ (["#coach", "Club tools", "club", "Run practices, members, payments and settings."])]
    : []),
];
/** @param {Goal} goal @param {any} [more] @param {string} [art] its drawing (styles.css, .section-top) */
const link = ([href, title, section, about], more, art) =>
  h(
    "a",
    { class: "play-link" + (art ? " section-top " + art : ""), href },
    h("b", {}, title, " ", section && sectionName(section)),
    h("small", { text: about }),
    more,
  );
/** @type {Goal} */
const GUIDE = [
  "#new-player",
  "New player guide",
  null,
  "What to bring, what happens at a first practice, and the whistles.",
];
/** @type {Goal} */
const BOARD = ["#board", "Meet the board", null, "These volunteers run Tsunami. Look for them at practice and say hi."];
// The same two cards on a new player's Practices page and on the page itself.
export const ifNew = (faces = null, more = true) => [
  h("div", { class: "eyebrow", text: "If you're new" }),
  h(
    "nav",
    { class: "play-list", "aria-label": "If you're new" },
    link(GUIDE, null, "guide-art low"),
    featureOn("board_page") ? link(BOARD, faces?.(), "board-art low") : null,
  ),
  more ? h("a", { class: "link", href: "#intro", text: "What you can do here →" }) : null,
];

export function introPage() {
  return [
    h("h2", { class: "page-title", id: "intro-page", text: "What you can do here" }),
    h("p", { text: PITCH }),
    h(
      "nav",
      { class: "play-list", "aria-label": "What you can do here" },
      goals().map((g) => link(g, null, g[2] + " low")),
    ),
    ...ifNew(null, false),
    h("p", { class: "muted", text: "The app works in your browser. You don't have to download anything." }),
  ];
}

// Returns what draws those cards under the practices, or null for someone who doesn't need them. my_history counts TeamUp
// practices too. done() keeps this phone from asking again.
export function introFor(history, done) {
  const came = history?.totals?.came;
  if (came == null) return null;
  if (came >= NEW_UNTIL) {
    done();
    return null;
  }
  return ifNew;
}

/* ---------- sign in ---------- */
// Supabase sends one confirmation email a minute to an address.
const EMAIL_EVERY = 60000;
const tooSoon = (error) =>
  error.code === "over_email_send_rate_limit" || /only request this after/.test(error.message)
    ? new Error("An email went out less than a minute ago. Look for it, or wait a minute and try again.")
    : error;
function linkSent(email) {
  const sent = S.signUpSent = { email, again: false };
  setTimeout(() => {
    sent.again = true;
    if (S.signUpSent === sent && !busy) render();
  }, EMAIL_EVERY);
}
// After "Create account". Supabase answers the same whether or not the address already has an account, so nobody can
// find out who plays here; this says what to do in both cases.
function checkEmailPanel() {
  const { email, again } = S.signUpSent;
  const back = (mode) => () => {
    S.signUpSent = null;
    S.authMode = mode;
    clearProblems();
    render();
  };
  return h(
    "section",
    { class: "panel auth", id: "check-email" },
    h("h2", { text: "Check your email" }),
    h("p", { class: "ask" }, "Open the link we sent to ", h("b", { text: email }), " to finish creating your account."),
    h(
      "ul",
      { class: "tips" },
      h("li", { text: "It can take a minute. If you have more than one, open the newest." }),
      h("li", { text: "Not there? Look in spam. In Gmail, mark it as not spam first, or the link won't work." }),
      h("li", { text: "If you already have an account, you won't get this email. Sign in instead." }),
    ),
    h("button", {
      class: "btn block",
      text: "Send it again",
      disabled: !again,
      onclick: () =>
        act(
          async () => {
            const { error } = await sb.auth.resend({
              type: "signup",
              email,
              options: { emailRedirectTo: cfg.siteUrl },
            });
            if (error) throw tooSoon(error);
            linkSent(email);
          },
          "Sent again. Open the newest email.",
          { doing: "Sending…" },
        ),
    }),
    again ? null : h("p", { class: "sub", text: "You can send it again after a minute." }),
    h(
      "div",
      { class: "row between" },
      h("button", { class: "linkish", text: "Use a different email", onclick: back("signup") }),
      h("button", { class: "linkish", text: "Go to sign in", onclick: back("signin") }),
    ),
  );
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
export function authView() {
  const d = S.authDraft || (S.authDraft = { email: "", password: "", first: "", last: "" });
  const inp = (label, key, type, ac) =>
    h(
      "label",
      { class: "f" },
      label,
      h("input", {
        type,
        value: d[key],
        autocomplete: ac,
        oninput: (e) => {
          d[key] = e.target.value;
        },
      }),
    );
  const creating = S.authMode === "signup";
  const submit = () =>
    act(async () => {
      if (!d.email.trim()) throw fieldError("Enter your email and password.", "Email");
      if (!d.password) throw fieldError("Enter your password.", "Password");
      if (creating) {
        if (!d.first.trim()) throw fieldError("Enter your first name.", "First name");
        const problem = await passwordProblem(d.password);
        if (problem) throw fieldError(problem, "Password");
        const { data, error } = await sb.auth.signUp({
          email: d.email.trim(),
          password: d.password,
          options: {
            emailRedirectTo: cfg.siteUrl,
            data: { first_name: d.first.trim(), last_name: d.last.trim(), full_name: (d.first + " " + d.last).trim() },
          },
        });
        if (error) throw tooSoon(error);
        if (!data.session) {
          linkSent(d.email.trim());
          scrollTo(0, 0);
          return null;
        }
        return "Welcome to SF Tsunami.";
      }
      const { error } = await sb.auth.signInWithPassword({ email: d.email.trim(), password: d.password });
      if (error) {
        const mismatch = error.message === "Invalid login credentials";
        throw fieldError(
          mismatch
            ? 'Incorrect email or password. If you\'re coming from TeamUp, choose "Create an account" first. Otherwise, use "Forgot password?".'
            : error.message,
          mismatch ? "Password" : null,
        );
      }
      return null;
    }, (m) =>
      m, { doing: creating ? "Creating your account…" : "Signing in…" });
  if (S.signUpSent) return [checkEmailPanel(), h("div", { class: "row" }, getHelpButton())];
  const welcome = h(
    "section",
    { class: "panel", id: "welcome" },
    h("h2", { text: "Welcome to SF Tsunami Water Polo" }),
    h("p", { text: PITCH }),
  );
  return [
    S.closedNotice ? closedGoodbyePanel() : null,
    welcome,
    h(
      "section",
      { class: "panel auth", id: "auth" },
      h("h2", { text: creating ? "Create account" : "Sign in" }),
      h("p", {
        class: "sub",
        text: creating
          ? S.teamup
            ? "You'll use it for training, tournaments, team news and the practice schedule."
            : "You'll use it to book practices and pay."
          : S.teamup
          ? "New here? Create an account to see everything in The Pod."
          : "New here? Create an account to book your first practice.",
      }),
      cfg.google
        ? h("button", {
          class: "btn block google",
          onclick: () => sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: cfg.siteUrl } }),
        }, "Continue with Google")
        : null,
      cfg.google ? h("div", { class: "or", text: "or" }) : null,
      creating
        ? h(
          "div",
          { class: "grid2" },
          inp("First name", "first", "text", "given-name"),
          inp("Last name", "last", "text", "family-name"),
        )
        : null,
      inp("Email", "email", "email", "email"),
      inp("Password", "password", "password", creating ? "new-password" : "current-password"),
      h("button", { class: "btn primary block", text: creating ? "Create account" : "Sign in", onclick: submit }),
      h(
        "div",
        { class: "row between" },
        h("button", {
          class: "linkish",
          text: creating ? "I already have an account" : "Create an account",
          onclick: () => {
            S.authMode = creating ? "signin" : "signup";
            clearProblems();
            render();
          },
        }),
        !creating
          ? h("button", {
            class: "linkish",
            text: "Forgot password?",
            onclick: () =>
              act(async () => {
                if (!d.email.trim()) throw fieldError("Enter your email first.", "Email");
                await q(sb.auth.resetPasswordForEmail(d.email.trim(), { redirectTo: cfg.siteUrl }));
              }, "Check your email for a reset link."),
          })
          : null,
      ),
      // Nobody found it below the schedule.
      h("p", { class: "sub" }, creating ? "Can't create an account? " : "Can't sign in? ", getHelpButton()),
      installButton(),
    ),
    whatYouCanDo(),
    h(
      "details",
      { class: "panel", id: "visiting-dropin" },
      h("summary", { text: "Visiting from another IGLA water polo club?" }),
      h("p", {
        class: "sub",
        text:
          "Players visiting from other IGLA and water polo clubs are welcome at our indoor practices (MLK Jr. Pool and CCSF). A drop-in spot is $15. " +
          (S.teamup ? "Sign up for one in TeamUp." : "Create an account above to book one online."),
      }),
      h("p", {
        class: "sub",
        text:
          "You'll need an active USA Water Polo Athlete membership or a free 14-day USA Water Polo trial before getting in the water. Sign up for the trial at least two days before your first practice.",
      }),
      h("a", { class: "link", href: "#new-player", text: "Pool locations and what to bring →" }),
    ),
    publicSchedule(),
  ];
}
// What's coming up, for someone who hasn't signed in: no names, just when, where, the price and how full it is.
export async function loadPublic(current) {
  try {
    const [{ data, error }, teamup] = await Promise.all([
      sb.rpc("public_schedule", { p_days: 28 }),
      sb.rpc("teamup_signup_url").then((r) => r.data, () => null),
    ]);
    const there = teamup && await import("./teamup-signups.js?v=__BUILD__").catch(() => null);
    if (!current()) return;
    S.teamup = there ? there.teamup(teamup, teamup) : null;
    S.pubOffline = noAnswer(error?.message);
    if (!error && Array.isArray(data)) {
      S.pub = data.map(normPractice).map((p, i) => ({ ...p, counts: data[i] }));
      S.pubAt = S.now;
      saveSchedule(S.pub);
    }
  } catch (_) { /* keep what we had; the sign-in box works either way */ }
}
function publicSchedule() {
  if (!S.pub) return null;
  const spots = (p) => {
    const c = p.counts, wait = c.waiting ? " · " + c.waiting + " waiting" : "";
    return (p.goalieCap === 0
      ? c.field_taken + "/" + p.fieldCap + " spots taken"
      : c.field_taken + "/" + p.fieldCap + " field · " + c.goalie_taken + "/" + p.goalieCap + " goalies") + wait;
  };
  const row = (p) => {
    const c = p.counts, isFull = c.field_taken >= p.fieldCap && c.goalie_taken >= p.goalieCap;
    const chip = p.cancelled
      ? ["Canceled", "bad"]
      : S.now < p.opensAt
      ? ["Opens in " + rel(p.opensAt), ""]
      : S.teamup
      ? S.teamup.chip(p.id)
      : isFull
      ? ["Full", "warn"]
      : ["Open", "blue"];
    const price = p.fee ? money(p.fee) + " drop-in" : "Free";
    return shortCard(
      p,
      chip,
      p.cancelled ? null : [p.address, (S.teamup ? "" : spots(p) + " · ") + price].filter(Boolean),
    );
  };
  return h(
    "section",
    { class: "panel", id: "schedule" },
    h("h2", { text: "Coming up" }),
    h("p", {
      class: "sub",
      text: S.teamup
        ? "The next four weeks. Practice signups are in TeamUp right now."
        : "The next four weeks. Sign in or create an account to sign up.",
    }),
    S.teamup?.visitors(),
    S.pub.length
      ? h("div", { class: "list" }, S.pub.map(row))
      : h("div", { class: "empty", text: "Nothing on the schedule for the next four weeks. Check back soon." }),
  );
}
export function recoveryCodeView() {
  const email = h("input", { type: "email", autocomplete: "email", required: true });
  const code = h("input", { type: "text", inputMode: "numeric", autocomplete: "one-time-code", required: true });
  const submit = (event) => {
    event.preventDefault();
    const token = code.value.trim();
    const address = email.value.trim();
    act(async () => {
      if (!/^\d{6,10}$/.test(token)) throw fieldError("Enter the code from your newest reset email.", "Reset code");
      await q(sb.auth.verifyOtp({ email: address, token, type: "recovery" }));
      location.hash = "";
    });
  };
  return h(
    "form",
    { class: "panel auth", onsubmit: submit },
    h("h2", { text: "Enter your reset code" }),
    h("p", { class: "sub", text: "Enter your account's email and the code from your newest reset email." }),
    h("label", { class: "f" }, "Email", email),
    h("label", { class: "f" }, "Reset code", code),
    h("button", { class: "btn primary block", type: "submit", disabled: busy, text: "Verify code" }),
    h("a", { class: "link", href: "#", text: "Back to sign in" }),
  );
}

export function recoveryDialog() {
  const v = { pw: "" };
  const close = modal([
    h("h3", { text: "Set a new password" }),
    h(
      "label",
      { class: "f" },
      "New password",
      h("input", {
        type: "password",
        autocomplete: "new-password",
        oninput: (e) => {
          v.pw = e.target.value;
        },
      }),
    ),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn primary",
        text: "Save password",
        onclick: async () => {
          const problem = await passwordProblem(v.pw);
          if (problem) {
            showProblem(problem, "New password");
            return;
          }
          close();
          act(() => q(sb.auth.updateUser({ password: v.pw })), "Password saved.");
        },
      }),
    ),
  ]);
}
