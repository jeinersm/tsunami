# 0005. The club Gmail account sends email

**Decided:** December 21, 2026.

**Decision.** Supabase Auth's sign-up and reset emails, and the app's own emails (waitlist spots, Pay links,
reminders, failed payments), go through Gmail SMTP from the club's Gmail account with an app password. The
`send-email` function uses port 465, because Supabase blocks outbound port 587.

**Turned down.**
- Supabase's built-in sender: only for Auth emails, limited to a few an hour, and not meant for production.
- A paid sending service (Resend, Postmark, SendGrid): a monthly cost or another account and domain setup, for a club
  that sends a few dozen emails a week. See [0007](0007-supabase-free-plan.md) on cost.

**Why.** Free, already owned by the club, and enough volume: Gmail allows about 500 a day, and the outbox caps the app
at 400 so sign-up emails always have room.

**What it costs.**
- Emails from a gmail.com address that sends automated mail land in spam. The fix planned for launch: send from a
  tsunamipolo.org mailbox in Google Workspace, with the DKIM key published (SPF and DMARC already are).
- A bot hammering "Forgot password" could use up the daily limit; see [0009](0009-no-captcha-yet.md).


### Optional provider for the app outbox

The Supabase Auth sender keeps its existing SMTP setup. To send app outbox email through Resend, verify the sending
domain in Resend and configure `RESEND_API_KEY` and `EMAIL_FROM` as Edge Function secrets. Test delivery from staging
before configuring production. With these values unset, the app outbox uses its existing SMTP settings.
