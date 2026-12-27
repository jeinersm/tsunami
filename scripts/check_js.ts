// Zero-build JSDoc type checker for site/*.js using TypeScript's compiler API.
// Reads jsconfig.json and checks every file opting in with `// @ts-check`.
// Usage: deno run --allow-read --allow-env scripts/check_js.ts

import ts from "npm:typescript@5.8.3";

function main(): void {
  const configPath = ts.findConfigFile("./", ts.sys.fileExists, "jsconfig.json");
  if (!configPath) {
    console.error("jsconfig.json not found.");
    Deno.exit(1);
  }
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) {
    console.error(ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n"));
    Deno.exit(1);
  }
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, "./");
  // Rewrite ?v=__BUILD__ cache-busting query strings so static imports resolve on disk.
  const host = ts.createCompilerHost(parsed.options);
  const origResolve = host.resolveModuleNameLiterals?.bind(host);
  host.resolveModuleNameLiterals = (literals, containingFile, redirected, options, sourceFile, reused) => {
    const cleaned = literals.map((lit) =>
      lit.text.includes("?v=__BUILD__") ? ts.factory.createStringLiteral(lit.text.replace(/\?v=__BUILD__$/, "")) : lit
    );
    if (origResolve) {
      return origResolve(cleaned, containingFile, redirected, options, sourceFile, reused);
    }
    return cleaned.map((lit) => ts.resolveModuleName(lit.text, containingFile, options, host));
  };

  const program = ts.createProgram(parsed.fileNames, parsed.options, host);
  const checkedFiles = program.getSourceFiles().filter((sf) =>
    !sf.isDeclarationFile && /\/\/\s*@ts-check\b/.test(sf.text.slice(0, 500))
  );
  const diagnostics = [
    ...program.getSyntacticDiagnostics(),
    ...checkedFiles.flatMap((sf) => program.getSemanticDiagnostics(sf)),
  ];
  if (diagnostics.length > 0) {
    for (const d of diagnostics) {
      const msg = ts.flattenDiagnosticMessageText(d.messageText, "\n");
      if (d.file && d.start != null) {
        const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
        console.error(`${d.file.fileName}:${line + 1}:${character + 1} - error TS${d.code}: ${msg}`);
      } else {
        console.error(`error TS${d.code}: ${msg}`);
      }
    }
    Deno.exit(1);
  }
  console.log(`check_js: OK (${parsed.fileNames.length} syntax-checked, ${checkedFiles.length} @ts-check verified).`);
}

if (import.meta.main) main();
