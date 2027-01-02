# Business rules

What the app does and why, as James decided it. The rules themselves are database functions
(see [architecture.md](architecture.md)); this page is the reference for what they should do. Moved here from README.md
on Dec 22, 2026, without changes to the wording.

## Booking, waitlist and refunds in brief

Signup flow: tapping Field or Goalies calls `claim_spot`. If the database says `pending`, the spot is held for 35
minutes and the player goes straight to Stripe Checkout. `confirmed` (membership, Complimentary, a credit or a $0
practice) needs no payment. `waitlist` shows their place. Signups open 7 days before. When a spot opens more than 3
hours before the start, the next waitlisted member whose membership covers it is signed up automatically; otherwise the
next person gets 30 minutes to claim it (and pay), with a "A spot opened" banner. From 8 PM to 9 AM claim windows and
cancel cutoffs stop counting. In the last 3 hours each turn is 15 minutes, and in the last 30 minutes the spot goes to
the first person to claim it. Unpaid holds are released by a cron job every minute. If a payment arrives after the
spot is gone, the webhook refunds it in full automatically.

Refunds when a player cancels (TeamUp's rule, Dec 12; set in Club tools, Setup, and locked on a practice once anyone
signs up):
- **2 hours** or more before: full refund. Members get the practice back.
- Later: a late cancel with no refund. For members it counts against their 8 practices that month.
- A coach removing someone, or canceling the practice, always refunds in full. Events can be set to "No refunds".
- A refund that doesn't go through is tried again every hour, without refunding twice. Until then it is listed under
  Club tools, Practices, Needs attention.
- Stripe can also take back a refund it accepted, up to 30 days later (a closed card, for example). The app then stops
  showing it as refunded and lists it under Reports, Problems. It isn't sent to the same card again by itself: an admin
  refunds it from Payments, as account credit or to the card.

## James's decisions, Dec 12 2026

These replace earlier answers where they differ.

Goal: copy TeamUp's behavior, plus better options for coaches to change how practices are set up. **All built and
deployed by Dec 13** except where marked; later answers from James are noted inline.

Pricing and plans
- Pricing as agreed (drop-in $15, Monthly $60, Quarterly $165, Annual $600). **Olympic Club** is not part of any paid
  membership and stays **$20**.
- Paid memberships (monthly, quarterly, annual): 8 practices a month, **practices only**.
- **Complimentary** plan, as in TeamUp, current members kept on it: financial aid on request, $0; only coaches assign it;
  hidden from the plans players can buy; covers unlimited practices, Olympic Club and bootcamps, all free. It is the only
  thing that makes Olympic Club free.
- **Tiers off for now.** An admin can turn them on in Setup, Features (`tiers`). When added (including a future Comp tier) they only control who can sign up or get early
  access; they never cover fees. TeamUp's "Tsunami Member" and "Tsunami Waitlist" ($0 tags) are not migrated.

Cancellations and refunds (replaces 24 h full / 50% / 3 h)
- TeamUp rule: canceling **2 h or more** before start is a full refund; later is a late cancel with no refund.
- A member's late cancel counts against their 8 practices a month.

Waitlist and sign-up timing (TeamUp defaults; coaches can change each in Setup)
- Sign-ups open **7 days** before start, for everyone (replaces 14 days).
- A spot opening **more than 3 h** before start: the next waitlisted member with a valid membership (practices left this
  month, or Complimentary) is signed up automatically.
- Anyone who has to pay gets **30 minutes** to claim and pay (replaces the 2-hour hold).
- **8 PM to 9 AM**: those 30 minutes and cancel cutoffs stop counting.
- **Last 3 h** before start (James, Dec 30): the next person gets **15 minutes**, at any time of day. An offer made earlier
  ends when the last 3 hours begin, so nobody holds a Friday night spot into Saturday morning.
- **Last 30 minutes** before start (James, Dec 30): the first person to claim an open spot gets it. Everyone waiting is told
  once each time a spot opens. Example for a 10 AM practice: turns of 15 minutes from 7:00 to 9:30, then first to claim.
- Each promotion sends an email with a link to the practice.

Practices
- A coach can say what kind of practice it is: any of Foundations, Skills, Conditioning and Scrimmage. The card shows them. Admins set them on the practice, coaches in its plan.
- Practice reminders: each player picks 2, 4, 12, 24 or 48 hours before, or off (the default), for every practice they have
  a spot in. It is a notification if theirs are on, otherwise an email.
- Club news (James, Dec 30; built in 20270106236000): players can ask to hear about tournaments (a new one, or spots
  opening), team events, and schedule changes. All three start off, and are changed on Account, or on the Tournaments and
  Team events pages. Schedule changes are practices added, canceled or moved, but not another week of the usual schedule
  (the same pool and time a week before or after). A message goes out once nothing has changed for 15 minutes (an hour at
  most), between 9 AM and 9 PM Pacific, with everything in one. Players aren't told about a practice they can't join, or
  one where they have a spot, because that has its own message. Anyone who said they're interested in a tournament hears
  when its spots open, whatever they chose here.
  - The first time someone books and has asked for no news, "You're in!" asks once whether they'd like news about
    tournaments and socials (James, Dec 31). Yes turns on tournaments and team events. The phone remembers that it asked.
- Goalie calls (James, Dec 31; built in 20270107130000): players can ask to hear when a practice needs a goalie. From noon
  the day before until three hours before it starts, a practice with fewer than two goalies asks once, between 9 AM and
  9 PM Pacific. It goes to players who turned it on, can book it and have no place there.
- Going easy (James, Dec 31; built in 20270107130000): a player with a spot can say no shooting, no contact or legs only.
  Only they and staff see it, at check-in. The app doesn't ask why, and deletes it the night after.
- Someone to walk in with (James, Dec 31; built in 20270107130000): a newcomer can ask, which also tells everyone going
  that it's their first practice. One teammate who's going can offer, and the newcomer sees their name. If that teammate
  changes their mind or gives up their spot, the newcomer hears and it opens again.
- First practice message (built in 20270106200000): an email the day before someone's first practice, or within minutes
  if they book later than that, unless it starts within the hour. It has the pool, its notes, who is leading and what the
  first ten minutes are like. Not for staff, someone marked as not new, or a member brought over from TeamUp. Default rule:
  it has no switch, and nobody can turn it off for themselves.
- Same time next week (`site/practices-view.js`): for a day after a practice, the player is offered the one a week later at
  the same pool and time, if it is open and has room. With nothing to pay, one tap books it.
- Visitor letters (built in 20270106220000): staff make a link for one upcoming practice that everyone can book. Anyone
  with the link sees the time, pool, price and who will meet them, until a day after practice. Letters are deleted 30 days
  after the practice, or when the writer closes their account.
- Thanking visitors (built in 20270106233000): in the 30 days after a practice, staff can turn its letters into a
  thank-you, with a note and an invitation to one upcoming tournament. The same link shows it until those 30 days are up.
- First spot (built in 20270106230000; James, Dec 30): someone who hasn't been to a practice yet can hold one spot with
  their name, phone number and emergency contact. Before they get in the water they need both agreements, their confirmed
  details and a USA Water Polo membership that covers the day (a trial counts). Until then nobody can check them in or add
  them as a walk-in, coaches and admins included. A second booking needs everything first. Nothing changes for players who
  have been before, and after their first check-in it doesn't ask again. The app can't look up a membership, so it goes by the number and date the player gives.
- Asking the host (built in 20270106232000): a week after a new player's first practice, if they haven't been back, their
  host gets an email and answers on Schedule. Admins see the answer in the new player waitlist.
- Injured players (built in 20270106231000): someone who answers a check-in with "injured" is asked whether they'd like to
  come to socials. Coaches see a yes in the check-in radar.
- Goalies and field players start at the same time (drop the "Goalies start 7:00 PM" note).
- Coaches can add or charge someone after a practice has happened.
- Payment agreement (James, Dec 31; built in 20270107010000): players agree when they join to sign up and pay for what they
  come to, and that Tsunami can charge their saved card for what they owe if they come without signing up. It is a versioned
  agreement, so the app keeps who agreed, when and to which words, and its published text can't be edited, only replaced by
  a new version. New players must agree before their second booking. Current players can agree on their Account page if
  they like, and nothing waits for it (James, Dec 31: "Current players I don't want to force to do this right away"), until
  the day an admin sets in Setup, Agreements (`settings.payment_agreement_all_from`, empty for now). A current player had
  an account before the agreement came out, is connected to their TeamUp record, or was marked as not a new player on the
  Members page. Someone who turned on the setting it replaced keeps it, and can turn it off. When agreeing is required, it
  only holds up the next booking or tournament: spots and waitlist places stay, and players can still cancel, pay and be
  checked in or added as a walk-in. Nobody's card is charged this way until they agree, and an admin still presses the
  button each time. Without a saved card, or without
  agreeing, they get an email with a link to pay. A player can take the agreement back on their Account page (card network
  rules). A new player then needs to agree again before the next booking.

