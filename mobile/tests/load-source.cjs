const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const ts = require("typescript");

// Загружаем исходный модуль с заменой нативных зависимостей без эмулятора.
function load(file, modules) {
  const source = readFileSync(join(__dirname, "../src", file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const result = {};
  new Function("require", "exports", outputText)((name) => {
    assert.ok(name in modules, name);
    return modules[name];
  }, result);
  return result;
}

module.exports = load;
