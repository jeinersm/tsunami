// Plans for a practice and a season, past plans, and what a coach has read.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, practice } = require("../fixtures.cjs");
const { coachFixtures, coachOnly } = require("../staff-fixtures.cjs");
const { testCoachReads } = require("../coach-reads.cjs");
const { testPastPlans } = require("../past-plans.cjs");
const { testPlan } = require("../plan.cjs");
const { testSeasonPlan } = require("../season-plan.cjs");

async function testPlans({ browser, base }) {
  await testPlan({ browser, base, page, done, ok, coachOnly, fixtures, practice });
  await testPastPlans({ browser, base, page, done, ok, fixtures, practice });
  await testSeasonPlan({ browser, base, page, done, ok, coachOnly, coachFixtures, fixtures, practice });
  await testCoachReads({ browser, base, page, done, ok, coachOnly, fixtures });
}
module.exports = { testPlans };