Discount codes (replace TeamUp's board and hardship 50% codes)
- Hidden codes. A player saves their code once, on their Account page, and it is used for whatever it covers while it
  lasts; paying for a practice never asks for one (James, Dec 23). Each code: % off, valid dates, usage limit (unlimited
  allowed), and the purchases it applies to. Coaches see how many times each was used.
- Apply to drop-in practice payments and memberships, never Olympic Club.
- Memberships: the discount applies to every renewal while the code is live. When it stops being live: don't renew (the
  membership ends at the close of its paid period); email the member 7 days before and when it ends, telling them to
  renew in the app at full price or with a new code. Annual plan: one payment, discounted once.
- Later answer: the first email goes **14 days** before, not 7; an early renewal starts when the current membership ends.

Agreements and profile
- Required before booking (a first spot is the exception, see Practices): the code of conduct, the
  payment agreement and a USA Water Polo / liability waiver, all versioned. Privacy policy optional. COVID and vaccine waivers retired.
- Waiver (James, Dec 31; built in 20270107190000): an agreement of its own. Nobody sees it until an admin publishes its
  text in Setup, Agreements, and a lawyer approves that text first. Then everyone signs before their next booking or
  tournament, and a new player before they get in the water. Spots people already have stay. The whole text is open on the
  Account page, and a player checks each statement and types the name they go by; it is never compared with their legal
  name. They get the text by email. The published words can't be edited, only replaced by a new version, which asks
  everyone to sign again unless the admin unchecks that. Only the player and admins can read a signature
  (`waiver_signatures`), and admins can download them all. Signatures are deleted 3 years after an account closes.
- Collect gender, pronouns, address and medical notes (coaches only). Later answer: **no family accounts**. USA Water
  Polo number and expiry are required; an expiry before a session warns but never blocks. The USA Water Polo agreement is live (version 2 asks whether the player has a membership or a trial).

Payments
- Encourage the cheapest method. ACH bank debit for memberships, shown first (about 0.8% vs 2.9% + 30 cents; roughly
  $400 a year if all current members switched). Cards for single practices (ACH takes about 4 days; a failed ACH payment
  costs $4). Annual plan as a single payment (avoids Stripe Billing's 0.7%).
- Done Dec 13: practice and event Checkout takes cards and no slow bank debits (Link was hidden Dec 13 and allowed again
  Dec 15, once Stripe confirmed its bank option clears at once); membership Checkout offers ACH and cards; an
  ACH subscription through Checkout was tested in test mode and works (`tests/live/stripe_live.cjs`, step I).

Failed renewals
- Stripe retries a failed renewal for about 1 to 2 weeks, then cancels. Coverage stops at most 1 day after a failure and
  comes back if a retry succeeds. The member gets an email with a link to update their card. Coaches get a
  failed-payments list (member, plan, amount, date failed, retry status).

Migration from TeamUp
- Move Complimentary members over as they are. Don't migrate the 3 memberships that have been failing for years (clean
  them up first) or the "Tsunami Member" / "Tsunami Waitlist" tags.

## Rules encoded in the database (do not re-implement in the client)

- **Adults only** (James, Dec 24 2026). A player can't save a birthday under 18. If one came in with an import, they
  can't book, be added at the pool, or buy a membership or pack until it's corrected. A membership they already have
  goes on, and an admin decides what to do about it.
- **Practice plans** (`coach_save_plan`, `my_plays`; the `practice_plans` switch in Setup, Features, on to start with):
  coaches and admins plan a practice with plays, up to 8 sets and drills, up to 3 focus skills and a note. Each set, drill or play can have a time, 1 to
  180 minutes. The first choice is announcements and stretching, and every starter plan begins with it: 5 minutes before a 10-minute
  chalk talk, or 15 without one. The announcements themselves go in the note. Next are Train at home's pool deck warm-up and stretch, Bend and Snap and Wring
  Out, which open there. The older dryland sets stay in plans that have one. A coach can start from a starter plan (`STARTERS` in `site/pdc-practices.js`) or copy the plan of another
  practice (`coach_other_plans`, the latest 30). Once a practice has started, a coach can mark how long each part took or
  that it was skipped (`coach_save_plan_times`). A copy starts with those times. A skipped part stays in the copy with its
  planned time. The starter plans follow the PDC's own practices: seven from the PDC, and seven drafts that say so until
  the PDC checks them. Each fits 105 minutes, announcements and chalk talk included. Coaches can copy a saved plan as a WhatsApp message.
  While someone builds a plan, `PLAN_NOTES` shows what other teams and studies found beside the part it's about, each with
  its source (James, Jan 2 2027). A note says what was found and doesn't tell people what to do.
  Players never see the marked times. Anyone signed
  in sees the plan until a day after the practice, except its plays, which follow the rule below. During that day, players
  who had a confirmed spot and weren't marked a no-show are asked to rate the focus skills they haven't rated since the
  practice started.
- **Past practice plans** (`past_practice_plans`; James, Dec 31 2026): once a practice is over, whoever can see plays can
  search its plan. It has the skills, sets, drills, plays, planned minutes and the note for players. It leaves out the
  pool's notes, who led it, who came and how long each part took. Canceled practices aren't listed. Nothing deletes a
  plan. It keeps only the ids of its parts, so an old plan shows each drill, skill and play as it is now, and a play that
  was removed from the playbook leaves it.
- **Past team news** (`past_team_news`; James, Dec 31 2026): the day after an announcement's last day, it moves from Team
  news to Past team news, which anyone signed in can search. Whoever posts one can keep it out. The PDC and admins can
  hide one, show it again (`coach_keep_team_news`) or remove it for good. Nothing else deletes them. Announcements posted
  before this existed stay hidden, because they were written to disappear. The same page has the board's monthly
  newsletters, which name many teammates, so only players who have been to a practice see those. A newsletter never shows in Team news.
  Their pictures (`news_pictures`) follow the same rule. They are kept in the database, so no web address opens one, and
  the PDC and admins can take one down (`coach_remove_news_picture`). Team news shows one of them as a look back
  (`look-back.js`), which changes each week and comes from the same month of an earlier year when there is one.
- **Searching** (James, Dec 31 2026): every search forgives a typo. Past practice plans, Past team news and Setup also find
  other words for the same thing: "man-up" finds 6-on-5 and "fee" finds price. The list of those words is at the top of
  `site/search-words.js`. A search for a person never uses that list. It shows similar names only when nobody matches
  exactly, under a line that says so, so nobody opens the wrong person. An email or a number has to match.
  Search for the whole app (`#search`, the magnifying glass at the top) finds only what the person could open anyway,
  because it asks the database the same questions the pages do. Players can't find each other with it, whatever the roster
  setting. Admins find members by name. Nothing records what people search for.
- **Season plan** (`coach_season_plan`, `coach_save_season_month`): coaches and admins plan each month of a calendar year
  with a focus (`monthly_focus`, which players with a spot see on their practice), up to 6 skills and a note only coaches
  see. `coach_team_skills` adds up how players who came in the last 90 days rate themselves. It returns totals, and only
  for a skill at least 5 of them have rated. `month_focus` gives anyone signed in this month's focus and skills, without
  the note, for the two matching exercises in the at-home program.
- **Checked by Tsunami** (`coach_read_marks`, `coach_set_read`): coaches and admins mark the starter plans, sets, drills,
  scrimmage rules, at-home exercises, classes and the 12-week program as read. Everyone signed in sees "Checked by Tsunami".
  The database keeps a fingerprint of the text (`site/coach-reads.js`), so the mark goes away when the text changes. Plans
  a coach wrote have no mark, and neither does the section for trans and nonbinary players, which a clinician and
  teammates should read.
- **Plays** (`my_plays`, `play_details`): coaches and admins after two-step sign-in, and players who have been to a
  practice here or in TeamUp (James, Dec 25 2026). It counts as for the season below. Not a blocked player, and not
  someone with only an account: anyone can make one, other teams included.
- **Suggesting a play** (20270107160000, James Dec 31): anyone who can see plays can draw one and send it to the PDC
  (`suggest_play`), with up to 5 waiting at a time. They can change it or take it back until it's answered. Coaches and
  admins get a phone alert, and add it or say why not (`coach_answer_play`). The player gets an email either way. An
  added play shows their first name and last initial, unless they asked to leave it off. Answers are deleted after a
  year. The play stays.
