// Tournaments, club records, safety, questions and concerns, who sees names, new accounts, the new player waitlist, suspensions, practice leads, team events, member
// pauses and error reports.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, ME } = require("../fixtures.cjs");
const { checkinFx, coachFixtures, coachOnly } = require(
  "../staff-fixtures.cjs",
);
const { testAfterPractice } = require("../after-practice.cjs");
const { testAppErrors } = require("../app-errors.cjs");
const { testAwardJar } = require("../award-jar.cjs");
const { testBoard } = require("../board.cjs");
const { testPictures } = require("../pictures.cjs");
const { testBlocking } = require("../blocking.cjs");
const { testClubEvents } = require("../club-events.cjs");
const { testClubRecords } = require("../club-records.cjs");
const { testCohortDays } = require("../cohort-days.cjs");
const { testFreePractice } = require("../free-practice.cjs");
const { testFeedback } = require("../feedback.cjs");
const { testLifecycle } = require("../lifecycle.cjs");
const { testFirstPage, testIntro } = require("../intro.cjs");
const { testNewPlayers } = require("../new-players.cjs");
const { testNewAccounts } = require("../new-accounts.cjs");
const { testPlayerProblems } = require("../player-problems.cjs");
const { testPracticeLeads } = require("../practice-leads.cjs");
const { testRosterNames } = require("../roster-names.cjs");
const { testSafety } = require("../safety.cjs");
const { testSuperlatives } = require("../superlatives.cjs");
const { testTeamChat } = require("../team-chat.cjs");
const { testTournaments } = require("../tournaments.cjs");

async function testClub({ browser, base }) {
  await testTournaments({ browser, base, page, done, ok, fixtures });
  await testClubRecords({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testSafety({ browser, base, page, done, ok, fixtures, coachFixtures });
  await testFeedback({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testTeamChat({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testRosterNames({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
    ME,
  });
  await testNewAccounts({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
  await testCohortDays({
    browser,
    base,
    page,
    done,
    ok,
    fixtures,
    coachFixtures,
  });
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
module.exports = { testClub };
