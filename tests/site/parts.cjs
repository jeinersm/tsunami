// The browser suite's scenarios (tests/site/scenarios/<name>.cjs) in the order smoke.cjs runs them, and how to split
// them between runs side by side:
//
//   node tests/site/parts.cjs 1/10     prints the first of ten parts, for ONLY=... node tests/site/smoke.cjs
//
// Each has about how many seconds it takes while photographing on GitHub, so the parts come out about as long. A guess is fine for
// a new one: a wrong number only makes a part slower.
const SCENARIOS = {
  "loading-and-install": 60,
  "schedule": 80,
  "behind-sign-in": 30,
  "booking": 188,
  "waitlist-and-cancel": 83,
  "coach-practices": 25,
  "check-in": 40,
  "events-and-new-players": 24,
  "training": 180,
  "plans": 185,
  "plays": 98,
  "home-training": 270,
  "home-classes": 207,
  "guides": 175,
  "level-up": 119,
  "club": 148,
  "joining": 83,
  "team-life": 178,
  "look-and-flow": 20,
  navigation: 13,
  "members": 8,
  "payments": 35,
  "setup": 25,
  "accounts-from-teamup": 63,
  "usa-water-polo-status": 65,
  "teamup-import": 4,
  "usa-water-polo-import": 9,
  "discounts-and-debts": 61,
  "reports": 35,
  "closing-and-keyboard": 51,
  "new-versions": 10,
  "two-step-sign-in": 21,
  "seasonal": 288,
  "types-and-reminders": 70,
  "search": 17,
  "speed": 1,
};

// The longest first, each to the part with the least so far. Returns the names in each part.
function split(count, except = []) {
  const parts = Array.from({ length: count }, () => ({ seconds: 0, names: [] }));
  const names = Object.keys(SCENARIOS).filter((name) => !except.includes(name));
  for (const name of names.sort((a, b) => SCENARIOS[b] - SCENARIOS[a])) {
    const part = parts.reduce((least, p) => (p.seconds < least.seconds ? p : least));
    part.names.push(name);
    part.seconds += SCENARIOS[name];
  }
  return parts.map((part) => part.names);
}
module.exports = { SCENARIOS, split };

if (require.main === module) {
  const [, part, count] = /^(\d+)\/(\d+)$/.exec(process.argv[2] || "") || [];
  if (!(Number(part) >= 1 && Number(part) <= Number(count))) {
    console.error("Usage: parts.cjs <part>/<number of parts>");
    process.exit(2);
  }
  console.log(split(Number(count))[part - 1].join(","));
}
