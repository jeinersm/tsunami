// @ts-check
// A letter for a visiting player: one practice's time, pool and price, what to bring and who will meet them. A coach
// makes the link (walk-in.js), and it works signed out. Loaded when opened (#visit/<letter>).
import { S } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { F, fill, h, money, ms, tm, tournamentDays } from "./view-helpers.js?v=__BUILD__";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const see = () => S.session ? "See practices" : "Sign in to see practices";
const line = (name, ...rest) => h("li", {}, h("b", { text: name + ": " }), ...rest);

function letter(x) {
  if (!x) {
    return [
      h("h1", { class: "page-title", text: "This link has expired" }),
      h("p", { text: "Ask the person who sent it for a new one, or see what's coming up." }),
      h("a", { class: "btn primary", href: "#practices", text: see() }),
    ];
  }
  if (x.thanks) return thankYou(x);
  const start = ms(x.starts_at);
  const when = F(start, { weekday: "long", month: "long", day: "numeric" }) + ", " + tm(start) + " to " +
    tm(ms(x.ends_at));
  return [
    h("h1", { class: "page-title", text: "Come play with SF Tsunami" }),
    x.cancelled
      ? h("p", { class: "banner bad", text: "This practice is canceled. Choose another one from the schedule." })
      : h("p", { text: "We're an LGBTQ+ water polo team in San Francisco, and we'd love to have you at practice." }),
    h(
      "ul",
      { class: "plain np-list" },
      line("When", when),
      line(
        "Where",
        x.title,
        x.address
          ? [
            ", ",
            h("a", {
              href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(x.title + ", " + x.address),
              target: "_blank",
              rel: "noopener",
              text: x.address,
            }),
          ]
          : null,
      ),
      line("Price", x.fee_cents ? money(x.fee_cents) + ", paid online when you sign up" : "Free"),
      line("Who will meet you", x.greeter),
      line("What to bring", "a snug swimsuit, goggles, a towel and water. We have caps and balls."),
      line("Changing", "use the locker room you're comfortable in."),
      line(
        "Before you come",
        "you need an active USA Water Polo Athlete membership. If you've never had one, you can use the free 14-day " +
          "trial once. Sign up for it at least two days before.",
      ),
      x.note ? line("Also", x.note) : null,
    ),
    x.cancelled
      ? h("a", { class: "btn primary", href: "#practices", text: see() })
      : h("a", { class: "btn primary", href: "#practice-" + x.practice_id, text: "Sign in and book" }),
    h("a", { class: "link", href: "#new-player", text: "How our practices work →" }),
  ];
}

// What the same link shows after the practice, once staff thank their visitors (walk-in.js).
function thankYou({ title, starts_at, thanks: { note, tournament: t } }) {
  return [
    h("h1", { class: "page-title", text: "Thanks for playing with us" }),
    h("p", {
      text: "It was great to have you at " + title + " on " +
        F(ms(starts_at), { weekday: "long", month: "long", day: "numeric" }) + ". Come back anytime.",
    }),
    note ? h("p", { text: note }) : null,
    t
      ? h(
        "div",
        { class: "msg" },
        h("b", { text: "Bring your team to " + t.name }),
        tournamentDays(t) + (t.pool_name ? " at " + t.pool_name : "") +
          ". We'd love to play you. Reply to whoever sent you this link and they'll help you enter.",
      )
      : null,
    h("a", { class: "btn primary", href: "#practices", text: see() }),
  ];
}

let shown = null;
export function showLetter(app, id) {
  if (document.getElementById("visit") && shown === id) return;
  shown = id;
  const host = h("section", { class: "panel", id: "visit" });
  fill(app, host);
  if (!UUID.test(id)) return fill(host, ...letter(null));
  fill(host, h("div", { class: "empty", text: "Loading…" }));
  rpc("visitor_letter", { p_id: id }).then(
    (x) => shown === id && fill(host, ...letter(x)),
    () => {
      fill(host, h("div", { class: "empty", text: "Couldn't load this page. Check your connection and reload." }));
    },
  );
}
