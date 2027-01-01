// Cap numbers, coaching tools, plans for a practice and a season, and team news.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, OTHER, practice } = require("../fixtures.cjs");
const { coachFixtures, coachOnly } = require("../staff-fixtures.cjs");
const { testCapNumbers } = require("../cap-numbers.cjs");
const { testCoaching } = require("../coaching.cjs");
const { testCoachReads } = require("../coach-reads.cjs");
const { testPastNews } = require("../past-news.cjs");
const { testPastPlans } = require("../past-plans.cjs");
const { testPlan } = require("../plan.cjs");
const { testSeasonPlan } = require("../season-plan.cjs");

async function testTraining({ browser, base }) {
  await testCapNumbers({ browser, base, page, done, ok, fixtures, practice, OTHER });
  await testCoaching({ browser, base, page, done, ok, coachOnly, fixtures, practice });
  await testPlan({ browser, base, page, done, ok, coachOnly, fixtures, practice });
  await testPastPlans({ browser, base, page, done, ok, fixtures, practice });
  await testPastNews({ browser, base, page, done, ok, coachFixtures, fixtures });
  await testSeasonPlan({ browser, base, page, done, ok, coachOnly, coachFixtures, fixtures, practice });
  await testCoachReads({ browser, base, page, done, ok, coachOnly, fixtures });
}
module.exports = { testTraining };
