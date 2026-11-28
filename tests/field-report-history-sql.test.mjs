import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migration = await readFile(
  new URL("../supabase/migrations/20261128170100_stage6_field_report_history.sql", import.meta.url),
  "utf8",
);

test("history RPC is invoker-secure and constrained by existing report RLS", () => {
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /FROM public\.field_report_audit AS audit/);
  assert.match(migration, /JOIN public\.outreaches AS report/);
  assert.match(migration, /audit\.outreach_id = ANY \(p_outreach_ids\)/);
  assert.match(migration, /period\.year >= 2027/);
  assert.match(migration, /report\.outreach_date >= DATE '2027-01-01'/);
  assert.doesNotMatch(migration, /SECURITY DEFINER/);
});

test("history RPC exposes review keys but never returns the full audit payload", () => {
  assert.match(migration, /audit\.payload ->> 'decision'/);
  assert.match(migration, /audit\.payload ->> 'comments'/);
  assert.doesNotMatch(migration, /payload jsonb/i);
  assert.doesNotMatch(migration, /INSERT INTO public\.(outreaches|field_report_audit)/i);
});

test("history RPC is executable by authenticated users only", () => {
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.list_field_report_history\(uuid\[\]\) FROM PUBLIC, anon/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.list_field_report_history\(uuid\[\]\) TO authenticated/);
});
