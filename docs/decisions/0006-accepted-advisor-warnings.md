# 0006. Three Supabase advisor warnings are accepted

**Decided:** December 22, 2026.

Supabase's security and performance advisors list these. Each is kept on purpose.

1. **Two views read with full rights** (`practice_roster`, `practice_signup_counts`, "security definer view").
   Players may see first names on a practice roster and how many spots are taken, but row policies only let them read
   their own signups, so a view with the caller's rights would show an empty roster. Signed-out visitors cannot read
   either view, and a test keeps it that way. Since 20261229210000 `practice_roster` applies the club's choice of who
   sees names itself (`roster_access()`), so it returns only the rows the caller may see. Nothing private (email, phone, medical notes) is in them.
2. **`pg_net` is in the `public` schema.** Supabase installed it there; moving it would break the scheduled jobs that
   call Edge Functions through it.
3. **About 25 "unused" indexes.** Each is on a foreign key. They are unused only because there are a handful of real
   members so far; deleting them would bring back the "unindexed foreign key" warnings fixed in Phase 1.

**Revisit when** Supabase changes how it installs `pg_net`, or a view gains a column that is not safe for every
signed-in player.
