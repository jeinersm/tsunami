// docs/invariants.md names, for each promise, the checks that prove it as `file` › "check name". This keeps the page
// honest: every named check must still exist in that file, and every promise must name at least one.
import { assertEquals } from "jsr:@std/assert@1";
import { readRepo } from "./diagrams.ts";

export function proofsIn(markdown: string): { promise: string; proofs: { file: string; name: string }[] }[] {
  return markdown.split("\n").filter((l) => /^\| [A-Z]/.test(l) && !l.startsWith("| Promise")).map((row) => {
    const [, promise, proved] = row.split(" | ").length >= 2 ? row.match(/^\| (.*?) \| (.*) \|$/)! : ["", row, ""];
    return { promise, proofs: [...proved.matchAll(/`([^`]+)` › "([^"]+)"/g)].map((m) => ({ file: m[1], name: m[2] })) };
  });
}

const promises = proofsIn(readRepo("docs/invariants.md"));

Deno.test("docs/invariants.md lists promises, each with a proof", () => {
  assertEquals(promises.length >= 15, true);
  assertEquals(promises.filter((p) => p.proofs.length === 0).map((p) => p.promise), []);
});

Deno.test("every check docs/invariants.md names exists in the file it names", () => {
  const missing = promises.flatMap((p) => p.proofs).filter(({ file, name }) => {
    try { return !readRepo(file).includes(name); } catch { return true; }
  });
  assertEquals(missing.map(({ file, name }) => `${file}: "${name}"`), []);
});

Deno.test("the invariants check catches a renamed check and a promise with no proof", () => {
  const page = `| Promise | Proved by |\n|---|---|\n| A real one. | \`tests/functions/diagrams.ts\` › "export function diagramsIn" |\n` +
    `| Renamed. | \`tests/functions/diagrams.ts\` › "no such check name" |\n| Unproved. | trust me |`;
  const found = proofsIn(page);
  assertEquals(found.length, 3);
  assertEquals(found[2].proofs, []);
  assertEquals(found.flatMap((p) => p.proofs).filter(({ file, name }) => !readRepo(file).includes(name)).length, 1);
});