- **Teaching one thing** (20270107160000, James Dec 31): a player who marks a skill Comfortable, and has been to a
  practice, can offer to help with it at a practice they have a spot in (`offer_skill`), one skill for each practice.
  Players see it on the skills checklist and the practice's plan. The name shows only to people who can see that
  practice's roster. Others learn that someone can help, and when (`skill_helpers`). The offer goes when they give up the
  spot or change the mark, and is deleted 7 days after the practice.
- **Watch one thing for me** (20270107210000, James Jan 1 2027): a player asks one teammate going to the same practice to
  watch one thing (`ask_to_watch`). They need a spot in it, and can only pick names they can see on its roster. One for
  each practice, and nobody is asked by more than two people at the same one. The teammate says yes or not this time
  (`answer_watch`), and from when practice starts writes what they saw (`tell_watched`). Only the two of them can read it
  (`my_watches`). Deleted 14 days after the practice, or a year after it once they've written.
- **Weekly challenge** (20270107210000, James Jan 1 2027): ten plays from Two seconds, the same for everyone from Monday to
  Sunday, Pacific time. It opens after a first practice, and the first score of the week counts (`save_challenge`). The app
  counts it, so it's for fun and nothing depends on it. A name and score are on the list only when the player chose that
  (`show_challenge`), and only players who have been to a practice see the list (`challenge_board`). Deleted after 60 days.
- **Swim to San Diego Pride** (20270107325000, James Jan 1 2027): from January 1 to July 18, 2027, each person who comes to a
  practice counts as 700 yards (`san_diego_swim`), in the app or in TeamUp, each once. Team events don't count. 700 is an
  estimate of the warm-up, the swim set and the scrimmage. Swims logged in On your own are kept on the device and sent when
  the player next opens that page or the map (`add_own_swims`): the last 30 days, the same swim once a day, three a day at
  most, and only from people who have been to a practice. A practice with Tsunami Swim counts as 2,000 yards, also an
  estimate. Everyone signed in sees the totals, and only you see your own part. A swim that was sent stays counted if it's
  deleted from the phone later. Deleted after a year, or when the account is closed.
