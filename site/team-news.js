// @ts-check
// Team news & club socials: expiring announcements plus SF Tsunami links.
import { featureOn, isStaff, S, sectionTitle, sessionRevision } from "./app-state.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h, isoDay, shortDate } from "./view-helpers.js?v=__BUILD__";

const SOCIALS = [
  { label: "SF Tsunami website", url: "https://www.tsunamipolo.org" },
  { label: "Instagram (@sftsunamipolo)", url: "https://www.instagram.com/sftsunamipolo/" },
];

function defaultExpiry() {
  return isoDay(Date.now() + 14 * 864e5);
}

const dayLabel = (d) => shortDate(Date.parse(d + "T12:00:00Z"));

// Announcements a coach pinned to the top of Practices (Pinned announcements in Setup, Features). Returns what draws
// them. Hiding one lasts on this device only.
const HIDDEN = "tsunami-news-hidden";
function hiddenNews() {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN)) || [];
  } catch (_) {
    return [];
  }
}
export async function readPinnedNews(render) {
  const hidden = new Set(hiddenNews());
  const pinned = (await rpc("team_news_feed")).filter((n) => n.pinned && !n.starts_on);
  const hide = (id) => {
    hidden.add(id);
    try {
      localStorage.setItem(HIDDEN, JSON.stringify([...hidden].slice(-50)));
    } catch (_) { /* without storage it comes back next time */ }
    render();
  };
  return () =>
    pinned.filter((n) => !hidden.has(n.id)).map((n) =>
      h(
        "div",
        { class: "banner info", "data-k": "news:" + n.id },
        h("b", { text: n.title }),
        h("span", { text: n.body }),
        h(
          "div",
          { class: "row" },
          newsLink(n),
          h("button", {
            class: "btn sm ghost",
            text: "Hide",
            "aria-label": "Hide " + n.title,
            onclick: () => hide(n.id),
          }),
        ),
      )
    );
}
export const newsLink = (n) =>
  n.link_url
    ? h("a", {
      class: "btn sm ghost",
      href: n.link_url,
      target: "_blank",
      rel: "noopener noreferrer",
      text: (n.link_label || "Open link") + " ↗",
    })
    : null;

export function teamNewsView(act) {
  const revision = sessionRevision;
  const host = h("section", { class: "panel", id: "team-news" });
  const state = {
    posts: null,
    loadError: false,
    title: "",
    body: "",
    expiresOn: defaultExpiry(),
    linkUrl: "",
    linkLabel: "",
    startsOn: "",
    pinned: false,
    keepAfter: true,
  };

  async function load() {
    if (!S.session || revision !== sessionRevision) return;
    state.loadError = false;
    try {
      const rows = await rpc("team_news_feed");
      if (revision !== sessionRevision) return;
      state.posts = Array.isArray(rows) ? rows : [];
    } catch (_) {
      if (revision !== sessionRevision) return;
      state.loadError = true;
      state.posts = [];
    }
    draw();
  }

  const field = (label, key, attrs, tag = "input") =>
    h(
      "label",
      { class: "f" },
      label,
      h(tag, { ...attrs, value: state[key], oninput: (e) => (state[key] = e.target.value) }),
    );

  function draw() {
    const coach = isStaff();
    const postsBlock = !S.session
      ? h("p", { class: "muted", text: "Sign in to view club announcements." })
      : state.posts === null
      ? h("p", { class: "muted", text: "Loading announcements…" })
      : state.loadError
      ? h(
        "div",
        { class: "banner", role: "alert" },
        h("b", { text: "Couldn't load announcements." }),
        h("button", { class: "btn sm ghost", type: "button", text: "Retry", onclick: () => load() }),
      )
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
              newsLink(n),
              h("small", {
                class: "muted",
                text: (n.starts_on ? "Shown from " + dayLabel(n.starts_on) + " through " : "Shown through ") +
                  dayLabel(n.expires_on),
              }),
              n.pinned ? h("span", { class: "chip blue", text: "Pinned" }) : null,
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
      : h("p", { class: "empty", text: "No announcements. Get your gossip on deck." });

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
                p_starts_on: state.startsOn || null,
                p_pinned: state.pinned,
                p_keep_after: state.keepAfter,
              });
              state.title = "";
              state.body = "";
              state.expiresOn = defaultExpiry();
              state.linkUrl = "";
              state.linkLabel = "";
              state.startsOn = "";
              state.pinned = false;
              state.keepAfter = true;
              await load();
            }, () => "Announcement posted.");
          },
        },
        h("h3", { text: "Post announcement" }),
        field("Headline", "title", { type: "text", maxLength: 120, required: true }),
        field("Details", "body", { rows: 3, maxLength: 600, required: true }, "textarea"),
        h(
          "div",
          { class: "grid2" },
          field("Show from (optional)", "startsOn", { type: "date" }),
          field("Show through", "expiresOn", { type: "date", required: true }),
        ),
        field("Link (optional)", "linkUrl", { type: "url", maxLength: 400, placeholder: "https://" }),
        field("Link button label (optional)", "linkLabel", { type: "text", maxLength: 60 }),
        featureOn("club_notices")
          ? h(
            "label",
            { class: "choice" },
            h("input", {
              type: "checkbox",
              checked: state.pinned,
              onchange: (e) => (state.pinned = e.target.checked),
            }),
            " Pin to the top of Practices",
          )
          : null,
        h(
          "label",
          { class: "choice" },
          h("input", {
            type: "checkbox",
            checked: state.keepAfter,
            onchange: (e) => (state.keepAfter = e.target.checked),
          }),
          " Keep it in Past team news after the last day, so players can look back at it",
        ),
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

    const past = S.session
      ? h("p", null, h("a", { class: "link", href: "#past-news", text: "Look back at past team news" }))
      : null;

    fill(host, postsBlock, past, coachForm, socials);
  }

  draw();
  load();
  // One old picture, under the news. Without it the page is whole, so a failed answer shows nothing.
  const back = h("div", { id: "look-back-here" });
  if (S.session) {
    import("./look-back.js?v=__BUILD__").then((m) => m.lookBack()).then((panel) => {
      if (revision === sessionRevision) fill(back, panel);
    }).catch(() => {});
  }
  return [
    h("a", { href: "#training", class: "link", text: "← Training" }),
    sectionTitle("Team news & socials", "team"),
    host,
    back,
  ];
}
