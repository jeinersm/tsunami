// @ts-check
// What the pages for field players rest on: the center forward and center defender guides and Two seconds. Someone opened and
// read every one of these. A page picks the ones it uses, and sources.js shows them.

/** @typedef {import("./sources.js").Source} Source */

const PLANET = "https://www.waterpoloplanet.com/", read = "2026-12-31";
/** @type {Record<string, Source>} */
export const FIELD = {
  forward: {
    name: "Fundamentals of the Center, parts 1 to 4",
    by: "Terry Schroeder, US men's national team coach",
    date: "2011",
    link: PLANET + "fundamentals-of-the-center/",
    backs: "Holding position, the seal, drawing a kickout, being fronted, and the leg drills.",
    read,
  },
  defender: {
    name: "Fundamentals of the Center Defender, parts 1 to 3",
    by: "Terry Schroeder, US men's national team coach",
    date: "2011",
    link: PLANET + "fundamentals-of-the-center-defender/",
    backs: "Fronting, playing behind, when a kickout is worth it, and making the center forward swim.",
    read,
  },
  entry: {
    name: "Good Water Polo Entry Pass",
    by: "Terry Schroeder, US men's national team coach",
    date: "2009",
    link: PLANET + "good-water-polo-entry-pass-fundamentals/",
    backs: "Where the pass in to center forward should land, against a press and against a drop.",
    read,
  },
  tactics: {
    name: "Water Polo Tactics: 6-on-5 and 5-on-6",
    by: "Terry Schroeder, US men's national team coach",
    date: "2009 and 2010",
    link: PLANET + "water-polo-tactics/",
    backs: "Moving the ball with an extra player, and what to do as the shot clock runs down.",
    read,
  },
  shots: {
    name: "The Hole Shot",
    by: "Jim Solum",
    date: "2008",
    link: "http://www.waterpoloplanet.com/the-hole-shot/",
    backs: "Which shot goes with which shoulder, and how each one is thrown.",
    read,
  },
  book: {
    name: "Water Polo for Players and Teachers of Aquatics",
    by: "Pete Snyder",
    date: "updated 2021",
    link: "https://collegiatewaterpolo.org/wp-content/uploads/2023/05/Snyder-water-polo-book.pdf",
    backs: "Playing center forward (pages 59 to 63) and guarding one (pages 73 and 74).",
    read,
  },
  drives: {
    name: "Driving 101",
    by: "Dante Dettamanti, eight-time college champion coach at Stanford",
    date: "2014",
    link: PLANET + "drives-101-part-4/",
    backs: "Reading a defender before you drive.",
    read,
  },
  picks: {
    name: "Pick and Screen Attack",
    by: "Dante Dettamanti, eight-time college champion coach at Stanford",
    date: "2014",
    link: PLANET + "pick-and-screen-attacks/",
    backs: "What to do when the defenders switch.",
    read,
  },
  rules: {
    name: "USA Water Polo Rules 2027-2028",
    by: "USA Water Polo",
    date: "December 21, 2026",
    link: "https://usawaterpolo.org/documents/2026/12/21/LevonUSAWPRulesEdit2027.pdf",
    backs: "What is a foul, a kickout or a penalty, and when you can shoot after a foul.",
    read,
  },
};
/** The small line under a piece of advice: who says so. */
export const SAYS = {
  forward: "Terry Schroeder, Fundamentals of the Center",
  defender: "Terry Schroeder, Fundamentals of the Center Defender",
  entry: "Terry Schroeder, Good Water Polo Entry Pass",
  tactics: "Terry Schroeder, Water Polo Tactics",
  shots: "Jim Solum, The Hole Shot",
  book: "Pete Snyder, Water Polo for Players and Teachers",
  drives: "Dante Dettamanti, Driving 101",
  picks: "Dante Dettamanti, Pick and Screen Attack",
};