- **First practice** (`my_season`'s `first`): for 7 days after a player's only practice ends, here or in TeamUp, they see a
  narwhal card. Not for coaches, someone marked as not new, a member brought over from TeamUp, or a practice before
  `settings.new_player_from`.
- **Seasonal touches** (`site/seasonal.js`), all Pacific time: Pride is June. Splish is a team event with "Splish" in its
  name, with a card from 21 days before and sequins from 6. Montreal is a tournament with "Montreal" in its name or
  pool, with a card from 56 days before. Holidays dress the header for seven days, the last one the day itself: Easter,
  Trans Day of Visibility (March 31), Lesbian Visibility Day (April 26), Harvey Milk Day (May 22), Marriage Equality Day
  (June 26, the Obergefell ruling), Bi Visibility Day (September 23), National Coming Out Day (October 11), Trans Day of
  Remembrance (November 20), World AIDS Day (December 1), the Eurovision final (its date is added by hand each year),
  Dore Alley (last Sunday of July), Folsom (last Sunday of September), the Castro Street Fair (first Sunday of October)
  and Halloween. If two weeks overlap, the later one starts when the earlier one ends and still gets seven days. They
  change nothing about booking or money.
- **Holiday surprises**: tapping the empty part of a dressed-up header throws confetti, hearts, eggs, hankies or bats.
  Trans Day of Remembrance and World AIDS Day are `solemn`, so nothing happens. In the installed app, the narwhal that
  comes with pull to refresh is dressed for the week. In June, a pool with 15 players has a narwhal in it, seen only by
  players with a spot. With Reduce Motion on, nothing is thrown.
- **Birthday week** (`daysToMyBirthday` in `site/app-state.js`), Pacific time: for the seven days ending on their
  birthday, a player sees icing on the header and a card on Schedule. Only they see these, they never give their age, and
  someone with no birthday saved sees nothing. A February 29 birthday is February 28 in other years. A holiday, Splish or
  Montreal keeps its own header that week, and the card still shows. In June the icing and the cake are rainbows.
- **Lifetime milestones** (`my_season`'s `lifetime`): the 10th and 25th practice ever, then every 50th, here and in
  TeamUp, for 7 days or until the next practice. Only the exact number counts, so someone already past one waits for
  the next. The card's picture (`site/milestone-art.js`) keeps everything from the milestones before it and adds one
  thing, worn by the narwhal or in the scene behind it. Every 100 adds something gold. From 1,050 to 2,000 that is one more star each time.
- **Poster for every 100 practices** (`hundred_for`, `my_season`'s `hundred`): a picture to share or save at 100, 200,
  300 and so on, from the card, a line on Schedule until it is opened, or Account. Someone already past 100 gets the
  latest one. TeamUp's history has no end times, so those practices count as the club's usual length and the hours say
  "About". For anyone whose record starts in the first year of TeamUp's records, the poster says "since October 2021"
  instead of naming a first practice.
- **Season superlatives** (`superlatives_feed`; its switch, `superlatives`, starts off). Practices leaves out its line while
  an announcement is pinned or an event is less than a week away: coaches start one vote a season
  and choose the awards and the last day; in January it is for the season that just ended. A
  vote that runs into February stays with that season, and once its results are shared, the next season can have one. Players who have been to a
  practice can vote, once for each award and not for themselves, and only for players who said yes. An award needs 2
  votes for the same player, and a tie goes to everyone in it. The app shows no one the votes: coaches see how many
  people voted, then the winners once voting ends. A coach shares the awards they choose, which deletes the votes. A
  winner can take their name off at any time.
- **Meet the board** (`board`, `board_photo`; its switch, `board_page`, starts off): signed-in players see each board
  member's name, as on rosters, and role. The photo, pronouns and email show only if that person chose to, or an admin
  confirms that they agreed (`check_board_card`). Pronouns come from their details, so a change there shows at once. While
  the switch is off, only admins and the people on the page see it. Blocked players and signed-out visitors never do.
  - A photo someone already had for rosters doesn't show here until one is added while they're on the page
    (`board_members.show_photo`).
  - Taking someone off the page deletes a photo an admin added for them. A photo they added themselves stays on their
    account.
  - Someone on the board also sees and edits their own card on their Account page.
  - Players who have been to fewer than five practices also see the board's faces on Schedule.
  - An admin can add someone who has no account yet (`admin_save_board_invite`). The card shows their name, role and a
    drawn avatar. It connects by itself when someone joins and confirms the email the admin entered, and then uses that
    account's name. Only admins can see that email.
  - The page doesn't give anyone access: roles in the app are set under Members.
- **The pool on a practice card** (James, Dec 31): the water rises with the count, and the avatars of the people going float
  in it. It names nobody the roster wouldn't: with names hidden, the water has no avatars.
- **The blessing** (James, Dec 31) is what a group of narwhals is called. The word is underlined wherever it shows, and
  a tap explains it (`explained` in `site/blessing.js`).
  - Someone with a spot at their first practice is asked whether the others going should know. Nobody is told unless they
    say yes, and they can take it back (`tell_first_practice`). Then everyone else with a spot, who can see names, sees
    their first name and can send their blessing once (`bless_newcomer`). The newcomer sees how many did and never who.
    It isn't sent as a notification, and it's deleted a week after the practice.
- **Pictures of players** (`player_pictures`, `set_my_avatar`, `save_photo`): everyone has a drawn avatar, a swimmer or a
  sea creature in a water polo cap. It comes from their account ID, which is random, until they shuffle or pick their own.
  A random swimmer never gets a real skin tone, and nothing is guessed from a name or profile.
  - A photo is optional and never replaces the avatar: both show wherever there's room, and the smallest circles show only
    the avatar.
  - Avatars dress up beside a name (James, Dec 31): ski goggles the week of the team's ski trip, and a rainbow cap in June.
    In a player's birthday week (James, Dec 31), everyone who can see their name sees a party hat on it. It gives no
    date and no age. Players turn it off on Account, under Your picture (`set_my_birthday_hat`). No hats in the weeks of
    Trans Day of Remembrance and World AIDS Day. The avatar they picked doesn't change.
  - Only people who can see someone's name on a roster or on Meet the board can see their picture. Signed-out visitors
    never do.
  - The photo belongs to the account (`profile_photos`), not to a storage bucket, so it has no web address. The browser
    redraws it as a small square, which drops the location and other details in the file.
  - A player can remove their photo, an admin can take it down (Members), and closing the account deletes it. The
    encrypted nightly backups keep a copy for up to 90 days.
- **Award jar** (`award_jar_feed`; its switch, `award_jar`, starts off): coaches, and players who have been to a practice,
  write down what deserves an award, with an award name if they have one, up to 30 notes a year. Admins can read and
  remove the year's notes at any time (James, Dec 30), and coaches from December 1 through January 31, Pacific time.
  Neither sees who wrote a note or when. Players see and remove only their own. Past
  years' notes are kept, and admins can look back at them (James, Dec 30). Closing an account deletes the notes that
  person wrote.
- **After practice** (`after_practice_feed`; its switch, `after_practice`, starts off): coaches and players with a
  confirmed spot each suggest one place, from the day before, up to 6 for a practice. Each person is in at one place;
  tapping another moves them. They see it until 4 hours after practice. Anyone else who can
  book an open practice sees each place and how many are in until it starts, but not the details (James, Dec 31). The club's setting for names on rosters
  decides whether they see who is in or only how many. Coaches can change or remove any place. The nightly cleanup
  deletes them a week after the practice.
- **Shared practices** (`my_season`'s `shared`, from `shared_practices_for`): when two teammates reach 10, 25 or any 50
  practices together, app and TeamUp, each sees a card naming the other for 7 days or until their next one together.
  Off to start (`profiles.shared_practices_on`), and both must turn it on. Nobody else sees it, staff included. It is
  hidden from a suspended player, and from players while rosters show only numbers.
- **Drag names** (`profiles.drag_name`, `save_my_drag_name`): optional. `practice_roster` gives one out only in the week
  of Splish, while Team events is on, and only to people who may see that player's name.
- **Pronouns** (`profiles.pronouns_shown`, `set_pronouns_shown`): only staff see them until the player turns on "Show
  teammates my pronouns". Then `practice_roster` gives them to people who may see that player's name. "Prefer not to
  answer" is never shown, and emptying the pronouns turns it off.
- **Good-neighbor note** (`practices.neighbor_note`): one line an admin writes on a practice, session or bootcamp about
  sharing the pool. Players with a spot see it on the card. What is true at every practice there goes in the pool's
  notes.
- **A new name**: when a player changes the name they go by, it changes on every screen, in the coaches' activity log,
  on saved voting lists (who could vote and the counts stay) and for Stripe's later receipts and invoices
  (`sync-customer`). The TeamUp and USA Water Polo imports keep what those
  services have, and emails already sent stay as they were.
- **Calendar link** (`calendar_links`): one private address per player that a calendar app adds once and then checks by
  itself. It lists the practices, sessions, events and bootcamps they have a spot in, the tournaments whose roster they
  are on (all day), and the team events they said yes to or took a shift at, up to a year back. What is canceled leaves
  it, and waitlists and unpaid practice spots aren't in it. The player can replace the link, turn it off, or have it
  leave out the team's name: practices and tournaments say "Pool", and team events say "Plans" with no place. "You're in!" points
  to it after a booking, only for someone who has no link.
- **Season** (`my_season`): a calendar year, Pacific time. Practices,
  Olympic Club sessions and bootcamps count once they end, unless marked a no-show; events don't.
  Someone whose last one was over 60 days ago gets a "Welcome back!" when they book again.
- Each practice has a Field list (default 28) and a Goalie list (default 4) with separate caps.
- Memberships: **annual, quarterly and monthly** plans (`plans`: `interval` month/year + `interval_count`, so quarterly is 1 x 3 months). Each covers **8 practices per calendar month (Pacific)** (was 10 in the first brief; corrected by James) while active (`plans.practices_per_month`). Past the allowance, drop-in price applies. Canceling in time gives the credit back; a late cancel still uses it. A membership set to end before the practice does not cover it.
- Tiers (`tiers`, `profiles.tier_id`): a coach-set tier wins until `tier_until`; otherwise Member with an active
  membership, else Drop In. `pricing_for` decides blocked, free, event price, comp, membership allowance, then the tier
  or practice price. Events are never covered by memberships or Comp.
- Refunds (`cancel_signup_db`): full until `full_refund_by`, `late_refund_pct` until `cancel_by`, then none; a coach
  removal or practice cancellation refunds in full; `refund_policy = 'none'` events refund nothing. What is owed is saved
  with the cancellation and sent from `refunds_due()`, so every caller can be repeated safely.
- A player can't cancel a spot they still owe for. They pay it, or a coach takes them off or waives it.
- Account credit put toward a spot counts when staff settle it: the player owes, or is marked paid for, only the rest.
  Credit that isn't needed goes back to their balance, and canceling a spot marked paid returns it by the rules above.
- Account credit pays first, but never leaves less than 50 cents to pay by card, because Stripe refuses smaller charges
  (`credit_to_use`). The rest stays on their balance.
- A practice the club cancels stays on the schedule of each player who had a spot or waitlist place, until it would have
  ended or their card refund arrives. It says where that player's own payment is: on its way, refunded, not through yet,
  given as account credit, or back on their membership. Nobody else sees it, and it never speaks for other players.
- Drop-in price is `practices.fee_cents`, else `settings.drop_in_cents`. **It is 0 (free) until a coach sets it**, so nothing charges by accident.
- Who sees names on rosters (James, Dec 28: a setting, so the club can change its mind; built in 20261229210000).
  Setup, "Who sees names" (`settings.roster_names`): anyone with an account, players who have been to a practice (the
  start; TeamUp history counts), only people going to that one, or nobody. It covers practice rosters and cards,
  tournaments, team events and the season screen's most shared practice days. Always: players see themselves and the
  counts, coaches and admins see everyone, and players can't read the roster of a practice that is over.
  Until someone joins, players see their TeamUp spot as "TeamUp booking"; staff see the name (20270107180000).
- Roster view exposes only first name + last initial. Phone, emergency contact and USAW details are visible to coaches only.
- Staff levels (James, Dec 14; migrations 023/024, deployed Dec 15): `profiles.role` is `player`, `coach` or
  `admin`. **Admin** = everything (what "coach" meant before 024; 024 turns every existing coach into an admin).
  **Coach** = practice attendance only: `staff_roster(practice ids)` (names, phone, emergency contact, medical notes,
  USA Water Polo warning, what's owed), `coach_set_no_show`, `coach_attendance_weeks/slots`; no payments, prices,
  settings, members list or practice changes. Checks: `is_admin()`, `is_staff()` (admin or coach); `is_coach()` is kept
  for the ~150 older checks and now means admin. Bootstrap the first admin in SQL: `update profiles set role='admin'
  where email='james@...';` then use `coach_set_role(email, role)` (admins only; the last admin can't be demoted).
  There are only these two levels (James, Dec 28): officers fill in for each other, so no report is locked to a title.
  Instead, Reports, Activity says who used what (20270102010000): who opened the Money or Treasurer report (once per 30
  minutes for the same dates), downloaded members' details or copied their emails, and gave refunds. **Money and
  downloads** shows only those. A file with members' details isn't saved unless its line is. Kept for two years.
  Both levels need two-step sign-in in the session (JWT `aal` = `aal2`); the Edge Functions treat every power as an
  admin power (`staffStatus` in `_shared/claims.ts`). Ship 023–026, the Edge Functions and the site together: an admin
  is refused by Edge Functions still checking for `coach`.
- Health notes around practice time (20270101060000): non-admin coaches see a player's `medical_notes` and `allergies`
  only for practices that player is booked in, from 24 hours before the start to 24 hours after the end. Admins and the
  player always see them, and emergency contacts stay as they are. The offline check-in copy drops health notes once
  that window ends.
- Emergency contact note (20270106023000): a player can say what to know before calling their emergency contact
  (`emergency_note`, up to 300 characters). Coaches and admins see it wherever they see that phone number, and it is
  erased with the rest when the account closes.
- Check-in (026, James Dec 14): the Check-in screen (`#checkin/<practice id>`, a button on each card for staff from a
  day before until a day after) opens for check-in 30 minutes before the start; staff can fix it until a day after the
  end. Self check-in uses a 4-digit pool code shown on the coach's screen, from 30 minutes before
  until the end. Once practice ends, someone confirms who came (below). Coaches can add
  walk-ins from when check-in opens, as owing only; admins can also mark them paid or free. Birthdays show on the
  roster within 7 days, without the year.
- Confirming who came (20270107120000, James Dec 31): when practice ends, the Check-in screen asks "Who was here?" about
  everyone with a spot who didn't check in, with nothing chosen in advance (`staff_confirm_attendance`). For a week, the
  person who led the practice and the admins see a card on Schedule until any staff member answers. Nothing marks a
  no-show by itself: until someone answers, those players count as having come. Events aren't asked about. Being taken
  off a team doesn't mark anyone as a no-show.
- Teams (026) use the venue name saved in the practice title. CCSF has black, white, blue and green. MLK has
  blue, white, orange and brown. Jean E. Brink Pool in Pacifica has green, white and orange. Olympic Club and
  unrecognized pools have no team board. Changing the available colors clears previous assignments.
  Confirmed field players start in Unassigned. Staff can drag or tap to move them and undo the last change.
  Goalies stay separate. Players see only their own assignment.
- Admins set practice cohorts in the expanded check-in row. A is Nauti Nymphs, B is Merthems and C is Otters.
  Auto-balance mixes cohorts across two to four teams. With four teams, staff can instead keep A on the first
  pair and C on the second, with B filling gaps. Players without a cohort fill the smallest teams last.
  Practice cohorts are independent of billing. They matter for signups only on a cohort day (below).
- Any coach can mark who plays set, who plays hole D and who is left-handed, in the same row, and players can say so
  themselves on Account, Your positions (`save_my_positions`, James Dec 31). Whoever saved last wins. Players can also say
  they're happy to play goal, or that they'll look after someone at their first practice. Players never see their cohort.
- Auto-balance (`site/team-plan.js`) keeps sizes and cohorts even first. Then it spreads positions, puts someone at their
  first practice on a team with a player who offered to look after them, and splits up people who shared a team in the 60
  days before the practice (`staff_team_hints`).
- Teams are made before practice (James, Dec 31). Adjust teams fits in latecomers and takes off people marked as not
  coming. It shows who would move before saving, and someone who has a team changes color only when the teams would
  otherwise be uneven. Once practice has started, anyone not checked in starts out marked as not coming.
- Tap a name, then **Take off team**, to take one person off during practice (James, Dec 31). It isn't a no-show: those are
  confirmed after practice. If the teams are then uneven, Adjust teams opens to show who could move. Checking in or being
  given a team puts someone back in play.
- The Teams page lists each team by first name, checks people in, and hides cohorts until **Show levels** is tapped. The
  mix of who is here (or signed up, before the first check-in) shows at the top of check-in. **Big screen** shows the
  teams in large type, with no cohorts or positions.
- Each team has an LGBTQ+ name beside its cap color, the same for everyone at a practice (`site/team-names.js`). A tap says
  what it refers to, and links the Wikipedia article that backs it when there is one. Two days in three the names play on the cap colors, and on the third they come from one matching set
  (James, Dec 31). In the weeks of Trans Day of Remembrance and World AIDS Day, teams are named for people we remember. There are no scores or win records (James, Dec 31).
- Practice history on Account shows which team someone was on, its name and their teammates (James, Jan 1, 2027;
  `my_past_teams`). It leaves out no-shows and closed accounts, and names nobody to someone who can't see the roster. The
  name is kept as it was that day. Goalies have no team, so theirs shows none.
- Preferred cap numbers (James, Dec 23): each player can save a ranking of up to three on their Account page. Field
  players wear 2 to 15; goalies wear 1, 1A or 13. They are only for tournaments, never practices, Olympic Club or
  bootcamps, so `staff_roster` returns them for events only. The date each number was added is kept
  (`profiles.cap_numbers_added`), because James wants it for settling clashes. Assigning them is
  described under tournament cap numbers below.
- Tournament rosters (James, Dec 23; built Dec 28 in 20261228120000): players answer In, Maybe or Out until the end of
  the reply date, Pacific time. Spots go in the order players said In, with separate field and goalie limits, then a
  waitlist in the same order. Maybe holds nothing. Before a coach sets the
  reply date and both limits, players can only say they're interested, which is saved as Maybe. Leaving and coming back means the end of the line. After the reply
  date a player can still answer Out, and the waitlist keeps moving until the day the tournament starts. A coach can give
  a spot to anyone, over the limit too, and the waitlist moves only when the roster is under the limit. Coaches sort the
  roster into up to four teams, which stay hidden until published. The database records when players could first answer
  (`tournaments.announced_at`) and when each player said In (`tournament_players.said_in_at`), for cap number clashes.
- Individual tournament entry: a coach chooses this per tournament. A player with a roster spot waits for a team
  assignment until the coach publishes their team. Then the player sees the confirmed Tsunami team and registers
  individually with the host. Publishing a one-team roster confirms Team A for players who already hold a spot.
  Players added later wait until the coach publishes again. Changing individual-entry team assignments hides the roster
  until the coach republishes.
- Voting members (bylaws 2.1, from the plan; built Dec 28 in 20261229020000): current dues (paid or Complimentary), a
  valid USA Water Polo membership and the current code of conduct. The annual meeting's quorum is 40% of them, rounded
  up. A paused membership still counts as current dues.
- Voting rules are settings (James, Dec 30: built so the board can choose without new code; in 20270104030000). They
  start on the rules above: `voting_needs_usawp`, `voting_needs_code`, `voting_paused_counts`, `voting_comp_counts`,
  `voting_quorum_pct` and `voting_notice_days` (20). An admin can save the voting list for a meeting. It keeps who
  could vote, the counts and the rules of that day, without addresses. A new name replaces the old one there, and a
  closed account's name becomes "Closed account". The vote itself happens outside the app.
- Meeting sheet (20270106170000): on a saved voting list, an admin marks who came and whose vote is in. The club has no
  in-person voting. Members vote online outside the app, and voting stays open for a while after the meeting (James, Dec
  30). So there are two counts against the same quorum: voters at the meeting or by proxy (bylaws 3.6), and votes in (as
  Corporations Code 5513 counts ballots). Sign-in opens on the day of the meeting, Pacific time; proxies and votes can be
  marked at any time. Who can vote is settled on that day (bylaws 3.8), so a list saved again with the same name and date
  keeps the marks, except a proxy or vote from someone who can no longer vote. How anyone voted is never recorded.
- Club deadlines: a pool safety meeting is due again 90 days after the last one. Coaches' certifications leave with their
  account when it closes, and are in their "Download my data".
- Check-in radar (`attrition_radar`, on; a year since 20270103020000): the app sends nothing, a coach writes. A contact
  counts until the person comes to another practice, and is deleted after a year (`prune_old_records`) or when the
  account closes. "Please don't contact me" (`profiles.no_check_ins`) can come from the player or from staff they told;
  staff can take back only what staff saved.
  The coach picks a first line, their own email opens, and the player is marked as contacted. The email links to `#hello`,
  where the player answers "soon", "not this season" or "injured" (20270106210000). Staff see the answer in the list. The
  coach who wrote gets one email saying there is an answer, without what it says. The answer is deleted with the contact.
- Practice leads (built Dec 28 in 20261229120000): a coach or an admin. Closing the lead's account clears them from
  practices still to come. A pool's notes reach a practice by the pool's name, and only players with a spot see them.
- Team events (built Dec 28 in 20261229150000): one guest each at most, and none at a members-only event. Taking a shift
  also says you're going; saying you can't go gives the shift back. A shift someone has taken can't be removed or cut
  below the number who took it. Members see who is going by first name and last
  initial, when "Who sees names" lets them.
- Volunteer shifts (from the plan): coaches record finished shifts, each event shift once per person, from
  the event's start. Closing an account deletes the person's answers, shifts and ABC certificate date.
- Pausing your own membership (built Dec 28 in 20261229160000; limits from the plan): refused over a spot or waitlist
  place the member holds, and for Complimentary memberships and ones set to end. A member can remove a pause until it
  starts, and that gives it back; after that an admin ends it early. An admin's pause of someone else leaves their spots
  alone and says how many they still have in that time. On a membership from TeamUp, each upload adds the paused days to
  TeamUp's own end date, and they still count after TeamUp's membership ends.
- TeamUp uploads (20270105017000): a practice whose time changes here keeps the spots carried over from TeamUp. Packs
  with the same name are added up, and an older pack's sessions are used first. A Complimentary membership that a coach
  ended here stays ended.
- Free practice for coming back (James, Dec 30: built off, with settings, so the board and treasurer can choose; in
  20270104020000; the `comeback_practice` switch). A player whose last practice was at least `settings.comeback_months`
  ago (6) and who had been to at least `settings.comeback_min_practices` (1) can add one practice credit that never
  expires, once per person or once after each break that long (`settings.comeback_repeat`). App and linked TeamUp
  history count; events and no-shows don't. Not for a blocked player or one whose membership covers practices. The
  Treasurer report counts it under Promotion, at the drop-in price.
- Early interest (James, Dec 30; built in 20270106235000): divisions are Competitive, Intermediate and Rec, all mixed, plus
  WTNB for a tournament that has one. A coach can also ask who would play in a possible game for women, trans and
  nonbinary players, and about team housing (yes, maybe or no). How far away it is decides
  the travel questions: rides close by, rides and housing for a long drive such as Sacramento, Fresno or Palm Springs, and
  only housing when it's too far to drive. These answers never change a
  division or a spot. Only the player and coaches see them.
- Tournament extras: the Silver check and volunteer shifts are shown to the player and coach and do not stop anyone
  answering In, because the club's USA Water Polo list can be out of date. The coach uses the tournament note to
  explain how players enter and include any event-specific instructions. The app leaves
  `tournament_player_extras.registered_at` unused. The volunteer count is this calendar year's finished shifts.
- Tournament payments (James, Dec 26; built Dec 28 in 20261228150000): each player with a spot pays the tournament's
  price to the club by card. Memberships, Complimentary, credits and account credit don't cover it. Players can pay once
  the price, the pay-by date and the refund date are set. Dropping out through the refund date (the end of that day,
  Pacific time) gives everything back. After it, the money goes back when another player takes a spot in the same
  position; whoever dropped out first is refunded first. If the spot is taken by a player changing position, the refund
  waits for the spot that player left. The same dates apply when a coach removes a player. A payment refunded in full no
  longer counts as paid: a player still on the roster has to pay again, unless an admin marks them as paid.
- Splitting a team cost (James, Dec 29; built in 20261230030000), for tournaments the club enters as a team: a coach
  enters what the host charges per team. The cost of all the teams is split evenly between every player with a spot,
  whichever team they are on, rounded up to the cent. Players see an estimated share until a coach sets it; only then can
  they pay. A coach can set it again until someone pays, and after that nobody's share changes. There is no refund date:
  a player who paid and drops out gets their money back only when another player takes a spot in the same position. A
  player added later pays the same share, and anything over the cost stays with the club.
- For individual entry, the app opens payment, sends payment requests and reminders, and enforces the deadline after
  the player's team assignment is published. Their deadline is the latest of the scheduled pay-by date, three Pacific
  days after getting the spot, or three Pacific days after publication. If a coach turns off individual entry while
  payment is held, the player gets a payment request and at least three Pacific days from that change to pay.
- Each morning, an unpaid spot past its deadline goes to the next player waiting. For all tournaments, the deadline
  allows at least three days from when the player got the spot. With nobody waiting, the player keeps it. Nobody loses a
  spot while bookings and payments are paused. Coaches hear when a player drops out or doesn't pay in time. Money that
  arrives for a spot the player no longer has goes back in full.
- Tournament boarding pass (`site/boarding-pass.js`): a player with a spot, a published team and a cap number sees them on
  a card, with their team's first game once a coach enters it (`coach_save_first_games`). The time is local to the
  tournament, with no time zone. No pass while the player's payment is due or late.
- Tournament cap numbers (James, Dec 23; built Dec 28 in 20261228180000): a coach asks for suggestions, changes anything
  and saves. Each team has its own set, and the database refuses a repeat on a team or a number that doesn't fit the
  position. Clashes go to the higher choice, then who said In first, then who attended the most sessions in the previous
  6 months, then who saved the number earliest. Everyone who said In within 7 days of `announced_at` ties for first; the
  7 days is `settings.cap_tie_days`, in Setup. Sessions attended are counted as in the season recap: app and TeamUp,
  without events. Anyone who misses all their picks gets the lowest free number and is marked for the coach.
- Everything is behind sign-in, except the new player guide (James, Jan 1, 2027), and Safety and the section for trans and
  nonbinary players in Train at home (James, the same day).
  A visiting player's letter opens for whoever has its link. The list is `OPEN_TO` in `site/app-state.js`, and
  `20270107290000_behind_sign_in.sql` closes the database to match. Someone who opens a link to another page signs in
  first and then lands on it, also when they have to confirm an email or reset a password on the way, for up to a day.
- Safety and conduct page (`incident_reporting`, on): links to the club's report form (`settings.incident_report_url`),
  the Center for SafeSport and USA Water Polo. The app stores no reports. The team culture pledge
  (`team_culture_pledge`) is an optional agreement, like the privacy policy.
- Questions, comments and concerns (`member_feedback`, off until an admin turns it on; James, Dec 30; built in 20270105012000): signed-in members write
  to the board (admins). It replaces the club's Google Form and, like it, leaves the name off unless the sender adds it.
  Without a name, `member_feedback` has no account and only the day it was sent. Anyone with access to the database
  itself, or to Supabase's request logs, is outside this promise.
  - A concern can be kept from particular admins. They don't get it, a count or a log line; the admins who do get it see
    who it was kept from. At least one admin has to be able to read it. Only
    people who have been to a practice, or whom `settings.roster_names` lets see everyone, get the admins' names to choose
    from. Anyone else is told the whole board reads it. Someone made an admin later can read it.
  - Marking one done or not done isn't in the activity log, because every admin reads that log.
  - Limits: 10 a day from one person with their name. A message without a name uses up a pass, given when the form opens,
    20 a day for each account. `feedback_passes` doesn't say whose a pass is. `feedback_openings` counts who opened the
    form that day, whether or not they sent anything, and is cleared the next night.
  - A message is deleted two years after it was marked done. Closing an account takes the name off.
  - It isn't for emergencies or abuse: choosing "Concern" points to the Safety and conduct page.
- Player problems (James, Jan 1, 2027; 20270107150000): a numbered case (`problem_cases`) opens when someone taps Get help,
  when a player sends "Report a problem", when a membership payment is declined, and when a bank sends a refund back.
  - Get help is beside an error that stopped someone joining, booking or paying, on the sign-in page and in Account. The
    case has their account. Someone signed out has to say how to reach them. "Report a problem" stays without a name.
  - Every five minutes, admins get one email for everything new, and a notification between 8 AM and 10 PM Pacific.
    Neither names anyone or repeats what they wrote, because both pass through other companies.
  - The same person stuck on the same thing is one case. A declined renewal's case closes by itself when the payment goes
    through, and a returned refund's case closes when an admin marks it reviewed in Problems. An admin closes the others.
  - Cases are deleted 90 days after they're closed, or after a year. Closing an account deletes that person's cases.
  - `refusals` counts each message that stopped someone joining, booking or paying, by day, without who. It is kept for a
    year.
  - New cases can also go to Claude, without who it is, to find the cause (`cases_to_claude`, off; 20270107170000). It only
    advises. [claude-cases.md](claude-cases.md) has what is sent and how it's set up.
- Financial aid note (`financial_aid_signpost`, on): on the Account page beside the discount code, with the address in
  `settings.financial_aid_email` (secretary@tsunamipolo.org until an admin sets one).
- Team WhatsApp (James, Dec 30; 20270106014000): current members get the group's invite link after they pay and on their
  Account page, with a note that the group can see their phone number. A paused membership counts; a blocked player gets
  nothing. An admin sets the link in Setup. It is in `team_chat`, not `settings`, because every account can read
  `settings`. The app can't add or remove anyone in WhatsApp, so an admin removes people whose membership ended.
- New-player drop-in limit (`new_player_dropin_cap`, off until an admin turns it on; built Dec 28 in 20261229100000): a
  new player can book 3 drop-in practices (`settings.new_player_dropins`), then needs a membership. Confirmed, held and
  waitlisted practices count; canceled ones and ones a membership, credit or coach covered don't. Olympic Club,
  bootcamps and events aren't limited. A new player (James, Dec 28) has no linked TeamUp account, or came to their first
  practice on or after `settings.new_player_from` (Jan 1, 2027; an admin can change it). An admin can also set one player
  as new or not new on the Members page (`profiles.new_player`). Default rule: anyone who has
  had a membership, and staff, have no limit; an invite gets past it for one practice; coaches can add walk-ins.
- What new accounts can book (James, Dec 28: a setting, so the board can choose; built in 20261229220000). Setup, "What
  new accounts can book" (`settings.new_account_booking`): any practice (the start), Saturdays only, or nothing, until
  an admin clears the account on the Members page (`profiles.cleared`). The day is the one the practice starts on in San
  Francisco. Default rules: staff, players with linked TeamUp history and accounts made before the rule was turned on
  count as cleared, though an admin can hold one back; tournaments wait for an admin under both rules; an invite gets
  past it for one practice; coaches can add walk-ins; spots, holds and waitlist places people already have stay theirs.
- Cohort days (James, Dec 30: a setting, so the board can choose; built in 20270104010000). An admin says which cohort a
  practice is for (`practices.cohort`), one at a time or for a run of weekdays. Setup, "Cohort days"
  (`settings.cohort_days`) says what that means: no limit (the start), that cohort first and everyone else from
  `settings.cohort_first_hours` before the practice (48 to begin with), or that cohort only. Default rules: admins, the
  practice's lead and anyone invited to it can always book; a player without a cohort counts as everyone else; coaches
  can add walk-ins; spots, holds and waitlist places people already have stay theirs. The card
  names the cohort under every rule. Players can't see their cohort anywhere else, but with "that cohort only" the message
  that turns them away names theirs, or says they have none. Setup lists the active players without a cohort (a
  membership, or a practice in the last 60 days or coming up).
- New player waitlist (`waitlist_intake`, off until an admin turns it on; built in 20270103010000). Stages: applied,
  invited (a practice to come), tried it (a first practice, in the app or TeamUp) and cleared (`profiles.cleared`, the
  same answer the new-account setting uses). Only accounts nobody has cleared can join; while new accounts can book
  anything, that means people who haven't been to a practice. Default rules: an invitation lets them book that one
  practice without holding a spot, and a new one replaces it; a canceled or missed practice puts them back to applied; a
  host is staff or someone who has been to a practice; leaving the list, or closing the account, deletes the answers.
- Suspensions (James, Dec 28; built in 20261229230000). An admin blocks someone on the Members page, with an optional
  last day (`profiles.tier_until`). While blocked they can't book or join a tournament, and see nobody else's name on
  rosters, tournaments or team events, whatever "Who sees names" says. They can still sign in and pay what they owe. The
  block covers practices through the last day, so they can book one after it. The admin sees the spots they hold through
  that day and picks: cancel and refund (cards in full, membership practices and credits back, tournaments by their own
  refund date), or keep. Setup, "When a player is blocked" (`settings.suspension_spots`) says which answer it starts on:
  neither (the start), cancel or keep. Blocking doesn't cancel a membership, and the app doesn't tell the player.
  The reason a coach writes is for coaches only (20261229235000): nothing a player loads or downloads includes it.
- Reasons for aid (`grant_reason` on discount codes, Complimentary and coaches' credits): Financial aid
  (`scholarship`), Board member discount (`board_50`), Coach, Promotion or Other. The Treasurer report adds up the value
  by reason; free practices and credits are valued at the practice's drop-in price.
- Money reports stay the same (20270102020000). A membership payment saves the days it paid for
  (`payments.covers_from`, `covers_through`), a confirmed spot saves why it was aided (`signups.aid_reason`), a code
  used on a membership saves its reason (`discount_uses.grant_reason`), and a TeamUp membership saves its term
  (`carried_terms`). The Treasurer report reads those, so a renewal, a new price or a changed reason only affects what
  comes after it. Three things still move past figures, on purpose: Stripe's fee arriving, corrected TeamUp dates, and
  corrected attendance. Pausing a membership doesn't move the days its payment covered. Payments from before this
  without known days are left out of deferred revenue.
- What a practice costs (20270102030000). Admins enter what each pool and its coaches cost, per hour or per practice,
  with the first day it applies (`practice_costs`), so a new price leaves earlier practices alone. A cost nobody entered
  is shown as missing, never as $0, and that practice gets no difference or break-even. Money in is what was paid for the
  practice after refunds and card fees, a bootcamp pack's price per session, and the members' share: each month's dues
  split evenly across that month's member visits. Break-even divides the cost by what the average person brought in that
  month. A membership refund lowers every month that payment covered.
- Board summary (20270105110000; Reports, admins only). One month beside the month before and the same month a year
  earlier. Attendance counts the app and TeamUp, without team events, no-shows or canceled practices. A new player is
  someone whose first practice ever was that month. Money is the Money report's, in the month it was paid; months before
  the app took payments say so. Money kept outside Stripe counts too: what came in is in the total, and expenses and
  scholarship payouts come off "Left after costs". Costs are the practice costs above, and a practice missing one leaves "Left after costs"
  not known. Amounts are rounded to whole dollars. Figures are worked out when the page opens, so a late TeamUp import or corrected attendance changes them. An
  admin writes the good thing at the end (`board_summary_notes`). Opening the page is in the activity log.
- Never edit a migration that has been applied: commit 166672a changed `001_schema.sql` after it was applied, so its
  fixes never reached the database (019 re-applies them). A missing `)` in `tests/db_test.sql` had also hidden that and
  the 60 lines of tests after it; run the tests with `-v ON_ERROR_STOP=1` so a broken line stops the run.

## Earlier answers from James (kept for the record; the Dec 12 decisions replace them where they differ)

Answers from James: memberships cover **8** practices a month (not 10); prices drop-in $15, monthly $60, quarterly
$165, annual $600, from launch; signups open 2 weeks ahead; free cancellation until **3 hours** before practice; MLK
Pool is 5701 3rd St, San Francisco, CA 94124; CCSF is 50 Frida Kahlo Way, San Francisco, CA 94112; Saturdays at CCSF
are intermittent; seed 12 weeks; the team has a Stripe account (keys coming); existing site is tsunamipolo.org (host
unknown). TeamUp: export member info and history at switch-over; players are asked whether to connect their new
account to their TeamUp history; remaining entitlements must carry over. Member data must never be committed: this
repo is public.

Later answers: free cancellation means a full refund until **24 hours** before, then **50%** until **3 hours** before,
then nothing; tiers should exist even though the tiers themselves are not decided; events and tournaments from the
start; email to players is not needed at launch (Google Groups are used today); tsunamipolo.org is on
**WordPress.com**, which also registers the domain and runs its DNS;
50% back between 24 and 3 hours is right; Comp does **not** make events free; the code of conduct is the team's Google
Doc (linked from agreement version 1 on the project).


## Background: TeamUp, Fog and the look

**TeamUp** (account "SF Tsunami Water Polo"; James only has Dashboard / Calendar / Reports / My Account, so prices and memberships are not visible to him):
- Two events per practice: "Water Polo Practice" (**28 spots**) and "Goalie - Water Polo Practice" (**4 spots**).
- Tue and Thu **6:45-8:30 PM**, goalies start **7:00 PM**, at **Martin Luther King Jr. Pool**. Saturday **10:00 AM-12:00 PM** at **CCSF** (seen on Dec 5; unclear if weekly).
- James says: payment happens when you click a practice. Memberships are **annual, quarterly, monthly, each giving 8 practices per month while active** (first said 10), plus drop-in.

**Fog app** (read only, via screenshots and network requests; no data collected):
- Supabase tables: `practices`, `practice_signup_counts` (view), `practice_roster` (view), `practice_waitlist` (view with `place`), `signups`, `waitlist`, `goalie_alerts`, `admin_invites`, `invite_requests`, `settings`, `no_shows`. Fonts: Bebas Neue + DM Sans.
- UI: All / My practices tabs; cards with date block, venue, time, address, optional coach note, avatars + "N going" + roster; dark "signups" panel with Field (x/24) and Goalies (x/4) meters; "Switch to Goalie - Free", "Cancel spot", "Free cancellation until ..." banner; signups open at a set time ("Opens in 2d 18h"); Account page (profile, phone, USAW member #/expiry, birthday, emergency contact, code of conduct, email, password, payment history with All/Paid/Refunded filter and receipts); user chip with a "DROP IN" tag.
- Do **not** copy Fog's logo or name. Tsunami branding only.
- The app wears the club's 2026 colors: Light Teal `#6aaa92` and Dark Teal `#548972` lead, with a deeper step,
  `#436e5b`, for the header, links and the main button. The old blues are only for the club's history, and International
  Orange only for special moments. Errors are crimson with a "!". The wave "T" is the team logo in those teals, in white
  and pale teal on the header (`site/icons/`). The cream page `#fffaf2`, Playfair Display headings and Jost text still
  match tsunamipolo.org.
- A screen has one main button at most, for the most urgent thing on it. Everything else is a plain or a quiet button.
- Not built yet: goalie alerts, invite requests, email/text notifications. (Built since: tiers, member list, invoices
  with partial refunds, events, invites, agreements with versions.)

## Practice signups in TeamUp

An admin can send practice signups to TeamUp in Club tools, Setup (`coach_set_teamup_signups`,
`20270107260000_teamup_signups.sql`). It starts off. While it is on:

- Nobody can take, claim or pay for a new spot here, join a waitlist, be invited or added, or buy a membership or pack.
  This covers every practice on Schedule: practices, Olympic Club days, bootcamps and events. Every message gives
  the TeamUp address. A practice that started before the change can still have someone added.
- Players keep the spots they have here. They can cancel them, get their refund and be checked in, and money owed for one
  can still be paid. A spot that came from TeamUp is canceled in TeamUp; an admin can still take it off the list here.
- Waitlists stop, and everyone keeps their place. Turning the setting off moves them again.
- Nobody is emailed to renew a membership, to play goalie or about why a new player hasn't been back. Memberships already
  paid for through Stripe keep renewing.
- Players an admin names (`teamup_exceptions`) sign up and pay here as usual, and a free spot goes to them even if someone
  else has waited longer. TeamUp doesn't know about their spots.
- Tournaments and everything else work as usual.

### Copying from TeamUp

An admin can have TeamUp's practices and signups copied here every 2 minutes (Setup, Copy from TeamUp;
`coach_set_teamup_copy`, `20270107270000_teamup_copy.sql`). It starts off, works with the setting above on or off, and
changes nothing in TeamUp. Before the first copy, an admin checks what it would change
(`coach_try_teamup_copy`): the whole copy runs, is counted, and is undone. The check lists every signup that would go, by practice, and
starting accepts what it showed and nothing newer. It needs Tsunami's page in TeamUp saved first, because that's where
players cancel a copied spot. Until everyone is up to date, nobody is told about spots that opened long ago; then
open spots go to the waitlists.

- People who signed up in TeamUp count in the numbers here, and whoever checks people in sees them all and can check
  them in (`staff_teamup_roster`). With an account here, they also show in who's going and can be put on a team.
  Canceling there cancels the spot here, signing up again brings it back, and changing between field and goalie
  changes it here. Late cancels and no-shows come over too, unless someone checked the player in here or confirmed who
  came. The copy changes signups only, never memberships, packs or who may sign up.
- A spot the copy canceled comes back when TeamUp lists it again (`teamup.cancelled_spots`). One the player or an admin
  canceled here doesn't, until they sign up again in TeamUp. A place on a waitlist here, or a held spot nobody paid for
  in time, becomes the spot they made in TeamUp. An uploaded report does the same.
- TeamUp's number for a person says who they are (`teamup.customer_numbers`, with the name and address TeamUp has now).
  Two people with one address stay two people, and so does someone with none. A number takes the record a report made
  only when the name fits and no other number has it; accents, spaces, and punctuation don't matter. The copy never puts two numbers on one
  record.
- When a second record may be the same person, both keep their spots, they count once, and Setup asks an admin. Merge
  makes them one. "Not the same person" keeps them apart, and a spot here that TeamUp doesn't list for that person goes.
- An account connects by itself only when its confirmed address is the one TeamUp has now and the name is the same
  (`teamup.to_connect`). Setup lists the others, and an admin connects them. While the copy is off, the address
  in the last report is enough for a record the copy never had. Anyone it did have still needs the same name.
- Someone who closed their account isn't copied again, under any address. Setup counts the ones who still sign up in
  TeamUp, without names, and a new account with the same name and confirmed address brings them back. Someone new in
  TeamUp with that address is left out until an admin adds them or keeps them out (`coach_teamup_left_out`); a person
  whose record was already there stays and is still copied. Closing also removes a second record with the person's name
  at their address. A record an admin disconnected, or one with their name at another address, stays. With their name
  and address, a disconnected one isn't copied or filled by reports anymore. A record with their address and another
  name is listed in Setup, and an admin says whether it's the same person (`coach_teamup_asked`), unless someone has an
  open account at that address. Only the name Setup asked about stays out. Another name on the record is left out and
  listed the next time TeamUp has it, in case it's somebody else.
- What already happened is never taken away. A past signup that TeamUp stops listing stays, and Setup lists it.
- While the copy works, players cancel a TeamUp spot in TeamUp, or TeamUp would still hold it.
- While signups are in TeamUp, each practice TeamUp has in the next 60 days shows its counts, with TeamUp's limits,
  and opens its own page there. A player sees their place on TeamUp's waitlist.
- What an answer adds is saved at once. What it takes away, one signup or a whole class, stays until a second answer in
  a row agrees. So a list that changed while it was being read costs nobody their spot.
- Some things stay until an admin agrees (`coach_accept_teamup_copy`): a practice of 3 or more that empties, signups
  missing from a class where TeamUp counts more people than it lists, 10 or more in a day when that's over a fifth of
  everyone, a class TeamUp deleted or renamed to something that isn't a practice, and more than 2 canceled practices in
  a day, not counting ones an admin agreed to or canceled here first. Setup lists them with the reason, admins are told at once, and the rest of
  the answer is saved.
- A practice canceled in TeamUp is canceled here after 20 minutes, or at the second copy when it starts within 3 hours,
  and its players are told. If another class of the same kind is within 90 minutes, it has the practice from
  the first answer on. The practice stays, nobody has to agree, and whoever didn't sign up again is told theirs was
  canceled. If someone booked it here, or only its field or goalie class was canceled, Setup lists it and admins are
  told. From the first answer on, nobody new gets a spot in a canceled class: not from the
  waitlist, by booking, or by switching (`teamup.class_off`), and nobody is asked to play goalie there.
- A practice canceled here and reopened here stays on, until TeamUp puts its class on and cancels it again.
- In the last minutes before a practice, when the first to claim a spot gets it, everyone waiting is told when a copy
  opens a spot, and not again at the next copies.
- Setup also lists practices with different times, ones canceled only here, and ones only TeamUp has. A goalie class is
  part of the field players' practice, even if it starts a little later.
- While the copy works, uploaded reports don't change signups from 14 days ago to 60 days ahead. Older ones come from the
  reports. A copy that starts after a longer gap goes back to where the last copy or report left off. Memberships, packs and payments
  still come only from reports.
- A report's row goes to the one record its address leads to, whatever name it has now (`teamup.report_owner`). With more
  people on that address it goes to the one it names, and one that names nobody there is left out, so nobody gets
  another person's membership. While a row may be someone's and an admin hasn't said, no membership or pack of theirs
  ends (`teamup.unsure`). People without an address of their own have what they bought on file under TeamUp's number.
- While the copy is on but not working, an attendance report is refused.
- An answer from TeamUp with no practices, or without most people's email addresses, is refused, and so is one whose
  length changed while it was being read. If no copy has worked for 30 minutes, the counts hide again, Setup says why,
  and admins are alerted.

### Signing up here with TeamUp behind it

A player can sign up and cancel here while TeamUp keeps the spot (`teamup-signup`, `20270107390000_teamup_behind.sql`).
It starts off. An admin turns it on for everyone (`coach_set_teamup_behind`) or for named players
(`teamup_exceptions.behind`), and it needs the copy above to be working. Each player is in one of three groups
(`teamup_mode`): TeamUp's page, here with TeamUp behind it, or here alone.

- The app checks its own rules first (profile, agreements, when signups open), as for any other booking. That includes
  the first spot, which a new player can hold before the agreements are done ([Practices](#practices)).
- Then it asks TeamUp whether they already have the spot, which membership or pack covers that day, and whether there's
  room. Someone on TeamUp's waitlist comes first, so a practice with a waitlist counts as full. Nothing is booked if
  TeamUp has a different time.
- TeamUp also says whether this player could sign up there. If signups there aren't open, they're sent to its page. If
  TeamUp doesn't give a clear answer, they're sent there too, and admins are alerted.
- Someone who has the other position at that practice in TeamUp isn't given a second spot. They cancel it there first.
  If a TeamUp account that may also be theirs has a spot, they aren't booked again, and Setup asks an admin to sort it
  out. That includes one with the same name and another address, but never one connected to somebody else's account.
- Of several TeamUp numbers, one TeamUp no longer knows is skipped.
- Memberships are used before packs, and the one that ends soonest goes first. "Tsunami Member" and "Tsunami Waitlist"
  cover nothing. Another one is tried, three at most, only when TeamUp says the first doesn't cover that practice.
- A spot shows here only after TeamUp says yes. If its answer is lost, the app asks what TeamUp has. If that fails too,
  the player is told to check TeamUp, and can't try again until a copy that began later has worked. A request nobody
  heard back about counts as unclear after 90 seconds. Each player can ask for one practice at a time. Signing up,
  canceling and looking at a deadline are each limited to ten a minute.
- A cancellation counts only when TeamUp's answer names that signup, or a second look shows it's gone. One that is
  answered after they signed up again changes nothing.
- Setup lists what TeamUp didn't answer or turned down in the last day. Admins are alerted when TeamUp refuses a signup
  or a cancellation, at most once an hour. It also lists a spot TeamUp gave that isn't here, and, while only named
  players try it, when TeamUp says signups are closed.
- A position TeamUp has no class for isn't shown or offered.
- The lower limit counts when the two differ. A practice that is full only here doesn't send anyone to TeamUp, which
  would still take them. Setup lists the practices whose limits differ.
- While TeamUp is being asked for a spot, that spot counts as taken, so two people can't both get the last one.
- Someone with nothing that covers it pays on TeamUp's page, and a full practice's waitlist is there too. Memberships and
  packs are still sold in TeamUp.
- TeamUp's deadline for that player decides whether a cancellation is late. They're told before they cancel, and asked
  again if it turned late meanwhile. Without a deadline from TeamUp, they cancel on its page.
- Switching between field and goalie means canceling and signing up again.
- An admin who takes someone off the list here frees the spot only here, and is told to cancel it in TeamUp too.
- They're asked to play goalie and can be invited here, like anyone who signs up here.
- A named player can't be added before the copy works and someone in TeamUp is connected to their account.
- Turning "Practice signups in TeamUp" off turns this off as well, except for named players.
- Canceling only here is refused, because TeamUp would still hold the spot.
