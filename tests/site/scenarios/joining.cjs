// The first pages a new player sees, the new player waitlist, suspensions and practice leads.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { checkinFx, coachFixtures, coachOnly } = require(
  "../staff-fixtures.cjs",
);
const { testIntro, testFirstPage } = require("../intro.cjs");
const { testNewPlayers } = require("../new-players.cjs");
const { testBlocking } = require("../blocking.cjs");
const { testPracticeLeads } = require("../practice-leads.cjs");

async function testJoining({ browser, base }) {
  await testIntro({ browser, base, page, done, ok, fixtures });
  await testFirstPage({ browser, base, page, done, ok, coachFixtures });
  await testNewPlayers({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testBlocking({ browser, base, page, done, ok, coachFixtures });
  await testPracticeLeads({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
    coachOnly,
    checkinFx,
  });
}
module.exports = { testJoining };
