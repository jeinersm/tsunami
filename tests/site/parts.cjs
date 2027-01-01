// The browser suite's scenarios (tests/site/scenarios/<name>.cjs) in the order smoke.cjs runs them, and how to split
// them between runs side by side:
//
//   node tests/site/parts.cjs 1/10     prints the first of ten parts, for ONLY=... node tests/site/smoke.cjs
//
// Each has about how many seconds it takes while photographing, so the parts come out about as long. A guess is fine for
// a new one: a wrong number only makes a part slower.
const SCENARIOS = {
  "loading-and-install": 53,
  "schedule": 64,
  "booking": 141,
  "waitlist-and-cancel": 63,
  "coach-practices": 21,
  "check-in": 41,
  "events-and-new-players": 27,
  "training": 158,
  "plays": 60,
  "home-training": 112,
  "guides": 97,
  "level-up": 62,
  "club": 154,
  "joining": 75,
  "team-life": 127,
  "look-and-flow": 15,
  navigation: 12,
  "members": 12,
  "payments": 31,
  "setup": 31,
  "accounts-from-teamup": 49,
  "usa-water-polo-status": 49,
  "teamup-import": 6,
  "usa-water-polo-import": 11,
  "discounts-and-debts": 62,
  "reports": 32,
  "closing-and-keyboard": 49,
  "new-versions": 13,
  "two-step-sign-in": 18,
  "seasonal": 207,
  "types-and-reminders": 67,
  "search": 22,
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
