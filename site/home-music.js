// @ts-check
// The playlists for the classes on Train at home. They open in someone's own Spotify or Apple Music, and the class runs
// over them. To change one, paste its share link here, up to the question mark. A Spotify playlist has to be public.

import { h } from "./view-helpers.js?v=__BUILD__";

/**
 * The same playlist in both apps. An Apple Music address stops before its question mark: what follows is an invite to edit.
 * @param {string} name @param {string} spotify @param {string} apple
 */
const playlist = (name, spotify, apple) => [
  { app: "Spotify", name, url: "https://open.spotify.com/playlist/" + spotify },
  { app: "Apple Music", name, url: "https://music.apple.com/us/playlist/" + apple },
];

const DARK = playlist("Tsunami After Dark", "2Lz4GfVQgk66DCAez5BxwM", "pl.u-Ld57mupd1jp");
const SKI = playlist("Tsunami Ski Season", "4k0jFLk9o21494S0oiOWhu", "pl.u-6mvGesbjDlb");
const STAGE = playlist("Tsunami Main Stage", "0ms4Y0UCvZCltmSkEALUdL", "pl.u-BNRpRTgPN3g");
const COUNTER = playlist("Tsunami Counterattack", "2ZNIYkaNB7gmEygrCVMLqx", "pl.u-6mvAWfbjDlb");
const TEA = playlist("Tsunami Tea Dance", "4FHFgiQiKOTp8oonblDh9F", "pl.u-le6xAh43Dg4");
const APRES = playlist("Tsunami Après", "7dsPKdWZrwTMSvdd3jFpv9", "pl.u-BNRkXtgPN3g");
const LOW = playlist("Tsunami Low Tide", "0Kpuh4TnMbMGI2VlvWOYKZ", "pl.u-PDpYVud2EPd");
const COLD = playlist("Tsunami Cold Shoulder", "7nZoBb7FHCptwxA3SCuZ0m", "pl.u-6mvE8CbjDlb");

/** @type {Record<string, { app: string, name: string, url: string }[]>} by class, and by day of the 12 weeks */
export const MUSIC = {
  bunny: SKI,
  chair: SKI,
  moguls: SKI,
  powder: APRES,
  diamond: SKI,
  apres: APRES,
  dark: DARK,
  stage: STAGE,
  counter: COUNTER,
  tea: TEA,
  eggs: TEA,
  goalie: STAGE,
  cold: COLD,
  a: STAGE,
  b: COLD,
  c: DARK,
  snap: STAGE,
  spin: TEA,
  cannon: COUNTER,
  wring: LOW,
  loose: LOW,
  season: LOW,
  hips: LOW,
  deep: LOW,
  lights: LOW,
};

/** The two music buttons, and what to do with them. @param {string} id a class or a day */
export const music = (id) => [
  h(
    "div",
    { class: "home-pair home-music" },
    MUSIC[id].map(({ app, name, url }) =>
      h(
        "a",
        { class: "btn", href: url, target: "_blank", rel: "noopener" },
        h("b", { text: app }),
        h("small", { text: name }),
      )
    ),
  ),
  h("p", {
    class: "muted",
    text: "Press play in your music app, then come back and start. The beeps play over the music.",
  }),
];
