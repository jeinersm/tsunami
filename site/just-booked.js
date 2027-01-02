// @ts-check
// The one thing "You're in!" may ask after someone books, loaded once their spot is confirmed: whether they'd like news
// about tournaments and socials, asked once, or else whether they'd like their bookings in their calendar.
import { S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { getAppCtx, h } from "./view-helpers.js?v=__BUILD__";

const act = (...a) => getAppCtx().act(...a);
// Who has been asked on this phone.
const ASKED = "tsunami-news-asked";
function askedBefore(id) {
  try {
    const ids = JSON.parse(localStorage.getItem(ASKED)) || [];
    if (ids.includes(id)) return true;
    localStorage.setItem(ASKED, JSON.stringify([...ids, id].slice(-20)));
    return false;
  } catch (_) {
    return true; // Without storage it would ask every time.
  }
}

/** Returns what draws the question, or null. @param {() => void} close */
export async function offer(close) {
  const me = S.me;
  if (me?.news_about && !me.news_about.length && !askedBefore(me.id)) return () => news(close);
  // Only for someone who has no calendar link. A failed answer shows nothing.
  const link = await rpc("my_calendar_link").catch(() => true);
  return link ? null : calendar;
}

const news = (close) =>
  h(
    "div",
    { class: "offer", role: "group", "aria-labelledby": "news-offer" },
    h("b", { id: "news-offer", text: "Want to hear about tournaments and socials?" }),
    h("p", { text: "You'll get a notification, or an email if your notifications are off." }),
    h(
      "div",
      { class: "acts" },
      h("button", {
        class: "btn sm",
        text: "Yes, tell me",
        onclick: () =>
          act(async () => {
            for (const p_topic of ["tournaments", "events"]) await rpc("set_my_news", { p_topic, p_on: true });
            close();
          }, "You'll hear about tournaments and socials. You can change this on your Account page."),
      }),
      h("button", { class: "btn sm", text: "No thanks", onclick: close }),
    ),
  );

const calendar = () =>
  h(
    "p",
    { class: "offer" },
    "Want all your practices in your calendar? ",
    h("a", {
      href: "#account",
      text: "Get your calendar link",
      onclick: () => {
        S.goTo = "calendar-prefs";
      },
    }),
  );
