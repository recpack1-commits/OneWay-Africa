import assert from "node:assert/strict";
import test from "node:test";
import { csvCell, csvDocument, isUuid } from "../lib/field-reports/csv.mjs";

test("quotes CSV fields and doubles embedded quotes", () => {
  assert.equal(csvCell('A "quoted", community'), '"A ""quoted"", community"');
});

test("neutralizes spreadsheet formulas in text fields", () => {
  assert.equal(csvCell("=HYPERLINK(\"https://example.invalid\")"), '"\'=HYPERLINK(""https://example.invalid"")"');
  assert.equal(csvCell(27), '"27"');
});

test("serializes headers and rows as CRLF-delimited CSV", () => {
  assert.equal(csvDocument(["Community", "Reports"], [["North", 2]]), '"Community","Reports"\r\n"North","2"');
});

test("validates optional filter UUIDs", () => {
  assert.equal(isUuid("47a451b0-6c8c-4c75-b59a-f100fb575731"), true);
  assert.equal(isUuid("not-a-uuid"), false);
});
