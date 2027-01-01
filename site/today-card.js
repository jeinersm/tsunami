// @ts-check
// The card at the top of Training that says what to do today: the practice someone booked, or something to do at home
// (home-today.js). It's drawn at once from what the app already has. If Training is the first page they opened, it
// looks up their practices and draws again.
import { isEvent, label, named, readPractices, S } from "./app-state.js?v=__BUILD__";
import { pickToday, styled, todayPoster } from "./home-today.js?v=__BUILD__";
import { read, today } from "./home-log.js?v=__BUILD__";
import { client as sb, q, rpc } from "./supabase-client.js?v=__BUILD__";
import { fill, h, pacificDate } from "./view-helpers.js?v=__BUILD__";
export { styled };

/** The practices they booked today and yesterday, from ones the app has loaded. @param {any[]} practices
 * @param {any[]} signups */
function poolDays(practices, signups) {
  const now = Date.now(), on = (/** @type {any} */ p) => pacificDate(p.start);
  const mine = practices.filter((p) =>
    !p.cancelled && signups.some((s) => s.practice_id === p.id && s.status === "confirmed" && !s.no_show)
  );
  const next = mine.find((p) => on(p) === today() && p.end > now);
  return {
    ahead: next && {
      id: next.id,
      name: named(next) ? label(next) : "Practice",
      start: next.start,
      place: next.title,
      event: isEvent(next),
    },
    // An event may be a party, so it doesn't count as training.
    today: mine.some((p) => !isEvent(p) && on(p) === today()),
    yesterday: mine.some((p) => !isEvent(p) && on(p) === pacificDate(now - 864e5)),
  };
}
/** Nobody signed in, or someone who hasn't been to a practice yet (S.came is what my_history counts, TeamUp included). */
export const isNew = () => !S.session || S.came === 0;
const guide = () =>
  h(
    "section",
    { class: "panel start-here" },
    h("div", { class: "eyebrow", text: "Start here" }),
    h("h3", { text: "Your first practice" }),
    h("p", { text: "What to bring, what happens, and who to look for." }),
    h("a", { class: "btn primary", href: "#new-player", text: "Open the new player guide" }),
  );
/** @param {Element} slot @param {ReturnType<typeof poolDays>} pool */
function draw(slot, pool) {
  if (isNew() && !pool.ahead) {
    if (slot instanceof HTMLElement && slot.dataset.pick !== "guide") {
      slot.dataset.pick = "guide";
      fill(slot, guide());
    }
    return slot;
  }
  const pick = pickToday(today(), read(S.session?.user.id), { pool, program: true });
  const key = JSON.stringify(pick);
  if (slot instanceof HTMLElement && slot.dataset.pick !== key) {
    slot.dataset.pick = key;
    const link = (to, text, more = "") => h("a", { class: "btn" + more, href: to, text });
    fill(
      slot,
      todayPoster(
        pick,
        h("div", { class: "row wrap" }, link(pick.to, pick.go), pick.also ? link(pick.also.to, pick.also.go) : null),
      ),
    );
  }
  // On a phone the picture is a strip, so the buttons below fit on the screen (home-training.css).
  slot.querySelector(":scope svg")?.setAttribute("preserveAspectRatio", "xMidYMid slice");
  return slot;
}
export const todayCard = () => draw(h("div", { id: "training-today" }), poolDays(S.practices, S.myHistory));

/** Draws the card again once the app knows who is signed in and what they booked. */
export async function checkToday() {
  const uid = S.session?.user.id;
  let practices = S.practices, signups = S.myHistory;
  if (uid && !practices.length) {
    try {
      S.came ??= (await rpc("my_history").catch(() => null))?.totals?.came ?? null;
      practices = await readPractices();
      const ids = practices.map((p) => p.id);
      signups = ids.length ? await q(sb.from("signups").select("*").eq("user_id", uid).in("practice_id", ids)) : [];
    } catch (_) {
      return; // the card already says something they can do at home
    }
  }
  const slot = document.getElementById("training-today");
  if (slot && uid === S.session?.user.id) draw(slot, poolDays(practices, signups));
}
