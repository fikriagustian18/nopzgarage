import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

// Load the real TypeScript entry points with explicit test doubles.
export function loadModule(file, mocks = {}, cache = new Map()) {
  const filename = path.resolve(import.meta.dirname, "..", file);
  if (cache.has(filename)) {
    return cache.get(filename).exports;
  }
  const loaded = { exports: {} };
  cache.set(filename, loaded);
  const localRequire = createRequire(filename);
  const source = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const run = vm.runInThisContext(`(function (require, module, exports) { ${source}\n})`, {
    filename,
  });
  run(
    (id) => {
      if (id === "server-only") {
        return {};
      }
      if (Object.hasOwn(mocks, id)) {
        return mocks[id];
      }
      if (id.startsWith("@/")) {
        return loadModule(id.slice(2) + ".ts", mocks, cache);
      }
      if (id.startsWith(".")) {
        const relative = id.endsWith(".ts") ? id : id + ".ts";
        return loadModule(path.resolve(path.dirname(filename), relative), mocks, cache);
      }
      return localRequire(id);
    },
    loaded,
    loaded.exports
  );
  return loaded.exports;
}
