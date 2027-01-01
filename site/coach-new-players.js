// @ts-check
// Members, for admins: new players. Approve an account, or the email from someone's form before they have one
// (20270107300000_approval_door.sql); then invite them to a practice, give them a host, and say when they're settled in
// (20270103010000_new_player_waitlist.sql). What players see is in front-door.js and new-players.js.
import { ask, modal, S } from "./app-state.js?v=__BUILD__";
import { EXPERIENCE } from "./new-players.js?v=__BUILD__";
import { findPeople } from "./coach-shared.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { dt, explain, F, fill, h, loading, ms, shortDate } from "./view-helpers.js?v=__BUILD__";

const day = (d) => shortDate(Date.parse(d + "T12:00:00Z"));

// The last answer, so drawing the page again doesn't take the list away and move everything under it.
let list = null, door = null;
let typed = ""; // an email not sent yet
export function newPlayersPanel(act) {
  const box = h("div", {});
  const draw = () => fill(box, panel(list, door, act));
  draw();
  Promise.all([rpc("coach_new_players"), rpc("admin_door")]).then(([found, atDoor]) => {
    const open = [...box.querySelectorAll("details[open]")].map((d) => d.dataset.k);
    list = found;
    door = atDoor;
    draw();
    for (const d of box.querySelectorAll("details")) if (open.includes(d.dataset.k)) d.open = true;
  }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
  return box;
}

const approve = (act, p, to, name) =>
  h("button", {
    class: "btn sm" + (to === "practice" ? "" : " primary"),
    text: to === "practice" ? "Approve for practice" : "Approve for bootcamp",
    "aria-label": (to === "practice" ? "Approve for practice: " : "Approve for bootcamp: ") + name,
    onclick: () =>
      act(
        () => rpc("admin_approve_account", { p_user: p.user_id, p_for: to }),
        name + " is approved for " + to + " and gets an email.",
      ),
  });

// Someone with an account and no approval. The TeamUp account with the same name is probably theirs.
function doorRow(p, act) {
  const name = p.name || p.email;
  return h(
    "div",
    { class: "li" },
    h(
      "div",
      {},
      h("b", { text: name }),
      h("small", { text: p.email + " · Joined " + day(p.joined_on) }),
      p.teamup
        ? h("p", { text: "Someone with this name is in TeamUp as " + p.teamup.email + ". If that's them, connect it." })
        : null,
    ),
    h(
      "div",
      { class: "row" },
      p.teamup
        ? h("button", {
          class: "btn sm",
          text: "Connect TeamUp",
          "aria-label": "Connect TeamUp: " + name,
          onclick: async () => {
            const sure = await ask(
              "Connect " + name + " to TeamUp?",
              "They get the history of " + p.teamup.email +
                " in TeamUp. If that person has been to a practice, they're in.",
              "Connect",
            );
            if (sure) {
              act(
                () => rpc("coach_teamup_link", { p_customer: p.teamup.id, p_user: p.user_id }),
                name + " is connected to TeamUp.",
              );
            }
          },
        })
        : null,
      approve(act, p, "bootcamp", name),
      approve(act, p, "practice", name),
    ),
  );
}

// Someone who filled in the form and has no account yet.
function emailForm(act) {
  const label = "Email from their form";
  const email = h("input", {
    type: "email",
    autocomplete: "off",
    maxLength: 200,
    value: typed,
    oninput: (e) => {
      typed = e.target.value;
    },
  });
  const send = (to) => () => {
    const address = email.value.trim();
    if (!address) return showProblem("Enter the email from their form.", label);
    act(async () => {
      const had = await rpc("admin_approve_email", { p_email: address, p_for: to });
      typed = "";
      return had;
    }, (had) =>
      address + " is approved for " + to + ". " +
      (had ? "They already had an account." : "The email tells them how to make an account."));
  };
  return h(
    "div",
    { class: "gaps" },
    h("h3", { text: "Approve someone from the form" }),
    h("label", { class: "f" }, label, email),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", text: "Approve for bootcamp", onclick: send("bootcamp") }),
      h("button", { class: "btn", text: "Approve for practice", onclick: send("practice") }),
    ),
  );
}

const emailRow = (e, act) =>
  h(
    "div",
    { class: "li" },
    h(
      "div",
      {},
      h("b", { text: e.email }),
      h("small", { text: "Approved for " + e.for + " " + day(e.approved_on) }),
    ),
    h("button", {
      class: "btn sm",
      text: "Take back",
      "aria-label": "Take back: " + e.email,
      onclick: async () => {
        const sure = await ask(
          "Take back this approval?",
          "If " + e.email + " makes an account, it will wait for approval. They aren't told.",
          "Take it back",
          true,
        );
        if (sure) act(() => rpc("admin_remove_approved_email", { p_email: e.email }), "Approval taken back.");
      },
    }),
  );

