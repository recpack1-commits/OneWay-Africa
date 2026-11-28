import { redirect } from "next/navigation";
import { getServerAuthorization } from "@/lib/authorization";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { FieldReportActions, FieldReportForm, FieldReportReviewControls } from "@/components/dashboard/field-report-controls";

export default async function FieldReportsPage() {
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

  let ownMissionaryId: string | null = null;
  if (canReadOwn) {
    const missionaryResult = await supabase
      .from("missionaries")
      .select("id")
      .eq("app_user_id", authorization.userId)
      .eq("status", "active")
      .maybeSingle();
    if (missionaryResult.error) throw new Error("Unable to load the linked missionary profile.");
    ownMissionaryId = missionaryResult.data?.id ?? null;
  }

  const [communitiesResult, peopleGroupsResult, partnersResult] = await Promise.all([
    supabase.from("communities").select("id,name").eq("is_active", true).order("name"),
    supabase.from("people_groups").select("id,name").eq("is_active", true).order("name"),
    supabase.from("partner_ministries").select("id,name").eq("is_active", true).order("name"),
  ]);
  if (communitiesResult.error || peopleGroupsResult.error || partnersResult.error) {
    throw new Error("Unable to load field-report reference lists.");
  }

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

  const communityNames = new Map(communitiesResult.data.map((community) => [community.id, community.name]));
  const missionaryNames = new Map<string, string>();
  if (canReadAll) {
    const missionariesResult = await supabase.rpc("list_field_report_missionaries");
    if (!missionariesResult.error) {
      for (const missionary of missionariesResult.data) missionaryNames.set(missionary.id, missionary.display_name);
    }
  }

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
        {reports.length ? reports.map((report) => (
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
          </article>
        )) : (
          <p className="rounded-2xl border border-ink/10 bg-white p-5 text-sm text-ink/65">
            No 2027+ field reports match the available scope.
          </p>
        )}
      </section>
    </div>
  );
}
