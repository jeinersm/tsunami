# Decision log

One short page per decision: what we chose, what we turned down, and why. A new decision gets the next number. A
decision that is replaced keeps its page, marked "Replaced by NNNN".

| # | Decision | Date |
|---|---|---|
| [0001](0001-rules-in-the-database.md) | Every booking, payment and refund rule lives in the database | Dec 2026 |
| [0002](0002-functions-not-row-policies.md) | Changes go through database functions with full rights, not row policies | Dec 2026 |
| [0003](0003-stripe-checkout.md) | Stripe Checkout, not our own payment form | Dec 2026 |
| [0004](0004-each-stripe-message-once.md) | Each Stripe message is recorded once | Dec 2026 |
| [0005](0005-gmail-sender.md) | The club Gmail account sends email | Dec 21, 2026 |
| [0006](0006-accepted-advisor-warnings.md) | Three Supabase advisor warnings are accepted | Dec 22, 2026 |
| [0007](0007-supabase-free-plan.md) | Stay on the Supabase Free plan | Dec 22, 2026 |
| [0008](0008-leaked-password-check-in-site.md) | The leaked-password check runs in the site | Dec 22, 2026 |
| [0009](0009-no-captcha-yet.md) | No captcha until the logs show a need | Dec 22, 2026 |
| [0010](0010-design-rules-as-tests.md) | Design rules are tests; visitors and players get the least table rights | Dec 22, 2026 |
