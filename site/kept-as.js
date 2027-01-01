// @ts-check
// What someone writes down for themselves in Level up, kept on this device under who they are.
import { S } from "./app-state.js?v=__BUILD__";

/** Where something someone wrote down for themselves is kept on this device. Once they're signed in it has their id, so the
 * next person to sign in here doesn't see it. What was there before that goes to them. @param {string} name */
export function keptAs(name) {
  const who = S.session?.user.id, before = localStorage.getItem(name);
  if (!who) return name;
  const key = name + ":" + who;
  if (before && !localStorage.getItem(key)) {
    localStorage.setItem(key, before);
    localStorage.removeItem(name);
  }
  return key;
}
