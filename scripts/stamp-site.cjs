// Stamp the app entry point and its module import with the same version for Pages.
const fs = require("node:fs");
const path = require("node:path");

const [site, build] = process.argv.slice(2);
if (!site || !/^[0-9a-f]{12}$/.test(build || "")) {
  throw new Error("Usage: node scripts/stamp-site.cjs <site directory> <12-character commit>");
}

const indexPath = path.join(site, "index.html");
const appPath = path.join(site, "app.js");
const index = fs.readFileSync(indexPath, "utf8").replaceAll("__BUILD__", build);
const app = fs.readFileSync(appPath, "utf8").replaceAll("__BUILD__", build);

if (!index.includes(`<script type="module" src="app.js?v=${build}">`)
    || !app.includes(`const BUILD = "${build}";`)
    || !app.includes(`from "./supabase-client.js?v=${build}";`)) {
  throw new Error("The site entry point or Supabase module is missing its build version.");
}
fs.accessSync(path.join(site, "supabase-client.js"), fs.constants.R_OK);
fs.writeFileSync(indexPath, index);
fs.writeFileSync(appPath, app);
fs.writeFileSync(path.join(site, "version.txt"), `${build}\n`);
