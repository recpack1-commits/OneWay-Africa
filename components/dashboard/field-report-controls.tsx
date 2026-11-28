"use client";

import { useActionState } from "react";
import {
  cancelOwnFieldReportAction,
  reviewFieldReportAction,
  saveOwnFieldReportAction,
  submitOwnFieldReportAction,
  type FieldReportActionState,
} from "@/app/dashboard/field-reports/actions";

const initialState: FieldReportActionState = {};

type Report = {
  id: string;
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
  status: string;
};

export function FieldReportForm({
  periods,
  communities,
  peopleGroups,
  partnerMinistries,
  report,
}: {
  periods: Array<{ id: string; label: string }>;
  communities: Array<{ id: string; name: string }>;
  peopleGroups: Array<{ id: string; name: string }>;
  partnerMinistries: Array<{ id: string; name: string }>;
  report?: Report;
}) {
  const [state, formAction] = useActionState(saveOwnFieldReportAction, initialState);
  if (!periods.length || !communities.length) {
    return (
      <p className="rounded-xl bg-sand p-4 text-sm text-ink/70">
        A 2027+ reporting period and at least one active community are required before creating a field report.
      </p>
    );
  }
  const fieldClass = "mt-1 w-full rounded-xl border-ink/15 text-sm";
  return (
    <form action={formAction} className="grid gap-4 rounded-2xl border border-ink/10 bg-white p-5 sm:grid-cols-2">
      {report && <input name="outreachId" type="hidden" value={report.id} />}
      <label className="space-y-1 text-sm">
        <span className="font-medium">Reporting period</span>
        <select className={fieldClass} defaultValue={report?.reporting_period_id ?? periods[0].id} name="reportingPeriodId" required>
          {periods.map((period) => <option key={period.id} value={period.id}>{period.label}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Outreach date</span>
        <input className={fieldClass} defaultValue={report?.outreach_date} name="outreachDate" required type="date" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Community</span>
        <select className={fieldClass} defaultValue={report?.community_id} name="communityId" required>
          <option value="">Choose community</option>
          {communities.map((community) => <option key={community.id} value={community.id}>{community.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">People group</span>
        <select className={fieldClass} defaultValue={report?.people_group_id ?? ""} name="peopleGroupId">
          <option value="">Not specified</option>
          {peopleGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Partner ministry</span>
        <select className={fieldClass} defaultValue={report?.partner_ministry_id ?? ""} name="partnerMinistryId">
          <option value="">Not specified</option>
          {partnerMinistries.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Media used</span>
        <input className={fieldClass} defaultValue={report?.media_used ?? ""} maxLength={500} name="mediaUsed" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Attendance</span>
        <input className={fieldClass} defaultValue={report?.attendance ?? 0} min={0} name="attendance" required type="number" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Reported conversions</span>
        <input className={fieldClass} defaultValue={report?.reported_conversions ?? 0} min={0} name="reportedConversions" required type="number" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Church planted</span>
        <select className={fieldClass} defaultValue={report?.church_planted ? "yes" : "no"} name="churchPlanted">
          <option value="no">No</option>
          <option value="yes">Yes</option>
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Pastor name</span>
        <input className={fieldClass} defaultValue={report?.pastor_name ?? ""} maxLength={200} name="pastorName" />
      </label>
      <label className="space-y-1 text-sm">
        <span className="font-medium">Pastor contact</span>
        <input className={fieldClass} defaultValue={report?.pastor_contact ?? ""} maxLength={200} name="pastorContact" />
      </label>
      <label className="space-y-1 text-sm sm:col-span-2">
        <span className="font-medium">Details</span>
        <textarea className={fieldClass} defaultValue={report?.details ?? ""} maxLength={5000} name="details" rows={4} />
      </label>
      {state.error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800 sm:col-span-2">{state.error}</p>}
      {state.success && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800 sm:col-span-2">{state.message}</p>}
      <div className="sm:col-span-2">
        <button className="rounded-xl bg-forest px-4 py-2 text-sm font-semibold text-white" type="submit">
          {report ? "Update draft" : "Save draft"}
        </button>
      </div>
    </form>
  );
}

export function FieldReportActions({ outreachId, status }: { outreachId: string; status: string }) {
  const [submitState, submitAction] = useActionState(submitOwnFieldReportAction, initialState);
  const [cancelState, cancelAction] = useActionState(cancelOwnFieldReportAction, initialState);
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {(status === "draft" || status === "queried") && (
        <form action={submitAction}>
          <input name="outreachId" type="hidden" value={outreachId} />
          <button className="rounded-lg bg-forest px-3 py-2 text-xs font-semibold text-white" type="submit">Submit</button>
        </form>
      )}
      <form action={cancelAction}>
        <input name="outreachId" type="hidden" value={outreachId} />
        <button className="rounded-lg border border-ink/15 px-3 py-2 text-xs font-semibold text-ink" type="submit">Cancel</button>
      </form>
      {(submitState.error || cancelState.error) && (
        <p className="basis-full text-xs text-red-700">{submitState.error ?? cancelState.error}</p>
      )}
      {submitState.success && <p className="basis-full text-xs text-emerald-700">{submitState.message}</p>}
      {cancelState.success && <p className="basis-full text-xs text-emerald-700">{cancelState.message}</p>}
    </div>
  );
}

export function FieldReportReviewControls({ outreachId }: { outreachId: string }) {
  const [state, formAction] = useActionState(reviewFieldReportAction, initialState);
  return (
    <form action={formAction} className="mt-4 grid gap-2 rounded-xl bg-sand/60 p-3 sm:grid-cols-[12rem_1fr_auto]">
      <input name="outreachId" type="hidden" value={outreachId} />
      <select className="rounded-lg border-ink/15 text-sm" name="decision" required>
        <option value="approve">Approve</option>
        <option value="reject">Reject</option>
        <option value="request_clarification">Request clarification</option>
      </select>
      <input className="rounded-lg border-ink/15 text-sm" name="comments" placeholder="Review comments (required for reject/clarification)" />
      <button className="rounded-lg bg-forest px-3 py-2 text-sm font-semibold text-white" type="submit">Save review</button>
      {state.error && <p className="text-xs text-red-700 sm:col-span-3">{state.error}</p>}
      {state.success && <p className="text-xs text-emerald-700 sm:col-span-3">{state.message}</p>}
    </form>
  );
}
