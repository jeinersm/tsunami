// Cap numbers, coaching tools, the plan for a practice, and plays.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, OTHER, practice } = require("../fixtures.cjs");
const { coachFixtures, coachOnly } = require("../staff-fixtures.cjs");
const { testCapNumbers } = require("../cap-numbers.cjs");
const { testCoaching } = require("../coaching.cjs");
const { testCoachReads } = require("../coach-reads.cjs");
const { testFieldGuides } = require("../field-guides.cjs");
const { testLevelUp } = require("../level-up.cjs");
const { testPlayerHelp } = require("../player-help.cjs");
const { testGuides } = require("../guides.cjs");
const { testHomeTraining } = require("../home-training.cjs");
const { testLessons } = require("../lessons.cjs");
const { testNewPlayerGuide } = require("../new-player-guide.cjs");
const { testPastNews } = require("../past-news.cjs");
const { testPastPlans } = require("../past-plans.cjs");
const { testPlan } = require("../plan.cjs");
const { testRules } = require("../rules.cjs");
const { testSeasonPlan } = require("../season-plan.cjs");
const { testPlays } = require("../plays.cjs");
const { testPlayMirror } = require("../play-mirror.cjs");

async function testTraining({ browser, base }) {
  await testCapNumbers({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    practice,
    OTHER,
  });
  await testCoaching({
    browser,
    base,
    page,
    done,
    ok,
    coachOnly,
    fixtures,
    practice,
  });
  await testPlan({
    browser,
    base,
    page,
    done,
    ok,
    coachOnly,
    fixtures,
    practice,
  });
  await testPastPlans({ browser, base, page, done, ok, fixtures, practice });
  await testPastNews({
    browser,
    base,
    page,
    done,
    ok,
    coachFixtures,
    fixtures,
  });
  await testSeasonPlan({
    browser,
    base,
    page,
    done,
    ok,
    coachOnly,
    coachFixtures,
    fixtures,
    practice,
  });
  await testPlays({ browser, base, page, done, ok, fixtures, practice });
  await testPlayMirror({ browser, base, page, done, ok, fixtures });
  await testHomeTraining({ browser, base, page, done, ok, fixtures });
  await testGuides({ browser, base, page, done, ok, coachOnly });
  await testRules({ browser, base, page, done, ok });
  await testFieldGuides({ browser, base, page, done, ok, fixtures });
  await testLevelUp({ browser, base, page, done, ok, fixtures });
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
  await testCoachReads({ browser, base, page, done, ok, coachOnly, fixtures });
}
module.exports = { testTraining };
