// @ts-check
// How far along someone is: the narwhal swims a lane with one float for each thing to do. It puts on a sash halfway and a
// crown at the end. The styles are Train at home's (home-training.css), which has a lane for its program.
import { h } from "./view-helpers.js?v=__BUILD__";

/** @param {number} count @param {number} total @param {string} what such as "4 of 13 lessons done" */
export const lane = (count, total, what) =>
  h(
    "div",
    { class: "home-lane", role: "img", "aria-label": what },
    h("div", { class: "home-rope" }, Array.from({ length: total }, (_, i) => h("b", { class: i < count ? "on" : "" }))),
    h("i", {
      class: count === total ? "all" : count * 2 >= total ? "half" : "",
      style: "left:calc((100% - 112px) * " + (count / total).toFixed(3) + ")",
    }),
  );
