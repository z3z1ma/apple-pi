import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, scan } from "../src/scan.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

test("a string that ends at the last byte keeps its closing quote", () => {
  assert.equal(describe(scan(bytes('a "b"'))), "word@0-2 string@2-5");
});

test("an unterminated string ends at the input's end", () => {
  assert.equal(scan(bytes('"abc')).end, 5);
});

test("an escape at the last byte does not read past the input", () => {
  assert.equal(scan(bytes('"a\\')).tokens[0]!.end, 3);
});

test("fixture 311: offsets after a multi-byte character count characters", () => {
  assert.equal(describe(scan(bytes('é "b"'))), "word@0-2 string@2-5");
});
