/** @typedef {"draft" | "submitted" | "queried" | "approved" | "rejected" | "cancelled"} ReportStatus */

/** @type {readonly {value: ReportStatus; label: string}[]} */
export const FIELD_REPORT_STATUSES = [
  { value: "draft", label: "Draft" },
  { value: "submitted", label: "Submitted" },
  { value: "queried", label: "Queried" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
];

export const REPORT_PAGE_SIZE = 25;
const MAX_REPORT_PAGE = 10_000;
const validStatuses = new Set(FIELD_REPORT_STATUSES.map(({ value }) => value));

/**
 * @param {string} value
 */
export function parseReportPage(value) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? Math.min(page, MAX_REPORT_PAGE) : 1;
}

/**
 * @param {string} value
 * @param {boolean} canReview
 * @returns {{ selected: string; filter: ReportStatus | null; valid: boolean }}
 */
export function selectReportStatus(value, canReview) {
  const selected = value || (canReview ? "submitted" : "all");
  if (selected === "all") return { selected, filter: null, valid: true };
  const status = FIELD_REPORT_STATUSES.find(({ value: statusValue }) => statusValue === selected);
  if (status && validStatuses.has(selected)) return { selected, filter: status.value, valid: true };
  return { selected, filter: null, valid: false };
}

/**
 * @param {number} total
 */
export function reportPageCount(total) {
  return Math.max(1, Math.ceil(total / REPORT_PAGE_SIZE));
}

/**
 * @param {number} page
 */
export function reportPageRange(page) {
  const from = (page - 1) * REPORT_PAGE_SIZE;
  return { from, to: from + REPORT_PAGE_SIZE - 1 };
}

/**
 * @param {boolean} canManageOwn
 * @param {string} reportMissionaryId
 * @param {string | null} ownMissionaryId
 * @param {ReportStatus} status
 */
export function canManageReport(canManageOwn, reportMissionaryId, ownMissionaryId, status) {
  return canManageOwn
    && reportMissionaryId === ownMissionaryId
    && (status === "draft" || status === "queried");
}

/**
 * @param {boolean} canReview
 * @param {ReportStatus} status
 */
export function canReviewReport(canReview, status) {
  return canReview && status === "submitted";
}
