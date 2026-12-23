# TeamUp admin audit for SF Tsunami (December 14, 2026)

A read-only pass through every admin area of TeamUp, plus the club's Stripe account settings (read through the Stripe
connector), compared with what the new signup app does. Nothing was saved, changed or sent. No member data is in this
file: only counts and setting values. Discount code strings are left out because this repository is public.

"Decided" marks a difference James already settled (see `docs/business-rules.md`, decisions of Dec 12).

## 1. Settings and features

| Area | What | TeamUp value | New app | Difference |
|---|---|---|---|---|
| General | Time zone, currency | America/Los_Angeles, USD | Covered | |
| Registration | Booking opens | 7 days before (AGM and old Bootcamp: 365 days) | Covered | |
| Registration | Booking closes | **3 days after start** (AGM and old Bootcamp: at start) | Built (027–033, not live yet) | Players book themselves up to 3 days after a session starts (028; `late_booking_hours` in Setup). |
| Registration | Cancellation cut-off | 2 h before (AGM and old Bootcamp: 3 h); later is a late cancel with no refund | Covered | |
| Registration | Late-cancel message | "after the deadline… still counts against your membership… no refund" | Covered | |
| Waitlist | Automatic move-in | Until 3 h before start, for members with a valid membership | Covered | |
| Waitlist | Time to claim a spot | 30 min | Covered | |
| Waitlist | Size limit | None | Covered | |
| Waitlist | Waitlist position and attendee counts shown to players | Yes | Covered | |
| Waitlist | Quiet hours | 8 PM to 9 AM | Covered | |
| Limits | Per day or per week | None | Not needed | |
| Limits | Membership month | Calendar month | Covered | |
| Limits | No-shows count toward the 8 a month | Yes | Partly | Late cancels count in the new app; check that no-shows do too |
| Limits | Failed payment attempts before a membership stops working | **20** | Partly | Decided: cover stops at most 1 day after a failed renewal |
| Limits | Days before an unpaid offline membership is overdue | 5 | Not needed | |
| Practices | Tue/Thu at MLK Pool | Field 6:45–8:30 PM, limit 28; Goalie 7:00–8:30 PM, limit 4 | Covered | Decided: goalies start with field players |
| Practices | Saturday at CCSF | 12–2 PM, 28 field and 4 goalies, **ends Dec 19, 2026** | Covered | |
| Practices | Upcoming sessions | About 25 of each, including Dec 24 and Dec 31 | Covered | Check the holiday dates are wanted |
| Pricing | Drop-in | Field $10, Goalie $10, Drop-In type $10 | Covered | Decided: $15 in the new app. Goalie price still to confirm. |
| Olympic Club | Run as a TeamUp course | 14 field and 2 goalie spots, $10 (alternate price $20); Complimentary covers it | Partly | The new app has 13 spots and no separate goalie cap. Decided: $20, only Complimentary makes it free. |
| Bootcamp | Fundamentals with Coach Phil | $20 a session or 4-pack $65 | Covered | |
| Other types | Fog (everyone, $10), Fog Invitees (business only), Water Polo Bootcamp! (members only), AGM (free) | | Covered | "Business only" matches the invite-only option |
| Courses | Shareable registration link per course | Yes | Partly | Check that one practice can be linked directly |
| Venues | 7 saved | MLK Pool, CCSF, Laney College, Olympic Club, Koret (USF), Jean E Brink Pool, John Lum Architecture | Covered | Load all 7 |
| Age limits | | None | Not needed | |
| Memberships | Monthly | $45/month, cancel any time, 8 a month; covers Practice, Goalie, Drop-In, Fog | Covered | Decided: $60 in the new app |
| Memberships | Quarterly | $125 every 3 months, same terms | Covered | Decided: $165 |
| Memberships | Annual | $460 once, valid 365 days, 8 a month, no pro-rating | Covered | Decided: $600 |
| Memberships | Complimentary | $0/month, hidden, unlimited, covers every type | Covered | TeamUp lets a player buy it with the direct link; in the new app only staff set it |
| Memberships | Bootcamp 4-pack | $65, never expires, one purchase per customer, 4 uses | Built (027–033, not live yet) | Sold on the Account page, one per person per bootcamp; refunds are pro-rata (031). |
| Memberships | "Tsunami Member" and "Tsunami Waitlist" | Hidden $0 status markers with special prices | Not needed | Decided: not migrated |
| Memberships | Joining fee | None | Not needed | |
| Memberships | Pause (hold) and extend | Bulk tools; 38 holds in total, mostly 2022–2023, about 1 active now | Built (027–033, not live yet) | Admins pause a member between two dates; those days aren't covered and the renewal moves later (030). |
| Memberships | Count | 41 active (10 monthly, 10 quarterly, 13 annual, 4 pack, 2 Complimentary, 1 + 1 status); 18 bill through Stripe | Covered by the TeamUp import | See question 9 |
| Account credit | Credit on a customer's account | 61 entries in total, a few in 2025–2026 | Built (027–033, not live yet) | Admins add or remove credit, or refund as credit; TeamUp balances count; it pays for practices first (029). |
| Discounts | Board Discount 2026 | 50% off events, courses and memberships, until 12/31/2026, 65 uses | Covered | Ends in 17 days. Decided: hidden codes, never Olympic Club. |
| Discounts | Hardship Discount – Drop In | 50% off events and courses, until 12/31/2026, 101 uses | Covered | Ends in 17 days |
| Discounts | Uses allowed per customer | Unlimited (the setting exists) | Partly | The new app has a total usage limit; check whether it is per person |
| Extras | Gift cards, store, referrals, taxes, fees | None set up | Not needed | |
| Payments | Processor | Stripe, the club's own account; cards and wallets for everything | Covered | Same account |
| Payments | Statement descriptor | "TSUNAMI WATER POLO" (short form "TSUNAMI") | Covered | Stripe setting, kept with the same account |
| Payments | Payouts | Daily, 1 day after the charge | Covered | Stripe setting |
| Payments | Stripe account | Non-profit, US; ACH turned on; **no logo or colours**; dashboard time zone UTC | Partly | Checkout looks plain until branding is set. Stripe's own reports use UTC, not Pacific. |
| Payments | Stripe connector | Reaches only this club account, in test mode | Note | New-app test payments land in the club account's test mode, not a separate sandbox |
| Payments | Receipt note | "Hello Narwhal! If possible, we ask you use ACH to pay any invoices for memberships…" | Partly | ACH is offered first for memberships; the note itself isn't on receipts |
| Payments | Failed invoices | 60 open, mostly 2022–2025, about 2 in 2026 | Not needed | An old backlog. Decided: clean up, don't migrate. |
| Payments | Open invoices, offline payments, offline refunds, retries | All 0 | Covered | |
| Payments | Prices shown | Including taxes and fees (there are none) | Not needed | |
| Customers | Required fields | Phone, Gender (Woman / Transgender / Man / Non-binary / Prefer not to answer; choices may be split wrongly), Pronouns (she/he/they/other), Address, Date of birth, Emergency contact name, phone and relationship, USAWP # | Covered | TeamUp has no USAWP expiry field; check the new app asks for emergency relationship |
| Customers | Unused fields | Gender (binary), Marketing preference (opt-out) | Not needed | |
| Customers | Issue types | Medical Issues, General Notes, Allergies | Built (027–033, not live yet) | Medical notes, allergies, and a staff-only note per member (027). |
| Customers | Family accounts | On: optional, with family managers | Not needed | Decided: no family accounts |
| Customers | Statuses | Inactive after 192 days (334 of 479 customers); "New" and "Slipping Away" off | Partly | The members list filters may cover this |
| Customers | List filters | Membership, failed payments, registration blocked, account claimed, last or next booking, total bookings, total spend, has issues | Covered | |
| Customers | Unclaimed accounts | Many imported customers never claimed their TeamUp account | Covered | The TeamUp import links people by email |
| Agreements | Required before any booking or membership | "Vaccine Requirement + COVID Rules", "SF Tsunami Code of Conduct", "USAWP Membership + COVID Waiver" (about 300 signatures each) | Covered | Decided: COVID and vaccine waivers retired |
| Agreements | Policies (terms, privacy) | None | Not needed | A privacy policy draft exists for the new app |
| Agreements | Liability waiver | None | Draft | `docs/waiver-draft.md`, for legal review; publish as version 2 of the USA Water Polo agreement. See section 3. |
| Emails to players | Sender | "SF Tsunami Water Polo"; reply-to is the club's Gmail | Partly | Choose for the new email provider |
| Emails to players | Turned on | Booking confirmation; cancel and removed by staff; all waitlist emails (joined, removed, auto-added, reserved, can't join, expired); session changed or cancelled; course emails; receipt; signup welcome; membership thank-you; membership expiring 5 days before; failed payment; card needed; missing forms reminder (once) | Partly | Emails are queued, not sent yet |
| Emails to players | Off or empty | Reminders before practice, birthday, slipping away, low pack, penalty emails, SMS (not enabled) | Not needed | There are no reminders today |
| Emails to staff | Alerts to the club login | On: new customer, form submitted, every booking, every cancellation, course bookings, membership bought, upgraded or cancelled, first failed payment, before and after practice, birthday, slipping away. Off: profile changes. | Partly | The new app has an activity log and a failed-payments list, but no staff emails. Only the club login's settings were visible. |
| Staff | Roles | 1 owner (the club's shared login), 9 admins with every permission (1 also an instructor), 2 limited to "Manage Attendances" | Covered | Admin (everything) and coach (rosters, check-in, teams, no-shows, walk-ins as owing); live since Dec 15 (023–026). |
| Staff | Permissions TeamUp gives separately | Revenue, Customers, Customer Payments, Discount Codes, Store, Customer Site, On Demand, Point of Sale, CRM, Manage Sessions, Manage Attendances | Covered | Admin and coach levels, live since Dec 15 |
| Staff | Session page | Who's coming, with the membership each used and their attended and booked totals; sort by fewest or most visits; add an existing or new person; session note; download the list; copy attendee emails; share link; edit or cancel | Partly | Check the roster download and copying emails |
| Staff | Check-in | Facility check-in not in use; attendance is marked on the session page | Covered | Check-in screen at the pool with self check-in code, teams and end-of-practice no-shows; live since Dec 15 (026). |
| Reports | Bookings | All Attendances, All Events, Practice Session Attendances | Covered | Attendance trends |
| Reports | Money | Invoices, Line Items, Item Summary, Invoice Transactions, Payments, Payouts, **Upcoming Billing** | Built (027–033, not live yet) | Treasurer reports and the CSV cover payments; payouts are in Stripe. Reports > Members lists renewals in the next 30 days with amounts (032). |
| Reports | Members | All Customer Memberships, Membership Holds, Account Credit History, All Customers, Profile Changes, Slipping Away, Birthdays | Built (027–033, not live yet) | Reports > Members: renewals, birthdays (no year), account credit balances, pauses (032). |
| Reports | Other | Discount Code Uses, Signed Waivers, Instructor Hours and Pay Rates, Penalties, Referrals, Reviews, SMS, Store, Gift Cards, On Demand | Covered or Not needed | Code use counts and agreement versions are covered; the rest aren't used |
| Reports | Dashboard | Revenue, bookings, new accounts, active memberships by type, upcoming birthdays, new vs returning, monthly AI report (beta) | Partly | Probably not needed beyond the treasurer reports |
| Public side | TeamUp customer site | No logo; Schedule, Memberships, Practices and Forms & Waivers tabs; list view; not embedded anywhere | Covered | |
| Public side | TeamUp Members phone app | Included: book, manage memberships, **push alert when a waitlist spot opens** | Built (027–033, not live yet) | Phone alerts (Web Push) from the home-screen app when a spot opens, a practice is cancelled or moved, or a payment needs the player (033). Needs VAPID keys. |
| Public side | tsunamipolo.org | No TeamUp link. Calendar page embeds a Google Calendar and says Tuesday is 7:00–8:30. New Players and FAQ link to a "Join Tsunami" Google Form. | Not needed | Add the app link at launch, and fix whichever Tuesday time is wrong (TeamUp says 6:45) |
| Integrations | Zapier, Mailchimp, Google Analytics, calendar feeds | None connected | Not needed | |
| Not in use | Appointments, rentals, recurring reservations, on-demand video, store, gift cards, SMS, penalties, review requests, lead capture, referrals | | Not needed | |

## 2. Missing and Partly items, most important first

1. **No alerts until emails go live.** TeamUp sends players emails and phone-app pushes for bookings, waitlist spots,
   cancellations and receipts, and emails the club about every booking, cancellation and membership change. With
   nothing sent, people on a waitlist miss open spots. (Built: phone alerts for the important ones, 033, not live yet;
   email still to set up.)
2. **Booking after a session starts.** In TeamUp a player can book up to 3 days after start; in the new app only staff
   can add them. (Built: 028, not live yet.)
3. **Coach access is all or nothing.** Two people today manage attendance without seeing payments. (Done: the coach
   level, live since Dec 15.)
4. **Olympic Club spots.** TeamUp has 14 field and 2 goalie spots, not 13.
5. **Price changes.** Drop-in goes from $10 to $15 and memberships from $45/$125/$460 to $60/$165/$600. Decided, but
   every player will notice; worth announcing.
6. **Account credit.** Used now and then. (Built: 029, not live yet.)
7. **Membership pause.** One hold is active now; mostly used in 2022–2023. (Built: 030, not live yet.)
8. **Stripe branding.** No logo or colours, so Checkout looks generic. Use Tsunami's own branding.
9. **Liability waiver.** None exists in TeamUp. (Drafted: `docs/waiver-draft.md`, for legal review.)
10. **Smaller ones:** one bootcamp pack per person, per-person code limits, no-shows counting toward the monthly limit,
    separate medical, allergy and general notes, the ACH note on receipts, sender name and reply-to, roster download
    and copying emails, a renewal forecast, staff email alerts, direct links to one practice. (Built, not live yet: the
    bootcamp pack limit, separate notes, roster download and copy emails, and the renewal forecast, in 027, 031 and 032.)

## 3. Liability waiver

There is none in TeamUp, active or archived. The only legal text points to USA Water Polo's own COVID release (a
linked PDF). The club needs its own text before launch. USA Water Polo has no club template. An original
plain-language draft is in `docs/waiver-draft.md`, with the questions for a legal reviewer (insurance, California law,
adults only); it goes into the app as version 2 of the USA Water Polo agreement, with no code change.

## 4. Questions to answer before launch

1. Should players be able to book themselves after a session has started, and for how long? (Dec 15: yes, 3 days
   as in TeamUp; built in 028.)
2. Olympic Club: 13 or 14 field spots, and a cap of 2 goalies?
3. Goalie drop-in price: $15 like field players, $10, or free?
4. Should the club inbox get emails about bookings, cancellations and membership changes, or is the activity log
   enough?
5. Account credit: are there balances to carry over, and should a refund ever become credit? (Dec 15: built in 029;
   TeamUp balances carry over and admins can refund as credit.)
6. Membership pause: needed at launch, or handled by cancelling and rejoining? (Dec 15: needed; built in 030.)
7. Renew the two discount codes for 2027? Both end Dec 31.
8. Saturday CCSF practices end Dec 19. Continue in 2027? Keep the Dec 24 and Dec 31 practices?
9. The 18 memberships TeamUp bills through Stripe: how do those members move to the new app's billing without being
   charged twice?
10. Tuesday start: 6:45 as in TeamUp, or 7:00 as on the website?
11. Sender name and reply-to for the new emails: keep "SF Tsunami Water Polo" and the club's Gmail?
12. Liability waiver: who writes the text? (Dec 15: draft in `docs/waiver-draft.md`; needs a legal review.)

Already decided (no answer needed): failed renewals stop cover after at most 1 day; no family accounts; COVID and
vaccine waivers retired; "Tsunami Member" and "Tsunami Waitlist" not migrated; the long-failing memberships are cleaned
up rather than moved; new prices as listed above.
