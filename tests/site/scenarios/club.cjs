// Tournaments, club records, safety, questions and concerns, the WhatsApp link, who sees names, new accounts and
// cohort days.
// Called by smoke.cjs.
const { becomes, done, ok, page } = require("../harness.cjs");
const { fixtures, ME } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");
const { testClubHome } = require("../club-home.cjs");
const { testClubRecords } = require("../club-records.cjs");
const { testCohortDays } = require("../cohort-days.cjs");
const { testCouldntLoad } = require("../couldnt-load.cjs");
const { testFeedback } = require("../feedback.cjs");
const { testNewAccounts } = require("../new-accounts.cjs");
const { testRosterNames } = require("../roster-names.cjs");
const { testSafety } = require("../safety.cjs");
const { testTeamChat } = require("../team-chat.cjs");
const { testTournaments } = require("../tournaments.cjs");

async function testClub({ browser, base }) {
  await testClubHome({ browser, base, page, done, ok, coachFixtures });
  await testCouldntLoad({ browser, base, page, done, ok, becomes, fixtures, coachFixtures });
  await testTournaments({ browser, base, page, done, ok, fixtures });
  await testClubRecords({ browser, base, page, done, ok, fixtures, coachFixtures });
  await testSafety({ browser, base, page, done, ok, fixtures, coachFixtures });
  await testFeedback({ browser, base, page, done, ok, fixtures, coachFixtures });
  await testTeamChat({ browser, base, page, done, ok, fixtures, coachFixtures });
  await testRosterNames({ browser, base, page, done, ok, fixtures, coachFixtures, ME });
  await testNewAccounts({ browser, base, page, done, ok, fixtures, coachFixtures });
  await testCohortDays({ browser, base, page, done, ok, fixtures, coachFixtures });
}
module.exports = { testClub };
