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
  if (Date.now() % 30000 > 25000) await p.waitForTimeout(30000 - (Date.now() % 30000) + 500);   // not at the end of a window
  await p.getByLabel("6-digit code").fill(totp(who.totp_secret));
  await p.getByRole("button", { name: "Open coach tools" }).click();
  await p.getByRole("navigation", { name: "Coach tools" }).waitFor({ timeout: 20000 });
}

module.exports = { totp, finishTwoStep };
