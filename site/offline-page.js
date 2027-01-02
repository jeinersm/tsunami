// @ts-check
// Runs offline.html, the page sw.js shows when the app is opened with no connection. The address is still the one that
// was asked for, so loading it again opens that page.
import { savedDeckPanels } from "./deck-sheet.js?v=__BUILD__";
import { offlineBanner, savedList, savedSchedule, savedSignIn, savedWaiting } from "./saved-schedule.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

// Training is behind sign-in, here as well (OPEN_TO in app-state.js).
const waiting = savedSignIn() && savedWaiting(), member = savedSignIn() && !waiting;
const again = () => location.reload();
const app = document.getElementById("app");
const saved = savedSchedule(), list = savedList(saved);
const showSchedule = () =>
  fill(
    app,
    offlineBanner(list && saved.at, again),
    ...(member
      ? [
        ...savedDeckPanels(),
        h("button", { class: "btn", text: "Open swim sets & drills", onclick: openSets }),
        h("button", { class: "btn", text: "Open Train at home", onclick: openHome }),
        h("button", { class: "btn", text: "Open Keep score at the desk", onclick: openDesk }),
        h("button", { class: "btn", text: "Open Before you referee a scrimmage", onclick: openReferee }),
        list,
      ]
      : [
        h("p", {
          text: (waiting ? "Once your account is approved" : "Once you've signed in here") +
            ", you can open swim sets and home workouts without a connection.",
        }),
      ]),
  );
async function openSets() {
  const { styled, swimSetsView } = await import("./swim-sets.js?v=__BUILD__");
  await styled();
  fill(
    app,
    offlineBanner(list && saved.at, again),
    h("button", { class: "btn ghost sm", text: "← Back to schedule", onclick: showSchedule }),
    ...swimSetsView({ offline: true }),
  );
}
async function openHome() {
  const { homeTrainingView, styled } = await import("./home-training.js?v=__BUILD__");
  await styled();
  fill(
    app,
    offlineBanner(list && saved.at, again),
    h("button", { class: "btn ghost sm", text: "← Back to schedule", onclick: showSchedule }),
    ...homeTrainingView({ offline: true, open: location.hash.split("/")[1] }),
  );
}
/** One page of a guide. @param {string} title @param {() => Promise<unknown>} read */
async function openPage(title, read) {
  const [page, { styled }] = await Promise.all([read(), import("./guide-parts.js?v=__BUILD__")]);
  await styled();
  fill(
    app,
    offlineBanner(list && saved.at, again),
    h("button", { class: "btn ghost sm", text: "← Back to schedule", onclick: showSchedule }),
    h("h2", { class: "page-title", text: title }),
    page,
  );
}
const openDesk = () =>
  openPage(
    "Keep score at the desk",
    () => import("./score-desk.js?v=__BUILD__").then(({ deskLesson }) => deskLesson()),
  );
const openReferee = () =>
  openPage(
    "Before you referee a scrimmage",
    () => import("./rules-deck.js?v=__BUILD__").then(({ deckPage }) => h("div", { class: "guide-page" }, deckPage())),
  );
/** The section of Train at home that opens without signing in. */
async function openTrans() {
  const { styled, transPage } = await import("./home-training.js?v=__BUILD__");
  await styled();
  fill(app, offlineBanner(null, again), ...transPage({ offline: true }));
}
if (!member && /^#at-home\/trans(\/|$)/.test(location.hash)) openTrans();
else if (!member) showSchedule();
else if (location.hash === "#sets") openSets();
else if (location.hash === "#lessons/score-desk") openDesk();
else if (location.hash === "#rules/scrimmage") openReferee();
else if (location.hash.startsWith("#at-home")) openHome();
else showSchedule();
addEventListener("online", again);
