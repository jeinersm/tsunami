// Six-digit authenticator codes (RFC 6238, SHA-1, 30 s), so the live tests can finish a coach's two-step sign-in.
// The test coach's secret comes from tests/live/accounts.py setup (out.json, mode 600); it is a throwaway test account.
const crypto = require("crypto");

function totp(secret, ms = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(ms / 30000)));
  const mac = crypto.createHmac("sha1", key).update(counter).digest();
  const o = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}

// After a coach signs in with a password: open Coach tools and enter the current code.
async function finishTwoStep(p, base, who) {
  if (!who.totp_secret) return;
  await p.goto(base + "/#coach");
  await p.getByLabel("6-digit code").waitFor({ timeout: 20000 });
  // Supabase refuses a code when the challenge and the verify reach it from different internet addresses, and this
  // test machine's address can change between requests. The app already asks again; if that still fails, wait for
  // the next code and try once more.
  for (let attempt = 1;; attempt++) {
    if (Date.now() % 30000 > 25000) await p.waitForTimeout(30000 - (Date.now() % 30000) + 500); // not at the end of a window
    await p.getByLabel("6-digit code").fill(totp(who.totp_secret));
    await p.getByRole("button", { name: "Open coach tools" }).click();
    // An admin gets the Coach tools menu; an attendance-only coach (024) gets the attendance page.
    const open = await p.getByRole("navigation", { name: "Coach tools" }).or(
      p.getByText("Rosters, with no-show marking, are under each practice"),
    )
      .first().waitFor({ timeout: 20000 }).then(() => true, () => false);
    if (open) return;
    if (attempt === 3) throw new Error("two-step sign-in did not open coach tools after 3 tries");
    await p.waitForTimeout(30000 - (Date.now() % 30000) + 500); // a new code, so a code is never sent twice
  }
}

module.exports = { totp, finishTwoStep };
