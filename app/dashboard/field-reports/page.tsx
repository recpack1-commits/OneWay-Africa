import { redirect } from "next/navigation";
import { getServerAuthorization } from "@/lib/authorization";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { FieldReportActions, FieldReportForm, FieldReportReviewControls } from "@/components/dashboard/field-report-controls";
import { isUuid } from "@/lib/field-reports/csv.mjs";
import type { Database } from "@/lib/supabase/database.types";

type FieldReportsSearchParams = {
  period?: string | string[];
  community?: string | string[];
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export default async function FieldReportsPage({
  searchParams,
}: {
  searchParams: Promise<FieldReportsSearchParams>;
}) {
  const authorization = await getServerAuthorization();
  if (!authorization) redirect("/sign-in");
  if (!authorization.profile || authorization.profile.status !== "active") redirect("/dashboard");

  const canReadAll = authorization.permissions.has("missionaries.read_all")
    || authorization.permissions.has("field.reports.review");
  const canReadOwn = authorization.permissions.has("field.reports.read")
    || authorization.permissions.has("field.reports.own_manage");
  const canReview = authorization.permissions.has("field.reports.review");
  const canManageOwn = authorization.permissions.has("field.reports.own_manage");
  if (!canReadAll && !canReadOwn) redirect("/dashboard");

  const supabase = await createSupabaseServerClient();
  const periodResult = await supabase.rpc("list_field_report_periods");
  if (periodResult.error) {
    return (
      <section className="rounded-2xl border border-red-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-ink">Field reports unavailable</h1>
        <p className="mt-2 text-sm text-red-700">The Stage 4 field-report schema is unavailable. Apply the 2027 Field Operations migration, then retry.</p>
      </section>
    );
  }
  const periods = periodResult.data;
  const params = await searchParams;
  const requestedPeriodId = firstParam(params.period);
  const requestedCommunityId = firstParam(params.community);

  let ownMissionaryId: string | null = null;
  const missionaryNames = new Map<string, string>();
  if (canReadOwn) {
    const missionaryResult = await supabase
      .from("missionaries")
      .select("id,display_name")
      .eq("app_user_id", authorization.userId)
      .eq("status", "active")
      .maybeSingle();
    if (missionaryResult.error) throw new Error("Unable to load the linked missionary profile.");
    ownMissionaryId = missionaryResult.data?.id ?? null;
    if (missionaryResult.data) {
      missionaryNames.set(missionaryResult.data.id, missionaryResult.data.display_name);
    }
  }

  const [communitiesResult, peopleGroupsResult, partnersResult] = await Promise.all([
    supabase.from("communities").select("id,name").eq("is_active", true).order("name"),
    supabase.from("people_groups").select("id,name").eq("is_active", true).order("name"),
    supabase.from("partner_ministries").select("id,name").eq("is_active", true).order("name"),
  ]);
  if (communitiesResult.error || peopleGroupsResult.error || partnersResult.error) {
    throw new Error("Unable to load field-report reference lists.");
  }
  const selectedPeriod = periods.find((period) => period.id === requestedPeriodId);
  const selectedCommunity = communitiesResult.data.find((community) => community.id === requestedCommunityId);
  const invalidFilters = Boolean(
    (requestedPeriodId && (!isUuid(requestedPeriodId) || !selectedPeriod))
    || (requestedCommunityId && (!isUuid(requestedCommunityId) || !selectedCommunity)),
  );

  const periodIds = periods.map((period) => period.id);
  let reports: Array<{
    id: string;
    missionary_id: string;
    reporting_period_id: string | null;
    community_id: string;
    people_group_id: string | null;
    partner_ministry_id: string | null;
    outreach_date: string;
    media_used: string | null;
    attendance: number;
    reported_conversions: number;
    church_planted: boolean;
    pastor_name: string | null;
    pastor_contact: string | null;
    details: string | null;
    status: "draft" | "submitted" | "queried" | "approved" | "rejected" | "cancelled";
    created_at: string;
  }> = [];
  if (periodIds.length) {
    let request = supabase
      .from("outreaches")
      .select("*")
      .in("reporting_period_id", periodIds)
      .gte("outreach_date", "2027-01-01")
      .order("outreach_date", { ascending: false })
      .limit(100);
    if (!canReadAll && ownMissionaryId) {
      request = request.eq("missionary_id", ownMissionaryId);
    } else if (!canReadAll) {
      request = request.eq("id", "00000000-0000-0000-0000-000000000000");
    }
    const reportsResult = await request;
    if (reportsResult.error) throw new Error("Unable to load field reports.");
    reports = reportsResult.data;
  }

  let historyRows: Database["public"]["Functions"]["list_field_report_history"]["Returns"] = [];
  if (reports.length) {
    const historyResult = await supabase.rpc("list_field_report_history", {
      p_outreach_ids: reports.map((report) => report.id),
    });
    if (historyResult.error) throw new Error("Unable to load field-report history.");
    historyRows = historyResult.data;
  }
  const historyByReport = new Map<string, typeof historyRows>();
  for (const historyRow of historyRows) {
    const reportHistory = historyByReport.get(historyRow.outreach_id) ?? [];
    reportHistory.push(historyRow);
    historyByReport.set(historyRow.outreach_id, reportHistory);
  }

  const communityNames = new Map(communitiesResult.data.map((community) => [community.id, community.name]));
  if (canReadAll) {
    const missionariesResult = await supabase.rpc("list_field_report_missionaries");
    if (missionariesResult.error) throw new Error("Unable to load field-report missionary names.");
    for (const missionary of missionariesResult.data) missionaryNames.set(missionary.id, missionary.display_name);
  }

  let summaryRows: Database["public"]["Functions"]["summarize_field_reports"]["Returns"] = [];
  if (!invalidFilters) {
    const summaryResult = await supabase.rpc("summarize_field_reports", {
      p_reporting_period_id: selectedPeriod?.id ?? null,
      p_community_id: selectedCommunity?.id ?? null,
    });
    if (summaryResult.error) throw new Error("Unable to load approved field-report summaries.");
    summaryRows = summaryResult.data;
  }
  const summaryTotals = summaryRows.reduce(
    (totals, row) => ({
      approvedReports: totals.approvedReports + row.approved_report_count,
      attendance: totals.attendance + row.attendance_total,
      reportedConversions: totals.reportedConversions + row.reported_conversions_total,
      churchesPlanted: totals.churchesPlanted + row.church_planted_count,
    }),
    { approvedReports: 0, attendance: 0, reportedConversions: 0, churchesPlanted: 0 },
  );
  const exportParams = new URLSearchParams();
  if (selectedPeriod) exportParams.set("period", selectedPeriod.id);
  if (selectedCommunity) exportParams.set("community", selectedCommunity.id);
  const exportQuery = exportParams.toString();
  const exportHref = `/dashboard/field-reports/export${exportQuery ? `?${exportQuery}` : ""}`;

  const editableReport = canManageOwn
    ? reports.find((report) =>
        report.missionary_id === ownMissionaryId
        && (report.status === "draft" || report.status === "queried"))
    : undefined;

  return (
    <div className="space-y-7">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-leaf">Field operations · 2027+</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Field reports</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-ink/65">
          Create or review verified 2027+ ministry activity reports. No 2026 history or invented records are imported.
        </p>
      </header>

      <section aria-labelledby="field-report-summary-title" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-ink" id="field-report-summary-title">Approved report summary</h2>
            <p className="mt-1 text-sm text-ink/60">Aggregates include approved 2027+ reports only.</p>
          </div>
          {!invalidFilters && (
            <a className="rounded-xl border border-ink/15 bg-white px-4 py-2 text-sm font-semibold text-forest" href={exportHref}>
              Download approved CSV
            </a>
          )}
        </div>
        <form action="/dashboard/field-reports" className="flex flex-wrap items-end gap-3" method="get">
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Reporting period</span>
            <select className="rounded-xl border-ink/15" defaultValue={selectedPeriod?.id ?? ""} name="period">
              <option value="">All 2027+ periods</option>
              {periods.map((period) => <option key={period.id} value={period.id}>{period.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Community</span>
            <select className="rounded-xl border-ink/15" defaultValue={selectedCommunity?.id ?? ""} name="community">
              <option value="">All communities</option>
              {communitiesResult.data.map((community) => <option key={community.id} value={community.id}>{community.name}</option>)}
            </select>
          </label>
          <button className="rounded-xl bg-forest px-4 py-2 text-sm font-semibold text-white" type="submit">Apply filters</button>
        </form>
        {invalidFilters ? (
          <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            The selected reporting period or community is invalid. Choose an available 2027+ period and active community.
          </p>
        ) : (
          <>
            <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ["Approved reports", summaryTotals.approvedReports],
                ["Attendance", summaryTotals.attendance],
                ["Reported conversions", summaryTotals.reportedConversions],
                ["Churches planted", summaryTotals.churchesPlanted],
              ].map(([label, total]) => (
                <div className="rounded-2xl border border-ink/10 bg-white p-4" key={label}>
                  <dt className="text-sm text-ink/60">{label}</dt>
                  <dd className="mt-1 text-2xl font-semibold text-ink">{total.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
            {summaryRows.length ? (
              <div className="overflow-x-auto rounded-2xl border border-ink/10 bg-white">
                <table className="w-full min-w-[52rem] text-left text-sm">
                  <thead className="border-b border-ink/10 bg-sand/50 text-ink/65">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Period</th>
                      <th className="px-4 py-3 font-semibold">Community</th>
                      <th className="px-4 py-3 font-semibold">Missionary</th>
                      <th className="px-4 py-3 text-right font-semibold">Reports</th>
                      <th className="px-4 py-3 text-right font-semibold">Attendance</th>
                      <th className="px-4 py-3 text-right font-semibold">Reported conversions</th>
                      <th className="px-4 py-3 text-right font-semibold">Churches planted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryRows.map((row) => (
                      <tr className="border-b border-ink/5 last:border-0" key={`${row.reporting_period_id}-${row.community_id}-${row.missionary_id}`}>
                        <td className="px-4 py-3">{row.reporting_period_label}</td>
                        <td className="px-4 py-3">{communityNames.get(row.community_id) ?? `Community ${row.community_id}`}</td>
                        <td className="px-4 py-3">{missionaryNames.get(row.missionary_id) ?? `Missionary ${row.missionary_id}`}</td>
                        <td className="px-4 py-3 text-right">{row.approved_report_count.toLocaleString()}</td>
                        <td className="px-4 py-3 text-right">{row.attendance_total.toLocaleString()}</td>
                        <td className="px-4 py-3 text-right">{row.reported_conversions_total.toLocaleString()}</td>
                        <td className="px-4 py-3 text-right">{row.church_planted_count.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rounded-2xl border border-ink/10 bg-white p-5 text-sm text-ink/65">
                No approved 2027+ field reports match these filters.
              </p>
            )}
          </>
        )}
      </section>

      {canManageOwn && ownMissionaryId && (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold text-ink">{editableReport ? "Update field report" : "Create field report"}</h2>
          <FieldReportForm
            communities={communitiesResult.data}
            partnerMinistries={partnersResult.data}
            periods={periods.map((period) => ({ id: period.id, label: period.label }))}
            peopleGroups={peopleGroupsResult.data}
            report={editableReport}
          />
        </section>
      )}
      {canManageOwn && !ownMissionaryId && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          No active missionary profile is linked to this account. Contact an administrator before creating field reports.
        </p>
      )}

      <section className="space-y-4">
        <h2 className="text-xl font-semibold text-ink">Reports</h2>
        {reports.length ? reports.map((report) => {
          const reportHistory = historyByReport.get(report.id) ?? [];
          return (
            <article className="rounded-2xl border border-ink/10 bg-white p-5" key={report.id}>
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">
                    {report.status} · {report.outreach_date}
                  </p>
                  <p className="mt-1 font-semibold text-ink">
                    {communityNames.get(report.community_id) ?? "Community unavailable"}
                    {missionaryNames.has(report.missionary_id) ? ` · ${missionaryNames.get(report.missionary_id)}` : ""}
                  </p>
                </div>
                <div className="text-right text-sm text-ink/60">
                  <p>{report.attendance} attendance</p>
                  <p>{report.reported_conversions} reported conversions</p>
                </div>
              </div>
              {report.details && <p className="mt-3 text-sm leading-6 text-ink/70">{report.details}</p>}
              {["draft", "submitted", "queried"].includes(report.status) && report.missionary_id === ownMissionaryId && (
                <FieldReportActions outreachId={report.id} status={report.status} />
              )}
              {report.status === "submitted" && canReview && (
                <FieldReportReviewControls outreachId={report.id} />
              )}
              <details className="mt-4 border-t border-ink/10 pt-3">
                <summary className="cursor-pointer text-sm font-semibold text-forest">
                  Report history ({reportHistory.length} events)
                </summary>
                {reportHistory.length ? (
                  <ol className="mt-3 space-y-3 border-l-2 border-forest/15 pl-4">
                    {reportHistory.map((event) => (
                      <li className="text-sm" key={event.audit_id}>
                        <p className="font-medium text-ink">
                          {event.action.replaceAll("_", " ")}
                          {event.previous_status && event.new_status
                            ? ` · ${event.previous_status} → ${event.new_status}`
                            : event.new_status
                              ? ` · ${event.new_status}`
                              : ""}
                        </p>
                        <time className="text-xs text-ink/55" dateTime={event.created_at}>
                          {new Date(event.created_at).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC")}
                        </time>
                        {event.review_decision && (
                          <p className="mt-1 text-ink/70">
                            Decision: {event.review_decision.replaceAll("_", " ")}
                          </p>
                        )}
                        {event.review_comments && (
                          <p className="mt-1 whitespace-pre-wrap text-ink/70">{event.review_comments}</p>
                        )}
                      </li>
                  ))}
                  </ol>
                ) : (
                  <p className="mt-3 text-sm text-ink/60">No history events are available.</p>
                )}
              </details>
            </article>
          );
        }) : (
          <p className="rounded-2xl border border-ink/10 bg-white p-5 text-sm text-ink/65">
            No 2027+ field reports match the available scope.
          </p>
        )}
      </section>
    </div>
  );
}
