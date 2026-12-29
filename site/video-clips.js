// @ts-check
// Video clips (D7, docs/gold-star-plan.md): plain external links beside a play or skill.
// Zero embeds or thumbnails — nothing loads from the video site until a player taps the link.
import { ask, isStaff, sessionRevision } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

let cache = null;
let inflight = null;

let cacheRevision = -1;

async function loadClips(force = false) {
  const revision = sessionRevision;
  if (cacheRevision !== revision) {
    cacheRevision = revision;
    cache = null;
    inflight = null;
  }
  if (!force && inflight) return inflight;
  if (!force && cache) return cache;
  const request = rpc("my_video_clips")
    .then((rows) => {
      if (revision !== sessionRevision) return [];
      if (inflight !== request) return inflight || cache || [];
      cache = Array.isArray(rows) ? rows : [];
      inflight = null;
      return cache;
    })
    .catch(() => {
      if (revision !== sessionRevision) return [];
      if (inflight !== request) return inflight || cache || [];
      inflight = null;
      return cache || [];
    });
  inflight = request;
  return request;
}

export function videoClipsBlock({ kind, targetId, act }) {
  const host = h("div", { class: "video-clips", hidden: true });
  let adding = false;
  let titleText = "";
  let urlText = "";

  const revision = sessionRevision;
  const draw = (rows) => {
    if (revision !== sessionRevision) return;
    const items = (rows || []).filter((c) => c.target_kind === kind && c.target_id === String(targetId));
    const coach = isStaff();
    host.hidden = !items.length && !coach;
    if (host.hidden) return;
    const list = items.length
      ? h(
        "div",
        { class: "row" },
        items.map((c) =>
          h(
            "span",
            { class: "row" },
            c.url
              ? h("a", {
                class: "btn sm ghost",
                href: c.url,
                target: "_blank",
                rel: "noopener noreferrer",
                text: "Watch: " + c.title + " ↗",
              })
              : h("small", { class: "muted", text: c.title + " needs a valid HTTPS link." }),
            coach
              ? h("button", {
                class: "btn sm ghost",
                type: "button",
                text: "Remove",
                "aria-label": "Remove clip " + c.title,
                onclick: async () => {
                  const remove = await ask("Remove video clip?", c.title, "Remove clip", true);
                  if (!remove || revision !== sessionRevision || !isStaff()) return;
                  await act(async () => {
                    await rpc("coach_remove_video_clip", { p_id: c.id });
                    const fresh = await loadClips(true);
                    draw(fresh);
                  }, "Video clip removed.");
                },
              })
              : null,
          )
        ),
      )
      : null;

    const addForm = coach && adding
      ? h(
        "form",
        {
          class: "row",
          onsubmit: (e) => {
            e.preventDefault();
            act(async () => {
              await rpc("coach_save_video_clip", {
                p_kind: kind,
                p_target: String(targetId),
                p_title: titleText,
                p_url: urlText,
              });
              adding = false;
              titleText = "";
              urlText = "";
              const fresh = await loadClips(true);
              draw(fresh);
            }, () => "Video clip added.");
          },
        },
        h("input", {
          type: "text",
          maxLength: 120,
          required: true,
          "aria-label": "Clip title",
          placeholder: "Clip title (e.g. 6-on-5 walk-through)",
          value: titleText,
          oninput: (e) => (titleText = e.target.value),
        }),
        h("input", {
          type: "url",
          maxLength: 400,
          required: true,
          "aria-label": "Clip URL",
          placeholder: "https://youtu.be/...",
          value: urlText,
          oninput: (e) => (urlText = e.target.value),
        }),
        h("button", { class: "btn sm primary", type: "submit", text: "Save clip" }),
        h("button", {
          class: "btn sm ghost",
          type: "button",
          text: "Cancel",
          onclick: () => {
            adding = false;
            draw(cache || []);
          },
        }),
      )
      : null;

    const addBtn = coach && !adding
      ? h("button", {
        class: "btn sm ghost",
        type: "button",
        text: "+ Add video link",
        onclick: () => {
          adding = true;
          draw(cache || []);
        },
      })
      : null;

    fill(host, list, addBtn, addForm);
  };

  loadClips().then(draw);
  return host;
}
