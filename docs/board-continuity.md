# Board Continuity & Non-Developer Handover

For the SF Tsunami Water Polo Board (President, Treasurer, Secretary, and incoming officers). This page is public, so it
holds no passwords, API keys, or personal names. Keep credentials and recovery codes in the club's shared password
manager.

The goal is simple: if the volunteer who built or maintains the app steps back, the club can keep practices running,
export every record, and hand operations to a new volunteer without using a terminal or writing code. The new volunteer
starts with the [maintainer guide](maintainer-guide.md).

## 1. Club-Owned Accounts Checklist

Verify once a year (at board transition) that every core service is owned by a club-controlled account or organization
with at least **two active board officers** having admin/owner access:

| Service | What it runs | Minimum board access |
|---|---|---|
| **GitHub** (`jeinersm/tsunami`) | App source code, automated tests, and nightly backups | 2 owners. A repository in one person's account can only have one, so this needs a GitHub organization |
| **Supabase** | Database (members, rosters, payments, plays) and Edge Functions | 2 organization owners |
| **Cloudflare** (`sf-tsunami-signup`, `app.tsunamipolo.org`) | Website hosting and DNS | 2 super admins |
| **Stripe** | Drop-in, membership, and tournament payments + bank payouts | Treasurer + 1 officer (Owner) |
| **Club Gmail account** | Transactional emails (confirmations, receipts, cancellations) | Secretary + 1 officer |
| **UptimeRobot** | Uptime monitoring and outage alerts | 2 board officers |
| **Shared Password Manager** | Master logins, 2FA recovery codes, and `BACKUP_PASSPHRASE` | President + Treasurer |

> **Important:** The nightly encrypted database backup (`docs/backups.md`) cannot be opened without `BACKUP_PASSPHRASE`.
> Confirm that at least two board officers can retrieve it from the club password manager.

## 2. Zero-CLI "Break Glass" Checklist

If no developer is available and something goes wrong with bookings or payments, any admin can do the following from a
phone or laptop browser:

1. **Pause bookings and payments safely:** Open **Coach tools → Setup → Pause bookings and payments**, add a short note
   (for example, *"Signups paused briefly — practices are still on at MLK Jr. Pool"*), and save. Existing spots stay
   intact and players can still cancel.
2. **Export full club records as CSV:** Open **Coach tools → Reports** (and **Members**) to download current rosters,
   memberships, payment history, and USA Water Polo status CSVs.
3. **Download the latest nightly database backup:** In GitHub, open **Actions → Nightly database backup**, click the
   most recent green run, and download the encrypted backup artifact (kept for 90 days).
4. **Check if a third-party service is down:** Follow the plain-English steps in [`docs/runbook.md`](runbook.md).
5. **Keep GitHub Actions alive during quiet periods:** GitHub disables scheduled workflows in public repositories after
   60 days without commits. If you receive an email about disabled workflows, open **Actions** in GitHub and click
   **Enable workflow** on **Nightly database backup**.

## 3. Annual Board Transition Checklist (15 Minutes)

Complete these steps whenever board officers rotate:

- [ ] Add incoming President, Treasurer, and Secretary to the shared password manager and remove outgoing officers'
      personal access where appropriate.
- [ ] Update **Admin** and **Coach** roles inside **Coach tools → Members** (and confirm every active admin has 2-step
      sign-in enabled).
- [ ] Update **Meet the board** in the app: take off anyone who has left, which deletes their photo, and add the new
      board members.
- [ ] Confirm **Stripe** bank account payouts and owner roles match the incoming Treasurer.
- [ ] Confirm **UptimeRobot** alert emails go to active officers (not a departed officer's personal email).
- [ ] Run **Actions → Nightly database backup → Run workflow** once and verify it finishes green.
- [ ] Confirm who owns the domain renewal for `tsunamipolo.org` and that auto-renew is enabled on a club payment method.
