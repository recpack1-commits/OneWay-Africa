BEGIN;

CREATE OR REPLACE FUNCTION public.summarize_field_reports(
  p_reporting_period_id uuid DEFAULT NULL,
  p_community_id uuid DEFAULT NULL
)
RETURNS TABLE (
  reporting_period_id uuid,
  reporting_period_label text,
  community_id uuid,
  missionary_id uuid,
  approved_report_count bigint,
  attendance_total bigint,
  reported_conversions_total bigint,
  church_planted_count bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT
    period.id,
    period.label,
    report.community_id,
    report.missionary_id,
    count(*) AS approved_report_count,
    coalesce(sum(report.attendance), 0)::bigint AS attendance_total,
    coalesce(sum(report.reported_conversions), 0)::bigint AS reported_conversions_total,
    count(*) FILTER (WHERE report.church_planted) AS church_planted_count
  FROM public.outreaches AS report
  JOIN public.reporting_periods AS period
    ON period.id = report.reporting_period_id
  WHERE report.status = 'approved'
    AND period.year >= 2027
    AND report.outreach_date >= DATE '2027-01-01'
    AND (p_reporting_period_id IS NULL OR period.id = p_reporting_period_id)
    AND (p_community_id IS NULL OR report.community_id = p_community_id)
  GROUP BY period.id, period.label, period.start_date, report.community_id, report.missionary_id
  ORDER BY period.start_date DESC, report.community_id, report.missionary_id;
$function$;

REVOKE ALL ON FUNCTION public.summarize_field_reports(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.summarize_field_reports(uuid, uuid) TO authenticated;

COMMIT;
