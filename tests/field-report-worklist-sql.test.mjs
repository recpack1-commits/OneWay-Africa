import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const page = await readFile(
  new URL("../app/dashboard/field-reports/page.tsx", import.meta.url),
  "utf8",
);

test("report worklist remains bounded, stably ordered, and 2027-only", () => {
  assert.match(page, /\.gte\("outreach_date", "2027-01-01"\)/);
  assert.match(page, /\.order\("outreach_date", \{ ascending: false \}\)/);
  assert.match(page, /\.order\("id", \{ ascending: false \}\)/);
  assert.match(page, /\.range\(from, to\)/);
  assert.match(page, /\.eq\("reporting_period_id", selectedPeriod\.id\)/);
  assert.match(page, /\.eq\("community_id", selectedCommunity\.id\)/);
  assert.match(page, /\.eq\("status", reportStatus\.filter\)/);
});

test("worklist preserves the existing own-missionary query restriction", () => {
  assert.match(page, /if \(!canReadAll && ownMissionaryId\)[\s\S]*?\.eq\("missionary_id", ownMissionaryId\)/);
  assert.match(page, /else if \(!canReadAll\)[\s\S]*?\.eq\("id", "00000000-0000-0000-0000-000000000000"\)/);
});

test("editable missionary reports are fetched independently of worklist filters and pagination", () => {
  const editableQuery = page.match(/let editableReport:[\s\S]*?editableReport = editableResult\.data \?\? undefined;/)?.[0];
  assert.ok(editableQuery);
  assert.match(editableQuery, /\.eq\("missionary_id", ownMissionaryId\)/);
  assert.match(editableQuery, /\.in\("status", \["draft", "queried"\]\)/);
  assert.match(editableQuery, /\.limit\(1\)/);
  assert.doesNotMatch(editableQuery, /\.range\(/);
  assert.doesNotMatch(page, /reports\.find\(\(report\) =>[\s\S]*?report\.status === "draft"/);
});
