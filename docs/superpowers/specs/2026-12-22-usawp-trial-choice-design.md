# USA Water Polo agreement: membership or trial

**Why.** Most players are not on a USA Water Polo trial, so they should not have to acknowledge the trial's two-day
wait. The app cannot tell who is on a trial when it matters (a newcomer's trial only shows up in the next monthly
upload, after they have agreed and booked), so the player says which applies.

**Approaches considered.**
1. Reword the second statement so it applies only "if I'm on a trial". No code, but everyone ticks a line that rarely applies.
2. **Chosen (James):** players choose "I have a USA Water Polo membership" or "I'm using a USA Water Polo trial" and tick
   only that choice's statements.
3. Decide from the monthly upload. Wrong for exactly the newcomers the trial line is for.

**What James approved, word for word.**
- "Which describes you?"
  - "I have a USA Water Polo membership" → tick "I have an active USA Water Polo membership."
  - "I'm using a USA Water Polo trial" → tick "I have registered, or will register, for a USA Water Polo trial membership."
    and "I acknowledge that USA Water Polo's trial membership does not go into effect immediately and that I must
    register for the trial at least two days before attending practice."
- Players who agreed to version 1 are not asked again ("the players who agreed are good with the previous version").

**Design.**
- `agreements.trial_statements`: statements for players on a trial. Only the USA Water Polo agreement may have them, and
  only alongside statements for members. The choice labels are fixed in the site.
- `agreement_acceptances.on_trial`: the player's choice (null for agreements without a choice).
- `accept_agreement(p_agreement, p_checked, p_on_trial)`: with trial statements, the player must choose and tick every
  statement for that choice.
- `agreements.counts_from`: the earliest version whose acceptance still counts. Publishing asks everyone again by default
  (`counts_from` = the new version); a coach can untick "Ask everyone to agree again", and then earlier agreements keep
  counting. `missing_agreement` and the new `agreement_status` view (one row per player per current agreement they
  are covered for, readable by the player and by coaches) use this rule.
- The migration publishes version 2 of the USA Water Polo agreement with the wording above, keeping version 1 agreements.
- Account page: the choice, then that choice's statements; a player covered by an earlier version sees "Agreed … (version 1)".
- Coach tools: Setup → Agreements has "For members" and "For players on a trial" boxes and the "Ask everyone to agree
  again" box; a member's details show "Agreed as a member" or "Agreed as on a trial". The data download includes the choice.
- A trial player who later gets a full membership is not asked again.
