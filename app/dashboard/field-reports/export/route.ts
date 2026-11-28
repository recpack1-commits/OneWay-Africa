import { getServerAuthorization } from "@/lib/authorization";
import { csvDocument, isUuid } from "@/lib/field-reports/csv.mjs";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const csvHeaders = [
  "Reporting period",
  "Outreach date",
  "Community",
  "Missionary",
  "Attendance",
  "Reported conversions",
  "Church planted",
];
const pageSize = 500;

function errorResponse(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

export async function GET(request: Request) {
  const authorization = await getServerAuthorization();
  if (!authorization) return Response.redirect(new URL("/sign-in", request.url), 307);
  if (!authorization.profile || authorization.profile.status !== "active") {
    return errorResponse("Your account is not active.", 403);
  }

  const permissions = authorization.permissions;
  const canReadAll = permissions.has("missionaries.read_all") || permissions.has("field.reports.review");
  const canReadOwn = permissions.has("field.reports.read") || permissions.has("field.reports.own_manage");
  if (!canReadAll && !canReadOwn) return errorResponse("You are not authorized to export field reports.", 403);

  const searchParams = new URL(request.url).searchParams;
  const requestedPeriodId = searchParams.get("period") ?? "";
  const requestedCommunityId = searchParams.get("community") ?? "";
  if (
    (requestedPeriodId && !isUuid(requestedPeriodId))
    || (requestedCommunityId && !isUuid(requestedCommunityId))
  ) {
    return errorResponse("The period or community filter is invalid.", 400);
  }

  const supabase = await createSupabaseServerClient();
  const periodResult = await supabase.rpc("list_field_report_periods");
  if (periodResult.error) throw new Error("Unable to load 2027+ reporting periods for export.");
  const periods = periodResult.data;
  const selectedPeriod = requestedPeriodId
    ? periods.find((period) => period.id === requestedPeriodId)
    : undefined;
  if (requestedPeriodId && !selectedPeriod) {
    return errorResponse("Exports are limited to available 2027+ reporting periods.", 400);
  }
  if (requestedCommunityId) {
    const communityResult = await supabase
      .from("communities")
      .select("id")
      .eq("id", requestedCommunityId)
      .eq("is_active", true)
      .maybeSingle();
    if (communityResult.error) throw new Error("Unable to validate the community export filter.");
    if (!communityResult.data) return errorResponse("The selected community is unavailable.", 400);
  }

  const allowedPeriods = selectedPeriod ? [selectedPeriod] : periods;
  const periodIds = allowedPeriods.map((period) => period.id);
  const periodLabels = new Map(allowedPeriods.map((period) => [period.id, period.label]));
  const exportedRows: Array<{
    reporting_period_id: string | null;
    outreach_date: string;
    community_id: string;
    missionary_id: string;
    attendance: number;
    reported_conversions: number;
    church_planted: boolean;
  }> = [];

  if (periodIds.length) {
    for (let offset = 0; ; offset += pageSize) {
      let query = supabase
        .from("outreaches")
        .select("reporting_period_id,outreach_date,community_id,missionary_id,attendance,reported_conversions,church_planted")
        .eq("status", "approved")
        .gte("outreach_date", "2027-01-01")
        .in("reporting_period_id", periodIds)
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (requestedCommunityId) query = query.eq("community_id", requestedCommunityId);
      const { data, error } = await query;
      if (error) throw new Error("Unable to load approved field reports for export.");
      exportedRows.push(...data);
      if (data.length < pageSize) break;
    }
  }

  const communityNames = new Map<string, string>();
  if (exportedRows.length) {
    const communitiesResult = await supabase
      .from("communities")
      .select("id,name");
    if (communitiesResult.error) throw new Error("Unable to load community names for export.");
    for (const community of communitiesResult.data) communityNames.set(community.id, community.name);
  }

  const missionaryNames = new Map<string, string>();
  if (canReadAll) {
    const missionariesResult = await supabase.rpc("list_field_report_missionaries");
    if (missionariesResult.error) throw new Error("Unable to load missionary names for export.");
    for (const missionary of missionariesResult.data) missionaryNames.set(missionary.id, missionary.display_name);
  } else {
    const missionaryResult = await supabase
      .from("missionaries")
      .select("id,display_name")
      .eq("app_user_id", authorization.userId)
      .eq("status", "active")
      .maybeSingle();
    if (missionaryResult.error) throw new Error("Unable to load the linked missionary name for export.");
    if (missionaryResult.data) missionaryNames.set(missionaryResult.data.id, missionaryResult.data.display_name);
  }

  const csvRows = exportedRows.map((row) => [
    periodLabels.get(row.reporting_period_id ?? "") ?? row.reporting_period_id ?? "",
    row.outreach_date,
    communityNames.get(row.community_id) ?? row.community_id,
    missionaryNames.get(row.missionary_id) ?? row.missionary_id,
    row.attendance,
    row.reported_conversions,
    row.church_planted ? "Yes" : "No",
  ]);
  return new Response(csvDocument(csvHeaders, csvRows), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="approved-field-reports.csv"',
      "Content-Type": "text/csv; charset=utf-8",
    },
  });
}
