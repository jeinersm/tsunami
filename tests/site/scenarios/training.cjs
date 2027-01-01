// Cap numbers, coaching tools and team news.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, OTHER, practice } = require("../fixtures.cjs");
const { coachFixtures, coachOnly } = require("../staff-fixtures.cjs");
const { testCapNumbers } = require("../cap-numbers.cjs");
const { testCoaching } = require("../coaching.cjs");
const { testPastNews } = require("../past-news.cjs");

async function testTraining({ browser, base }) {
  await testCapNumbers({ browser, base, page, done, ok, fixtures, practice, OTHER });
  await testCoaching({ browser, base, page, done, ok, coachOnly, fixtures, practice });
  await testPastNews({ browser, base, page, done, ok, coachFixtures, fixtures });
}
module.exports = { testTraining };
