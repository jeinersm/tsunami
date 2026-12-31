// @ts-check
// How players are shared out between teams: Auto-balance starts from nothing, and Adjust teams starts from the teams
// already made and moves as few people as it can. Neither draws anything or saves anything.

/**
 * @typedef {{ signup_id: string, user_id: string, cohort?: string | null, team?: string | null, plays_set?: boolean,
 *   plays_hole_d?: boolean, lefty?: boolean, first_practice?: boolean }} Player
 * @typedef {{ welcome: string[], met: [string, string, number][] }} Hints
 * @typedef {Record<string, string | null>} Plan signup id -> cap color
 */

// What each kind of unevenness costs. Sizes matter most, then levels, so nothing below them can upset those.
const SIZE = 100, COHORT = 6, NEWCOMER = 14, TOGETHER = 1;
/** @type {["plays_set" | "plays_hole_d" | "lefty", number][]} */
const POSITIONS = [["plays_set", 4], ["plays_hole_d", 4], ["lefty", 1]];
// Moving someone who already has a team has to be worth this much.
const MOVE = 12;

/** Lower is better. @param {Player[]} field @param {string[]} colors @param {Plan} plan @param {Hints} hints */
export function unevenness(field, colors, plan, hints) {
  const even = (test) => {
    const n = Object.fromEntries(colors.map((k) => [k, 0]));
    for (const s of field) if (test(s)) n[plan[s.signup_id] || ""]++;
    return colors.reduce((sum, k) => sum + n[k] ** 2, 0);
  };
  let cost = SIZE * even(() => true);
  for (const cohort of ["A", "B", "C", null]) cost += COHORT * even((s) => (s.cohort || null) === cohort);
  for (const [key, weight] of POSITIONS) cost += weight * even((s) => s[key]);
  const teamOf = new Map(field.map((s) => [s.user_id, plan[s.signup_id]]));
  const helped = new Set(hints.welcome.map((id) => teamOf.get(id)).filter(Boolean));
  for (const s of field) if (s.first_practice && !helped.has(plan[s.signup_id] || "")) cost += NEWCOMER;
  for (const [a, b, times] of hints.met) {
    if (teamOf.get(a) && teamOf.get(a) === teamOf.get(b)) cost += TOGETHER * Math.min(times, 3);
  }
  return cost;
}

/** With four teams, staff can keep A on the first two and C on the last two. */
const allowed = (s, colors, pairs) =>
  !pairs || !["A", "C"].includes(s.cohort || "") ? colors : s.cohort === "A" ? colors.slice(0, 2) : colors.slice(2);

/**
 * Take the best single move or swap until none helps.
 * @param {Player[]} field @param {string[]} colors @param {Plan} plan @param {Hints} hints @param {boolean} pairs
 * @param {Plan} from where people already are, which costs MOVE to leave @param {boolean} swapsOnly
 */
function improve(field, colors, plan, hints, pairs, from, swapsOnly) {
  const cost = () =>
    unevenness(field, colors, plan, hints) +
    MOVE * field.filter((s) => from[s.signup_id] && from[s.signup_id] !== plan[s.signup_id]).length;
  const can = (s, k) => allowed(s, colors, pairs).includes(k);
  let now = cost();
  for (;;) {
    let best = now, change = null;
    const attempt = (changes) => {
      const before = changes.map(([id]) => [id, plan[id]]);
      Object.assign(plan, Object.fromEntries(changes));
      const next = cost();
      if (next < best) [best, change] = [next, changes];
      Object.assign(plan, Object.fromEntries(before));
    };
    for (const [n, a] of field.entries()) {
      const at = plan[a.signup_id];
      if (!swapsOnly) { for (const k of allowed(a, colors, pairs)) if (k !== at) attempt([[a.signup_id, k]]); }
      for (const b of field.slice(n + 1)) {
        const to = plan[b.signup_id];
        if (to !== at && can(a, to) && can(b, at)) attempt([[a.signup_id, to], [b.signup_id, at]]);
      }
    }
    if (!change) return plan;
    Object.assign(plan, Object.fromEntries(change));
    now = best;
  }
}

/**
 * New teams. Shuffles within each cohort and deals to the smallest team first, then swaps.
 * In paired splits, A and C are placed before B, so B can fill the smaller pair.
 * @param {Player[]} field @param {string[]} colors @param {boolean} pairs @param {Hints} hints @returns {Plan}
 */
export function newTeams(field, colors, pairs, hints) {
  /** @type {Plan} */
  const plan = {}, totals = Object.fromEntries(colors.map((k) => [k, 0]));
  for (const cohort of ["A", "C", "B", null]) {
    const rows = field.filter((s) => (s.cohort || null) === cohort);
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    const counts = Object.fromEntries(colors.map((k) => [k, 0]));
    for (const s of rows) {
      const key = allowed(s, colors, pairs).slice().sort((a, b) => totals[a] - totals[b] || counts[a] - counts[b])[0];
      plan[s.signup_id] = key;
      totals[key]++;
      counts[key]++;
    }
  }
  return improve(field, colors, plan, hints, pairs, {}, true);
}

/**
 * The same teams after some people joined or dropped out. Anyone without a team gets one, and someone who has one moves
 * only when the teams would otherwise be uneven.
 * @param {Player[]} field everyone who is playing @param {string[]} colors @param {Hints} hints @returns {Plan}
 */
export function adjustedTeams(field, colors, hints) {
  const from = Object.fromEntries(field.map((s) => [s.signup_id, s.team || null])), plan = { ...from };
  const on = (s, side) => side.includes(s.team || "");
  // Two pairs of teams stay two pairs.
  const pairs = colors.length === 4 && field.some((s) => s.cohort === "A" && s.team) &&
    field.some((s) => s.cohort === "C" && s.team) &&
    field.every((s) =>
      !s.team || !["A", "C"].includes(s.cohort || "") ||
      on(s, s.cohort === "A" ? colors.slice(0, 2) : colors.slice(2))
    );
  const placed = field.filter((s) => s.team);
  for (const s of field) {
    if (s.team) continue;
    placed.push(s);
    let best = Infinity, team = colors[0];
    for (const k of allowed(s, colors, pairs)) {
      plan[s.signup_id] = k;
      const cost = unevenness(placed, colors, plan, hints);
      if (cost < best) [best, team] = [cost, k];
    }
    plan[s.signup_id] = team;
  }
  return improve(field, colors, plan, hints, pairs, from, false);
}
