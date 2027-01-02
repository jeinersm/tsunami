# When something breaks

For the admins. Find what is wrong, do the numbered steps in order, and stop when it works. Alerts link here.

This page is public, so it holds no passwords, keys or names. Write down what happened somewhere private.

**You need:** Club tools as an admin, and sign-ins for [GitHub](https://github.com/tsunamipolo/tsunami),
[Supabase](https://supabase.com/dashboard/project/vpmfdpfyziyjyicebbcc), [Cloudflare](https://dash.cloudflare.com),
[Stripe](https://dashboard.stripe.com) and the club's Gmail account. Check that yours all work before you need them.

| What you see | Go to |
|---|---|
| The page doesn't load, or is blank | [The site is down](#the-site-is-down) |
| The page loads, but nobody can sign in or see practices | [Supabase is down or paused](#supabase-is-down-or-paused) |
| Paying or canceling fails, or someone paid and has no spot | [Payments are failing](#payments-are-failing) |
| Someone says they were charged twice | [A member was charged twice](#a-member-was-charged-twice) |
| Emails don't arrive, or land in spam | [Emails aren't arriving](#emails-arent-arriving) |
| It broke right after an update | [A bad update](#a-bad-update) |
| An admin or coach lost their phone, or someone may have their password | [A lost phone or stolen password](#a-lost-phone-or-stolen-password) |
| Records are gone or wrong for many people | [Data is lost](#data-is-lost) |
| The database is nearly full, or a nightly check failed | [Other alerts](#other-alerts) |

**If players could lose money or spots while you work it out,** pause first: Club tools, Setup, **Pause bookings and
payments**, with a short note. Players see the note and can still cancel. Payments already made are still recorded, and
nobody loses their spot. Turn it off when you are done.

## The site is down

1. Open <https://app.tsunamipolo.org> on a phone with Wi-Fi off. If it loads, the problem was your connection.
2. Check <https://www.cloudflarestatus.com>. If Cloudflare is down, wait. Tell players which practices are on.
3. In GitHub, Actions, look at the last **Deploy site to Cloudflare Pages** run. If the site broke after it, follow
   [A bad update](#a-bad-update).
4. If only our address fails, open Cloudflare, Workers & Pages, `sf-tsunami-signup`, **Custom domains**, and check that
   `app.tsunamipolo.org` says Active.

## Supabase is down or paused

1. Check <https://status.supabase.com>. If Supabase is down, wait. Nothing is lost: Stripe sends payment messages again.
2. Open the project in Supabase. If it is paused, press **Resume project** and wait a few minutes. Supabase emails the
   project's owner about a week before pausing one.
3. If it says the plan's limits were passed, see [Free plan limits](#free-plan-limits).
4. When it is back, start **Alerts** by hand in GitHub, Actions. It should say "Everything works."

## Payments are failing

1. Pause bookings and payments, unless it is one person's card. A declined card is between them and their bank.
2. Check <https://status.stripe.com>.
3. In Supabase, Edge Functions, open `create-checkout` (paying) or `stripe-webhook` (recording a payment), **Logs**. If
   the errors began with an update, follow [A bad update](#a-bad-update).
4. In Stripe, open the webhook endpoint and look at its recent deliveries. Failed ones can be sent again there. Sending
   one twice is safe: the app records each message once.
5. Refunds that didn't go through are in Club tools, Practices. They are tried again every hour, or press **Send
   refunds now**.
6. In Club tools, Reports, run the money check. It lists every difference between Stripe and the app.
7. When the list is empty, turn bookings back on.

## A member was charged twice

1. In Club tools, Payments, find their payments. Paying twice for one spot is refunded automatically, so one may already
   say Refunded.
2. If the app shows one payment, find the person in Stripe. One payment there too means their bank is showing a hold
   that will drop off in a few days. Tell them so.
3. If there really are two, press **Refund** on the extra one in Club tools. Refund it once, in one place.
4. If Stripe has a payment the app doesn't, run the money check in Reports, and don't refund until you know what it was
   for.
5. Tell the member the amount. Banks usually take 5 to 10 days to show a refund.

## Emails aren't arriving

**Spam, for one person:** ask them to mark one as not spam. In the app they can still see their spots and pay.

**Nobody gets them:**

1. In Supabase, SQL Editor, run this. It shows why:

   ```sql
   select created_at, attempts, last_error from public.email_outbox where sent_at is null order by id desc limit 5;
   ```

2. **A sign-in or password error:** Google turned off the app password. Sign in to the club's Gmail account, make a new
   app password, and put it in two places: Supabase, Edge Functions, Secrets, `SMTP_PASSWORD`; and Supabase,
   Authentication, the SMTP settings.
3. **Nothing has failed, but they wait:** the app stops at 400 emails a day, so that Gmail's limit of about 500 leaves
   room for sign-up emails. The rest go out as the day's count drops.
4. An email is tried 5 times and then given up on. Once it is fixed, tell anyone who missed one that mattered.

## A bad update

1. If money or spots are at risk, pause bookings and payments.
2. **To bring back the last good site now:** Cloudflare, Workers & Pages, `sf-tsunami-signup`, Deployments. On the last
   good production one, open the ⋯ menu and choose **Rollback to this deployment**.
3. **To undo the change properly:** in GitHub, open the merged pull request and look at its files.
   - **No file under `supabase/migrations/`:** press **Revert**, and merge the new pull request when its checks pass. The
     site and the Edge Functions then go back by themselves in about 10 minutes.
   - **A file under `supabase/migrations/`:** don't use Revert. It can't undo a database change, and it blocks every later
     update. Ask for a new migration that puts things back.
4. After a Cloudflare rollback, the next merge publishes the site again, so undo the change before merging anything else.

## A lost phone or stolen password

**Lost phone.** If it had no passcode, or may be unlocked, treat it as a stolen password too: it may still be signed in.
Otherwise:

1. Call the person, to be sure it is really them asking.
2. In Supabase, Authentication, Users, open their account and delete the authenticator factor.
3. They sign in on the new phone, change their password, and set up a new code in Club tools right away.

**Someone else may have the password.** Don't delete the authenticator factor yet. Without it, whoever has the password
could set up their own code.

1. If there is another admin, they take away the person's coach or admin role in Club tools, Members.
2. The person changes their password with **Forgot password** on the sign-in page. If their email account may be open to
   someone else, they secure that first.
3. They sign in and press **Sign out** under Account. It signs them out on every device.
4. Only then, if their phone is gone, delete the authenticator factor in Supabase, Authentication, Users.
5. In Club tools, Reports, Activity, look for refunds, role changes and exports they didn't make.
6. Give the role back.

**A secret key got out** (Stripe, Supabase, Gmail or GitHub): make a new one where it came from, put it where the old
one was used ([deployment.md](deployment.md) lists them), then turn the old one off. Deleting it from a chat or a file isn't
enough.

## Data is lost

1. Pause bookings and payments, and don't try to fix rows by hand.
2. Work out when it was last right. There is an encrypted backup of every night for 90 days.
3. Restore one into a **new** Supabase project by following [backups.md](backups.md), and compare before switching to it.
   Everything since that night has to be put back: Stripe has the payments.

## A player has a problem

The email says how many new cases there are and what kind. Open Club tools, Reports, Player problems and tap **I'm on it**
so that nobody else starts on the same one.

- **Asked for help:** the case shows the error they saw and how to reach them. Most refusals are a rule working as meant,
  such as an agreement they haven't accepted, so look at what the message asks for first. [coach-tools.md](coach-tools.md)
  says where each thing is changed.
- **Payment declined:** they got an email asking them to update their card, and Stripe usually tries again by itself. The case
  closes when it goes through. Payments shows when the next try is.
- **Refund sent back:** nobody has the money but the club. Refund it again from Payments, as account credit or to the card.
- **Reported:** there's no name unless they typed one. If it's a fault in the app, open a GitHub issue about the fault and
  leave the player out of it, because the repository is public.

Close the case with a few words on what was done. If [Claude gets the cases](claude-cases.md), its answer is advice: check it
before you act on it.

## Other alerts

- **The 5-minute check has stopped:** in the SQL Editor, this shows why:
  `select start_time, status, return_message from cron.job_run_details order by start_time desc limit 20;`
- **The app can't read from the database:** follow [Supabase is down or paused](#supabase-is-down-or-paused).
- **The money check found a difference:** Club tools, Reports lists each one. Fix it, or mark it as looked at.
- **The nightly money check hasn't run:** look at the `money-check` function's logs, then run it from Reports.
- **The app is failing on people's phones:** Club tools, Reports, Problems shows the errors. If they began with an
  update, follow [A bad update](#a-bad-update).
- **The nightly backup failed:** open the run in GitHub, Actions, then run it again by hand. If the database password
  changed, update the `SUPABASE_DB_URL` secret ([backups.md](backups.md)).
- **The nightly database check found a difference:** its GitHub issue names it, and
  [deployment.md](deployment.md#nightly-drift-check) says what each kind means.

## Free plan limits

The club stays on Supabase's Free plan ([decision 0007](decisions/0007-supabase-free-plan.md)). Read on December 24, 2026:

| Limit | The app's use | What warns us |
|---|---|---|
| Database: 500 MB, and staging may count towards it | 47 MB, plus 39 MB for staging | An alert at 400 MB |
| Edge Function calls: 500,000 a month | Scheduled jobs make about 9,000 with nothing to send, and can't pass about 96,000 | Supabase emails the owner |
| Data sent out: 5 GB a month | Not measured. The nightly backup is likely the largest part | Supabase emails the owner |
| Active accounts: 50,000 a month | 4 | Not needed |
| Gmail: about 500 emails a day | The app stops itself at 400 | An alert when emails wait 30 minutes |
| Pausing after a week with few requests | Players' visits count. In a quiet week the Alerts check asks the database something as a visitor does | Supabase emails the owner a week before; then Alerts |

Supabase gives one grace period before it restricts a project over a limit. **If the database is nearly full,** this shows
what is taking the space:

```sql
select oid::regclass as table, pg_size_pretty(pg_total_relation_size(oid)) as size
from pg_class where relkind = 'r' order by pg_total_relation_size(oid) desc limit 10;
```

Don't delete anything by hand. Shorten how long it is kept, in a migration (`prune_old_records`).
Usage so far this month is in Supabase, under the organization's **Usage** page.


## Staging canary

The nightly staging canary checks the app, the Stripe webhook’s signature requirement, and the staging money check.
Configure `STAGING_MONEY_CHECK_TOKEN` in GitHub Actions to enable the last probe. The workflow reports failures in a
staging canary issue. It sends neither real payments nor production email.
