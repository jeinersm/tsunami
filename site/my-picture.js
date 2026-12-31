// @ts-check
// Your picture (Account): pick or shuffle an avatar, and add a photo. Also the photo picker the board page uses. Who can
// see a picture is decided in the database (20270107050000_player_pictures.sql).
import { forget, lookFor, lookImage, pictureOf, shuffled } from "./avatar.js?v=__BUILD__";
import { ask, modal, picture, sessionRevision } from "./app-state.js?v=__BUILD__";
import { showProblem } from "./problems.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { add, fill, h } from "./view-helpers.js?v=__BUILD__";

/* ---------- photos ---------- */
// Full-size photos are read one at a time and kept only until someone else signs in. Nothing is saved on the phone.
const SIDE = 480, SMALL = 128;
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
const avatarFace = (look) => h("span", { class: "face pic", "aria-hidden": "true" }, lookImage(look));
const lookOf = (id) => pictureOf(id)?.look || lookFor(id);
let styles;
/** Loads pictures.css once. Without it (no connection) the pictures still show. */
export const styled = () =>
  styles ||= new Promise((done) => {
    add(
      document.head,
      h("link", { rel: "stylesheet", href: "pictures.css?v=__BUILD__", onload: done, onerror: done }),
    );
  });
// A big picture: the photo at full size with their avatar on its corner, or the avatar when there is no photo.
export function face(m) {
  const avatar = (cls) => picture(m.id, m.name, cls);
  if (!m.photo_at) return avatar("face");
  const kept = readPhoto(m), box = avatarFace(lookOf(m.id));
  const show = () => kept.src && fill(box, h("img", { src: kept.src, alt: "" }));
  if (kept.src) show();
  else kept.wait.then(show);
  return h("span", { class: "faced" }, box, avatar("badge"));
}
export async function savePhoto(id, photo, saidYes) {
  await rpc("save_photo", { p_user: id, p_photo: photo.data(), p_thumb: photo.data(SMALL), p_said_yes: saidYes });
  forget(id);
}

// Cuts a photo to a small square. Drawing it again also leaves out where and when it was taken.
export function photoPicker(m) {
  const canvas = h("canvas", { width: SIDE, height: SIDE, class: "face", role: "img", "aria-label": "The new photo" });
  let photo = null, removed = false;
  const slide = h("input", { type: "range", min: 0, max: 100, oninput: () => draw() });
  const slider = h("label", { class: "f", hidden: true }, "Move the photo", slide);
  const none = () => h("span", { class: "face pic no-photo", "aria-hidden": "true" });
  const shown = h("div", {}, m.photo_at ? face(m) : none());
  const draw = () => {
    const side = Math.min(photo.width, photo.height), at = Number(slide.value) / 100;
    const x = (photo.width - side) * at, y = (photo.height - side) * at;
    canvas.getContext("2d").drawImage(photo, x, y, side, side, 0, 0, SIDE, SIDE);
  };
  const choose = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const opened = await createImageBitmap(file).catch(() => null);
    if (!opened) return showProblem("That photo couldn't be opened. Try a JPEG or PNG.", "New photo");
    photo = opened;
    removed = false;
    remove.hidden = false;
    // Faces are near the top of a tall photo.
    slide.value = photo.height > photo.width ? "25" : "50";
    slider.hidden = photo.width === photo.height;
    draw();
    fill(shown, canvas);
  };
  const input = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", onchange: choose });
  const remove = h("button", {
    class: "btn sm",
    text: "Remove photo",
    hidden: !m.photo_at,
    onclick: () => {
      photo = null;
      input.value = "";
      removed = !!m.photo_at;
      slider.hidden = remove.hidden = true;
      fill(shown, none());
    },
  });
  return {
    part: h(
      "div",
      { class: "board-photo" },
      shown,
      h("div", {}, h("label", { class: "f" }, "New photo", input), slider, remove),
    ),
    added: () => !!photo,
    changed: () => !!photo || removed,
    /** The new photo as base64, or null to take the old one away. @param {number} [side] */
    data: (side = SIDE) => {
      if (!photo) return null;
      const small = h("canvas", { width: side, height: side });
      small.getContext("2d").drawImage(canvas, 0, 0, side, side);
      return small.toDataURL("image/jpeg", 0.85).split(",")[1];
    },
  };
}

