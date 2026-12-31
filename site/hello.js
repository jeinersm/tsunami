// @ts-check
// Where a player answers a coach's check-in message with one tap. The link is in the email the coach sends
// (checkin-radar.js), and coaches see the answer in the check-in list. Loaded when opened (#hello).
import { featureOn, sessionRevision } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const ANSWERS = [
  ["soon", "See you soon", "Great. See you in the water."],
  ["not_season", "Not this season", "Thanks for telling us. You're welcome back whenever you like."],
  ["injured", "Injured, but I miss you all", "Thanks for telling us. Heal up, and come say hi anytime."],
];

export function showHello(app, above, act) {
  if (document.getElementById("hello")) return;
  const revision = sessionRevision, host = h("section", { class: "panel", id: "hello" });
  fill(app, ...above, h("a", { href: "#practices", class: "link", text: "← Practices" }), host);
  const socials = (note) =>
    h(
      "div",
      { id: "hello-socials" },
      h("h2", { text: "Would you like to come to socials while you heal?" }),
      h(
        "div",
        { class: "row wrap" },
        [[true, "Yes, count me in"], [false, "Not right now"]].map(([yes, text]) =>
          h("button", {
            class: "btn" + (yes === note.socials ? " primary" : ""),
            text,
            "aria-pressed": String(yes === note.socials),
            onclick: () =>
              act(async () => {
                await rpc("answer_socials", { p_yes: yes });
                draw({ ...note, socials: yes });
              }, "Answer sent."),
          })
        ),
      ),
      note.socials
        ? h(
          "p",
          {},
          "We'd love to see you out of the water too. ",
          featureOn("club_events") ? h("a", { href: "#events", text: "See club events" }) : null,
        )
        : null,
    );
  const draw = (note) => {
    if (!note) {
      return fill(
        host,
        h("h1", { class: "page-title", text: "Hi there" }),
        h("p", { text: "There's no message to answer right now. If you'd like to come to practice, pick one." }),
        h("a", { class: "btn primary", href: "#practices", text: "See practices" }),
      );
    }
    const said = ANSWERS.find(([key]) => key === note.answer);
    fill(
      host,
      h("h1", { class: "page-title", text: (note.from || "A teammate") + " says hi" }),
      h("p", { role: "status", text: said ? said[2] : "How are things? Tap an answer." }),
      h(
        "div",
        { class: "row wrap" },
        ANSWERS.map(([key, text]) =>
          h("button", {
            class: "btn" + (key === note.answer ? " primary" : ""),
            text,
            "aria-pressed": String(key === note.answer),
            onclick: () =>
              act(async () => {
                await rpc("answer_check_in", { p_answer: key });
                draw({ ...note, answer: key, socials: key === "injured" ? note.socials ?? null : null });
              }, "Answer sent."),
          })
        ),
      ),
      note.answer === "injured" ? socials(note) : null,
      h("p", { class: "muted", text: "Coaches and admins can see your answer. You can change it here." }),
      said ? h("a", { class: "link", href: "#practices", text: "See practices →" }) : null,
    );
  };
  fill(host, h("div", { class: "empty", text: "Loading…" }));
  rpc("my_check_in").then(
    (note) => {
      if (revision === sessionRevision) draw(note);
    },
    () => fill(host, h("div", { class: "empty", text: "Couldn't load this page. Check your connection and reload." })),
  );
}
