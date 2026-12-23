# 0009. No captcha until the logs show a need

**Decided:** December 22, 2026, by James.

**Decision.** No captcha on sign-up, sign-in or password reset for launch.

**Turned down, for now.** Cloudflare Turnstile. It is free, works on Supabase Free, and is usually invisible, but it
adds a step for members and something more to test, for a threat not yet seen (4 accounts, all confirmed).

**Why it is safe without one.**
- Supabase limits sign-in attempts per internet address, and the email rate limit (about 30 an hour) caps how many
  sign-up and reset emails a bot can trigger, protecting the Gmail sender ([0005](0005-gmail-sender.md)).
- A fake account can't book or pay without a confirmed email, a profile and a signed waiver.

**Revisit when** the sign-in logs show a burst of sign-ups or reset requests. Phase 4's alerts include that check;
then add Turnstile to the sign-up, sign-in and reset screens.
