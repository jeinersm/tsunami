# Accessibility

SF Tsunami Practice Signup is built to be usable by all club members and coaches on phones, tablets, and desktops. We aim to meet **WCAG 2.1 Level A and AA** across the web app (`signup.tsunamipolo.org`).

## Automated accessibility checks

Pull requests and deployments are checked automatically in CI:

- **WCAG 2.1 A and AA audits:** `.github/workflows/browser-phone.yml` runs `axe-core` across every tested screen on emulated **iPhone 13** and **Pixel 7** viewports.
- **Color contrast:** `tests/site/palette.cjs` verifies at least a **4.5:1** contrast ratio for text and background color pairs in both light and dark modes.
- **Touch targets:** `tests/site/taps.cjs` verifies interactive controls are at least **44×44 px** (24 px in the compact team picker).
- **Responsive layout:** `tests/site/smoke.cjs` and `tests/site/header_fit.cjs` check for horizontal overflow down to 320 px phone widths, and `.github/workflows/safari.yml` exercises core journeys in Mobile Safari on an iPhone simulator.

## Supported environments

- **Mobile:** iOS Safari and Android Chrome (including Home Screen web app mode)
- **Desktop:** Current versions of Safari, Chrome, Firefox, and Edge
- **Preferences:** Light and dark color schemes, keyboard navigation, and standard browser zoom

## Known limitations

- **Third-party payment screens:** Checkout and subscription billing management are hosted by Stripe and rely on Stripe's accessibility implementation.
- **Visual play diagrams:** Coach play diagrams use inline SVG; we welcome feedback on improving text alternatives and keyboard workflows for coach tools.

## Reporting an accessibility barrier

If you run into an accessibility barrier on any screen, please let us know so we can fix it:

- Open a GitHub issue using the **Bug report** template, or
- Email [meinersjames+tsunami@gmail.com](mailto:meinersjames+tsunami@gmail.com)

Helpful details to include: the screen or action where the barrier occurred, your device and browser, and any assistive technology you were using (such as VoiceOver, TalkBack, or keyboard-only navigation).
