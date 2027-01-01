// @ts-check
// Above the practices: what is next for someone an admin approved, and for a host, who they look after
// (20270103010000_new_player_waitlist.sql, 20270107300000_approval_door.sql). The admins' side is coach-new-players.js.
import { S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { dt, h, ms, plural } from "./view-helpers.js?v=__BUILD__";

export const EXPERIENCE = {
  new: "New to water polo",
  swimmer: "Swimmer, new to water polo",
  played: "Played before",
  club: "Playing at another club",
};

// What is next for someone an admin approved, in a sentence or two.
function whatNext({ stage, practice, for: to }) {
  const when = practice ? dt(ms(practice.starts_at)) : "";
  if (to === "bootcamp") return "You start at bootcamp. We'll email you when the next one opens.";
  if (practice?.state === "coming" && practice.booked) {
    return "You have a spot at " + practice.title + ", " + when + ".";
  }
  if (practice?.state === "coming") {
    return "You're invited to " + practice.title + ", " + when + ". " +
      (S.teamup?.url ? "Sign up for it in TeamUp." : "Book it below.");
  }
  if (stage === "tried") return null;
  return (practice?.state === "canceled" ? "The practice on " + when + " was canceled. " : "") +
    (S.teamup?.url ? "Pick a practice and sign up for it in TeamUp." : "Pick a practice below and book your spot.");
}

function approvedCard(entry) {
  const next = whatNext(entry);
  if (!next && !entry.host) return null;
  return h(
    "section",
    { class: "panel", id: "new-player" },
    h("h2", { text: "Welcome to Tsunami" }),
    next ? h("p", { text: next }) : null,
    entry.practice?.state === "coming" && !entry.practice.booked && entry.for !== "bootcamp"
      ? h("p", { text: "The invitation doesn't hold a spot." })
      : null,
    entry.host
      ? h("p", { text: entry.host + " is your host. They'll say hello and look out for you at practice." })
      : null,
    entry.for === "bootcamp" ? h("a", { class: "link", href: "#bootcamp", text: "How bootcamp works" }) : null,
  );
}

function hostCard(people) {
  const stage = (p) =>
    p.stage === "tried"
      ? "Has been to a practice"
      : p.practice?.state === "coming"
      ? (p.practice.booked ? "Has a spot on " : "Invited to ") + dt(ms(p.practice.starts_at))
      : "Hasn't been to a practice yet";
  return h(
    "section",
    { class: "panel", id: "hosting" },
    h("h2", { text: "You're hosting " + plural(people.length, "new player") }),
    h("p", { class: "muted", text: "Say hello, answer their questions, and look out for them at practice." }),
    h(
      "div",
      { class: "list" },
      people.map((p) =>
        h(
          "div",
          { class: "li" },
          h(
            "div",
            {},
            h("b", { text: p.name }),
            h("small", {
              text: [stage(p), EXPERIENCE[p.experience], p.swim_member ? "Tsunami Swim member" : null]
                .filter(Boolean).join(" · "),
            }),
            p.about ? h("p", { text: p.about }) : null,
          ),
          h("a", { class: "btn sm", href: "mailto:" + p.email, text: "Email", "aria-label": "Email " + p.name }),
        )
      ),
    ),
  );
}

// A week after a new player's first practice, if they haven't been back (20270106232000_host_question.sql).
const COMING = [["yes", "Yes"], ["unsure", "Not sure yet"], ["no", "No"]];
function hostQuestion(p, act) {
  return h(
    "section",
    { class: "panel", "data-k": "host-question:" + p.user_id },
    h("h2", { text: "Is " + p.name + " coming back?" }),
    h("p", {
      text: p.next_at
        ? "It's been over a week since their first practice. They have a spot on " + dt(ms(p.next_at)) + "."
        : "They haven't booked again. Say hello and ask how it went.",
    }),
    h(
      "div",
      { class: "row wrap" },
      COMING.map(([key, text]) =>
        h("button", {
          class: "btn" + (key === p.answer ? " primary" : ""),
          text,
          "aria-pressed": String(key === p.answer),
          onclick: () =>
            act(async () => {
              await rpc("answer_host_question", { p_user: p.user_id, p_answer: key });
              p.answer = key;
            }, "Answer sent."),
        })
      ),
      h("a", { class: "btn", href: "mailto:" + p.email, text: "Email", "aria-label": "Email " + p.name }),
    ),
    h("p", { class: "muted", text: "Admins can see your answer." }),
  );
}

// Returns what draws the cards.
export async function readNewPlayers(act) {
  const [mine, hosting, asked] = await Promise.all([
    rpc("my_new_player_waitlist"),
    rpc("my_new_players"),
    rpc("my_host_questions"),
  ]);
  return () => [
    (asked || []).map((p) => hostQuestion(p, act)),
    hosting?.length ? hostCard(hosting) : null,
    mine?.show && mine.entry ? approvedCard(mine.entry) : null,
  ];
}
