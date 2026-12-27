// @ts-check
// Immutable startup context shared by view modules (replaces mutable connect* setters).

/** @type {Readonly<import("./types.js").AppContext> | null} */
let _ctx = null;

/**
 * Bind the application shell's core helpers once at startup.
 * @param {import("./types.js").AppContext} ctx
 * @returns {Readonly<import("./types.js").AppContext>}
 */
export function initAppCtx(ctx) {
  if (_ctx) throw new Error("App context is already initialized.");
  if (!ctx || typeof ctx.act !== "function" || typeof ctx.refresh !== "function" || typeof ctx.render !== "function") {
    throw new Error("App context requires act, refresh, and render functions.");
  }
  _ctx = Object.freeze({ ...ctx });
  return _ctx;
}

/**
 * Retrieve the frozen application context.
 * @returns {Readonly<import("./types.js").AppContext>}
 */
export function getAppCtx() {
  if (!_ctx) throw new Error("App context accessed before initAppCtx().");
  return _ctx;
}

/**
 * Reset context (tests only).
 */
export function _resetAppCtxForTests() {
  _ctx = null;
}
