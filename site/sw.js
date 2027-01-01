/// <reference lib="webworker" />
// @ts-check
// Phone alerts (033_push_alerts.sql): show what the server sends, and open the app at the right page when tapped.
// The app always loads fresh from the network. Only the small offline page is kept here, shown when opening the app gets
// no answer at all; each published version replaces it.
const worker = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self));
const CACHE = "offline-__BUILD__";
const PREFS = "tsunami-prefs";
const DISCREET_KEY = "/__prefs/discreet-push";
const OFFLINE_FILES = [
  "offline.html",
  "offline-page.js?v=__BUILD__",
  "saved-schedule.js?v=__BUILD__",
  "deck-sheet.js?v=__BUILD__",
  "swim-sets.js?v=__BUILD__",
  "swim-sets.css?v=__BUILD__",
  "team-sets.js?v=__BUILD__",
  "pdc-practices.js?v=__BUILD__",
  "solo-sets.js?v=__BUILD__",
  "set-ideas.js?v=__BUILD__",
  "set-maker.js?v=__BUILD__",
  "photo-finish.js?v=__BUILD__",
  "solo-swims.js?v=__BUILD__",
  "team-swims.js?v=__BUILD__",
  "swimmers.js?v=__BUILD__",
  "guide-people.js?v=__BUILD__",
  "home-training.js?v=__BUILD__",
  "home-exercises.js?v=__BUILD__",
  "home-gear.js?v=__BUILD__",
  "home-focus.js?v=__BUILD__",
  "home-sources.js?v=__BUILD__",
  "home-studio.js?v=__BUILD__",
  "home-posters.js?v=__BUILD__",
  "home-today.js?v=__BUILD__",
  "home-music.js?v=__BUILD__",
  "home-class.js?v=__BUILD__",
  "home-classes.js?v=__BUILD__",
  "home-log.js?v=__BUILD__",
  "home-workout.js?v=__BUILD__",
  "exercise-art.js?v=__BUILD__",
  "exercise-bands.js?v=__BUILD__",
  "exercise-figure.js?v=__BUILD__",
  "exercise-levels.js?v=__BUILD__",
  "exercise-mesh.js?v=__BUILD__",
  "exercise-moves.js?v=__BUILD__",
  "exercise-outfits.js?v=__BUILD__",
  "exercise-players.js?v=__BUILD__",
  "guide-parts.js?v=__BUILD__",
  "guides.css?v=__BUILD__",
  "rules-deck.js?v=__BUILD__",
  "score-desk.js?v=__BUILD__",
  "pool-svg.js?v=__BUILD__",
  "home-training.css?v=__BUILD__",
  "seasonal/narwhal.svg",
  "seasonal/narwhal-sash.svg",
  "seasonal/narwhal-crown.svg",
  "deck-timer.js?v=__BUILD__",
  "field-sources.js?v=__BUILD__",
  "guide-sources.js?v=__BUILD__",
  "sources.js?v=__BUILD__",
  "view-helpers.js?v=__BUILD__",
  "styles.css?v=__BUILD__",
  "icons/logo-light.png",
];
worker.addEventListener("install", (e) => {
  worker.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(OFFLINE_FILES)));
});
worker.addEventListener("activate", (e) =>
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== CACHE && name !== PREFS) await caches.delete(name);
    // Lets the browser ask for the page while this file starts up, so opening the app is no slower.
    await worker.registration.navigationPreload?.enable();
    await worker.clients.claim();
  })()));

async function offlinePage() {
  const page = await caches.match("offline.html");
  // Rebuilt, because Cloudflare redirects offline.html to /offline, and a browser refuses to open a page from an
  // answer that was redirected.
  return page ? new Response(await page.blob(), { headers: { "Content-Type": "text/html; charset=utf-8" } }) : null;
}
/** @param {FetchEvent} e */
async function openPage(e) {
  try {
    const res = (await e.preloadResponse) || await fetch(e.request);
    if (res && res.status >= 502) return (await offlinePage()) || res;
    return res;
  } catch (err) {
    const fallback = await offlinePage();
    if (fallback) return fallback;
    throw err;
  }
}
const STAMPED = CACHE !== "offline-__BUILD__";
const BUILD_TAG = CACHE.slice("offline-".length);

/** @param {Request} req */
async function cacheFirst(req) {
  const cached = await caches.match(req);
  if (cached) return cached;
  const res = await fetch(req);
  if (res && res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
  }
  return res;
}

worker.addEventListener("fetch", (e) => {
  if (e.request.mode === "navigate") return e.respondWith(openPage(e));
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return;
  // Stamped JS/CSS (?v=<build>) and version-pinned vendor bundles are immutable for this build.
  if (STAMPED && (url.searchParams.get("v") === BUILD_TAG || url.pathname.startsWith("/vendor/"))) {
    return e.respondWith(cacheFirst(e.request));
  }
  // The offline page's own files. When there is a connection the network answers first, as without this file.
  if (OFFLINE_FILES.some((f) => new URL(f, location.href).href === url.href)) {
    e.respondWith(
      fetch(e.request).then(
        async (res) => (res.status >= 502 ? (await caches.match(e.request)) || res : res),
        async () => (await caches.match(e.request)) || Response.error(),
      ),
    );
  }
});

worker.addEventListener("push", (e) => {
  /** @type {{ title?: string, body?: string, url?: string }} */
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch (_) {
    d = { body: e.data ? e.data.text() : "" };
  }
  e.waitUntil((async () => {
    const discreet = await caches.open(PREFS).then((c) => c.match(DISCREET_KEY)).catch(() => null);
    await worker.registration.showNotification(discreet ? "Practice update" : d.title || "SF Tsunami", {
      body: discreet ? "Open the app to see details." : d.body || "",
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
      data: { url: d.url || "/" },
    });
  })());
});

function safeNotificationUrl(raw, scope, origin) {
  try {
    const parsed = new URL(raw || "/", scope);
    if (parsed.origin === origin) return parsed.href;
  } catch (_) { /* fall back to app root */ }
  return new URL("/", scope).href;
}

worker.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = safeNotificationUrl(
    e.notification.data && e.notification.data.url,
    worker.registration.scope,
    worker.location.origin,
  );
  e.waitUntil((async () => {
    const open = await worker.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of open) {
      if (new URL(c.url).origin !== worker.location.origin) continue;
      await c.focus();
      if ("navigate" in c) await c.navigate(url).catch(() => {});
      return;
    }
    await worker.clients.openWindow(url);
  })());
});
