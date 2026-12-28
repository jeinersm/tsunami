// Pure unit tests for the delta-debugging sequence shrinker (tests/functions/shrink.ts).
import { assertEquals } from "jsr:@std/assert@1";
import { shrinkSteps } from "./shrink.ts";

Deno.test("shrinkSteps minimizes a planted 3-step failure inside a 150-step sequence", async () => {
  const steps = Array.from({ length: 150 }, (_, i) => `step-${i}`);
  // Plant failure when steps 19, 73, and 141 all appear in order.
  const fails = (cand: readonly string[]) => {
    const a = cand.indexOf("step-19");
    const b = cand.indexOf("step-73");
    const c = cand.indexOf("step-141");
    return a !== -1 && b > a && c > b;
  };
  assertEquals(fails(steps), true);
  const minimal = await shrinkSteps(steps, fails);
  assertEquals(minimal, ["step-19", "step-73", "step-141"]);
});

Deno.test("shrinkSteps respects single-step and empty inputs", async () => {
  assertEquals(await shrinkSteps([], () => true), []);
  assertEquals(await shrinkSteps(["only"], () => true), ["only"]);
});
