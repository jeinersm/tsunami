// Contract check: every RPC mocked in tests/site/fake-supabase.js must exist in
// supabase/functions/_shared/db_types.ts (DbFunctions and DbFunctionReturns) so
// browser test mocks cannot silently drift from the real Postgres schema.

import { assertEquals } from "jsr:@std/assert@1";
import ts from "npm:typescript@5.8.3";

function extractMockRpcs(sourceText: string): string[] {
  const sf = ts.createSourceFile("fake-supabase.js", sourceText, ts.ScriptTarget.Latest, true);
  const names: string[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "rpcs" &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop)) {
          const k = prop.name;
          if (ts.isIdentifier(k) || ts.isStringLiteral(k)) names.push(k.text);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return names;
}

function extractInterfaceKeys(sourceText: string, interfaceName: string): Set<string> {
  const sf = ts.createSourceFile("db_types.ts", sourceText, ts.ScriptTarget.Latest, true);
  const keys = new Set<string>();
  function visit(node: ts.Node) {
    if (ts.isInterfaceDeclaration(node) && node.name.text === interfaceName) {
      for (const member of node.members) {
        if (ts.isPropertySignature(member) && member.name) {
          if (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) {
            keys.add(member.name.text);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return keys;
}

Deno.test("every RPC mocked in fake-supabase.js exists in DbFunctions and DbFunctionReturns", () => {
  const fakeSrc = Deno.readTextFileSync("tests/site/fake-supabase.js");
  const dbTypesSrc = Deno.readTextFileSync("supabase/functions/_shared/db_types.ts");

  const mockRpcs = extractMockRpcs(fakeSrc);
  const dbFunctions = extractInterfaceKeys(dbTypesSrc, "DbFunctions");
  const dbReturns = extractInterfaceKeys(dbTypesSrc, "DbFunctionReturns");

  assertEquals(mockRpcs.length > 50, true, "expected fake-supabase.js to mock >50 RPCs");

  const missingFromFunctions = mockRpcs.filter((name) => !dbFunctions.has(name));
  const missingFromReturns = mockRpcs.filter((name) => !dbReturns.has(name));

  assertEquals(
    missingFromFunctions,
    [],
    `fake-supabase.js mocks RPCs missing from DbFunctions: ${missingFromFunctions.join(", ")}`,
  );
  assertEquals(
    missingFromReturns,
    [],
    `fake-supabase.js mocks RPCs missing from DbFunctionReturns: ${missingFromReturns.join(", ")}`,
  );
});

Deno.test("contract extractor catches a misspelled mock RPC", () => {
  const sample = `const rpcs = { claim_spot: () => ({}), definitely_not_a_real_rpc: () => ({}) };`;
  const dbTypesSrc = Deno.readTextFileSync("supabase/functions/_shared/db_types.ts");
  const dbFunctions = extractInterfaceKeys(dbTypesSrc, "DbFunctions");
  const missing = extractMockRpcs(sample).filter((name) => !dbFunctions.has(name));
  assertEquals(missing, ["definitely_not_a_real_rpc"]);
});
