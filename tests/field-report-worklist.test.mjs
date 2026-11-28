import assert from "node:assert/strict";
import test from "node:test";
import {
  canManageReport,
  canReviewReport,
  parseReportPage,
  reportPageCount,
  reportPageRange,
  selectReportStatus,
} from "../lib/field-reports/worklist.mjs";

test("reviewers default to the submitted queue while other readers default to all statuses", () => {
  assert.deepEqual(selectReportStatus("", true), {
    selected: "submitted",
    filter: "submitted",
    valid: true,
  });
  assert.deepEqual(selectReportStatus("", false), {
    selected: "all",
    filter: null,
    valid: true,
  });
});

test("status filters accept known states and reject unknown values", () => {
  assert.equal(selectReportStatus("approved", false).filter, "approved");
  assert.equal(selectReportStatus("all", true).filter, null);
  assert.equal(selectReportStatus("unknown", false).valid, false);
});

test("page parsing rejects invalid bounds and caps excessive pages", () => {
  assert.equal(parseReportPage("0"), 1);
  assert.equal(parseReportPage("-1"), 1);
  assert.equal(parseReportPage("1.5"), 1);
  assert.equal(parseReportPage("invalid"), 1);
  assert.equal(parseReportPage("100000"), 10_000);
});

test("pagination uses 25-row pages and consistent ranges", () => {
  assert.equal(reportPageCount(0), 1);
  assert.equal(reportPageCount(25), 1);
  assert.equal(reportPageCount(26), 2);
  assert.deepEqual(reportPageRange(1), { from: 0, to: 24 });
  assert.deepEqual(reportPageRange(2), { from: 25, to: 49 });
});

test("edit controls are limited to own draft or queried reports", () => {
  assert.equal(canManageReport(true, "missionary-a", "missionary-a", "draft"), true);
  assert.equal(canManageReport(true, "missionary-a", "missionary-a", "queried"), true);
  assert.equal(canManageReport(true, "missionary-b", "missionary-a", "draft"), false);
  assert.equal(canManageReport(false, "missionary-a", "missionary-a", "draft"), false);
  assert.equal(canManageReport(true, "missionary-a", "missionary-a", "submitted"), false);
});

test("review controls are limited to submitted reports for reviewers", () => {
  assert.equal(canReviewReport(true, "submitted"), true);
  assert.equal(canReviewReport(false, "submitted"), false);
  assert.equal(canReviewReport(true, "approved"), false);
});
