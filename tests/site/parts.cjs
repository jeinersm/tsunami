// The browser suite's scenarios (tests/site/scenarios/<name>.cjs) in the order smoke.cjs runs them, and how to split
// them between runs side by side:
//
//   node tests/site/parts.cjs 1/6      prints the first of six parts, for ONLY=... node tests/site/smoke.cjs
//
// Each has about how many seconds it takes while photographing, so the parts come out about as long. A guess is fine for
// a new one: a wrong number only makes a part slower.
const SCENARIOS = {
  "loading-and-install": 40,
  "front-door": 15,
  "schedule": 30,
  "behind-sign-in": 15,
  "booking": 85,
  "waitlist-and-cancel": 37,
  "coach-practices": 17,
  "check-in": 24,
  "events-and-new-players": 20,
  "training": 75,
  "club": 100,
  "look-and-flow": 20,
  navigation: 12,
  "members": 10,
  "payments": 30,
  "setup": 30,
  "accounts-from-teamup": 25,
  "usa-water-polo-status": 35,
  "teamup-import": 8,
  "usa-water-polo-import": 11,
  "discounts-and-debts": 44,
  "reports": 14,
  "closing-and-keyboard": 40,
  "new-versions": 20,
  "two-step-sign-in": 12,
  "seasonal": 30,
  "types-and-reminders": 15,
  "search": 60,
  "speed": 1,
};

// The longest first, each to the part with the least so far. Returns the names in each part.
function split(count, except = []) {
  const parts = Array.from(
    { length: count },
    () => ({ seconds: 0, names: [] }),
  );
  const names = Object.keys(SCENARIOS).filter((name) => !except.includes(name));
  for (const name of names.sort((a, b) => SCENARIOS[b] - SCENARIOS[a])) {
    const part = parts.reduce((
      least,
      p,
    ) => (p.seconds < least.seconds ? p : least));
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