function panel(found, atDoor, act) {
  const beginner = (p) => p.for === "bootcamp" && !["cleared", "removed"].includes(p.stage);
  const at = (...stages) => (found?.people || []).filter((p) => stages.includes(p.stage) && !beginner(p));
  const beginners = (found?.people || []).filter(beginner);
  const waiting = atDoor?.waiting || [], emails = atDoor?.emails || [];
  const past = at("cleared", "removed");
  const group = (title, people) => {
    return people.length
      ? [
        h("h3", { text: title + " (" + people.length + ")" }),
        h("div", { class: "list" }, people.map((p) => personRow(p, found.practices, act))),
      ]
      : null;
  };
  return h(
    "details",
    { class: "panel", id: "new-players", "data-k": "new-players" },
    h("summary", { text: "New players" + (waiting.length ? " (" + waiting.length + " waiting)" : "") }),
    explain(
      "Approve new accounts, and look after people until they've settled in.",
      "New people fill in the form first. Read their answers, then approve them for bootcamp if they've never played, or for practice if they have. They get an email. People approved for bootcamp can book bootcamp and come to socials, and you approve them for practice after it. Anyone who has been to a practice, here or in TeamUp, gets in without waiting. A host is a teammate who looks out for someone new. They get an email and see the new player's name and email, so ask them first. An invitation doesn't hold a spot.",
    ),
    !found ? loading("Loading…") : [
      h("h3", { text: "Waiting for approval (" + waiting.length + ")" }),
      waiting.length
        ? h("div", { class: "list" }, waiting.map((p) => doorRow(p, act)))
        : h("p", { class: "empty", text: "Nobody is waiting." }),
      emailForm(act),
      emails.length
        ? [
          h("h3", { text: "Approved, no account yet (" + emails.length + ")" }),
          h("div", { class: "list" }, emails.map((e) => emailRow(e, act))),
        ]
        : null,
      group("Bootcamp", beginners),
      group("Been to a practice", at("tried")),
      group("Invited to a practice", at("invited")),
      group("Approved for practice", at("applied")),
    ].flat(),
    past.length
      ? h(
        "details",
        { class: "more-info", "data-k": "new-players-past" },
        h("summary", { text: "Settled in or removed in the last 30 days (" + past.length + ")" }),
        h("div", { class: "list" }, past.map((p) => pastRow(p, act))),
      )
      : null,
  );
}

const HOST_SAYS = { yes: "they're coming back", unsure: "they're not sure yet", no: "they're not coming back" };
const facts = (p) => {
  const n = p.practice, when = n ? dt(ms(n.starts_at)) : "";
  return [
    EXPERIENCE[p.experience],
    p.swim_member ? "Tsunami Swim member" : null,
    "Approved " + day(p.joined_on),
    p.first_on ? "First practice " + day(p.first_on) : null,
    n?.state === "coming" ? (n.booked ? "Has a spot on " : "Invited to ") + when : null,
    n?.state === "canceled" ? "Their practice on " + when + " was canceled" : null,
    n?.state === "over" && p.stage === "applied" ? "Didn't come on " + when : null,
    p.host ? "Host: " + p.host : "No host yet",
    p.host_answer ? "Host says " + HOST_SAYS[p.host_answer] : null,
  ].filter(Boolean).join(" · ");
};

function personRow(p, practices, act) {
  const button = (text, onclick) => h("button", { class: "btn sm", text, "aria-label": text + ": " + p.name, onclick });
  const beginner = p.for === "bootcamp";
  const clear = button("Settled in", () =>
    act(
      () => rpc("coach_set_cleared", { p_user: p.user_id, p_cleared: true }),
      p.name + " is off the new player list.",
    ));
  const invite = button(
    p.practice?.state === "coming" ? "Change practice" : "Invite",
    () => inviteDialog(p, practices, act),
  );
  const remove = async () => {
    const sure = await ask(
      "Remove " + p.name + "?",
      "Unless they've been to a practice, their account goes back to waiting for approval. They lose an invitation they haven't used, and they aren't told.",
      "Remove",
      true,
    );
    if (sure) {
      act(() => rpc("coach_remove_new_player", { p_user: p.user_id, p_removed: true }), p.name + " is removed.");
    }
  };
  return h(
    "div",
    { class: "li" },
    h(
      "div",
      {},
      h("b", { text: p.name }),
      h("small", { text: facts(p) }),
      p.about ? h("p", { text: p.about }) : null,
    ),
    h(
      "div",
      { class: "row" },
      beginner ? approve(act, p, "practice", p.name) : p.stage === "tried" ? [clear, invite] : [invite, clear],
      button(p.host ? "Change host" : "Choose host", () => hostDialog(p, act)),
      p.email
        ? h("a", { class: "btn sm", href: "mailto:" + p.email, text: "Email", "aria-label": "Email: " + p.name })
        : null,
      button("Remove", remove),
    ),
  );
}

