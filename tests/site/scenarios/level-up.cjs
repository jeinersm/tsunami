// Level up and Play it live.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { testLevelUp } = require("../level-up.cjs");

async function testLevelUpPages({ browser, base }) {
  await testLevelUp({ browser, base, page, done, ok, fixtures });
}
module.exports = { testLevelUpPages };
