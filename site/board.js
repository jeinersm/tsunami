// @ts-check
// Meet the board (#board): who is on the board, with the photo, pronouns and email each of them chose to show, and the
// forms to change it. New players also see the board's faces on Practices, in sign-in-view.js (boardFaces), and a board member sees their
// own card on Account (accountCard). Signed-in players only; the rules are in the database
// (20270107030000_meet_the_board.sql, 20270107055000_board_invites.sql). An admin can add someone before they have an
// account: m.waiting then holds their name and the email they'll join with, which connects the card. Loaded when opened.
import { ask, featureOn, isAdmin, modal, S } from "./app-state.js?v=__BUILD__";
import { face, photoPicker, savePhoto, styled } from "./my-picture.js?v=__BUILD__";
import { similarNote } from "./search-words.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, fill, h } from "./view-helpers.js?v=__BUILD__";

export const readBoard = async () => (await Promise.all([rpc("board"), styled()]))[0];

/* ---------- the page ---------- */
const firstName = (m) => m.name.split(" ")[0];
function card(m, all, act, heading = "h2") {
  const [user, domain] = (m.email || "").split("@"), mine = m.id === S.session?.user.id;
  return h(
    "li",
    { class: "board-card", "data-k": "board:" + m.id },
    face(m),
    h(
      "div",
      {},
      h(heading, { text: m.name }),
      m.pronouns ? h("p", { class: "muted", text: m.pronouns }) : null,
      h("p", { text: m.role }),
      m.email ? h("a", { href: "mailto:" + m.email }, user + "@", h("wbr"), domain) : null,
      m.waiting
        ? h("p", { class: "muted", text: "No account yet. Connects when " + m.waiting.email + " joins." })
        : null,
      mine || isAdmin()
        ? h("button", {
          class: "btn sm",
          text: mine ? "Edit my card" : "Edit",
          "aria-label": mine ? null : "Edit " + m.name,
          onclick: () => (m.waiting ? waitingForm : cardForm)(m, all, act),
        })
        : null,
    ),
  );
}

export function boardPage(board, act) {
  const members = board?.members || [], on = featureOn("board_page");
  return [
    h("a", { href: "#practices", class: "link", text: "← Practices" }),
    h("h1", { class: "page-title", id: "board", text: "Meet the board" }),
    board && !on
      ? h("div", {
        class: "banner info",
        text: "Only admins and the people on this page can see it now. An admin can turn it on for all players in " +
          "Setup, under Features.",
      })
      : null,
    members.length
      ? h("p", { text: "These are the volunteers who run Tsunami. Say hi at practice, or email them with a question." })
      : h("div", {
        class: "empty",
        text: board && (on || isAdmin()) ? "Nobody has been added yet." : "This page isn't available.",
      }),
    members.length ? h("ul", { class: "board board-page" }, members.map((m) => card(m, members, act))) : null,
    isAdmin()
      ? h(
        "section",
        { class: "panel", id: "board-admin" },
        h("h2", { text: "Change who is on this page" }),
        explain(
          "Add someone, and they can fill in the rest of their card.",
          "You can also add a photo, pronouns and email for them once they agree. Being on this page doesn't change what they can do in the app.",
        ),
        h(
          "div",
          { class: "row" },
          h("button", { class: "btn", text: "Add someone", onclick: () => addForm(members, act) }),
        ),
      )
      : null,
  ];
}

// On the Account page of someone on the board, next to the name and pronouns their card uses.
export const accountCard = (members, act) => () =>
  h(
    "section",
    { class: "panel", id: "my-board-card" },
    h("h2", { text: "Your board card" }),
    explain(
      "New players see this on Meet the board.",
      "Your name comes from your details above, and so do your pronouns if you choose to show them.",
    ),
    h(
      "ul",
      { class: "board" },
      members.filter((m) => m.id === S.session?.user.id).map((m) => card(m, members, act, "h3")),
    ),
    h("div", { class: "row" }, h("a", { class: "link", href: "#board", text: "See the whole board" })),
  );

/* ---------- new players: the board's faces, on "What you can do here" (sign-in-view.js) ---------- */
export const facesRow = (members) =>
  h("ul", { class: "faces" }, members.map((m) => h("li", {}, face(m), h("span", { text: firstName(m) }))));
