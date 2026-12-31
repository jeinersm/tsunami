// @ts-check
// What notifications are and how to get them on each kind of phone or computer. Loaded when "How notifications work" is
// tapped (app-state.js), which sits beside every mention of them.
import { modal } from "./app-state.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

const part = (title, text) => h("p", {}, h("b", { text: title }), h("br"), text);

export function notificationHelp() {
  const close = modal([
    h("h3", { text: "How notifications work" }),
    h("p", {
      text: "Notifications are short messages that pop up on your phone or computer. They aren't texts, so they " +
        "don't use your phone number.",
    }),
    h("p", {
      text: "There's nothing to download from an app store. When we say “the app”, we mean this website, " +
        location.host +
        ". You can add it to your phone's Home Screen, where it gets its own icon and opens like an app.",
    }),
    part("On a computer", "They pop up in the corner of your screen while your browser is open."),
    part("On an Android phone", "They come through your browser and show up with your other notifications."),
    part(
      "On an iPhone or iPad",
      "Add this website to your Home Screen first. Then open Tsunami from its new icon to turn them on.",
    ),
    h("p", {
      text: "To turn them on, open Account and find Notifications. Do this on each phone or computer you use.",
    }),
    h("div", { class: "row end" }, h("button", { class: "btn", text: "Close", onclick: () => close() })),
  ]);
}
