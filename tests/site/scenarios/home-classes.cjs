// Train at home: the classes, and who sees the log.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures } = require("../fixtures.cjs");
const { testHomeClasses } = require("../home-training.cjs");

async function testHomeClassesPages({ browser, base }) {
  await testHomeClasses({ browser, base, page, done, ok, fixtures });
}
module.exports = { testHomeClassesPages };