let settled = null; // who has been to enough practices, so their next visits don't ask again
export async function boardFaces() {
  const who = S.session?.user.id;
  if (settled === who) return null;
  const board = await rpc("board");
  if (!board?.new_here) settled = who;
  if (!board?.new_here || !board.members.length) return null;
  await styled();
  return () => facesRow(board.members);
}

/* ---------- the forms ---------- */
function addForm(all, act) {
  const found = h("div", { class: "list", "aria-live": "polite" });
  let latest = 0;
  const search = async (query) => {
    const asked = ++latest;
    if (query.trim().length < 2) return fill(found);
    const rows = await rpc("staff_find_players", { p_query: query }).catch(() => null);
    if (asked !== latest) return;
    fill(
      found,
      rows && similarNote(query, rows),
      !rows
        ? h("p", { class: "muted", text: "Couldn't search. Check your connection and try again." })
        : rows.length
        ? rows.map((r) => {
          const name = (r.first_name + " " + r.last_name).trim();
          return h(
            "div",
            { class: "li" },
            h("b", { text: name }),
            h("button", {
              class: "btn sm",
              text: "Add",
              "aria-label": "Add " + name,
              onclick: () => {
                if (!role.value.trim()) return showProblem("Enter their role on the board.", "Role");
                act(async () => {
                  await rpc("admin_save_board_role", { p_user: r.id, p_role: role.value });
                  close();
                }, name + " is on the page.");
              },
            }),
          );
        })
        : h("p", { class: "muted", text: "Nobody by that name has an account." }),
    );
  };
  const role = roleField("");
  const close = modal([
    h("h3", { text: "Add someone to the board page" }),
    h("p", { text: "Ask them first. Everyone who signs in will see their first name, last initial and role." }),
    h("label", { class: "f" }, "Role", role),
    h(
      "label",
      { class: "f" },
      "Find them by name",
      h("input", { type: "search", autocomplete: "off", oninput: (e) => search(e.target.value) }),
    ),
    found,
    h(
      "div",
      { class: "row end" },
      h("button", {
        class: "btn ghost",
        text: "They don't have an account yet",
        onclick: () => {
          close();
          waitingForm(null, all, act, role.value);
        },
      }),
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
    ),
  ]);
}

const roleField = (value) => h("input", { value, maxLength: 60, placeholder: "Treasurer" });
const placeField = (all, at) =>
  h("select", {}, all.map((_, i) => h("option", { value: i, text: String(i + 1), selected: i === at })));
const emailField = (value) =>
  h("input", {
    type: "email",
    value: value || "",
    maxLength: 200,
    autocomplete: "off",
    placeholder: "treasurer@tsunamipolo.org",
  });
const emailHint = () =>
  h("p", { class: "muted", text: "Use a role address if there is one, so it stays the same when the board changes." });
async function savePlace(m, all, place, at) {
  if (Number(place.value) === at) return;
  const order = all.map((x) => x.id).filter((id) => id !== m.id);
  order.splice(Number(place.value), 0, m.id);
  await rpc("admin_order_board", { p_users: order });
}
async function takeOff(m, says, close, act) {
  if (!await ask("Take " + m.name + " off this page?", says, "Take off", true)) return;
  close();
  act(() => rpc("admin_remove_board_member", { p_user: m.id }), m.name + " is off the page.");
}

