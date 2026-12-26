// Runs offline.html, the page sw.js shows when the app is opened with no connection. The address is still the one that
// was asked for, so loading it again opens that page.
import { offlineBanner, savedList, savedSchedule } from "./saved-schedule.js?v=__BUILD__";
import { fill, h } from "./view-helpers.js?v=__BUILD__";

const again = () => location.reload();
const app = document.getElementById("app");
const saved = savedSchedule(), list = savedList(saved);
const openSets = async () => {
  const { swimSetsView } = await import("./swim-sets.js?v=__BUILD__");
  fill(app, offlineBanner(list && saved.at, again), ...swimSetsView({ offline: true }));
};
fill(
  app,
  offlineBanner(list && saved.at, again),
  h("button", { class: "btn", text: "Open swim sets & dryland", onclick: openSets }),
  list,
);
addEventListener("online", again);
