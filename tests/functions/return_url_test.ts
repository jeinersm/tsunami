// Where Stripe sends payers back: the live site or a local copy they started from, otherwise SITE_URL.
import { assertEquals } from "jsr:@std/assert@1";
import { returnBase } from "../../supabase/functions/_shared/return_url.ts";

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
