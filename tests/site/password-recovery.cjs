const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

// Exercise the vendored SDK. Stub HTTP responses only, so the SDK must preserve
// the browser's PKCE verifier and tell the app that the callback is a reset.
async function testPasswordRecovery(browser, origin, backend) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const user = {
    id: "2f9e58d2-cfc4-42bf-888e-804dbfb71f49", email: "reset@example.test",
    role: "authenticated", app_metadata: {}, user_metadata: {},
  };
  const password = "test-password-that-is-never-sent";
  const token = [{ alg: "HS256", typ: "JWT" }, {
    sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600, aal: "aal1", role: user.role,
  }].map(part => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".") + ".fixture";
  const session = {
    access_token: token, refresh_token: "fixture-refresh", token_type: "bearer", expires_in: 3600, user,
  };
  const callback = "local-recovery-fixture";
  let challenge, exchanged = false, savedPassword;
  try {
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) return route.continue();
      if (url.origin !== backend) return route.abort();

      const reply = json => route.fulfill({ json });
      if (url.pathname === "/auth/v1/recover") {
        const { email, code_challenge, code_challenge_method } = request.postDataJSON();
        assert.equal(email, user.email);
        assert.equal(code_challenge_method, "s256");
        assert.ok(code_challenge);
        challenge = code_challenge;
        return reply({});
      }
      if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
        const { auth_code, code_verifier } = request.postDataJSON();
        assert.equal(auth_code, callback);
        assert.equal(createHash("sha256").update(code_verifier).digest("base64url"), challenge);
        exchanged = true;
        return reply(session);
      }
      if (url.pathname === "/auth/v1/user") {
        if (request.method() === "PUT") savedPassword = request.postDataJSON().password;
        return reply(user);
      }
      return reply([]);
    });

    const page = await context.newPage();
    await page.goto(origin);
    await page.getByLabel("Email", { exact: true }).fill(user.email);
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await page.getByText("Check your email for a reset link.").waitFor();
    await page.goto(new URL("/?code=" + callback, origin).href);
    const dialog = page.locator("#modal");
    await dialog.getByRole("heading", { name: "Set a new password" }).waitFor({ timeout: 10000 });
    await dialog.getByLabel("New password", { exact: true }).fill(password);
    await dialog.getByRole("button", { name: "Save password", exact: true }).click();
    await page.getByText("Password saved.").waitFor();
    assert.ok(exchanged);
    assert.equal(savedPassword, password);
  } finally {
    await context.close();
  }
}

module.exports = { testPasswordRecovery };
