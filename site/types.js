// @ts-check
// Shared JSDoc type definitions for zero-build browser type checking (jsconfig.json).
// Contains zero runtime code; imported only via JSDoc @typedef / import("./types.js").

/**
 * @typedef {object} Profile
 * @property {string} id
 * @property {string} email
 * @property {string | null} first_name
 * @property {string | null} last_name
 * @property {"player" | "coach" | "admin"} role
 * @property {string | null} [phone]
 * @property {string | null} [pronouns]
 * @property {boolean} [pronouns_shown]
 * @property {string | null} [gender]
 * @property {string | null} [usaw_number]
 * @property {string | null} [usaw_expires]
 * @property {string | null} [usaw_status]
 * @property {string | null} [medical_notes]
 * @property {string | null} [allergies]
 */

/**
 * @typedef {object} Practice
 * @property {string} id
 * @property {string} title
 * @property {number} start
 * @property {number} end
 * @property {number} fieldCap
 * @property {number} goalieCap
 * @property {number | null} [fee]
 * @property {string | null} [notes]
 * @property {boolean} [cancelled]
 */

/**
 * @typedef {object} Signup
 * @property {string} id
 * @property {string} practice_id
 * @property {string} user_id
 * @property {"field" | "goalie"} role
 * @property {"pending" | "confirmed" | "waitlist" | "cancelled"} status
 * @property {string | null} [team]
 * @property {boolean} [checked_in]
 * @property {boolean} [no_show]
 */

/**
 * @typedef {object} PlayStep
 * @property {Record<string, [number, number]>} [at]
 * @property {[number, number]} [ball]
 * @property {[number, number][]} [line]
 * @property {string} [shooter]
 * @property {string} [name]
 * @property {string} [say]
 * @property {Record<string, string>} [jobs]
 */

/**
 * @typedef {object} AppContext
 * @property {(fn: () => Promise<unknown>, ok?: string | ((result: unknown) => string), opts?: Record<string, unknown>) => Promise<unknown>} act
 * @property {() => Promise<void>} refresh
 * @property {() => void} render
 * @property {Record<string, unknown>} [account]
 */

export {};
