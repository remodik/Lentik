const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const sourcePath = path.resolve(__dirname, "../src/navigation/RootNavigator.tsx");

test("не очищает сохранённую семью до завершения проверки авторизации", () => {
  let clearCalls = 0;
  const authState = { user: null, loading: true };
  const familyState = {
    currentFamily: {
      family_id: "family-1",
      family_name: "Сохранённая семья",
      role: "member",
    },
    familyLoaded: true,
    clearFamily: async () => {
      clearCalls += 1;
    },
  };

  const source = fs.readFileSync(sourcePath, "utf8");
  const sourceFile = ts.createSourceFile(
    sourcePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const declaration = sourceFile.statements.find(
    (statement) =>
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === "RootNavigator",
  );
  assert.ok(declaration, "RootNavigator должен присутствовать в исходном файле");

  const functionSource = declaration
    .getText(sourceFile)
    .replace(/^export\s+default\s+/, "");
  const harnessSource = `
    const React = { Fragment: Symbol("Fragment"), createElement: () => null };
    const useEffect = (effect) => effect();
    const useAuth = () => authState;
    const usePushNavigation = () => {};
    const useReducedMotion = () => false;
    const useFamily = () => familyState;
    const View = () => null;
    const ActivityIndicator = () => null;
    const LoginScreen = () => null;
    const RegisterScreen = () => null;
    const FamilySelectScreen = () => null;
    const MainTabs = () => null;
    const colors = { background: "#fff", primary: "#000" };
    const RootStack = { Navigator: () => null, Screen: () => null };
    ${functionSource}
  `;
  const compiled = ts.transpileModule(harnessSource, {
    compilerOptions: {
      jsx: ts.JsxEmit.React,
      module: ts.ModuleKind.None,
      target: ts.ScriptTarget.ES2020,
    },
    fileName: sourcePath,
  }).outputText;
  const loadRootNavigator = new Function(
    "authState",
    "familyState",
    `${compiled}\nreturn RootNavigator;`,
  );

  loadRootNavigator(authState, familyState)();

  assert.equal(
    clearCalls,
    0,
    "выбор семьи нельзя очищать, пока loading=true и валидность токена ещё неизвестна",
  );
});
