// Runs offline.html, the page sw.js shows when the app is opened with no connection. The address is still the one that
// was asked for, so loading it again opens that page.
import { offlineBanner, savedList, savedSchedule } from "./saved-schedule.js?v=__BUILD__";
import { fill } from "./view-helpers.js?v=__BUILD__";

const again = () => location.reload();
const saved = savedSchedule(), list = savedList(saved);
fill(document.getElementById("app"), offlineBanner(list && saved.at, again), list);
addEventListener("online", again);
