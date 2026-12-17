import test from "node:test";
import assert from "node:assert/strict";
import { isValidPin } from "../src/lib/pin.ts";

test("PIN веб-клиента содержит от 4 до 8 цифр, включая ведущие нули", () => {
  for (let size = 0; size <= 10; size++) {
    assert.equal(isValidPin("0".repeat(size)), size >= 4 && size <= 8);
  }
  for (const invalid of ["1234 ", " 1234", "12a34", "12-34"]) {
    assert.equal(isValidPin(invalid), false);
  }
});
