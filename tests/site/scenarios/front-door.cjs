// The first page, people waiting for approval, and approving them. Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { coachFixtures } = require("../staff-fixtures.cjs");
const { testFrontDoor } = require("../front-door.cjs");

const testFrontDoorPages = ({ browser, base }) =>
  testFrontDoor({ browser, base, page, done, ok, fixtures, coachFixtures });

module.exports = { testFrontDoorPages };
