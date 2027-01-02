// The play library, drawing and suggesting plays, and their mirror image.
// Called by smoke.cjs.
const { done, ok, page } = require("../harness.cjs");
const { fixtures, practice } = require("../fixtures.cjs");
const { testPlays } = require("../plays.cjs");
const { testPlayMirror } = require("../play-mirror.cjs");

async function testPlaysPages({ browser, base }) {
  await testPlays({ browser, base, page, done, ok, fixtures, practice });
  await testPlayMirror({ browser, base, page, done, ok, fixtures });
}
module.exports = { testPlaysPages };
