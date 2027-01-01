// Team events, votes and awards, the board and photos, after practice, member pauses, free practices, asking for help, and
// error reports.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, ME } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");
const { testClubEvents } = require("../club-events.cjs");
const { testSuperlatives } = require("../superlatives.cjs");
const { testAwardJar } = require("../award-jar.cjs");
const { testBoard } = require("../board.cjs");
const { testPictures } = require("../pictures.cjs");
const { testAfterPractice } = require("../after-practice.cjs");
const { testLifecycle } = require("../lifecycle.cjs");
const { testFreePractice } = require("../free-practice.cjs");
const { testPlayerProblems } = require("../player-problems.cjs");
const { testAppErrors } = require("../app-errors.cjs");

async function testTeamLife({ browser, base }) {
  await testClubEvents({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testSuperlatives({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testAwardJar({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testBoard({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
    ME,
  });
  await testPictures({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
    ME,
  });
  await testAfterPractice({ browser, base, page, done, ok, fixtures });
  await testLifecycle({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testFreePractice({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testPlayerProblems({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testAppErrors({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
}
module.exports = { testTeamLife };
