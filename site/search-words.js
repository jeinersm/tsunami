// @ts-check
// Searching by word, for Past practice plans and Past team news. "6-on-5" and "6 on 5" are the same search, and so are
// "Días" and "dias".
/** @param {string} text */
export const searchWords = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether every word typed starts one of these words. @param {string[]} words @param {string} typed */
export const hasWords = (words, typed) => searchWords(typed).every((w) => words.some((x) => x.startsWith(w)));
