// docs/invariants.md names, for each promise, the checks that prove it as `file` › "check name"; docs/flows.md does
// the same for each way a flow can go wrong, and docs/threat-model.md for each risk. This keeps both pages honest:
// every named check must still exist in that file, and every row must name at least one.
import { assertEquals } from "jsr:@std/assert@1";
import { readRepo } from "./diagrams.ts";

export function proofsIn(
  markdown: string,
): { promise: string; rest: string; proofs: { file: string; name: string }[] }[] {
  const rows = markdown.split("\n").filter((l) =>
    /^\| [A-Z]/.test(l) && !/^\| (Promise|What goes wrong|Risk) \|/.test(l)
  );
  return rows.map((row) => {
    const [, promise, proved] = row.split(" | ").length >= 2 ? row.match(/^\| (.*?) \| (.*) \|$/)! : ["", row, ""];
    return {
      promise,
      rest: proved,
      proofs: [...proved.matchAll(/`([^`]+)` › "([^"]+)"/g)].map((m) => ({ file: m[1], name: m[2] })),
    };
  });
}

const promises = proofsIn(readRepo("docs/invariants.md"));
const failures = proofsIn(readRepo("docs/flows.md"));
const risks = proofsIn(readRepo("docs/threat-model.md"));

Deno.test("docs/invariants.md lists promises, each with a proof", () => {
  assertEquals(promises.length >= 15, true);
  assertEquals(promises.filter((p) => p.proofs.length === 0).map((p) => p.promise), []);
});

Deno.test("docs/flows.md lists what can go wrong in each flow, each with a proof", () => {
  assertEquals(failures.length >= 18, true);
  assertEquals(failures.filter((p) => p.proofs.length === 0).map((p) => p.promise), []);
});

// A risk is either handled, with a proof, or accepted, saying so.
export const unhandled = (rows: ReturnType<typeof proofsIn>) =>
  rows.filter((r) => r.proofs.length === 0 && !r.rest.startsWith("Accepted risk")).map((r) => r.promise);
Deno.test("docs/threat-model.md: every risk names a proof or says it is accepted", () => {
  assertEquals(risks.length >= 15, true);
  assertEquals(unhandled(risks), []);
});
// Follow psql \ir includes (e.g. tests/db_test.sql -> tests/db/*.sql) so docs can keep naming the entry file.
function readProofFile(file: string): string {
  const text = readRepo(file);
  if (!file.endsWith(".sql")) return text;
  const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
  return [text, ...[...text.matchAll(/^\\ir\s+(\S+)/gm)].map((m) => readRepo(dir + m[1]))].join("\n");
}

Deno.test("every check the promises, flows and threat model pages name exists in the file it names", () => {
  const missing = [...promises, ...failures, ...risks].flatMap((p) => p.proofs).filter(({ file, name }) => {
    try {
      return !readProofFile(file).includes(name);
    } catch {
      return true;
    }
  });
  assertEquals(missing.map(({ file, name }) => `${file}: "${name}"`), []);
});

Deno.test("the invariants check catches a renamed check and a promise with no proof", () => {
  const page =
    `| Promise | Proved by |\n|---|---|\n| A real one. | \`tests/functions/diagrams.ts\` › "export function diagramsIn" |\n` +
    `| Renamed. | \`tests/functions/diagrams.ts\` › "no such check name" |\n| Unproved. | trust me |`;
  const found = proofsIn(page);
  assertEquals(found.length, 3);
  assertEquals(found[2].proofs, []);
  assertEquals(unhandled(proofsIn(`| A risk. | Accepted risk for now. | — |\n| Another. | We hope. | — |`)), [
    "Another.",
  ]);
  assertEquals(found.flatMap((p) => p.proofs).filter(({ file, name }) => !readRepo(file).includes(name)).length, 1);
});