// Someone with no account yet. With m empty, it adds them.
function waitingForm(m, all, act, startRole = "") {
  const at = all.findIndex((x) => x.id === m?.id);
  const text = (value) => h("input", { value: value || "", maxLength: 60, autocomplete: "off" });
  const first = text(m?.waiting.first), last = text(m?.waiting.last), role = roleField(m ? m.role : startRole);
  const joins = h("input", { type: "email", value: m?.waiting.email || "", maxLength: 200, autocomplete: "off" });
  const place = placeField(all, at), email = emailField(m?.email), agreed = h("input", { type: "checkbox" });
  const save = () => {
    const shown = email.value.trim().toLowerCase();
    if (!first.value.trim() || !last.value.trim()) return showProblem("Enter their first and last name.", "First name");
    if (!role.value.trim()) return showProblem("Enter their role on the board.", "Role");
    if (!joins.value.includes("@")) return showProblem("Enter the email they'll join with.", "Email they'll join with");
    if (shown && shown !== m?.email && !agreed.checked) {
      return showProblem("Ask them first, then check the box that says they agreed.");
    }
    act(async () => {
      const connected = await rpc("admin_save_board_invite", {
        p_id: m?.id ?? null,
        p_first: first.value,
        p_last: last.value,
        p_join_email: joins.value,
        p_role: role.value,
        p_email: email.value,
        p_said_yes: agreed.checked,
      });
      if (m && !connected) await savePlace(m, all, place, at);
      close();
    }, m ? "Saved." : first.value.trim() + " is on the page.");
  };
  const close = modal([
    h("h3", { text: m ? "Edit " + m.name : "Add someone without an account" }),
    h("p", {
      text:
        "Their card goes up now with a drawn avatar. It connects to their account when they join with this email. " +
        "Then they can add a photo and pronouns.",
    }),
    h(
      "div",
      { class: "grid2" },
      h("label", { class: "f" }, "First name", first),
      h("label", { class: "f" }, "Last name", last),
      h("label", { class: "f" }, "Role", role),
      m ? h("label", { class: "f" }, "Place on the page", place) : null,
    ),
    h("label", { class: "f" }, "Email they'll join with", joins),
    h("p", { class: "muted", text: "Only admins see this one." }),
    h("label", { class: "f" }, "Email to show on the page (optional)", email),
    emailHint(),
    h("label", { class: "check" }, agreed, h("span", { text: "They agreed to show this email" })),
    h(
      "div",
      { class: "row end" },
      m
        ? h("button", {
          class: "btn ghost",
          text: "Take off this page",
          onclick: () => takeOff(m, "This deletes their card. You can add them again later.", close, act),
        })
        : null,
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: m ? "Save" : "Add to the page", onclick: save }),
    ),
  ]);
}

function cardForm(m, all, act) {
  const mine = m.id === S.session?.user.id, admin = isAdmin(), at = all.findIndex((x) => x.id === m.id);
  const photo = photoPicker(m);
  const role = roleField(m.role), place = placeField(all, at), email = emailField(m.email);
  const pronouns = h("input", { type: "checkbox", checked: !!m.show_pronouns });
  const agreed = h("input", { type: "checkbox" });
  const save = () => {
    const adds = photo.added() || (pronouns.checked && !m.show_pronouns) ||
      (email.value.trim() && email.value.trim().toLowerCase() !== m.email);
    if (admin && !role.value.trim()) return showProblem("Enter their role on the board.", "Role");
    if (!mine && adds && !agreed.checked) {
      return showProblem("Ask them first, then check the box that says they agreed.");
    }
    act(async () => {
      const said = { p_user: m.id, p_said_yes: agreed.checked };
      if (admin && role.value.trim() !== m.role) {
        await rpc("admin_save_board_role", { p_user: m.id, p_role: role.value });
      }
      await rpc("save_board_card", { ...said, p_email: email.value, p_show_pronouns: pronouns.checked });
      if (photo.changed()) await savePhoto(m.id, photo, agreed.checked);
      if (admin) await savePlace(m, all, place, at);
      close();
    }, "Saved.");
  };
  const deletes =
    "This deletes their role and email, and their photo if an admin added it. Their account stays the same.";
  const close = modal([
    h("h3", { text: mine ? "Edit my card" : "Edit " + m.name }),
    h("p", {
      text: (mine ? "Your" : "Their") + " photo, pronouns and email are optional. Everyone who signs in can see what " +
        "you add, including new accounts.",
    }),
    photo.part,
    admin
      ? h(
        "div",
        { class: "grid2" },
        h("label", { class: "f" }, "Role", role),
        h("label", { class: "f" }, "Place on the page", place),
      )
      : null,
    h("label", { class: "f" }, "Email (optional)", email),
    emailHint(),
    h(
      "label",
      { class: "check" },
      pronouns,
      h("span", { text: "Show the pronouns saved in " + (mine ? "my" : "their") + " account" }),
    ),
    mine
      ? null
      : h("label", { class: "check" }, agreed, h("span", { text: m.name + " agreed to show what I'm adding" })),
    h(
      "div",
      { class: "row end" },
      admin
        ? h("button", {
          class: "btn ghost",
          text: "Take off this page",
          onclick: () => takeOff(m, deletes, close, act),
        })
        : null,
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Save", onclick: save }),
    ),
  ]);
}
