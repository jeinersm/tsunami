// @ts-check
// The new player waitlist, above the practices: joining it and seeing where you are, and for a host, who they look
// after (20270103010000_new_player_waitlist.sql). The admins' side is coach-new-players.js.
import { ask, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { dt, h, ms, plural } from "./view-helpers.js?v=__BUILD__";

export const EXPERIENCE = {
  new: "New to water polo",
  swimmer: "Swimmer, new to water polo",
  played: "Played before",
  club: "Playing at another club",
};

const field = (label, input) => h("label", { class: "f" }, label, input);

let typed = null; // answers not saved yet, kept if saving fails
function answersForm(saved, act) {
  const me = S.session?.user.id;
  const v = (typed?.me === me && typed) || saved || { experience: "", swim_member: false, about: "" };
  const experience = h(
    "select",
    {},
    h("option", { value: "", text: "Choose one" }),
    Object.entries(EXPERIENCE).map(([value, text]) => h("option", { value, text, selected: value === v.experience })),
  );
  const swim = h("input", { type: "checkbox", checked: v.swim_member });
  const about = h("textarea", { maxLength: 500, rows: 3 });
  about.value = v.about;
  const keep = () => {
    typed = { me, experience: experience.value, swim_member: swim.checked, about: about.value };
  };
  const leave = async () => {
    const sure = await ask(
      "Leave the waitlist?",
      "This deletes your answers and any invitation you haven't used. A spot you signed up for stays yours.",
      "Leave the waitlist",
      true,
      "Stay on it",
    );
    if (sure) act(() => rpc("leave_new_player_waitlist"), "You've left the waitlist.");
  };
  return h(
    "div",
    { class: "gaps", oninput: keep },
    field("Water polo experience", experience),
    h("label", { class: "check" }, swim, h("span", { text: "I'm a Tsunami Swim member" })),
    field("About you (optional)", about),
    h("p", { class: "muted", text: "Admins and your host can read this and see your email." }),
    h(
      "div",
      { class: "row end" },
      saved ? h("button", { class: "btn ghost", text: "Leave the waitlist", onclick: leave }) : null,
      h("button", {
        class: "btn",
        text: saved ? "Save changes" : "Join the waitlist",
        onclick: () =>
          act(
            () =>
              rpc("join_new_player_waitlist", {
                p_experience: experience.value || null,
                p_swim_member: swim.checked,
                p_about: about.value,
              }).then(() => {
                typed = null;
              }),
            saved ? "Answers saved." : "You're on the waitlist.",
          ),
      }),
    ),
  );
}

const joinCard = (act) =>
  h(
    "details",
    {
      class: "panel gaps",
      id: "new-player",
      "data-k": "new-player",
      open: S.settings?.new_account_booking === "none",
    },
    h("summary", { text: "Join the new player waitlist" }),
    h("p", {
      class: "muted",
      text: "Tell us a little about yourself. An admin will invite you to a practice.",
    }),
    answersForm(null, act),
  );

const STAGES = ["applied", "invited", "tried", "cleared"];
// What is next for someone on the list, in a sentence.
function whatNext({ stage, practice }) {
  const when = practice ? dt(ms(practice.starts_at)) : "";
  if (stage === "tried") {
    return practice?.state === "coming" && !practice.booked
      ? "You're invited to " + practice.title + ", " + when + "."
      : "An admin will clear you to sign up for any practice.";
  }
  if (stage === "invited") {
    return practice.booked
      ? "You have a spot at " + practice.title + ", " + when + "."
      : "You're invited to " + practice.title + ", " + when +
        (S.teamup?.url && !S.teamup.behind ? ". Sign up for it in TeamUp." : ". Sign up for it below.") +
        " The invitation doesn't hold a spot.";
  }
  return practice?.state === "canceled"
    ? "The practice on " + when + " was canceled. An admin will invite you to another one."
    : "An admin will invite you to a practice. You'll get an email.";
}
const MEANWHILE = {
  teamup: "You can sign up for practices in TeamUp while you wait.",
  any: "You can sign up for any practice while you wait.",
  saturdays: "You can sign up for Saturday practices while you wait.",
};

function progressCard(entry, act) {
  const at = STAGES.indexOf(entry.stage);
  const meanwhile = entry.stage !== "applied"
    ? null
    : MEANWHILE[S.teamup?.url && !S.teamup.behind ? "teamup" : S.settings?.new_account_booking || "any"];
  return h(
    "section",
    { class: "first-steps", id: "new-player" },
    h("h3", { text: "You're on the new player waitlist" }),
    h(
      "ol",
      {},
      [
        "Join the waitlist",
        "Get invited to a practice",
        "Come to your first practice",
        "Get cleared to sign up for any practice",
      ]
        .map((name, i) =>
          h(
            "li",
            { class: i <= at ? "done" : "" },
            h("span", { class: "tick", "aria-hidden": "true", text: i <= at ? "✓" : "" }),
            h("span", {}, name, i <= at ? h("span", { class: "sr", text: " (done)" }) : null),
          )
        ),
    ),
    h("p", { text: [whatNext(entry), meanwhile].filter(Boolean).join(" ") }),
    entry.host
      ? h("p", { text: entry.host + " is your host. They'll say hello and look out for you at practice." })
      : null,
    h(
      "details",
      { class: "more-info", "data-k": "new-player-answers" },
      h("summary", { text: "Your answers" }),
      answersForm(entry, act),
    ),
  );
}

function hostCard(people) {
  const stage = (p) =>
    p.stage === "tried"
      ? "Has been to a practice"
      : p.practice?.state === "coming"
      ? (p.practice.booked ? "Has a spot on " : "Invited to ") + dt(ms(p.practice.starts_at))
      : "Waiting for an invitation";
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
        : "They haven't signed up again. Say hello and ask how it went.",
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

// Returns what draws the cards. The join form is kept between redraws, so typing isn't lost.
export async function readNewPlayers(act) {
  const [mine, hosting, asked] = await Promise.all([
    rpc("my_new_player_waitlist"),
    rpc("my_new_players"),
    rpc("my_host_questions"),
  ]);
  let card = null;
  return () => [
    (asked || []).map((p) => hostQuestion(p, act)),
    hosting?.length ? hostCard(hosting) : null,
    mine?.show ? card ||= mine.entry ? progressCard(mine.entry, act) : joinCard(act) : null,
  ];
}
