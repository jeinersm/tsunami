// @ts-check
// Past team news (#past-news): announcements whose last day is over, for anyone who can see team news. Loaded when it
// opens. The PDC and admins also see the hidden ones here, and can hide, show or remove each one. The database leaves the
// hidden ones out for players, and newsletters out for anyone who hasn't been to a practice (past_team_news).
import { ask, isStaff, S } from "./app-state.js?v=__BUILD__";
import { CLOSE, findByWords, searchWords } from "./search-words.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";
import { newsLink } from "./team-news.js?v=__BUILD__";
import { add, F, fill, h, liveList, plural, redrawList } from "./view-helpers.js?v=__BUILD__";

// A line of a newsletter that is only !2 is where its picture 2 goes.
const PICTURE = /^!(\d+)$/gm;
const TITLE = "Past team news";
// What was typed and chosen, kept while someone follows a link and comes back.
const find = { text: "", month: "" };

export const readPastNews = () => rpc("past_team_news");

/** @param {string} day @param {Intl.DateTimeFormatOptions} how */
const dayText = (day, how) => F(Date.parse(day + "T12:00:00Z"), how);

export function pastNewsPage(act) {
  const posts = S.pastNews.map((n) => {
    const day = dayText(n.posted_on, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    return {
      ...n,
      month: n.posted_on.slice(0, 7),
      words: searchWords([day, n.title, n.body.replace(PICTURE, ""), n.link_label].join(" ")),
    };
  });
  const top = [
    h("a", { href: "#news", class: "link", text: "← Team news" }),
    h("h2", { class: "page-title", text: TITLE }),
  ];
  if (!posts.length) {
    return [
      ...top,
      h("div", { class: "empty" }, "No past news yet. You can find announcements here after their last day."),
    ];
  }
  const months = new Map(posts.map((n) => [n.month, dayText(n.posted_on, { month: "long", year: "numeric" })]));
  if (!months.has(find.month)) find.month = "";
  const list = () => {
    const inMonth = posts.filter((n) => !find.month || n.month === find.month);
    const { found, close } = findByWords(inMonth, find.text);
    return [
      h("p", {
        class: "muted",
        role: "status",
        text: found.length ? (close ? CLOSE : "") + plural(found.length, "post") : "",
      }),
      found.length
        ? h("div", { class: "list" }, found.map((n) => post(n, act)))
        : h("div", { class: "empty" }, "Nothing matches your search. ", clear()),
    ];
  };
  const draw = () => redrawList("past-news-list", list);
  const search = h("input", {
    type: "search",
    autocomplete: "off",
    maxLength: 80,
    value: find.text,
    oninput: () => {
      find.text = search.value;
      draw();
    },
  });
  const month = h(
    "select",
    {
      onchange: () => {
        find.month = month.value;
        draw();
      },
    },
    h("option", { value: "", text: "Any month" }),
    [...months].map(([value, text]) => h("option", { value, text })),
  );
  month.value = find.month;
  const clear = () =>
    h("button", {
      class: "btn sm",
      text: "Clear search",
      onclick: () => {
        search.value =
          month.value =
          find.text =
          find.month =
            "";
        draw();
        search.focus();
      },
    });
  return [
    ...top,
    h("p", { class: "sub", text: "Look back at earlier announcements and newsletters." }),
    h(
      "section",
      { class: "panel", id: "past-news-search" },
      h("label", { class: "f" }, "Search by word", search),
      h("label", { class: "f" }, "Month", month),
    ),
    liveList("past-news-list", list),
  ];
}

// A newsletter's text: # and ## start headings, - starts a list item, !2 is picture 2, and every other line is a paragraph.
function newsletterText(body, picture) {
  const out = [];
  for (const line of body.split("\n").filter((l) => l.trim())) {
    const place = line.match(/^!(\d+)$/);
    if (place) {
      out.push(picture(+place[1]));
      continue;
    }
    const [, mark, text] = line.match(/^(#{1,2}|-) (.*)$/) || [null, "", line];
    if (mark !== "-") out.push(h(mark ? (mark === "#" ? "h3" : "h4") : "p", { text }));
    else {
      if (out.at(-1)?.tagName !== "UL") out.push(h("ul", null));
      add(out.at(-1), h("li", { text }));
    }
  }
  return out;
}

// A picture is asked for when its newsletter is opened, and kept with the list so a search doesn't ask again. One that
// was removed leaves nothing behind.
function newsPicture(n, place, act) {
  const p = n.pictures.find((x) => x.place === place);
  if (!p) return null;
  const img = h("img", { alt: p.about, width: p.width, height: p.height });
  const remove = isStaff()
    ? h("button", {
      class: "btn sm ghost",
      type: "button",
      text: "Remove picture",
      "aria-label": "Remove picture: " + p.about,
      onclick: async () => {
        if (await ask("Remove this picture?", "It will be deleted for everyone.", "Remove", true)) {
          act(() => rpc("coach_remove_news_picture", { p_id: p.id }), "Picture removed.");
        }
      },
    })
    : null;
  const box = h("figure", null, img, remove);
  const show = () => img.src = "data:image/jpeg;base64," + p.data;
  const load = async () => {
    if (!p.data) p.data = await rpc("news_picture", { p_id: p.id }).catch(() => null);
    if (p.data) show();
    else fill(box, h("p", { class: "muted", text: "This picture didn't load. It shows: " + p.about }), remove);
  };
  return { box, load };
}

function newsletter(n, act) {
  const pictures = [];
  const text = newsletterText(n.body, (place) => {
    const one = newsPicture(n, place, act);
    if (one) pictures.push(one);
    return one && one.box;
  });
  return h(
    "details",
    { class: "newsletter", ontoggle: () => pictures.splice(0).forEach((one) => one.load()) },
    h("summary", { text: n.title }),
    text,
  );
}

function post(n, act) {
  const keep = (on) =>
    act(
      () => rpc("coach_keep_team_news", { p_id: n.id, p_keep: on }),
      on ? "Players can see it now." : "Hidden from players.",
    );
  const remove = async () => {
    if (
      await ask(
        n.newsletter ? "Remove this newsletter?" : "Remove this announcement?",
        n.title + " will be deleted for everyone.",
        "Remove",
        true,
      )
    ) {
      act(
        () => rpc("coach_remove_team_news", { p_id: n.id }),
        n.newsletter ? "Newsletter removed." : "Announcement removed.",
      );
    }
  };
  return h(
    "article",
    { class: "li", "data-k": "past-news:" + n.id },
    n.newsletter ? null : h("b", { text: n.title }),
    n.newsletter ? null : h("small", {
      class: "muted",
      text: dayText(n.posted_on, { weekday: "short", month: "short", day: "numeric", year: "numeric" }),
    }),
    n.newsletter ? newsletter(n, act) : h("p", { text: n.body }),
    h(
      "div",
      { class: "row" },
      newsLink(n),
      n.hidden ? h("span", { class: "chip", text: "Hidden from players" }) : null,
      isStaff()
        ? [
          h("button", {
            class: "btn sm ghost",
            type: "button",
            text: n.hidden ? "Show to players" : "Hide from players",
            "aria-label": (n.hidden ? "Show to players: " : "Hide from players: ") + n.title,
            onclick: () => keep(n.hidden),
          }),
          h("button", {
            class: "btn sm ghost",
            type: "button",
            text: "Remove",
            "aria-label": "Remove " + n.title,
            onclick: remove,
          }),
        ]
        : null,
    ),
  );
}
