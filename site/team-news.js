// Team news & club socials (D8, docs/gold-star-plan.md): expiring announcements plus SF Tsunami links.
import { isStaff, S, sessionRevision } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const SOCIALS = [
  { label: "SF Tsunami website", url: "https://www.tsunamipolo.org" },
  { label: "Instagram (@sftsunamipolo)", url: "https://www.instagram.com/sftsunamipolo/" },
];

function defaultExpiry() {
  const d = new Date(Date.now() + 14 * 864e5);
  return d.toISOString().slice(0, 10);
}

export function teamNewsView(act) {
  const revision = sessionRevision;
  const host = h("section", { class: "panel", id: "team-news" });
  const state = {
    posts: null,
    title: "",
    body: "",
    expiresOn: defaultExpiry(),
    linkUrl: "",
    linkLabel: "",
  };

  async function load() {
    if (!S.session || revision !== sessionRevision) return;
    const rows = await rpc("team_news_feed").catch(() => []);
    if (revision !== sessionRevision) return;
    state.posts = Array.isArray(rows) ? rows : [];
    draw();
  }

  function draw() {
    const coach = isStaff();
    const postsBlock = !S.session
      ? h("p", { class: "muted", text: "Sign in to view club announcements." })
      : state.posts === null
      ? h("p", { class: "muted", text: "Loading announcements…" })
      : state.posts.length
      ? h(
        "div",
        { class: "list" },
        state.posts.map((n) =>
          h(
            "article",
            { class: "li" },
            h("b", { text: n.title }),
            h("p", { text: n.body }),
            h(
              "div",
              { class: "row" },
              n.link_url
                ? h("a", {
                  class: "btn sm ghost",
                  href: n.link_url,
                  target: "_blank",
                  rel: "noopener noreferrer",
                  text: (n.link_label || "Open link") + " ↗",
                })
                : null,
              h("small", { class: "muted", text: "Shown through " + n.expires_on }),
              coach
                ? h("button", {
                  class: "btn sm ghost",
                  type: "button",
                  text: "Remove",
                  "aria-label": "Remove " + n.title,
                  onclick: () =>
                    act(async () => {
                      await rpc("coach_remove_team_news", { p_id: n.id });
                      await load();
                    }, () => "Announcement removed."),
                })
                : null,
            ),
          )
        ),
      )
      : h("p", { class: "empty", text: "No active announcements right now." });

    const coachForm = coach
      ? h(
        "form",
        {
          class: "panel",
          onsubmit: (e) => {
            e.preventDefault();
            act(async () => {
              await rpc("coach_post_team_news", {
                p_title: state.title,
                p_body: state.body,
                p_expires_on: state.expiresOn,
                p_link_url: state.linkUrl || null,
                p_link_label: state.linkLabel || null,
              });
              state.title = "";
              state.body = "";
              state.expiresOn = defaultExpiry();
              state.linkUrl = "";
              state.linkLabel = "";
              await load();
            }, () => "Announcement posted.");
          },
        },
        h("h3", { text: "Post announcement" }),
        h("input", {
          type: "text",
          maxLength: 120,
          required: true,
          "aria-label": "Announcement headline",
          placeholder: "Headline",
          value: state.title,
          oninput: (e) => (state.title = e.target.value),
        }),
        h("textarea", {
          rows: 3,
          maxLength: 600,
          required: true,
          "aria-label": "Announcement details",
          placeholder: "Announcement details…",
          value: state.body,
          oninput: (e) => (state.body = e.target.value),
        }),
        h(
          "label",
          { class: "row" },
          h("span", { text: "Show through" }),
          h("input", {
            type: "date",
            required: true,
            value: state.expiresOn,
            oninput: (e) => (state.expiresOn = e.target.value),
          }),
        ),
        h("input", {
          type: "url",
          maxLength: 400,
          "aria-label": "Announcement link (optional)",
          placeholder: "Optional https:// link",
          value: state.linkUrl,
          oninput: (e) => (state.linkUrl = e.target.value),
        }),
        h("input", {
          type: "text",
          maxLength: 60,
          "aria-label": "Link button label (optional)",
          placeholder: "Optional link button label",
          value: state.linkLabel,
          oninput: (e) => (state.linkLabel = e.target.value),
        }),
        h("button", { class: "btn primary", type: "submit", text: "Post announcement" }),
      )
      : null;

    const socials = h(
      "div",
      { class: "panel" },
      h("h3", { text: "Club socials" }),
      h(
        "div",
        { class: "row" },
        SOCIALS.map((s) =>
          h("a", {
            class: "btn sm ghost",
            href: s.url,
            target: "_blank",
            rel: "noopener noreferrer",
            text: s.label + " ↗",
          })
        ),
      ),
    );

    fill(host, postsBlock, coachForm, socials);
  }

  draw();
  load();
  return [
    h("a", { href: "#training", class: "link", text: "← Training" }),
    h("h2", { class: "page-title", text: "Team news & socials" }),
    host,
  ];
}
