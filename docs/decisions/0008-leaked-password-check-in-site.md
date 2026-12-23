# 0008. The leaked-password check runs in the site

**Decided:** December 22, 2026.

**Decision.** When someone sets, changes or resets a password, `site/password.js` checks it against HaveIBeenPwned's
list of breached passwords and refuses a match. It sends only the first 5 characters of the password's SHA-1 hash
(k-anonymity), never the password. If the list can't be reached, the password is allowed. Supabase itself enforces
the minimum length and a lowercase letter, an uppercase letter and a digit (set by James on Dec 22), and the site asks
for the same so players see our wording.

**Turned down.** Supabase's own leaked-password check: Pro only ([0007](0007-supabase-free-plan.md)).

**Why.** Most account takeovers use passwords leaked elsewhere. A free check in the site catches them for every player
who uses the app.

**What it costs.** Someone calling Supabase directly, not through the site, skips the leaked check (not the length or
character rules). Accepted: that person is choosing their own password for their own account.
