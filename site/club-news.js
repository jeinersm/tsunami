// @ts-check
// News a player asks for: tournaments, team events, changes to the usual schedule, and a practice that needs a goalie.
// All off until they turn one on. The database writes and sends it (queue_club_news and queue_goalie_calls).
import { featureOn, notificationHelpButton, S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const TOPICS = {
  tournaments: ["Tournaments: a new one, or spots opening", "You'll hear about tournaments."],
  events: ["Team events: socials, fundraisers and meetings", "You'll hear about new team events."],
  schedule: ["Schedule changes: extra practices, new times and cancellations", "You'll hear about schedule changes."],
  goalies: ["Goalies: when a practice needs one", "You'll hear when a practice needs a goalie."],
};
const chosen = (topic) => !!S.me?.news_about?.includes(topic);

/** @param {string} topic @param {(work: () => Promise<any>, done: string) => any} act @param {string} [label] */
export const newsChoice = (topic, act, label = TOPICS[topic][0]) =>
  h(
    "label",
    { class: "check" },
    h("input", {
      type: "checkbox",
      checked: chosen(topic),
      onchange: (e) => {
        const on = e.target.checked;
        act(
          () => rpc("set_my_news", { p_topic: topic, p_on: on }),
          on ? TOPICS[topic][1] : "You won't hear about these anymore.",
        );
      },
    }),
    " " + label,
  );

export const newsPanel = (act) =>
  h(
    "section",
    { class: "panel", id: "club-news" },
    h("h2", { text: "Club news" }),
    h("p", { class: "sub", text: "You get a notification, or an email if notifications are off." }),
    notificationHelpButton(),
    Object.keys(TOPICS)
      .filter((topic) => topic !== "events" || featureOn("club_events") || chosen(topic))
      .map((topic) => newsChoice(topic, act)),
  );
