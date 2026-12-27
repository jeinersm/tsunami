// Verifies immutable app-ctx lifecycle and ensures mutable connect* view wiring is gone.

import { assertEquals, assertThrows } from "jsr:@std/assert@1";
import { _resetAppCtxForTests, getAppCtx, initAppCtx } from "../../site/view-helpers.js";

Deno.test("app-ctx freezes once at startup and rejects double init or uninitialized access", () => {
  _resetAppCtxForTests();
  assertThrows(() => getAppCtx(), Error, "before initAppCtx");

  const act = async () => null;
  const refresh = async () => {};
  const render = () => {};
  const frozen = initAppCtx({ act, refresh, render });

  assertEquals(Object.isFrozen(frozen), true);
  assertEquals(getAppCtx(), frozen);
  assertThrows(() => initAppCtx({ act, refresh, render }), Error, "already initialized");

  _resetAppCtxForTests();
});

Deno.test("site/ has zero mutable connectPracticesView or connectStaffView setters", () => {
  for (const file of ["site/app.js", "site/practices-view.js", "site/staff-view.js"]) {
    const src = Deno.readTextFileSync(file);
    assertEquals(src.includes("connectPracticesView"), false, `${file} still references connectPracticesView`);
    assertEquals(src.includes("connectStaffView"), false, `${file} still references connectStaffView`);
  }
});
