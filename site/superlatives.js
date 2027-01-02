// @ts-check
// Season superlatives (#superlatives): the team votes for awards at the end of a season. Only players who say yes can be
// voted for, and nobody sees who voted for whom. An admin switches this on in Setup, Features
// (20270105014000_season_superlatives.sql).
import { ask, backToTeam, featureOn, isStaff, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, h, ms, pacificDate, plural, shortDate } from "./view-helpers.js?v=__BUILD__";

const AWARDS = [
  "Best Speedo",
  "Loudest on Deck",
  "Most Likely to Miss Warmup for Brunch",
  "Best Cap Hair",
  "Most Dramatic Foul",
];
const DAY = 864e5;
const lastDay = (feed) => shortDate(ms(feed.closes_at) - 1);

// The award jar's notes for the season being voted on, for admins and coaches who can read them now. The vote works without them.
async function readJar() {
  if (!isStaff()) return null;
  try {
    const { jarNotes, readAwardJar } = await import("./award-jar.js?v=__BUILD__");
    const feed = await readAwardJar();
    const now = feed?.seasons?.find((s) => s.season === feed.reading);
    return now?.notes.length ? (act, onUse) => jarNotes(now, act, onUse) : null;
  } catch {
    return null;
  }
}

// Null while the feature is off.
export async function readSuperlatives() {
  try {
    const [feed, jar] = await Promise.all([rpc("superlatives_feed"), readJar()]);
    return { ...feed, jar };
  } catch (e) {
    if (/are off/.test(e.message)) return null;
    throw e;
  }
}

const HIDDEN = "tsunami-superlatives-hidden";
const key = (feed) => feed.season + ":" + feed.phase;
const hidden = (feed) => {
  try {
    return localStorage.getItem(HIDDEN) === key(feed);
  } catch {
    return false;
  }
};

// Practices: one line while there is a vote to cast, and one for a week once the results are in.
export async function readLine(render) {
  const feed = await rpc("superlatives_feed");
  const voting = feed.phase === "open" && feed.can_vote && !feed.awards.some((a) => a.my_vote);
  const results = feed.phase === "shared" && ms(feed.shared_at) > S.now - 7 * DAY &&
    feed.awards.some((a) => a.winners.length);
  if (!voting && !results) return null;
  return () =>
    hidden(feed) ? null : h(
      "div",
      { class: "need again", id: "superlatives-line", "data-k": "superlatives" },
      h(
        "div",
        {},
        h("b", { text: feed.season + " superlatives" }),
        " ",
        h("span", { text: voting ? "Vote through " + lastDay(feed) + "." : "The results are in." }),
      ),
      h(
        "div",
        { class: "row" },
        h("a", { class: "btn sm", href: "#superlatives", text: voting ? "Vote" : "See them" }),
        h("button", {
          class: "btn sm ghost",
          text: "Hide",
          "aria-label": "Hide superlatives",
          onclick: () => {
            try {
              localStorage.setItem(HIDDEN, key(feed));
            } catch { /* private mode */ }
            render();
          },
        }),
      ),
    );
}

function ballot(feed, act) {
  return [
    h(
      "section",
      { class: "panel", id: "taking-part" },
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          checked: feed.in,
          onchange: (e) => {
            const on = e.target.checked;
            e.target.blur();
            act(
              () => rpc("set_superlatives_running", { p_in: on }),
              on ? "Teammates can vote for you." : "Your name is off the list.",
            );
          },
        }),
        h("span", { text: "Teammates can vote for me" }),
      ),
      h("p", {
        class: "muted",
        text: "Players who've been to a practice see your name. Turning this off deletes any votes for you.",
      }),
    ),
    h(
      "section",
      { class: "panel", id: "ballot" },
      h("h3", { text: "Your votes" }),
      h("p", {
        class: "muted",
        text: "Vote through " + lastDay(feed) + ". Nobody in the app can see who you voted for.",
      }),
      feed.players.length
        ? feed.awards.map((a) =>
          h(
            "label",
            { class: "f" },
            a.title,
            h(
              "select",
              {
                onchange: (e) =>
                  act(
                    () => rpc("vote_superlative", { p_award: a.id, p_choice: e.target.value || null }),
                    e.target.value ? "Vote saved." : "Vote removed.",
                  ),
              },
              h("option", { value: "", text: "No vote", selected: !a.my_vote }),
              feed.players.map((p) => h("option", { value: p.id, text: p.name, selected: p.id === a.my_vote })),
            ),
          )
        )
        : h("div", { class: "empty", text: "No teammates have joined yet. Check back in a day or two." }),
    ),
  ];
}

function results(feed, act) {
  const won = feed.awards.filter((a) => a.winners.length);
  return [
    h(
      "section",
      { class: "panel", id: "winners" },
      won.length
        ? h(
          "div",
          { class: "list" },
          won.map((a) =>
            h(
              "div",
              { class: "li" },
              h("div", {}, h("b", { text: a.title }), h("div", { text: a.winners.join(", ") })),
            )
          ),
        )
        : h("div", { class: "empty", text: "No results to show." }),
    ),
    feed.in
      ? h(
        "div",
        { class: "row" },
        h("button", {
          class: "btn sm ghost",
          text: "Take my name off",
          onclick: async () => {
            if (await ask("Take your name off?", "Any award you won disappears for everyone.", "Take my name off")) {
              act(() => rpc("set_superlatives_running", { p_in: false }), "Your name is off the list.");
            }
          },
        }),
      )
      : null,
  ];
}

