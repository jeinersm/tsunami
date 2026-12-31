// @ts-check
// Runs offline.html, the page sw.js shows when the app is opened with no connection. The address is still the one that
// was asked for, so loading it again opens that page.
import { savedDeckPanels } from "./deck-sheet.js?v=__BUILD__";
import { offlineBanner, savedList, savedSchedule } from "./saved-schedule.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const again = () => location.reload();
const app = document.getElementById("app");
const saved = savedSchedule(), list = savedList(saved);
const showSchedule = () =>
  fill(
    app,
    offlineBanner(list && saved.at, again),
    ...savedDeckPanels(),
    h("button", { class: "btn", text: "Open swim sets & drills", onclick: openSets }),
    h("button", { class: "btn", text: "Open Train at home", onclick: openHome }),
    h("button", { class: "btn", text: "Open Keep score at the desk", onclick: openDesk }),
    list,
  );
async function openSets() {
  const { swimSetsView } = await import("./swim-sets.js?v=__BUILD__");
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
async function openDesk() {
  const [{ deskLesson }, { styled }] = await Promise.all([
    import("./score-desk.js?v=__BUILD__"),
    import("./guide-parts.js?v=__BUILD__"),
  ]);
  await styled();
  fill(
    app,
    offlineBanner(list && saved.at, again),
    h("button", { class: "btn ghost sm", text: "← Back to schedule", onclick: showSchedule }),
    h("h2", { class: "page-title", text: "Keep score at the desk" }),
    deskLesson(),
  );
}
if (location.hash === "#sets") openSets();
else if (location.hash === "#lessons/score-desk") openDesk();
else if (location.hash.startsWith("#at-home")) openHome();
else showSchedule();
addEventListener("online", again);
