// Cap numbers, coaching tools, team news and swim sets.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, OTHER, practice } = require("../fixtures.cjs");
const { coachFixtures, coachOnly } = require("../staff-fixtures.cjs");
const { testCapNumbers } = require("../cap-numbers.cjs");
const { testCoaching } = require("../coaching.cjs");
const { testPastNews } = require("../past-news.cjs");
const { testSetMaker } = require("../set-maker.cjs");
const { testPhotoFinish } = require("../photo-finish.cjs");
const { testSanDiego } = require("../san-diego.cjs");
const { testSoloSwims } = require("../solo-swims.cjs");

async function testTraining({ browser, base }) {
  await testCapNumbers({ browser, base, page, done, ok, fixtures, practice, OTHER });
  await testCoaching({ browser, base, page, done, ok, coachOnly, fixtures, practice });
  await testPastNews({ browser, base, page, done, ok, coachFixtures, fixtures });
  await testSetMaker({ browser, base });
  await testPhotoFinish({ browser, base });
  await testSoloSwims({ browser, base });
  await testSanDiego({ browser, base });
}
module.exports = { testTraining };
