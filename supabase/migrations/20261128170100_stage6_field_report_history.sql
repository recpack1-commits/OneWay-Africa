BEGIN;

CREATE OR REPLACE FUNCTION public.list_field_report_history(p_outreach_ids uuid[])
RETURNS TABLE (
  audit_id uuid,
  outreach_id uuid,
  action text,
  previous_status text,
  new_status text,
  created_at timestamptz,
  review_decision text,
  review_comments text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT
    audit.id,
    audit.outreach_id,
    audit.action,
    audit.previous_status,
    audit.new_status,
    audit.created_at,
    CASE WHEN audit.action = 'reviewed' THEN audit.payload ->> 'decision' END,
    CASE WHEN audit.action = 'reviewed' THEN audit.payload ->> 'comments' END
  FROM public.field_report_audit AS audit
  JOIN public.outreaches AS report
    ON report.id = audit.outreach_id
  JOIN public.reporting_periods AS period
    ON period.id = report.reporting_period_id
  WHERE p_outreach_ids IS NOT NULL
    AND audit.outreach_id = ANY (p_outreach_ids)
    AND period.year >= 2027
    AND report.outreach_date >= DATE '2027-01-01'
  ORDER BY audit.outreach_id, audit.created_at, audit.id;
$function$;

REVOKE ALL ON FUNCTION public.list_field_report_history(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_field_report_history(uuid[]) TO authenticated;

COMMIT;
