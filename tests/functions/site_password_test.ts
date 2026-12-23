// site/password.js: the rules for a new password, and the leaked-password check (gold star plan F2).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { LEAKED, passwordProblem } from "../../site/password.js";

const sha1 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();

// A stand-in for api.pwnedpasswords.com that knows these passwords have leaked, and records what it was sent.
function pwnedList(leaked: string[], extra = "") {
  const sent: { url: string; padding: string | null }[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    sent.push({ url, padding: new Headers(init?.headers).get("Add-Padding") });
    const prefix = url.slice(-5);
    const lines = [];
    for (const p of leaked) {
      const h = await sha1(p);
      if (h.startsWith(prefix)) lines.push(h.slice(5) + ":42");
    }
    return new Response(lines.join("\r\n") + extra);
  };
  return { fetchImpl, sent };
}

Deno.test("a password shorter than the minimum is refused, without asking the leaked list", async () => {
  const { fetchImpl, sent } = pwnedList([]);
  assertEquals(await passwordProblem("abc12345", 10, { fetchImpl }), "Use a password of at least 10 characters.");
  assertEquals(sent.length, 0);
});

Deno.test("a password needs a lowercase letter, an uppercase letter and a number, as Supabase requires", async () => {
  const { fetchImpl, sent } = pwnedList([]);
  for (
    const pw of [
      "1234567890123",
      "no-numbers-here",
      "NoNumbersHereAtAll",
      "lowercase-only-7",
      "UPPERCASE-ONLY-7",
      "Éééééééééé1",
    ]
  ) {
    assertEquals(
      await passwordProblem(pw, 10, { fetchImpl }),
      "Use at least one lowercase letter, one uppercase letter and one number.",
      pw,
    );
  }
  assertEquals(sent.length, 0);
});

Deno.test("a leaked password is refused, and only the first 5 characters of its hash leave the browser, padded", async () => {
  const { fetchImpl, sent } = pwnedList(["Password1234"]);
  assertEquals(await passwordProblem("Password1234", 10, { fetchImpl }), LEAKED);
  const hash = await sha1("Password1234");
  assertEquals(sent, [{ url: "https://api.pwnedpasswords.com/range/" + hash.slice(0, 5), padding: "true" }]);
  assert(!sent[0].url.includes(hash.slice(5)));
});

Deno.test("a password not on the list is accepted, and a padding line with a count of 0 is not a match", async () => {
  const unknown = "Tsunami-river-7-otter";
  const { fetchImpl } = pwnedList(["Password1234"], "\r\n" + (await sha1(unknown)).slice(5) + ":0");
  assertEquals(await passwordProblem(unknown, 10, { fetchImpl }), null);
});

Deno.test("if the list can't be reached, answers with an error, or is slow, the password is accepted", async () => {
  const down = () => Promise.reject(new TypeError("Load failed"));
  assertEquals(await passwordProblem("Password1234", 10, { fetchImpl: down }), null);
  const failing = () => Promise.resolve(new Response("busy", { status: 503 }));
  assertEquals(await passwordProblem("Password1234", 10, { fetchImpl: failing }), null);
  const slow = (_url: string, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
  const started = Date.now();
  assertEquals(await passwordProblem("Password1234", 10, { fetchImpl: slow, timeoutMs: 50 }), null);
  assert(Date.now() - started < 2000);
});
