// Where Stripe sends payers back: the live site or a local copy they started from, otherwise SITE_URL.
import { assertEquals } from "jsr:@std/assert@1";
import { allowedOrigin, returnBase } from "../../supabase/functions/_shared/return_url.ts";
import { corsFor, json, sameToken, withCors } from "../../supabase/functions/_shared/http.ts";

const SITE = "https://app.tsunamipolo.org";
const OLD = "https://signup.tsunamipolo.org";

Deno.test("live site goes back to the live site", () => {
  assertEquals(returnBase(SITE, SITE), SITE);
  assertEquals(returnBase(`${SITE}/`, SITE), SITE);
});

Deno.test("local copies go back to themselves, any port", () => {
  assertEquals(returnBase("http://localhost:8080", SITE), "http://localhost:8080");
  assertEquals(returnBase("http://127.0.0.1:5173", SITE), "http://127.0.0.1:5173");
  assertEquals(returnBase("http://localhost", SITE), "http://localhost");
});

Deno.test("the old and new addresses both go back to themselves, whichever SITE_URL names", () => {
  for (const siteUrl of [SITE, OLD]) {
    assertEquals(returnBase(OLD, siteUrl), OLD);
    assertEquals(returnBase(SITE, siteUrl), SITE);
  }
});

Deno.test("staging does not trust the live addresses", () => {
  const staging = "https://staging.sf-tsunami-signup.pages.dev";
  assertEquals(returnBase(SITE, staging), staging);
  assertEquals(returnBase(OLD, staging), staging);
});

Deno.test("anything else falls back to SITE_URL", () => {
  for (
    const origin of [
      null,
      "",
      "null",
      "https://evil.example",
      "https://tsunami.pages.dev",
      "https://localhost:8080", // only plain http is a local copy
      "http://localhost.evil.example",
      "http://localhost:8080.evil.example",
      "http://localhost:8080/path",
      "https://app.tsunamipolo.org.evil.example",
      "https://signup.tsunamipolo.org.evil.example",
      "http://signup.tsunamipolo.org",
    ]
  ) {
    assertEquals(returnBase(origin, SITE), SITE, `origin ${origin}`);
  }
});

Deno.test("with SITE_URL still on localhost, the live site is not trusted yet", () => {
  assertEquals(returnBase(SITE, "http://localhost:8080"), "http://localhost:8080");
});

Deno.test("corsFor echoes allowed origins with Vary: Origin and omits wildcard for untrusted origins", () => {
  for (const origin of [SITE, OLD, "http://localhost:8000", "http://127.0.0.1:5173"]) {
    const req = new Request("https://example.test/fn", { headers: { Origin: origin } });
    const h = corsFor(req, SITE);
    assertEquals(h["Access-Control-Allow-Origin"], origin);
    assertEquals(h["Vary"], "Origin");
  }
  for (const origin of ["https://evil.example", "https://app.tsunamipolo.org.evil.example", ""]) {
    const req = new Request("https://example.test/fn", origin ? { headers: { Origin: origin } } : undefined);
    const h = corsFor(req, SITE);
    assertEquals(h["Access-Control-Allow-Origin"], undefined);
    assertEquals(h["Vary"], "Origin");
  }
  assertEquals(allowedOrigin(SITE, "https://staging.sf-tsunami-signup.pages.dev"), null);
});

Deno.test("withCors applies origin-scoped CORS headers onto any Response", () => {
  const okReq = new Request("https://example.test/fn", { headers: { Origin: SITE } });
  const okRes = withCors(okReq, json({ ok: true }), SITE);
  assertEquals(okRes.headers.get("Access-Control-Allow-Origin"), SITE);
  assertEquals(okRes.headers.get("Vary"), "Origin");

  const badReq = new Request("https://example.test/fn", { headers: { Origin: "https://evil.example" } });
  const badRes = withCors(badReq, json({ ok: true }), SITE);
  assertEquals(badRes.headers.get("Access-Control-Allow-Origin"), null);
  assertEquals(badRes.headers.get("Vary"), "Origin");
});

Deno.test("sameToken compares tokens in constant time and rejects empty or mismatched inputs", () => {
  assertEquals(sameToken("secret-123", "secret-123"), true);
  assertEquals(sameToken("", ""), false);
  assertEquals(sameToken("secret-123", ""), false);
  assertEquals(sameToken("secret-123", "secret-124"), false);
  assertEquals(sameToken("secret-123", "secret-12"), false);
});