// What a coach typed, kept while the page redraws around a save.
let draft = null;
addEventListener("hashchange", () => {
  draft = null;
});
function setup(feed, act) {
  const closed = feed.phase === "closed", open = closed || feed.phase === "open";
  draft ||= {
    day: open && ms(feed.closes_at) > S.now ? pacificDate(ms(feed.closes_at) - 1) : pacificDate(S.now + 14 * DAY),
    titles: (open ? feed.awards.map((a) => a.title) : AWARDS).join("\n"),
  };
  const field = (label, input, name) => {
    input.value = draft[name];
    input.addEventListener("input", () => {
      draft[name] = input.value;
    });
    return h("label", { class: "f" }, label, input);
  };
  const titles = h("textarea", { rows: 6 });
  const addTitle = (title) => {
    const lines = titles.value.split("\n").filter((line) => line.trim());
    titles.value = draft.titles = (lines.includes(title) ? lines : [...lines, title]).join("\n");
    titles.scrollIntoView({ block: "center" });
    titles.focus();
  };
  const panel = h(
    "section",
    { class: "panel", id: "superlatives-setup" },
    h("h3", { text: closed ? "Reopen voting" : open ? "Change the vote" : "Start a vote" }),
    explain(
      "Players who say yes can be voted for. You share the results.",
      "Everyone who has been to a practice can vote. You can change the awards until the first vote, and the last day until you share the results. An award needs at least 2 votes for the same player. If players tie, they all win.",
    ),
    field(
      "Last day to vote",
      h("input", { type: "date", min: pacificDate(S.now), max: pacificDate(S.now + 60 * DAY) }),
      "day",
    ),
    field("Awards, one on each line", titles, "titles"),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: open ? "btn" : "btn primary",
        text: closed ? "Reopen voting" : open ? "Save changes" : "Open voting",
        onclick: () =>
          act(async () => {
            await rpc("staff_save_superlatives", { p_last_day: draft.day || null, p_titles: draft.titles.split("\n") });
            draft = null;
          }, open && !closed ? "Changes saved." : "Voting is open."),
      }),
    ),
  );
  return [panel, feed.jar?.(act, addTitle)];
}

function removeButton(feed, act) {
  return h(
    "div",
    { class: "row" },
    h("button", {
      class: "btn sm ghost",
      text: "Delete this vote",
      onclick: async () => {
        if (
          await ask(
            "Delete the " + feed.season + " superlatives?",
            "The awards, votes and results are gone for everyone.",
            "Delete",
            true,
          )
        ) act(() => rpc("staff_remove_superlatives"), "Superlatives deleted.");
      },
    }),
  );
}

function share(feed, act) {
  const won = feed.awards.filter((a) => a.winners?.length);
  const boxes = won.map((a) => h("input", { type: "checkbox", checked: true, value: a.id }));
  return h(
    "section",
    { class: "panel", id: "superlatives-share" },
    h("h3", { text: "Share the results" }),
    explain(
      "Only the PDC and admins see this until you share it.",
      "Uncheck an award to leave it out. Sharing deletes the votes. A winner can still take their name off.",
    ),
    won.length
      ? won.map((a, i) =>
        h("label", { class: "check" }, boxes[i], h("span", {}, h("b", { text: a.title }), " " + a.winners.join(", ")))
      )
      : h("div", { class: "empty", text: "No award has 2 votes for the same player." }),
    won.length
      ? h(
        "div",
        { class: "row end" },
        h("button", {
          class: "btn primary",
          text: "Share results",
          onclick: () => {
            const awards = boxes.filter((b) => b.checked).map((b) => b.value);
            act(() => rpc("staff_share_superlatives", { p_awards: awards }), "Results shared.");
          },
        }),
      )
      : null,
  );
}

export function superlativesPage(feed, act) {
  const top = [
    backToTeam(),
    h("h2", { class: "page-title", text: (feed?.season ? feed.season + " " : "Season ") + "superlatives" }),
    featureOn("award_jar")
      ? h("a", { class: "link", href: "#award-jar", text: "Write down a moment that deserves an award →" })
      : null,
  ];
  const empty = (text) => h("div", { class: "empty", text });
  if (!feed) return [...top, empty("Superlatives aren't open right now.")];
  const { phase } = feed, staff = isStaff();
  return [
    ...top,
    phase === "none" && !staff
      ? empty(feed.can_vote ? "There's no vote right now." : "This opens after your first practice.")
      : null,
    ...(phase === "open" && feed.can_vote ? ballot(feed, act) : []),
    phase === "closed" && !staff ? empty("Voting has ended. The results will be shared soon.") : null,
    ...(phase === "shared" ? results(feed, act) : []),
    staff && phase === "closed" ? share(feed, act) : null,
    staff && phase === "open"
      ? h(
        "div",
        { class: "row between" },
        h("span", { text: plural(feed.voters, "player") + " voted so far" }),
        h("button", {
          class: "btn sm",
          text: "End voting now",
          onclick: async () => {
            if (await ask("End voting now?", "Nobody can vote or change a vote after this.", "End voting")) {
              act(() => rpc("staff_end_superlatives"), "Voting has ended.");
            }
          },
        }),
      )
      : null,
    ...(staff && (phase !== "shared" || feed.can_start) ? setup(feed, act) : []),
    staff && phase !== "none" ? removeButton(feed, act) : null,
  ].filter(Boolean);
}
