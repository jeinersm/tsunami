// @ts-check
// The private calendar link on the Account page. A calendar app adds it once and then follows the player's bookings
// (20270106180000; the `calendar` Edge Function answers it).
import { ask, cfg, copyText } from "./app-state.js?v=__BUILD__";
import { neutralCalendarTitle } from "./booking.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { h } from "./view-helpers.js?v=__BUILD__";

// Calendar apps open webcal: addresses as subscriptions. An https: one would download the file once and never update.
const addressOf = (token, scheme) =>
  cfg.supabaseUrl.replace(/^https?/, scheme) + "/functions/v1/calendar/" + token + ".ics";

export function calendarLinkPart(link, act) {
  if (link === undefined) return null; // it couldn't load
  if (!link) {
    return h(
      "div",
      { id: "calendar-link", class: "setup-part" },
      h("p", {
        class: "sub",
        text:
          "Add one private link, and your calendar keeps up with everything you sign up for, including new times and cancellations.",
      }),
      h(
        "div",
        { class: "row" },
        h("button", {
          class: "btn",
          text: "Get my calendar link",
          onclick: () =>
            act(
              () => rpc("make_my_calendar_link", { p_neutral: neutralCalendarTitle() }),
              "Your link is ready. Now add it to your calendar.",
            ),
        }),
      ),
    );
  }
  const webcal = addressOf(link.token, "webcal");
  return h(
    "div",
    { id: "calendar-link", class: "setup-part" },
    h("p", { class: "sub", text: "Add your link to the calendar you use. You only need to do this once." }),
    h(
      "div",
      { class: "row" },
      h("a", { class: "btn", href: webcal, text: "Add to Apple Calendar" }),
      h("a", {
        class: "btn",
        href: "https://calendar.google.com/calendar/render?" + new URLSearchParams({ cid: webcal }),
        target: "_blank",
        rel: "noopener noreferrer",
        text: "Add to Google Calendar",
      }),
      h("button", {
        class: "btn",
        text: "Copy link",
        onclick: () => copyText(addressOf(link.token, "https"), "Link copied."),
      }),
    ),
    h("p", {
      class: "muted",
      text:
        "For Google, open this page on a computer. Your practices then show on your phone too. For Outlook, copy the link and choose Add calendar, then Subscribe from web.",
    }),
    h("p", {
      class: "muted",
      text:
        "Your calendar decides how often it checks for changes. Google can take a day, so check the app on the day. If you already added practices one at a time, delete those so they don't show twice.",
    }),
    h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        id: "cal_link_neutral",
        checked: !!link.neutral,
        onchange: (e) => {
          const on = e.target.checked;
          e.target.blur();
          act(
            async () => {
              await rpc("set_my_calendar_link_neutral", { p_on: on });
              link.neutral = on; // for "Replace link", if it's tapped before this part is drawn again
            },
            on ? "Your calendar link will leave out the team's name." : "Your calendar link will show the team's name.",
          );
        },
      }),
      h("span", {
        text:
          'Leave out the team\'s name. Practices and tournaments say "Pool". Team events say "Plans", with no address.',
      }),
    ),
    h("p", {
      class: "muted",
      text: "Anyone with this link can see where you'll be and when. If someone else gets it, replace it.",
    }),
    h(
      "div",
      { class: "row" },
      h("button", {
        class: "btn ghost",
        text: "Replace link",
        onclick: async () => {
          if (
            await ask(
              "Replace your calendar link?",
              "The old link stops working. Remove it from your calendar and add the new one.",
              "Replace link",
              false,
            )
          ) {
            act(
              () => rpc("make_my_calendar_link", { p_neutral: !!link.neutral }),
              "You have a new link. Add it to your calendar.",
            );
          }
        },
      }),
      h("button", {
        class: "btn ghost",
        text: "Turn off link",
        onclick: async () => {
          if (
            await ask(
              "Turn off your calendar link?",
              "Your calendar stops getting your practices. Remove the old link from your calendar too.",
              "Turn off link",
              true,
            )
          ) act(() => rpc("remove_my_calendar_link"), "Your calendar link is off.");
        },
      }),
    ),
  );
}
