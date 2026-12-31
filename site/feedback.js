// @ts-check
// Questions, comments and concerns: the form members send (#feedback) and the list the board reads (Coach tools,
// Reports). Without a name, the database keeps nothing about who sent it. Turned off with the member_feedback switch.
import { featureOn, S } from "./app-state.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, fill, h, plural, reportDayText } from "./view-helpers.js?v=__BUILD__";

export const TITLE = "Questions, comments and concerns";
const KINDS = { question: "Question", comment: "Comment", concern: "Concern" };
const back = () => h("a", { href: "#practices", class: "link", text: "← Practices" });

/* ---------- the form ---------- */
export const readReaders = () => rpc("feedback_readers");

function sentPanel(named, again) {
  return h(
    "section",
    { class: "panel", id: "feedback", role: "status" },
    h("h2", { text: "Sent to the board" }),
    h("p", {
      text: named
        ? "They'll see your name and can email you back."
        : "Your name isn't on it, so they can't write back to you.",
    }),
    h("div", { class: "row end" }, h("button", { class: "btn", text: "Send another", onclick: again })),
  );
}

function formPanel(readers, sent) {
  const kind = h(
    "select",
    { onchange: () => showConcern() },
    h("option", { value: "", text: "Choose one" }),
    Object.entries(KINDS).map(([value, text]) => h("option", { value, text })),
  );
  const text = h("textarea", { rows: 6, maxLength: 4000 });
  const named = h("input", { type: "checkbox" });
  const keep = readers.map((r) => ({ id: r.id, box: h("input", { type: "checkbox" }), name: r.name }));
  const concern = h(
    "div",
    { hidden: true },
    featureOn("incident_reporting")
      ? h(
        "p",
        { class: "banner warn" },
        h(
          "span",
          {},
          "To report harassment, abuse or an injury, go to ",
          h("a", { href: "#safety", text: "Safety and conduct" }),
          ". The board may not read this for a few weeks.",
        ),
      )
      : null,
    keep.length > 1
      ? h(
        "fieldset",
        { class: "f" },
        h("legend", { text: "Is it about someone on the board?" }),
        h("p", {
          class: "sub",
          text:
            "Check the name of anyone who shouldn't see this. Everyone else on the board can see which names you checked.",
        }),
        keep.map((r) => h("label", { class: "check" }, r.box, " " + r.name)),
      )
      : h("p", { class: "sub", text: "Everyone on the board can read this." }),
  );
  function showConcern() {
    concern.hidden = kind.value !== "concern";
  }
  // Asked for when the form opens, not when it is sent, so the database can't tell who sent a message.
  const askPass = () => rpc("feedback_pass").then((id) => ({ id, error: null }), (error) => ({ id: null, error }));
  let pass = askPass();
  const send = h("button", {
    class: "btn primary",
    text: "Send",
    onclick: async () => {
      if (!kind.value) return showProblem("Choose question, comment or concern.", "What is it?");
      if (!text.value.trim()) return showProblem("Write your message first.", "Your message");
      send.disabled = true;
      try {
        const { id, error } = named.checked ? { id: null, error: null } : await pass;
        if (error) throw error;
        await rpc("send_feedback", {
          p_kind: kind.value,
          p_body: text.value,
          p_named: named.checked,
          p_kept_from: kind.value === "concern" ? keep.filter((r) => r.box.checked).map((r) => r.id) : [],
          p_pass: id,
        });
        sent(named.checked);
      } catch (e) {
        send.disabled = false;
        pass = askPass();
        showProblem(e.message || "That didn't send. Check your connection and try again.");
      }
    },
  });
  return h(
    "section",
    { class: "panel", id: "feedback" },
    h(
      "p",
      {},
      "The board reads these at least once a month. ",
      featureOn("board_page") ? h("a", { href: "#board", text: "See who is on the board" }) : null,
    ),
    h("label", { class: "f" }, "What is it?", kind),
    concern,
    h("label", { class: "f" }, "Your message", text),
    h("label", { class: "check" }, named, " Include my name and email so the board can reply"),
    h("p", { class: "sub", text: "If you leave this unchecked, the app doesn't save who sent it." }),
    h("div", { class: "row end" }, send),
  );
}

// Draws the page once. A background refresh then leaves it alone, so nobody loses what they were writing.
export function showFeedback(app, above) {
  if (document.getElementById("feedback")) return false;
  const page = (panel) => fill(app, ...above().flat().filter(Boolean), back(), title(), panel);
  const title = () => h("h1", { class: "page-title", text: TITLE });
  if (!featureOn("member_feedback")) {
    page(h("div", { class: "empty", id: "feedback", text: "This page is turned off." }));
    return true;
  }
  const form = () =>
    page(formPanel(S.feedbackReaders || [], (named) => {
      page(sentPanel(named, form));
      scrollTo(0, 0);
    }));
  form();
  return true;
}

/* ---------- the board's list ---------- */
export const readFeedback = () => rpc("admin_feedback");

function message(f, act) {
  return h(
    "div",
    { class: "li problem", "data-k": "feedback:" + f.id },
    h(
      "div",
      {},
      h("span", { class: "chip" + (f.kind === "concern" ? " warn" : ""), text: KINDS[f.kind] }),
      h("p", { text: f.body }),
      h("small", {
        text: [
          f.name || "No name",
          reportDayText(f.sent_on),
          f.done_on ? "Done " + reportDayText(f.done_on) + (f.done_by_name ? " by " + f.done_by_name : "") : null,
        ].filter(Boolean).join(" · "),
      }),
      f.kept_from_names?.length
        ? h("p", {
          class: "msg warn",
          text: "Don't discuss this with " + f.kept_from_names.join(", ") +
            ". The sender asked us not to show it to them.",
        })
        : null,
    ),
    h(
      "div",
      { class: "row" },
      f.email ? h("a", { class: "btn sm ghost", href: "mailto:" + f.email, text: "Email " + f.name }) : null,
      h("button", {
        class: "btn sm",
        text: f.done_on ? "Mark as not done" : "Mark as done",
        onclick: () => act(() => rpc("admin_set_feedback_done", { p_id: f.id, p_done: !f.done_on }), "Saved."),
      }),
    ),
  );
}

export function feedbackReport(rows, act) {
  const open = rows.filter((f) => !f.done_on), done = rows.filter((f) => f.done_on);
  return [
    h(
      "section",
      { class: "panel", id: "feedback-list" },
      h("h2", { text: TITLE }),
      explain(
        "Messages that members sent to the board.",
        "Every admin can read these. If a member keeps a concern from an admin, that admin won't see it here. Messages are deleted two years after they're marked done.",
      ),
      open.length
        ? h("div", { class: "list" }, open.map((f) => message(f, act)))
        : h("div", { class: "empty", text: "No new messages." }),
      done.length
        ? h(
          "details",
          {},
          h("summary", { "data-k": "feedback-done", text: plural(done.length, "message") + " marked done" }),
          h("div", { class: "list" }, done.map((f) => message(f, act))),
        )
        : null,
    ),
  ];
}
