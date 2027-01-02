// Train at home.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { testHomeTraining } = require("../home-training.cjs");

async function testHomeTrainingPages({ browser, base }) {
  await testHomeTraining({ browser, base, page, done, ok, fixtures });
}
module.exports = { testHomeTrainingPages };