/* ---------- Account ---------- */
/** @param {string} uid */
export async function readPicturePanel(uid) {
  const [rows] = await Promise.all([rpc("player_pictures", { p_users: [uid] }), styled()]);
  const mine = rows?.[0];
  let hatOff = !!mine?.hat_off;
  forget(uid);
  return (me, act, onBoard) => {
    const name = ((me.first_name || "") + " " + (me.last_name || "")).trim() || "You";
    const m = { id: uid, name, photo_at: mine?.photo_at || null };
    return h(
      "section",
      { class: "panel", id: "my-picture" },
      h("h2", { text: "Your picture" }),
      h(
        "div",
        { class: "board-photo" },
        face(m),
        h(
          "div",
          {},
          h("p", {
            text: m.photo_at
              ? "Teammates see it next to your name on rosters."
              : "Add a photo so teammates can put a face to your name. You'll keep your avatar.",
          }),
          h("button", {
            class: "btn",
            text: m.photo_at ? "Change my picture" : "Add a photo or change avatar",
            onclick: () => pictureForm(m, mine, onBoard, act),
          }),
        ),
      ),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          id: "birthday-hat",
          checked: !hatOff,
          onchange: (e) => {
            const p_on = e.target.checked; // read now, before the page is drawn again
            act(async () => {
              await rpc("set_my_birthday_hat", { p_on });
              hatOff = !p_on;
              forget(uid);
            }, "Saved.");
          },
        }),
        "Put a party hat on my avatar the week of my birthday, for teammates to see",
      ),
    );
  };
}

// The parts of a look someone can pick, in avatar.js's order, with a name for each choice.
/** @type {Array<[string, number, string[]]>} */
const CHOICES = [
  ["Who", 0, [
    ...["Swimmer", "Octopus", "Sea lion", "Pufferfish", "Axolotl", "Crab"],
    ...["Sea otter", "Pelican", "Leopard shark", "Bat ray", "Jellyfish", "Sea star"],
  ]],
  ["Color", 1, [
    ...["Mint", "Coral", "Lavender", "Blue", "Gold", "Pink"],
    ...["Lightest skin", "Light skin", "Medium light skin", "Medium skin", "Medium dark skin", "Dark skin"],
  ]],
  ["Cap", 3, ["Lime green", "Teal", "Brown", "Blue", "Black", "White", "Rainbow", "Orange"]],
  ["Background", 5, [
    ...["Plain", "Golden Gate Bridge", "Fog over the hills", "Sutro Tower", "Painted Ladies"],
    ...["Cable car", "Downtown", "Castro flag", "Alcatraz"],
  ]],
];
function pictureForm(m, mine, onBoard, act) {
  const saved = mine?.avatar || lookFor(m.id);
  let look = saved;
  const withPart = (part, i) => look.slice(0, part) + i.toString(36) + look.slice(part + 1);
  const shown = h("div", {}), rows = h("div", { class: "picks" });
  const choose = (next) => {
    look = next;
    fill(shown, avatarFace(look));
    fill(
      rows,
      CHOICES.map(([title, part, names]) =>
        h(
          "fieldset",
          { class: "looks" },
          h("legend", { text: title }),
          names.map((name, i) =>
            h(
              "button",
              {
                type: "button",
                "aria-label": name,
                "aria-pressed": String(look[part] === i.toString(36)),
                onclick: () => {
                  choose(withPart(part, i));
                  rows.querySelector(`[aria-label="${name}"]`).focus();
                },
              },
              lookImage(withPart(part, i)),
            )
          ),
        )
      ),
    );
  };
  choose(look);
  const photo = photoPicker(m);
  const save = () =>
    act(async () => {
      if (look !== saved) await rpc("set_my_avatar", { p_avatar: look });
      if (photo.changed()) await savePhoto(m.id, photo, true);
      forget(m.id);
      close();
    }, "Your picture is saved.");
  const close = modal([
    h("h3", { text: "Change my picture" }),
    h(
      "div",
      { class: "picture-form" },
      h("h4", { text: "Avatar" }),
      h(
        "div",
        { class: "board-photo" },
        shown,
        h("div", {}, h("button", { class: "btn", text: "Shuffle", onclick: () => choose(shuffled(look)) })),
      ),
      h("details", {}, h("summary", { text: "Pick your own" }), rows),
      h("h4", { text: "Photo (optional)" }),
      h("p", {
        text: (onBoard
          ? "You're on the board page, so everyone who signs in can see a photo you add here."
          : "Everyone who can see your name on a roster can see it, and so can the board.") +
          " You'll keep your avatar.",
      }),
      photo.part,
    ),
    h(
      "div",
      { class: "row end" },
      h("button", { class: "btn ghost", text: "Close", onclick: () => close() }),
      h("button", { class: "btn primary", text: "Save", onclick: save }),
    ),
  ]);
}

/* ---------- Club tools, Members: an admin takes a photo down ---------- */
export function memberPhoto(m, name, toast) {
  const box = h("div", {});
  rpc("player_pictures", { p_users: [m.id] }).then((rows) => {
    if (!rows?.[0]?.thumb) return;
    const remove = async () => {
      const yes = await ask(
        "Remove " + name + "'s photo?",
        "Their avatar shows instead. They can add another photo.",
        "Remove",
        true,
      );
      if (!yes) return;
      try {
        await rpc("admin_remove_photo", { p_user: m.id });
        forget(m.id);
        fill(box);
        toast("Photo removed.");
      } catch (e) {
        toast(e.message, true);
      }
    };
    fill(
      box,
      h(
        "div",
        { class: "who" },
        picture(m.id, name, "av"),
        h("button", { class: "btn sm", text: "Remove photo", onclick: remove }),
      ),
    );
  }, () => {});
  return box;
}