const pastRow = (p, act) =>
  h(
    "div",
    { class: "li" },
    h(
      "div",
      {},
      h("b", { text: p.name }),
      h("small", { text: p.stage === "cleared" ? "Settled in" : "Removed" }),
    ),
    p.stage === "removed"
      ? h("button", {
        class: "btn sm",
        text: "Put back",
        "aria-label": "Put back: " + p.name,
        onclick: () =>
          act(
            () => rpc("coach_remove_new_player", { p_user: p.user_id, p_removed: false }),
            p.name + " is approved again.",
          ),
      })
      : null,
  );

function inviteDialog(p, practices, act) {
  const open = practices.filter((n) => n.id !== p.practice?.id || p.practice.state !== "coming");
  const saturday = (n) => F(ms(n.starts_at), { weekday: "short" }) === "Sat";
  const option = (n) =>
    h("option", { value: n.id, text: dt(ms(n.starts_at)) + ", " + n.title + (n.full ? " (field is full)" : "") });
  const group = (label, some) => some.length ? h("optgroup", { label }, some.map(option)) : null;
  const pick = h(
    "select",
    {},
    group("Saturdays", open.filter(saturday)),
    group("Other days", open.filter((n) => !saturday(n))),
  );
  const close = modal([
    h("h3", { text: "Invite " + p.name }),
    open.length
      ? [
        h("label", { class: "f" }, "Practice", pick),
        h("p", {
          class: "muted",
          text: "They get an email with a link to book it. The invitation doesn't hold a spot.",
        }),
      ]
      : h("p", { text: "There are no practices to invite them to in the next five weeks. Add one first." }),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      open.length
        ? h("button", {
          class: "btn primary",
          text: "Send invitation",
          onclick: () => {
            const practice = pick.value;
            close();
            act(
              () => rpc("coach_invite_new_player", { p_user: p.user_id, p_practice: practice }),
              p.name + " is invited.",
            );
          },
        })
        : null,
    ),
  ].flat());
}

function hostDialog(p, act) {
  const save = (host, said) => {
    close();
    act(() => rpc("coach_set_new_player_host", { p_user: p.user_id, p_host: host }), said);
  };
  const name = (m) => (m.first_name + " " + m.last_name).trim() || m.email;
  const results = h("div", { class: "list picks", "aria-live": "polite" });
  const search = (e) => {
    const words = e.target.value.trim().toLowerCase();
    const { found, note } = words.length < 2 ? { found: [], note: null } : findPeople(
      (S.members || []).filter((m) => m.id !== p.user_id && m.can_sign_up !== false),
      words,
      (m) => (name(m) + " " + m.email).toLowerCase().includes(words),
      name,
      () => search(e),
    );
    fill(
      results,
      note,
      found.slice(0, 8).map((m) =>
        h(
          "button",
          {
            class: "li pick",
            type: "button",
            onclick: () => save(m.id, name(m) + " is the host for " + p.name + "."),
          },
          h("b", { text: name(m) }),
          h("small", { text: " " + m.email }),
        )
      ),
      words.length >= 2 && !found.length ? h("small", { class: "muted", text: "Nobody matches." }) : null,
    );
  };
  const close = modal([
    h("h3", { text: "Host for " + p.name }),
    h("p", {
      class: "muted",
      text: "The host gets an email, and can see this person's name, email and answers. Ask them first.",
    }),
    h(
      "label",
      { class: "f" },
      "Find a teammate",
      h("input", { type: "search", autocomplete: "off", maxLength: 254, oninput: search }),
    ),
    results,
    h(
      "div",
      { class: "row end" },
      p.host
        ? h("button", { class: "btn", text: "Remove host", onclick: () => save(null, p.name + " has no host now.") })
        : null,
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
    ),
  ]);
}
