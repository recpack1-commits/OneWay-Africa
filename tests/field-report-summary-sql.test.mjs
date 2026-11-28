import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = await readFile(
  new URL("../supabase/migrations/20261128163300_stage5_field_report_summaries.sql", import.meta.url),
  "utf8",
);

test("summary query preserves RLS and limits aggregation to approved 2027+ reports", () => {
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /report\.status = 'approved'/);
  assert.match(migration, /period\.year >= 2027/);
  assert.match(migration, /report\.outreach_date >= DATE '2027-01-01'/);
  assert.doesNotMatch(migration, /SECURITY DEFINER/);
  assert.doesNotMatch(migration, /INSERT INTO public\.(outreaches|field_report_audit)/);
});
