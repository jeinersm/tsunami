import { assertEquals } from "jsr:@std/assert@1";
import {
  applySavedTheme,
  applyTheme,
  isSunTheme,
  normalizeTheme,
  readTheme,
  saveTheme,
  THEME_KEY,
  toggleSunTheme,
} from "../../site/view-helpers.js";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeFakeRoot() {
  const attrs = new Map<string, string>();
  return {
    getAttribute: (k: string) => attrs.get(k) ?? null,
    setAttribute: (k: string, v: string) => {
      attrs.set(k, v);
    },
    removeAttribute: (k: string) => {
      attrs.delete(k);
    },
  };
}

Deno.test("theme helper persists sun/light/dark modes and clears attribute on auto", () => {
  const storage = makeMemoryStorage();
  const root = makeFakeRoot();

  assertEquals(normalizeTheme("sun"), "sun");
  assertEquals(normalizeTheme("bogus"), "auto");
  assertEquals(readTheme(storage), "auto");

  assertEquals(saveTheme("sun", storage, root), "sun");
  assertEquals(root.getAttribute("data-theme"), "sun");
  assertEquals(storage.getItem(THEME_KEY), "sun");
  assertEquals(isSunTheme(storage, root), true);

  assertEquals(toggleSunTheme(storage, root), "auto");
  assertEquals(root.getAttribute("data-theme"), null);
  assertEquals(storage.getItem(THEME_KEY), null);
  assertEquals(isSunTheme(storage, root), false);

  storage.setItem(THEME_KEY, "dark");
  assertEquals(applySavedTheme(storage, root), "dark");
  assertEquals(root.getAttribute("data-theme"), "dark");

  applyTheme("auto", root);
  assertEquals(root.getAttribute("data-theme"), null);
});

Deno.test("service worker notificationclick enforces same-origin URL validation", () => {
  const sw = Deno.readTextFileSync("site/sw.js");
  assertEquals(sw.includes("safeNotificationUrl"), true, "sw.js should use safeNotificationUrl");
  assertEquals(
    sw.includes("parsed.origin === origin"),
    true,
    "sw.js should enforce same-origin check before navigating or opening windows",
  );
});
