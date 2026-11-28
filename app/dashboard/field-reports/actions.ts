"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/authorization";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type FieldReportActionState = {
  error?: string;
  message?: string;
  success?: boolean;
};

function formString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function actionError(error: { code?: string; message?: string }) {
  if (error.code === "42501") return { error: "You are not authorized for this field-report action." };
  if (error.code === "23505") return { error: "This retry key was already used with different details." };
  if (error.code === "23514") return { error: error.message || "The field report does not meet the approved 2027+ rules." };
  return { error: "The field-report operation could not be completed. Please retry." };
}

function revalidateReports() {
  revalidatePath("/dashboard/field-reports");
  revalidatePath("/dashboard");
}

function countValue(value: string) {
  if (!/^\d+$/.test(value)) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 && count <= 10_000_000 ? count : null;
}

export async function saveOwnFieldReportAction(
  _previous: FieldReportActionState,
  formData: FormData,
): Promise<FieldReportActionState> {
  await requirePermission("field.reports.own_manage");
  const outreachId = formString(formData, "outreachId");
  const periodId = formString(formData, "reportingPeriodId");
  const communityId = formString(formData, "communityId");
  const peopleGroupId = formString(formData, "peopleGroupId");
  const partnerMinistryId = formString(formData, "partnerMinistryId");
  const reportDate = formString(formData, "outreachDate");
  const mediaUsed = formString(formData, "mediaUsed");
  const attendance = countValue(formString(formData, "attendance"));
  const conversions = countValue(formString(formData, "reportedConversions"));
  const churchPlanted = formString(formData, "churchPlanted") === "yes";
  const pastorName = formString(formData, "pastorName");
  const pastorContact = formString(formData, "pastorContact");
  const details = formString(formData, "details");
  const retryKey = formString(formData, "clientSubmissionId") || randomUUID();
  if (
    !validUuid(periodId)
    || !validUuid(communityId)
    || !validDate(reportDate)
    || attendance === null
    || conversions === null
    || mediaUsed.length > 500
    || pastorName.length > 200
    || pastorContact.length > 200
    || details.length > 5000
    || (peopleGroupId && !validUuid(peopleGroupId))
    || (partnerMinistryId && !validUuid(partnerMinistryId))
  ) return { error: "Complete the 2027+ field-report details with valid counts." };

  const supabase = await createSupabaseServerClient();
  const args = {
    p_reporting_period_id: periodId,
    p_community_id: communityId,
    p_people_group_id: peopleGroupId || null,
    p_partner_ministry_id: partnerMinistryId || null,
    p_outreach_date: reportDate,
    p_media_used: mediaUsed || null,
    p_attendance: attendance,
    p_reported_conversions: conversions,
    p_church_planted: churchPlanted,
    p_pastor_name: pastorName || null,
    p_pastor_contact: pastorContact || null,
    p_details: details || null,
  };
  const { error } = outreachId
    ? await supabase.rpc("update_own_field_report", { p_outreach_id: outreachId, ...args })
    : await supabase.rpc("create_own_field_report", { ...args, p_client_submission_id: retryKey });
  if (error) return actionError(error);
  revalidateReports();
  return { success: true, message: outreachId ? "Field report updated." : "Field report draft saved." };
}

export async function submitOwnFieldReportAction(
  _previous: FieldReportActionState,
  formData: FormData,
): Promise<FieldReportActionState> {
  await requirePermission("field.reports.own_manage");
  const outreachId = formString(formData, "outreachId");
  if (!validUuid(outreachId)) return { error: "Select a valid field report." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("submit_own_field_report", { p_outreach_id: outreachId });
  if (error) return actionError(error);
  revalidateReports();
  return { success: true, message: "Field report submitted for review." };
}

export async function cancelOwnFieldReportAction(
  _previous: FieldReportActionState,
  formData: FormData,
): Promise<FieldReportActionState> {
  await requirePermission("field.reports.own_manage");
  const outreachId = formString(formData, "outreachId");
  if (!validUuid(outreachId)) return { error: "Select a valid field report." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("cancel_own_field_report", { p_outreach_id: outreachId });
  if (error) return actionError(error);
  revalidateReports();
  return { success: true, message: "Field report cancelled." };
}

export async function reviewFieldReportAction(
  _previous: FieldReportActionState,
  formData: FormData,
): Promise<FieldReportActionState> {
  await requirePermission("field.reports.review");
  const outreachId = formString(formData, "outreachId");
  const decision = formString(formData, "decision");
  const comments = formString(formData, "comments");
  if (
    !validUuid(outreachId)
    || !["approve", "reject", "request_clarification"].includes(decision)
    || comments.length > 3000
  ) return { error: "Select a valid review decision and comments." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("review_field_report", {
    p_outreach_id: outreachId,
    p_decision: decision,
    p_comments: comments || null,
  });
  if (error) return actionError(error);
  revalidateReports();
  return { success: true, message: "Field report review saved." };
}
