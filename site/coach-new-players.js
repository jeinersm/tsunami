// @ts-check
// Members, for admins: the new player waitlist. Invite someone to a practice, name a host, and clear them to book like
// everyone else (20270103010000_new_player_waitlist.sql). What players see is in new-players.js.
import { ask, modal, S } from "./app-state.js?v=__BUILD__";
import { EXPERIENCE } from "./new-players.js?v=__BUILD__";
import { findPeople } from "./coach-members.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { dt, explain, F, fill, h, loading, ms, shortDate } from "./view-helpers.js?v=__BUILD__";

const day = (d) => shortDate(Date.parse(d + "T12:00:00Z"));

// The last answer, so drawing the page again doesn't take the list away and move everything under it.
let list = null;
export function newPlayersPanel(act) {
  const box = h("div", {});
  const draw = () => fill(box, panel(list, act));
  draw();
  rpc("coach_new_players").then((found) => {
    const open = [...box.querySelectorAll("details[open]")].map((d) => d.dataset.k);
    list = found;
    draw();
    for (const d of box.querySelectorAll("details")) if (open.includes(d.dataset.k)) d.open = true;
  }).catch((e) => fill(box, h("small", { class: "muted", text: e.message })));
  return box;
}

function panel(found, act) {
  const at = (...stages) => (found?.people || []).filter((p) => stages.includes(p.stage));
  const waiting = at("applied", "invited", "tried").length;
  const past = at("cleared", "removed");
  const group = (title, stage) => {
    const people = at(stage);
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
    h("summary", { text: "New player waitlist" + (found ? " (" + waiting + ")" : "") }),
    explain(
      "Invite new players to a practice, give each one a host, and clear them to book on their own.",
      "When you invite someone, they get an email and can book that practice, even if new accounts can't book yet. The invitation doesn't hold a spot. A host is a teammate who has been to a practice. The host gets an email and sees the new player's name, email and answers, so ask them first. After the new player comes, they move to Tried it. Clear them to let them book any practice. To change what new accounts can book before that, go to Setup.",
    ),
    !found
      ? loading("Loading…")
      : waiting
      ? [group("Tried it", "tried"), group("Invited", "invited"), group("Applied", "applied")].flat()
      : h("p", { class: "empty", text: "Nobody is on the waitlist." }),
    past.length
      ? h(
        "details",
        { class: "more-info", "data-k": "new-players-past" },
        h("summary", { text: "Cleared or removed in the last 30 days (" + past.length + ")" }),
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
    "Joined the list " + day(p.joined_on),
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
  const clear = button("Clear", () =>
    act(
      () => rpc("coach_set_cleared", { p_user: p.user_id, p_cleared: true }),
      p.name + " can book any practice now.",
    ));
  const invite = button(
    p.practice?.state === "coming" ? "Change practice" : "Invite",
    () => inviteDialog(p, practices, act),
  );
  const remove = async () => {
    const sure = await ask(
      "Take " + p.name + " off the waitlist?",
      "If they have an invitation they haven't used, they lose it. The app doesn't tell them, and they can join the waitlist again.",
      "Take off the waitlist",
      true,
    );
    if (sure) {
      act(() => rpc("coach_remove_new_player", { p_user: p.user_id, p_removed: true }), p.name + " is off the list.");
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
      p.stage === "tried" ? [clear, invite] : [invite, clear],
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
      h("small", { text: p.stage === "cleared" ? "Cleared to book any practice" : "Taken off the list" }),
    ),
    p.stage === "removed"
      ? h("button", {
        class: "btn sm",
        text: "Put back",
        "aria-label": "Put back: " + p.name,
        onclick: () =>
          act(
            () => rpc("coach_remove_new_player", { p_user: p.user_id, p_removed: false }),
            p.name + " is back on the list.",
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
