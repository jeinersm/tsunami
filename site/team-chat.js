// @ts-check
// The team WhatsApp invite: shown to members after they pay and on the Account page, and set by an admin in Setup.
// The database gives the link only to current members and admins (20270106014000).
import { modal } from "./app-state.js?v=__BUILD__";
import { fieldError } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const INVITE = /^https:\/\/chat\.whatsapp\.com\/\S+$/;
const NUMBER_NOTE = "Everyone in the team's group chat can see your phone number.";
const joinLink = (link, cls, onclick) =>
  h("a", {
    class: cls,
    href: link,
    target: "_blank",
    rel: "noopener noreferrer",
    text: "Join the team WhatsApp",
    onclick,
  });

export function chatPanel(link) {
  if (!INVITE.test(link || "")) return null;
  return h(
    "section",
    { class: "panel", id: "team-chat" },
    h("h2", { text: "Team WhatsApp" }),
    h("p", { text: NUMBER_NOTE }),
    h("div", { class: "row" }, joinLink(link, "btn")),
  );
}

// Back from paying for a membership. False when there is no link to offer.
export function offerChat(link) {
  if (!INVITE.test(link || "")) return false;
  const close = modal([
    h("h3", { text: "Your membership is on. Welcome!" }),
    h("p", {
      text: "You can join the team WhatsApp now, or later from your Account page. " + NUMBER_NOTE,
    }),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Not now", onclick: () => close() }),
      // Closes after the browser has followed the link.
      joinLink(link, "btn primary", () => setTimeout(close)),
    ),
  ]);
  return true;
}

export function chatSetupPanel(saved, act, typed) {
  let url = typed.chat ?? saved ?? "";
  return h(
    "section",
    { class: "panel", id: "team-chat-setup" },
    h("h2", { text: "Team WhatsApp" }),
    h(
      "label",
      { class: "f" },
      "Invite link",
      h("input", {
        id: "s_chat_url",
        type: "url",
        maxLength: 300,
        value: url,
        placeholder: "https://chat.whatsapp.com/…",
        oninput: (e) => {
          url = typed.chat = e.target.value;
        },
      }),
    ),
    h("p", {
      class: "muted",
      text:
        "Members can use this link to join the team's WhatsApp group. They see it after they pay for a membership and on their Account page. Leave it blank to stop showing it. Anyone who gets the link can use it, so turn on admin approval for new people in the group's WhatsApp settings. When a membership ends, remove that person from the group in WhatsApp.",
    }),
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn",
        text: "Save WhatsApp link",
        onclick: () =>
          act(async () => {
            const link = url.trim();
            if (link && !INVITE.test(link)) {
              throw fieldError("Use a link that starts with https://chat.whatsapp.com/.", "s_chat_url");
            }
            await rpc("coach_set_team_chat_link", { p_url: link });
            delete typed.chat;
          }, "Saved."),
      }),
    ),
  );
}
