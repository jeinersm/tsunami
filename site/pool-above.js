// @ts-check
// One moment in a play, seen from above, for the guides to each position: the players that matter, the ball and who goes where.
import { arrowNodes, ballNode, capNode, place, poolSvg } from "./pool-svg.js?v=__BUILD__";
import { SPOTS } from "./two-seconds-plays.js?v=__BUILD__";

/** @typedef {[number, number]} Point */

/** The pool from above, with only the players that matter. @param {string} label @param {Record<string, Point>} at
 * @param {Point | null} ball @param {[Point[], string][]} [arrows] the points each goes through, and whose color it is */
export function pool(label, at, ball, arrows = []) {
  const put = (/** @type {SVGElement} */ node, /** @type {Point} */ xy) => {
    node.setAttribute("style", place(xy));
    return node;
  };
  return poolSvg(
    { ariaLabel: label, className: "pool" },
    ...Object.entries(at).map(([spot, xy]) => put(capNode(spot), xy)),
    ...arrows.flatMap(([[a, b, ...rest], spot]) => {
      // It starts beside the cap, so it doesn't cross out the number.
      const far = Math.hypot(b[0] - a[0], b[1] - a[1]), t = Math.min(0.5, 34 / far);
      return arrowNodes([[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], b, ...rest], spot);
    }),
    ball && put(ballNode({ className: "" }), ball),
  );
}
export const usual = SPOTS["6v6"];
export const only = (/** @type {string[]} */ ...spots) => Object.fromEntries(spots.map((s) => [s, usual[s]]));
