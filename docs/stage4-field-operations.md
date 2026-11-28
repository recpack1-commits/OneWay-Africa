# Stage 4 Field Operations and Reporting

## Scope

Stage 4 uses the existing outreach workflow as the 2027+ field-report record. It does not
add historical imports, seed reference data, invent missionaries or communities, or enable
pre-2027 field reports.

## Approved role matrix

| Actor | Allowed Stage 4 actions | Enforcement |
| --- | --- | --- |
| Missionary | Create, edit, submit, and cancel own field reports; view own linked records. | `field.reports.own_manage`, active linked missionary ownership, and database-owned transitions. |
| Field Director | Review submitted field reports, approve, reject, or request clarification. | `field.reports.review`; cannot review a report it submitted. |
| Office Staff | Review submitted field reports when assigned the existing field operations responsibility. | `field.reports.review`; no financial permissions are added or implied. |
| System Administrator | Use existing user, missionary, field-read, and field-manage capabilities only. | No financial or Stage 4 review permission is added automatically. |

The migration adds the narrowly scoped `field.reports.own_manage` and
`field.reports.review` permissions without replacing existing role or financial grants.

## Stage 4 completion

- Commit `f21ef43` is pushed to `origin/main`.
- Migration `20261127162000_stage4_field_operations.sql` was applied to Supabase project
  `jdqrkpqxagxpvmbhgemk`.
- At completion, operational report rows: 0; imported pre-2027 transaction rows: 0.
- `field.reports.read` grants own-report visibility only. Cross-missionary report and audit
  visibility requires `missionaries.read_all` or `field.reports.review`.
- No test, sample, invented, or historical records were created for Stage 4.

## Field-report rules

- Reporting periods must have `year >= 2027`.
- An outreach date must fall within the selected reporting-period window.
- Missionaries may create only for their active linked missionary record.
- A report transitions `draft -> submitted -> approved/rejected/queried`.
- `draft` and `queried` reports may be edited and resubmitted.
- An unapproved report may be cancelled while draft, submitted, or queried.
- A reviewer cannot approve or reject a report it submitted.
- Rejection and clarification requests require comments.
- Every create, update, submit, cancel, and review action writes an append-only audit row.
- `field.reports.read` and `field.reports.own_manage` permit reads only for the active
  linked missionary's reports. Cross-missionary reads require `missionaries.read_all` or
  `field.reports.review`.
- The existing `outreach_reviews` table retains reviewer, decision, comments, and status
  transition history.
- Direct table writes are denied for application users; mutations use trusted database
  functions that derive the actor from the authenticated session.

## Stage 3 follow-up

The Stage 4 migration replaces `resolve_financial_disbursement` with the same resolution
workflow plus an explicit reporting-period year check. It refuses disbursement resolution
when the linked reporting period is not 2027 or later. This preserves the Stage 3 financial
transition and audit behavior while closing the 2027-only resolver gap.

## Runtime and deployment guards

- Apply Stage 2 migrations before the Stage 3 migrations.
- Apply both Stage 3 migrations, then `20261127162000_stage4_field_operations.sql`.
- Do not insert test reports or historical reference records during migration.
- Verify `/dashboard/field-reports`, `/dashboard`, `/dashboard/users`,
  `/dashboard/finance`, `/dashboard#finance`, sign-in redirect, inactive-profile guard,
  and role navigation after deployment.
- Verify Missionary ownership, reviewer denial for self-review, 2027 period/date checks,
  idempotent retries, status transitions, RLS, and append-only audit behavior.

## Stage 5 implementation scope

Stage 5 adds read-only 2027+ field-report summaries and CSV exports without changing
report submission, review, or role grants:

- Summarize approved reports by reporting period, community, and missionary; exclude drafts
  and cancelled reports from approved totals.
- Enforce own-versus-cross-missionary visibility in every query and export, matching the
  Stage 4 RLS rules. The summary function is invoker-security and the CSV route uses the
  authenticated Supabase session.
- Restrict periods and report dates to 2027+, and avoid backfilling or fabricating data.
- CSV contains period, date, community, missionary, attendance, reported conversions, and
  church-planted fields; it omits pastor contacts and report details.
- Focused CSV and migration-scope tests cover escaping, formula injection, approved-only
  aggregation, invoker security, and 2027 boundaries.

Stage 5 was committed and pushed as `cfdd4b5`; live database and browser verification passed.
No report rows were created for verification. The summary page uses the Stage 5 migration
and verified role boundaries and empty-period behavior with approved existing accounts.

## Stage 6 implementation scope

Stage 6 adds a read-only timeline for existing 2027+ reports. It returns status/action and
timestamp fields plus only the review decision/comment keys from review audit events; it
never exposes complete audit payloads. The invoker-security function relies on existing
report and audit RLS, with no role-grant or mutation changes. No records are seeded.
Apply `20261128170100_stage6_field_report_history.sql` before using the timeline, then
verify missionary ownership and reviewer/elevated-reader access with approved accounts.

## Stage 7 scope

Stage 7 adds validated period, community, and status filters plus stable 25-row pagination
to the existing 2027+ report list. Reviewers default to submitted reports; action controls
remain limited to reviewers on submitted reports and missionaries managing their own draft
or queried reports. Existing RLS remains authoritative. No role grants, migration, or
seeded records are added.
