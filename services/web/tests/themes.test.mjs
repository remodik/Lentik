import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function luminance(rgb) {
  return rgb.split(" ").reduce((total, value, i) => {
    const v = Number(value) / 255;
    const linear = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    return total + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);
}

for (const theme of ["dark", "cyberpunk", "retro", "sakura"]) {
  test(`Яркость шкалы ink меняется последовательно в теме ${theme}`, () => {
    const css = readFileSync(new URL(`../src/styles/themes/${theme}.css`, import.meta.url), "utf8");
    const levels = Array.from({ length: 9 }, (_, i) => {
      const match = css.match(new RegExp(`--ink-${i + 1}00: ([0-9 ]+);`));
      return luminance(match[1]);
    });
    for (let i = 1; i < levels.length; i++) {
      assert.ok(theme === "sakura" ? levels[i] < levels[i-1] : levels[i] > levels[i-1], `ink-${i+1}00`);
    }
  });
}

test("Галочка роли контрастирует с фоном во всех темах", () => {
  const menu = readFileSync(new URL("../src/components/ContextMenu.tsx", import.meta.url), "utf8");
  const checked = menu.match(/"bg-ink-(\d+) border-ink-\d+ text-ink-(\d+)"/);
  assert.ok(checked);
  for (const file of ["tokens", "themes/dark", "themes/cyberpunk", "themes/retro", "themes/sakura"]) {
    const css = readFileSync(new URL(`../src/styles/${file}.css`, import.meta.url), "utf8");
    const [low, high] = checked.slice(1).map(level =>
      luminance(css.match(new RegExp(`--ink-${level}: ([0-9 ]+);`))[1])
    ).sort((a, b) => a - b);
    assert.ok((high + 0.05) / (low + 0.05) >= 3, file);
  }
});
