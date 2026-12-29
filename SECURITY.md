# Security Policy

## Reporting a vulnerability

Do **not** open a public GitHub issue for security vulnerabilities.

Instead, report security issues privately using either option:

1. **GitHub Private Vulnerability Reporting** (preferred if enabled): go to the repository's **Security** tab and select **Report a vulnerability**.
2. **Email:** send a report to [meinersjames+tsunami@gmail.com](mailto:meinersjames+tsunami@gmail.com) with the subject line `[Security] Tsunami: <short description>`.

Please include:

- A clear description of the issue and its potential impact
- Steps to reproduce (or a minimal proof of concept)
- The affected file, Edge Function, database RPC, or screen

## Scope

We are especially interested in issues affecting:

- Postgres Row Level Security (RLS) policies, database function permissions, or privilege escalation
- Staff two-step sign-in (`aal2`) enforcement
- Stripe Checkout, refund, or webhook signature/idempotency handling
- Exposure of member personal data or authentication tokens
- Cross-site scripting (XSS) or unsafe rendering in `site/`

For details on our trust boundaries and automated security checks, see [docs/threat-model.md](docs/threat-model.md).

## What to expect

- We aim to acknowledge reports within **3 business days**.
- Once confirmed, we will work on a fix and coordinate disclosure with you after the fix is deployed to production.
- Please avoid testing against the live production site or live Stripe endpoints; all database, Edge Function, and browser tests can be run locally against a disposable Postgres instance (see [docs/testing.md](docs/testing.md)).
