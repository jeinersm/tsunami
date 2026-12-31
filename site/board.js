// @ts-check
// Meet the board (#board): who is on the board, with the photo, pronouns and email each of them chose to show, and the
// forms to change it. New players also see the board's faces on Practices (boardFaces), and a board member sees their
// own card on Account (accountCard). Signed-in players only; the rules are in the database
// (20270107030000_meet_the_board.sql). Loaded when opened.
import { ask, featureOn, hue, initials, isAdmin, modal, S, sessionRevision } from "./app-state.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { explain, fill, h } from "./view-helpers.js?v=__BUILD__";

export const readBoard = () => rpc("board");

/* ---------- photos ---------- */
// Read one at a time and kept only until someone else signs in. Nothing is saved on the phone.
const SIDE = 480;
let photos = new Map(), photosFor = null;
function readPhoto(m) {
  if (photosFor !== sessionRevision) {
    photos = new Map();
    photosFor = sessionRevision;
  }
  const key = m.id + m.photo_at;
  if (!photos.has(key)) {
    const kept = { src: "", wait: null };
    kept.wait = rpc("board_photo", { p_user: m.id }).then((data) => {
      if (data) kept.src = "data:image/jpeg;base64," + data;
    }, () => photos.delete(key));
    photos.set(key, kept);
  }
  return photos.get(key);
}
// Their photo, or their initials until it arrives and when there is none. Their name is always beside it.
function face(m) {
  const box = h("span", {
    class: "face",
    "aria-hidden": "true",
    style: "background:" + hue(m.id),
    text: initials(m.name),
  });
  if (!m.photo_at) return box;
  const kept = readPhoto(m);
  const show = () => kept.src && fill(box, h("img", { src: kept.src, alt: "" }));
  if (kept.src) show();
  else kept.wait.then(show);
  return box;
}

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
      mine || isAdmin()
        ? h("button", {
          class: "btn sm",
          text: mine ? "Edit my card" : "Edit",
          "aria-label": mine ? null : "Edit " + m.name,
          onclick: () => cardForm(m, all, act),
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
    members.length ? h("ul", { class: "board" }, members.map((m) => card(m, members, act))) : null,
    isAdmin()
      ? h(
        "section",
        { class: "panel", id: "board-admin" },
        h("h2", { text: "Change who is on this page" }),
        explain(
          "Add someone, and they can fill in the rest of their card.",
          "You can also add a photo, pronouns and email for them once they agree. Being on this page doesn't change what they can do in the app.",
        ),
        h("div", { class: "row" }, h("button", { class: "btn", text: "Add someone", onclick: () => addForm(act) })),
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

/* ---------- new players: the board's faces on Practices ---------- */
export const facesRow = (members) =>
  h("ul", { class: "faces" }, members.map((m) => h("li", {}, face(m), h("span", { text: firstName(m) }))));
let settled = null; // who has been to enough practices, so their next visits don't ask again
export async function boardFaces() {
  const who = S.session?.user.id;
  if (settled === who) return null;
  const board = await readBoard();
  if (!board?.new_here) settled = who;
  if (!board?.new_here || !board.members.length) return null;
  return () =>
    h(
      "section",
      { class: "panel", id: "board-faces" },
      h("h2", { text: "Meet the board" }),
      h("p", { text: "These volunteers run Tsunami. Look for them at practice and say hi." }),
      facesRow(board.members),
      h("div", { class: "row" }, h("a", { class: "btn sm", href: "#board", text: "See who does what" })),
    );
}

/* ---------- the forms ---------- */
function addForm(act) {
  const found = h("div", { class: "list", "aria-live": "polite" });
  let latest = 0;
  const search = async (query) => {
    const asked = ++latest;
    if (query.trim().length < 2) return fill(found);
    const rows = await rpc("staff_find_players", { p_query: query }).catch(() => null);
    if (asked !== latest) return;
    fill(
      found,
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
  const role = h("input", { maxLength: 60, placeholder: "Treasurer" });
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
    h("div", { class: "row end" }, h("button", { class: "btn ghost", text: "Close", onclick: () => close() })),
  ]);
}

// Cuts a photo to a small square. Drawing it again also leaves out where and when it was taken.
function photoPicker(m) {
  const canvas = h("canvas", { width: SIDE, height: SIDE, class: "face", role: "img", "aria-label": "The new photo" });
  let picture = null, removed = false;
  const slide = h("input", { type: "range", min: 0, max: 100, oninput: () => draw() });
  const slider = h("label", { class: "f", hidden: true }, "Move the photo", slide);
  const shown = h("div", {}, face(m));
  const draw = () => {
    const side = Math.min(picture.width, picture.height), at = Number(slide.value) / 100;
    canvas.getContext("2d").drawImage(
      picture,
      (picture.width - side) * at,
      (picture.height - side) * at,
      side,
      side,
      0,
      0,
      SIDE,
      SIDE,
    );
  };
  const choose = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const opened = await createImageBitmap(file).catch(() => null);
    if (!opened) return showProblem("That photo couldn't be opened. Try a JPEG or PNG.", "New photo");
    picture = opened;
    removed = false;
    // Faces are near the top of a tall photo.
    slide.value = picture.height > picture.width ? "25" : "50";
    slider.hidden = picture.width === picture.height;
    draw();
    fill(shown, canvas);
  };
  return {
    part: h(
      "div",
      { class: "board-photo" },
      shown,
      h(
        "div",
        {},
        h(
          "label",
          { class: "f" },
          "New photo",
          h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", onchange: choose }),
        ),
        slider,
        m.photo_at
          ? h("button", {
            class: "btn sm",
            text: "Remove photo",
            onclick: (e) => {
              picture = null;
              removed = slider.hidden = e.target.hidden = true;
              fill(shown, face({ ...m, photo_at: null }));
            },
          })
          : null,
      ),
    ),
    added: () => !!picture,
    changed: () => !!picture || removed,
    data: () => picture ? canvas.toDataURL("image/jpeg", 0.85).split(",")[1] : null,
  };
}

function cardForm(m, all, act) {
  const mine = m.id === S.session?.user.id, admin = isAdmin(), at = all.findIndex((x) => x.id === m.id);
  const photo = photoPicker(m);
  const role = h("input", { value: m.role, maxLength: 60 });
  const place = h(
    "select",
    {},
    all.map((_, i) => h("option", { value: i, text: String(i + 1), selected: i === at })),
  );
  const email = h("input", {
    type: "email",
    value: m.email || "",
    maxLength: 200,
    autocomplete: "off",
    placeholder: "treasurer@tsunamipolo.org",
  });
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
      if (photo.changed()) await rpc("save_board_photo", { ...said, p_photo: photo.data() });
      if (admin && Number(place.value) !== at) {
        const order = all.map((x) => x.id).filter((id) => id !== m.id);
        order.splice(Number(place.value), 0, m.id);
        await rpc("admin_order_board", { p_users: order });
      }
      close();
    }, "Saved.");
  };
  const remove = async () => {
    const yes = await ask(
      "Take " + m.name + " off this page?",
      "This deletes their photo and email from the page. Their account stays the same.",
      "Take off",
      true,
    );
    if (!yes) return;
    close();
    act(() => rpc("admin_remove_board_member", { p_user: m.id }), m.name + " is off the page.");
  };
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
    h("p", {
      class: "muted",
      text: "Use a role address if there is one, so it stays the same when the board changes.",
    }),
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
      admin ? h("button", { class: "btn ghost", text: "Take off this page", onclick: remove }) : null,
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Save", onclick: save }),
    ),
  ]);
}
