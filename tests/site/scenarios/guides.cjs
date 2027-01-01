// The guides, the rules, lessons, the new player guide, and what players get for a practice.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, practice } = require("../fixtures.cjs");
const { coachOnly } = require("../staff-fixtures.cjs");
const { testGuides } = require("../guides.cjs");
const { testRules } = require("../rules.cjs");
const { testFieldGuides } = require("../field-guides.cjs");
const { testPlayerHelp } = require("../player-help.cjs");
const { testLessons } = require("../lessons.cjs");
const { testNewPlayerGuide } = require("../new-player-guide.cjs");

async function testGuidesPages({ browser, base }) {
  await testGuides({ browser, base, page, done, ok, coachOnly });
  await testRules({ browser, base, page, done, ok });
  await testFieldGuides({ browser, base, page, done, ok, fixtures });
  await testPlayerHelp({ browser, base, page, done, ok, fixtures, practice });
  await testLessons({
    browser,
    base,
    page,
    done,
    ok,
    coachOnly,
    fixtures,
    practice,
  });
  await testNewPlayerGuide({ browser, base, page, done, ok, coachOnly });
}
module.exports = { testGuidesPages };
