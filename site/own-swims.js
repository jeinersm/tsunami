// @ts-check
// Sends the swims someone logged in "On your own" (solo-swims.js) to the swim to San Diego (san-diego.js). They're kept on
// the device first, so this sends the last 30 days each time it runs, and the database counts each swim once (add_own_swims).
import { read, today } from "./home-log.js?v=__BUILD__";
import { rpc } from "./supabase-client.js?v=__BUILD__";

/** What a practice with Tsunami Swim counts as. They don't publish their distances, so it's an estimate. */
export const WITH_THEM = 2000;
/** @typedef {{ yards: number, week: number, mine: number, practice: number, own: number, each: number }} Swum */

/** @param {string} [who] the person signed in */
export const ownSwims = (who) => {
  const from = Date.parse(today()) - 30 * 864e5;
  return read(who).log.filter((e) => e.swim && Date.parse(e.on) >= from).slice(-100).map((e) => ({
    swum_on: e.on,
    kind: e.title.slice(0, 40),
    yards: Math.min(6000, Math.round(e.yards || WITH_THEM)),
  }));
};
/** Sends them, and returns how far the team has come. @param {string} [who] @returns {Promise<Swum>} */
export const sendOwnSwims = (who) => {
  const swims = ownSwims(who);
  return swims.length ? rpc("add_own_swims", { p_swims: swims }) : rpc("san_diego_swim");
};
