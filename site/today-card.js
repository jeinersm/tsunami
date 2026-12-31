// @ts-check
// The card at the top of Training that says what to do today: the practice someone booked, or something to do at home
// (home-today.js). It's drawn at once from what the app already has. If Training is the first page they opened, it
// looks up their practices and draws again.
import { isEvent, label, named, readPractices, S } from "./app-state.js?v=__BUILD__";
import { pickToday, styled, todayPoster } from "./home-today.js?v=__BUILD__";
import { read, today } from "./home-log.js?v=__BUILD__";
import { client as sb, q } from "./supabase-client.js?v=__BUILD__";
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
/** @param {Element} slot @param {ReturnType<typeof poolDays>} pool */
function draw(slot, pool) {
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
  return slot;
}
export const todayCard = () => draw(h("div", { id: "training-today" }), poolDays(S.practices, S.myHistory));

/** Draws the card again once the app knows who is signed in and what they booked. */
export async function checkToday() {
  const uid = S.session?.user.id;
  let practices = S.practices, signups = S.myHistory;
  if (uid && !practices.length) {
    try {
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
