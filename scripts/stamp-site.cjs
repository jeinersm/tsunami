// Stamp the app entry point and its module imports with the same version for Pages.
const fs = require("node:fs");
const path = require("node:path");

const [site, build] = process.argv.slice(2);
if (!site || !/^[0-9a-f]{12}$/.test(build || "")) {
  throw new Error("Usage: node scripts/stamp-site.cjs <site directory> <12-character commit>");
}

const imports = {
  "app.js": [
    "app-state.js",
    "practices-view.js",
    "problems.js",
    "saved-schedule.js",
    "sign-in-view.js",
    "staff-view.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "app-state.js": ["problems.js", "supabase-client.js", "view-helpers.js"],
  "practices-view.js": [
    "app-state.js",
    "booking.js",
    "practice-card.js",
    "staff-view.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "staff-view.js": ["app-state.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "account.js": [
    "account-details.js",
    "account-membership.js",
    "app-state.js",
    "booking.js",
    "calendar-link.js",
    "club-news.js",
    "history-view.js",
    "problems.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "account-details.js": ["problems.js", "supabase-client.js", "view-helpers.js"],
  "account-membership.js": ["history-view.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "checkin-queue.js": ["saved-schedule.js"],
  "coach-checkin.js": [
    "checkin-queue.js",
    "coach-shared.js",
    "deck-sheet.js",
    "problems.js",
    "saved-schedule.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "deck-sheet.js": ["saved-schedule.js", "view-helpers.js"],
  "coach-members.js": ["coach-shared.js", "history-view.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "coach-payments.js": ["coach-shared.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "coach-shared.js": ["view-helpers.js"],
  "coach-reports.js": ["practice-scheduling.js", "supabase-client.js", "view-helpers.js"],
  "safety.js": ["app-state.js", "view-helpers.js"],
  "hello.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "visitor-letter.js": ["supabase-client.js", "view-helpers.js"],
  "first-spot.js": ["app-state.js", "booking.js", "supabase-client.js", "view-helpers.js"],
  "feedback.js": ["app-state.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "board-summary.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "practice-costs.js": ["supabase-client.js", "view-helpers.js"],
  "treasurer-reports.js": ["coach-shared.js", "practice-costs.js", "supabase-client.js", "view-helpers.js"],
  "coach-setup.js": [
    "coach-setup-club.js",
    "coach-setup-plans.js",
    "coach-shared.js",
    "problems.js",
    "search-words.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "coach-setup-club.js": ["problems.js", "supabase-client.js", "view-helpers.js"],
  "coach-setup-plans.js": [
    "coach-shared.js",
    "problems.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "coach-teamup.js": ["coach-shared.js", "history-view.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "coach-usawp.js": ["csv.js", "supabase-client.js", "view-helpers.js"],
  "checkin-radar.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "coach-club.js": ["app-state.js", "coach-shared.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "coach-features.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "coach-cohorts.js": ["problems.js", "supabase-client.js", "view-helpers.js"],
  "club-news.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "events-view.js": ["app-state.js", "club-news.js", "supabase-client.js", "view-helpers.js"],
  "volunteers.js": ["search-words.js", "supabase-client.js", "view-helpers.js"],
  "superlatives.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "award-jar.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "board.js": [
    "app-state.js",
    "my-picture.js",
    "problems.js",
    "search-words.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "avatar.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "my-picture.js": ["app-state.js", "avatar.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "after-practice.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "lifecycle.js": ["app-state.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "new-players.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "coach-new-players.js": [
    "app-state.js",
    "coach-shared.js",
    "new-players.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "tournament-extras.js": ["supabase-client.js", "view-helpers.js"],
  "off-stripe.js": ["supabase-client.js", "view-helpers.js"],
  "referees.js": ["supabase-client.js", "view-helpers.js"],
  "positions.js": ["blessing.js", "supabase-client.js", "view-helpers.js"],
  "team-names.js": ["view-helpers.js"],
  "team-plan.js": [],
  "team-builder.js": ["blessing.js", "supabase-client.js", "team-names.js", "team-plan.js", "view-helpers.js"],
  "csv.js": [],
  "search-words.js": ["view-helpers.js"],
  "search.js": [
    "app-state.js",
    "search-index.js",
    "search-words.js",
    "staff-view.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "search-index.js": [
    "app-state.js",
    "home-classes.js",
    "home-exercises.js",
    "lessons.js",
    "new-player-words.js",
    "search-words.js",
    "supabase-client.js",
    "swim-sets.js",
    "view-helpers.js",
  ],
  "coach-practices.js": ["supabase-client.js", "view-helpers.js"],
  "history-view.js": ["view-helpers.js"],
  "install-help.js": ["app-state.js", "view-helpers.js"],
  "notification-help.js": ["app-state.js", "view-helpers.js"],
  "pool-svg.js": ["view-helpers.js"],
  "coach-reads.js": ["supabase-client.js", "view-helpers.js"],
  "home-focus.js": ["home-exercises.js"],
  "blessing.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "just-booked.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "look-back.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "past-news.js": ["app-state.js", "search-words.js", "supabase-client.js", "team-news.js", "view-helpers.js"],
  "past-plans.js": ["app-state.js", "search-words.js", "supabase-client.js", "swim-sets.js", "view-helpers.js"],
  "practice-plan.js": [
    "app-state.js",
    "coach-reads.js",
    "deck-timer.js",
    "problems.js",
    "skills.js",
    "supabase-client.js",
    "swim-sets.js",
    "view-helpers.js",
  ],
  "plays.js": ["app-state.js", "pool-svg.js", "supabase-client.js", "video-clips.js", "view-helpers.js"],
  "skills.js": [
    "app-state.js",
    "home-today.js",
    "narwhal-lane.js",
    "next-plan.js",
    "search-words.js",
    "supabase-client.js",
    "video-clips.js",
    "view-helpers.js",
  ],
  "skill-guide.js": [
    "coach-reads.js",
    "exercise-art.js",
    "guide-parts.js",
    "lessons.js",
    "home-focus.js",
    "home-gear.js",
    "home-log.js",
    "swim-sets.js",
    "view-helpers.js",
  ],
  "narwhal-lane.js": ["view-helpers.js"],
  "next-plan.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "boarding-pass.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "home-today.js": ["home-classes.js", "home-exercises.js", "home-log.js", "home-posters.js", "view-helpers.js"],
  "team-chat.js": ["app-state.js", "problems.js", "supabase-client.js", "view-helpers.js"],
  "today-card.js": ["app-state.js", "home-log.js", "home-today.js", "supabase-client.js", "view-helpers.js"],
  "tournaments.js": [
    "app-state.js",
    "boarding-pass.js",
    "club-news.js",
    "search-words.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "training.js": ["app-state.js", "my-position.js", "today-card.js", "view-helpers.js"],
  "team.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "team-news.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "video-clips.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "swim-sets.js": ["deck-timer.js", "view-helpers.js"],
  "home-exercises.js": [],
  "home-gear.js": ["home-exercises.js", "pool-svg.js", "view-helpers.js"],
  "home-classes.js": [],
  "home-music.js": ["view-helpers.js"],
  "home-posters.js": ["pool-svg.js"],
  "home-studio.js": [
    "exercise-art.js",
    "home-class.js",
    "home-classes.js",
    "home-gear.js",
    "home-log.js",
    "home-music.js",
    "home-posters.js",
    "home-today.js",
    "home-workout.js",
    "view-helpers.js",
  ],
  "home-class.js": [
    "exercise-art.js",
    "home-classes.js",
    "home-gear.js",
    "home-workout.js",
    "view-helpers.js",
  ],
  "home-log.js": ["home-classes.js", "home-exercises.js", "home-gear.js", "view-helpers.js"],
  "home-workout.js": ["exercise-art.js", "home-gear.js", "view-helpers.js"],
  "exercise-art.js": [
    "exercise-bands.js",
    "exercise-figure.js",
    "exercise-mesh.js",
    "exercise-moves.js",
    "exercise-players.js",
    "home-exercises.js",
    "pool-svg.js",
    "view-helpers.js",
  ],
  "exercise-bands.js": ["exercise-figure.js", "exercise-players.js"],
  "exercise-figure.js": [],
  "exercise-mesh.js": ["exercise-figure.js"],
  "exercise-moves.js": [],
  "exercise-players.js": ["exercise-figure.js"],
  "home-training.js": [
    "exercise-art.js",
    "home-classes.js",
    "home-exercises.js",
    "home-focus.js",
    "home-gear.js",
    "home-log.js",
    "home-music.js",
    "home-posters.js",
    "home-studio.js",
    "home-today.js",
    "home-workout.js",
    "sources.js",
    "swim-sets.js",
    "view-helpers.js",
  ],
  "deck-timer.js": ["view-helpers.js"],
  "new-player-words.js": [],
  "new-player.js": [
    "app-state.js",
    "guide-parts.js",
    "guide-people.js",
    "home-workout.js",
    "narwhal-lane.js",
    "new-player-words.js",
    "pool-svg.js",
    "view-helpers.js",
  ],
  "guide-parts.js": [
    "exercise-art.js",
    "home-classes.js",
    "home-exercises.js",
    "home-posters.js",
    "home-today.js",
    "view-helpers.js",
  ],
  "guide-people.js": [
    "exercise-art.js",
    "exercise-figure.js",
    "exercise-mesh.js",
    "exercise-players.js",
    "pool-svg.js",
    "view-helpers.js",
  ],
  "sources.js": ["view-helpers.js"],
  "goalie-more.js": ["guide-parts.js", "sources.js", "view-helpers.js"],
  "body-comeback.js": ["guide-parts.js", "guide-people.js", "sources.js", "view-helpers.js"],
  "goalie-guide.js": [
    "goalie-more.js",
    "guide-parts.js",
    "guide-people.js",
    "home-class.js",
    "home-classes.js",
    "pool-svg.js",
    "view-helpers.js",
  ],
  "guide-center.js": [
    "exercise-art.js",
    "exercise-figure.js",
    "exercise-mesh.js",
    "exercise-players.js",
    "guide-people.js",
    "pool-svg.js",
  ],
  "center-guide.js": [
    "field-sources.js",
    "guide-center.js",
    "guide-parts.js",
    "sources.js",
    "two-seconds.js",
    "view-helpers.js",
  ],
  "field-sources.js": [],
  "two-seconds-plays.js": [],
  "two-seconds.js": [
    "field-sources.js",
    "guide-parts.js",
    "guide-people.js",
    "pool-svg.js",
    "sources.js",
    "two-seconds-plays.js",
    "view-helpers.js",
  ],
  "my-position.js": ["view-helpers.js"],
  "body-care.js": ["body-comeback.js", "guide-parts.js", "guide-people.js", "pool-svg.js", "view-helpers.js"],
  "lessons.js": [],
  "game-lessons.js": [
    "app-state.js",
    "guide-parts.js",
    "lessons.js",
    "narwhal-lane.js",
    "next-plan.js",
    "pool-svg.js",
    "score-desk.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "score-desk.js": ["guide-parts.js", "view-helpers.js"],
  "play-quiz.js": ["pool-svg.js", "view-helpers.js"],
  "play-mirror.js": [],
  "play-editor.js": ["app-state.js", "play-mirror.js", "pool-svg.js", "supabase-client.js", "view-helpers.js"],
  "styleguide.js": ["plays.js", "view-helpers.js"],
  "season-plan.js": [
    "app-state.js",
    "home-exercises.js",
    "home-focus.js",
    "practice-plan.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
  "season.js": ["app-state.js", "view-helpers.js"],
  "seasonal.js": ["app-state.js", "view-helpers.js"],
  "milestone-art.js": ["pool-svg.js"],
  "pull.js": ["app-state.js", "view-helpers.js"],
  "offline-page.js": ["deck-sheet.js", "saved-schedule.js", "view-helpers.js"],
  "saved-schedule.js": ["view-helpers.js"],
  "problems.js": ["view-helpers.js"],
  "practice-scheduling.js": ["problems.js", "supabase-client.js", "view-helpers.js"],
  "pool-closure-dialog.js": ["supabase-client.js", "view-helpers.js"],
  "walk-in.js": ["app-state.js", "search-words.js", "supabase-client.js", "view-helpers.js"],
  "booking.js": ["app-state.js", "supabase-client.js", "view-helpers.js"],
  "calendar-link.js": ["app-state.js", "booking.js", "supabase-client.js", "view-helpers.js"],
  "practice-card.js": ["app-state.js", "booking.js", "staff-view.js", "view-helpers.js"],
  "sign-in-view.js": [
    "app-state.js",
    "practice-card.js",
    "practices-view.js",
    "problems.js",
    "saved-schedule.js",
    "supabase-client.js",
    "view-helpers.js",
  ],
};
// Club tools' code loads only when it is needed (staff-view.js, loadCoach, loadMembers, loadReports and the others; the CSV reader when TeamUp
// files are chosen), and so do the steps for installing, with import("./<file>?v=<build>").
const loadedLater = {
  "account.js": ["my-picture.js", "positions.js", "team-chat.js"],
  "app-state.js": ["avatar.js", "notification-help.js", "password.js"],
  "app.js": [
    "account.js",
    "award-jar.js",
    "after-practice.js",
    "board.js",
    "body-care.js",
    "center-guide.js",
    "coach-reads.js",
    "events-view.js",
    "feedback.js",
    "game-lessons.js",
    "goalie-guide.js",
    "hello.js",
    "home-training.js",
    "lifecycle.js",
    "new-player.js",
    "past-news.js",
    "past-plans.js",
    "plays.js",
    "practice-plan.js",
    "pull.js",
    "safety.js",
    "season-plan.js",
    "search.js",
    "seasonal.js",
    "skills.js",
    "styleguide.js",
    "superlatives.js",
    "swim-sets.js",
    "team-news.js",
    "team.js",
    "tournaments.js",
    "training.js",
    "two-seconds.js",
    "visitor-letter.js",
    "volunteers.js",
    "blessing.js",
  ],
  "booking.js": ["just-booked.js"],
  "events-view.js": ["home-today.js", "practice-scheduling.js"],
  "practice-card.js": ["first-spot.js", "team-names.js"],
  "practices-view.js": ["install-help.js", "season.js", "team-chat.js"],
  "team-news.js": ["look-back.js"],
  "staff-view.js": [
    "coach-checkin.js",
    "coach-club.js",
    "coach-members.js",
    "coach-payments.js",
    "coach-practices.js",
    "coach-reports.js",
    "coach-setup.js",
    "coach-shared.js",
    "coach-teamup.js",
    "coach-usawp.js",
    "pool-closure-dialog.js",
    "practice-plan.js",
    "practice-scheduling.js",
    "walk-in.js",
  ],
  "coach-shared.js": ["coach-new-players.js", "lifecycle.js", "my-picture.js", "search-words.js"],
  "coach-setup.js": ["coach-cohorts.js", "coach-features.js", "team-chat.js"],
  "lifecycle.js": ["new-players.js"],
  "coach-teamup.js": ["csv.js"],
  "superlatives.js": ["award-jar.js"],
  "tournaments.js": ["tournament-extras.js"],
  "coach-checkin.js": ["referees.js", "team-builder.js"],
  "coach-reports.js": [
    "board-summary.js",
    "checkin-radar.js",
    "feedback.js",
    "off-stripe.js",
    "treasurer-reports.js",
    "volunteers.js",
  ],
  "offline-page.js": ["guide-parts.js", "home-training.js", "score-desk.js", "swim-sets.js"],
  "plays.js": ["play-editor.js", "play-mirror.js", "play-quiz.js"],
  "practice-scheduling.js": ["pool-closure-dialog.js"],
  "seasonal.js": ["milestone-art.js"],
  "skills.js": ["skill-guide.js"],
};
const files = ["index.html", "offline.html", "sw.js", ...Object.keys(imports)];
const source = Object.fromEntries(
  files.map((file) => [file, fs.readFileSync(path.join(site, file), "utf8").replaceAll("__BUILD__", build)]),
);

if (
  !source["index.html"].includes(`<script type="module" src="app.js?v=${build}">`) ||
  !source["app-state.js"].includes(`const BUILD = "${build}";`)
) {
  throw new Error("The site entry point is missing its build version.");
}
// The first page asks for everything app.js imports at once (modulepreload), so a phone doesn't find the files one by one.
const firstScreen = new Set(["app.js"]);
for (const file of firstScreen) for (const dependency of imports[file] || []) firstScreen.add(dependency);
const preloaded = [...source["index.html"].matchAll(/<link rel="modulepreload" href="([^"?]+)\?v=([^"]+)">/g)];
if (
  preloaded.some(([, , version]) => version !== build) ||
  preloaded.map(([, file]) => file).sort().join() !== [...firstScreen].sort().join()
) {
  throw new Error(`index.html must preload exactly: ${[...firstScreen].sort().join(", ")}.`);
}
for (const [file, dependencies] of Object.entries(imports)) {
  for (const dependency of dependencies) {
    if (!source[file].includes(`from "./${dependency}?v=${build}";`)) {
      throw new Error(`${file} must import ${dependency} with the build version.`);
    }
    fs.accessSync(path.join(site, dependency), fs.constants.R_OK);
  }
}
for (const [file, dependencies] of Object.entries(loadedLater)) {
  for (const dependency of dependencies) {
    if (!source[file].includes(`import("./${dependency}?v=${build}")`)) {
      throw new Error(`${file} must load ${dependency} with the build version.`);
    }
    fs.accessSync(path.join(site, dependency), fs.constants.R_OK);
  }
}

// The lists name everything each file loads, so nothing is only checked by way of another file.
for (const file of Object.keys(imports)) {
  for (
    const [list, pattern] of [[imports, /from "\.\/([^"?]+)\?v=/g], [loadedLater, /[^{]import\("\.\/([^"?]+)\?v=/g]]
  ) {
    for (const [, dependency] of source[file].matchAll(pattern)) {
      if (!(list[file] || []).includes(dependency)) {
        throw new Error(`Add ${dependency} to what ${file} loads, in scripts/stamp-site.cjs.`);
      }
    }
  }
}

// A file left out of the lists above would load a second copy of what it imports, under the unstamped name.
for (const file of fs.readdirSync(site).filter((name) => /\.(js|html)$/.test(name) && !files.includes(name))) {
  if (fs.readFileSync(path.join(site, file), "utf8").includes("__BUILD__")) {
    throw new Error(`${file} must be in the lists of files to stamp.`);
  }
}

for (const file of files) fs.writeFileSync(path.join(site, file), source[file]);
fs.writeFileSync(path.join(site, "version.txt"), `${build}\n`);
