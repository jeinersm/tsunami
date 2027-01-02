// Header check: at phone and desktop widths, in light and dark mode, the team name is never cut off, the page never
// scrolls sideways, and nothing on the page covers the open menu. A long first name may shorten with "…" on the
// smallest phones (360px and under).
//   node tests/site/header_fit.cjs [site folder] [screenshot folder]
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const SITE = path.resolve(process.argv[2] || path.resolve(__dirname, "../../site")), OUT = process.argv[3];
const srv = http.createServer((req, res) => {
  let f;
  try {
    f = decodeURIComponent(req.url.split("?")[0]);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  if (f === "/") f = "/index.html";
  if (/\/(app|config)\.js$/.test(f)) {
    res.writeHead(200, { "content-type": "text/javascript" });
    // The one thing app.js does that matters here: switch the web fonts on.
    return res.end('document.querySelector("#fonts")?.setAttribute("media", "all");');
  }
  const p = path.resolve(SITE, "." + f);
  if (!p.startsWith(SITE + path.sep) || !fs.existsSync(p)) {
    res.writeHead(404);
    return res.end();
  }
  const type =
    { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png" }[path.extname(p)] ||
    "application/octet-stream";
  res.writeHead(200, { "content-type": type });
  fs.createReadStream(p).pipe(res);
}).listen(0, "127.0.0.1", async () => {
  const base = "http://127.0.0.1:" + srv.address().port + "/";
  const b = await chromium.launch();
  let bad = 0;
  for (const dark of [false, true]) {
    for (const w of [320, 360, 375, 390, 402, 414, 430, 440, 480, 600, 768, 1280]) {
      for (
        const [name, tag, coach] of [["Jamie R.", "PDC", true], ["Jo B.", "Admin", true], [
          "Alexandria M.",
          "Drop In",
          false,
        ], [
          "Jamie R.",
          "Member",
          false,
        ]]
      ) {
        const p = await b.newPage({ viewport: { width: w, height: 300 }, colorScheme: dark ? "dark" : "light" });
        await p.goto(base, { waitUntil: "networkidle" });
        await p.evaluate(async ([name, tag, coach]) => {
          document.querySelector("#me").innerHTML =
            `<a class="find" href="#search" aria-label="Search"></a><button class="mebtn"><span class="n">${name}</span><span class="tag${
              coach ? " coach" : ""
            }">${tag}</span>▾</button>`;
          await document.fonts.ready;
        }, [name, tag, coach]);
        // The open menu is in front of the page, so every link in it can be seen and tapped. The grey loading shapes are
        // under it here; anything that moves, fades or is positioned could cover it the same way.
        const covered = await p.evaluate(() => {
          const me = document.querySelector("#me");
          me.insertAdjacentHTML(
            "beforeend",
            '<div class="menu open"><a href="#practices">Practices</a><a href="#account">Account</a>' +
              '<a href="#coach/practices">Club tools</a></div>',
          );
          const links = [...me.querySelectorAll(".menu a")];
          const found = links.filter((a) => {
            const { x, y, width, height } = a.getBoundingClientRect();
            return document.elementFromPoint(x + width / 2, y + height / 2) !== a;
          }).map((a) => a.textContent);
          me.querySelector(".menu").remove();
          return found.join(", ");
        });
        const r = await p.evaluate(() => {
          const t = document.querySelector(".brand b"),
            n = document.querySelector(".mebtn .n"),
            hd = document.querySelector("header.top");
          return {
            title: t.innerText.replace(/\s+/g, " ").trim(),
            titleCut: t.scrollWidth > t.clientWidth + 1,
            nameCut: n.scrollWidth > n.clientWidth + 1,
            headH: Math.round(hd.getBoundingClientRect().height),
            spills: [...document.querySelectorAll(".mebtn > *")].some((x) =>
              x.getBoundingClientRect().right > document.querySelector(".mebtn").getBoundingClientRect().right
            ),
            overflow: document.documentElement.scrollWidth > innerWidth,
            fonts: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""))
              .filter((v, i, a) => a.indexOf(v) === i).join(","),
          };
        });
        const problem = covered || r.spills || r.titleCut || r.overflow || (r.nameCut && w >= 375);
        if (problem) bad++;
        console.log(
          `${dark ? "dark " : "light"} ${String(w).padStart(4)} ${name.padEnd(14)} ${tag.padEnd(7)} | "${r.title}" ${
            r.titleCut ? "TITLE CUT" : ""
          } ${r.nameCut ? "name cut" : ""} ${r.overflow ? "PAGE OVERFLOW" : ""} ${
            r.spills ? "SPILLS OUT OF THE BUTTON" : ""
          } ${covered ? "MENU COVERED: " + covered : ""} h=${r.headH} ${problem ? " <-- problem" : ""}`,
        );
        if (OUT && name === "Jamie R." && tag === "PDC" && [320, 390, 1280].includes(w)) {
          await p.screenshot({
            path: path.join(OUT, `head_${dark ? "dark" : "light"}_${w}.png`),
            clip: { x: 0, y: 0, width: w, height: 90 },
          });
        }
        if (w === 1280 && name === "Jamie R." && tag === "PDC" && !dark) console.log("fonts loaded:", r.fonts);
        await p.close();
      }
    }
  }
  console.log(bad ? `${bad} PROBLEMS` : "HEADER FITS EVERYWHERE");
  await b.close();
  srv.close();
  process.exitCode = bad ? 1 : 0;
});
