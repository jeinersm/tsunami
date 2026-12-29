// @ts-check
// Check-in taps that couldn't be sent (coach-checkin.js). Pools have weak signal, so a tap with no answer from the
// server waits here and is sent again by itself. Kept on this device until it's sent, so closing the app doesn't lose
// it: signup ids only, no names. Signing out removes it (forgetSchedule).
import { CHECKIN_QUEUE, noAnswer } from "./saved-schedule.js?v=__BUILD__";

const FIRST_RETRY_MS = 3000, SLOWEST_RETRY_MS = 30000;
// The sign-in ran out while there was no signal, so the server didn't know the coach. The next try renews it.
const signInLapsed = (e) => /^PGRST30/.test(e.code || "") || e.code === "42501";

// send(signup, here) tells the server. changed() redraws, sent(signup, result) and refused(signup, here, error) report
// on one tap, and caughtUp(n) says that every tap that had to wait has now gone.
export function createCheckinQueue({ send, userId, changed, sent, refused, caughtUp }) {
  const taps = new Map(); // signup id -> { here, at, waiting }: the newest tap for each player
  const sending = new Set();
  let owner = null, timer = 0, delay = FIRST_RETRY_MS, recovered = 0;

  function save() {
    if (owner !== userId()) return; // signed out meanwhile
    try {
      if (!taps.size) localStorage.removeItem(CHECKIN_QUEUE);
      else {
        localStorage.setItem(
          CHECKIN_QUEUE,
          JSON.stringify({ user: owner, taps: [...taps].map(([id, tap]) => [id, tap.here, tap.at]) }),
        );
      }
    } catch (_) { /* no storage: the taps wait in memory */ }
  }
  // Taps left by the last visit, and never another person's on a shared device.
  function own() {
    const me = userId();
    if (owner === me) return;
    owner = me;
    taps.clear();
    recovered = 0;
    try {
      const saved = JSON.parse(localStorage.getItem(CHECKIN_QUEUE) || "null");
      if (saved?.user === me) { for (const [id, here, at] of saved.taps) taps.set(id, { here, at, waiting: true }); }
    } catch (_) { /* nothing saved */ }
  }
  function retryLater() {
    clearTimeout(timer);
    timer = setTimeout(sendAll, delay);
    delay = Math.min(delay * 2, SLOWEST_RETRY_MS);
  }
  async function sendOne(id) {
    if (sending.has(id)) return; // when that answer comes, a newer tap goes out
    sending.add(id);
    let failed = false;
    const mine = owner;
    while (taps.has(id) && owner === mine) {
      const tap = taps.get(id);
      try {
        const result = await send(id, tap.here);
        if (owner !== mine) break;
        delay = FIRST_RETRY_MS;
        if (tap.waiting) recovered++;
        if (taps.get(id) !== tap) continue;
        taps.delete(id);
        sent(id, result);
      } catch (e) {
        if (owner !== mine) break;
        if (noAnswer(e.message) || signInLapsed(e)) {
          if (taps.has(id)) taps.get(id).waiting = true;
          failed = true;
          break;
        }
        if (taps.get(id) !== tap) continue;
        taps.delete(id);
        refused(id, tap.here, e);
      }
    }
    sending.delete(id);
    save();
    if (failed) retryLater();
    else if (!taps.size && recovered) {
      caughtUp(recovered);
      recovered = 0;
    }
    changed();
  }
  function sendAll() {
    clearTimeout(timer);
    own();
    for (const id of taps.keys()) sendOne(id);
  }
  addEventListener("online", () => {
    delay = FIRST_RETRY_MS;
    sendAll();
  });

  return {
    tap(id, here) {
      own();
      taps.set(id, { here, at: new Date().toISOString(), waiting: !!taps.get(id)?.waiting });
      save();
      sendOne(id);
    },
    resume: sendAll,
    waiting: (id) => !!taps.get(id)?.waiting,
    waitingCount: () => [...taps.values()].filter((tap) => tap.waiting).length,
    // A roster read before a tap arrived doesn't know about it yet.
    applyTo(rows) {
      own();
      for (const s of rows) {
        const tap = taps.get(s.signup_id);
        if (tap && tap.here !== !!s.checked_in_at) s.checked_in_at = tap.here ? tap.at : null;
      }
      return rows;
    },
  };
}
