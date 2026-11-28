BEGIN;

-- Stage 4 extends the baseline outreach workflow for 2027+ field operations.
-- This migration adds no records, reference data, or historical reports.

ALTER TABLE public.outreaches
  ADD COLUMN IF NOT EXISTS reporting_period_id uuid,
  ADD COLUMN IF NOT EXISTS submission_payload jsonb,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid;

ALTER TABLE public.outreaches
  DROP CONSTRAINT IF EXISTS outreaches_status_check,
  ADD CONSTRAINT outreaches_status_check
    CHECK (status IN ('draft', 'submitted', 'queried', 'approved', 'rejected', 'cancelled')),
  DROP CONSTRAINT IF EXISTS outreaches_reporting_period_fk,
  ADD CONSTRAINT outreaches_reporting_period_fk
    FOREIGN KEY (reporting_period_id) REFERENCES public.reporting_periods(id) ON DELETE RESTRICT,
  DROP CONSTRAINT IF EXISTS outreaches_cancelled_check,
  ADD CONSTRAINT outreaches_cancelled_check
    CHECK ((cancelled_at IS NULL AND cancelled_by IS NULL) OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL));

CREATE INDEX IF NOT EXISTS outreaches_period_status_idx
  ON public.outreaches (reporting_period_id, status, outreach_date);
CREATE INDEX IF NOT EXISTS outreaches_missionary_period_idx
  ON public.outreaches (missionary_id, reporting_period_id);

CREATE TABLE IF NOT EXISTS public.field_report_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  outreach_id uuid NOT NULL REFERENCES public.outreaches(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  action text NOT NULL,
  previous_status text,
  new_status text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.field_report_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.field_report_audit FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.field_report_audit TO authenticated;

INSERT INTO public.permissions (code, module, description, is_sensitive)
VALUES
  ('field.reports.own_manage', 'field', 'Create, edit, submit, and cancel the active missionary own field reports.', false),
  ('field.reports.review', 'field', 'Review submitted field reports and request clarification.', false)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM (
  VALUES
    ('missionary', 'field.reports.own_manage'),
    ('field_director', 'field.reports.review'),
    ('office_staff', 'field.reports.review')
) AS assignment(role_code, permission_code)
JOIN public.roles r ON r.code = assignment.role_code
JOIN public.permissions p ON p.code = assignment.permission_code
ON CONFLICT (role_id, permission_id) DO NOTHING;

CREATE OR REPLACE FUNCTION private.field_period_validate(p_period_id uuid, p_report_date date)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  period_row public.reporting_periods%ROWTYPE;
BEGIN
  SELECT * INTO period_row
  FROM public.reporting_periods
  WHERE id = p_period_id;
  IF NOT FOUND OR period_row.year < 2027 THEN
    RAISE EXCEPTION 'A 2027+ reporting period is required.'
      USING ERRCODE = '23514';
  END IF;
  IF p_report_date IS NULL
     OR p_report_date < period_row.start_date
     OR p_report_date > period_row.end_date THEN
    RAISE EXCEPTION 'The report date must fall inside the selected 2027+ reporting period.'
      USING ERRCODE = '23514';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION private.field_owns_missionary(p_missionary_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.missionaries AS missionary
    WHERE missionary.id = p_missionary_id
      AND missionary.app_user_id = (SELECT auth.uid())
      AND missionary.status = 'active'
  );
$function$;

CREATE OR REPLACE FUNCTION public.list_field_report_periods()
RETURNS SETOF public.reporting_periods
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT *
  FROM public.reporting_periods
  WHERE year >= 2027
  ORDER BY start_date DESC;
$function$;

CREATE OR REPLACE FUNCTION public.list_field_report_missionaries()
RETURNS TABLE(id uuid, display_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT missionary.id, missionary.display_name
  FROM public.missionaries AS missionary
  WHERE missionary.status = 'active'
    AND (
      private.has_permission('missionaries.read_all')
      OR private.has_permission('field.reports.review')
    )
  ORDER BY missionary.display_name, missionary.id;
$function$;

CREATE OR REPLACE FUNCTION public.create_own_field_report(
  p_reporting_period_id uuid,
  p_community_id uuid,
  p_people_group_id uuid,
  p_partner_ministry_id uuid,
  p_outreach_date date,
  p_media_used text,
  p_attendance integer,
  p_reported_conversions integer,
  p_church_planted boolean,
  p_pastor_name text,
  p_pastor_contact text,
  p_details text,
  p_client_submission_id uuid
)
RETURNS public.outreaches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := (SELECT auth.uid());
  missionary_id uuid;
  existing_report public.outreaches%ROWTYPE;
  created_report public.outreaches%ROWTYPE;
  request_payload jsonb;
BEGIN
  IF actor_id IS NULL
     OR NOT private.is_active_user()
     OR NOT private.has_permission('field.reports.own_manage') THEN
    RAISE EXCEPTION 'Not authorized to create an own field report.'
      USING ERRCODE = '42501';
  END IF;
  SELECT id INTO missionary_id
  FROM public.missionaries
  WHERE app_user_id = actor_id AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active missionary profile is linked to this account.'
      USING ERRCODE = '23514';
  END IF;
  IF p_client_submission_id IS NULL
     OR p_community_id IS NULL
     OR p_attendance IS NULL OR p_attendance < 0
     OR p_reported_conversions IS NULL OR p_reported_conversions < 0
     OR p_church_planted IS NULL THEN
    RAISE EXCEPTION 'A community, valid counts, and retry key are required.'
      USING ERRCODE = '23514';
  END IF;

  PERFORM private.field_period_validate(p_reporting_period_id, p_outreach_date);

  request_payload := jsonb_build_object(
    'reporting_period_id', p_reporting_period_id,
    'community_id', p_community_id,
    'people_group_id', p_people_group_id,
    'partner_ministry_id', p_partner_ministry_id,
    'outreach_date', p_outreach_date,
    'media_used', nullif(btrim(p_media_used), ''),
    'attendance', p_attendance,
    'reported_conversions', p_reported_conversions,
    'church_planted', p_church_planted,
    'pastor_name', nullif(btrim(p_pastor_name), ''),
    'pastor_contact', nullif(btrim(p_pastor_contact), ''),
    'details', nullif(btrim(p_details), '')
  );

  SELECT * INTO existing_report
  FROM public.outreaches
  WHERE created_by = actor_id
    AND client_submission_id = p_client_submission_id;
  IF FOUND THEN
    IF existing_report.submission_payload IS DISTINCT FROM request_payload THEN
      RAISE EXCEPTION 'The field report retry key was reused with a different payload.'
        USING ERRCODE = '23505';
    END IF;
    RETURN existing_report;
  END IF;

  INSERT INTO public.outreaches (
    missionary_id, reporting_period_id, community_id, people_group_id,
    partner_ministry_id, outreach_date, media_used, attendance,
    reported_conversions, church_planted, pastor_name, pastor_contact,
    details, status, created_by, client_submission_id, submission_payload
  )
  VALUES (
    missionary_id, p_reporting_period_id, p_community_id, p_people_group_id,
    p_partner_ministry_id, p_outreach_date, nullif(btrim(p_media_used), ''),
    p_attendance, p_reported_conversions, p_church_planted,
    nullif(btrim(p_pastor_name), ''), nullif(btrim(p_pastor_contact), ''),
    nullif(btrim(p_details), ''), 'draft', actor_id, p_client_submission_id, request_payload
  )
  RETURNING * INTO created_report;

  INSERT INTO public.field_report_audit (
    outreach_id, actor_id, action, previous_status, new_status, payload
  )
  VALUES (
    created_report.id, actor_id, 'created', NULL, 'draft', request_payload
  );

  RETURN created_report;
EXCEPTION
  WHEN unique_violation THEN
    SELECT * INTO existing_report
    FROM public.outreaches
    WHERE created_by = actor_id
      AND client_submission_id = p_client_submission_id;
    IF FOUND AND existing_report.submission_payload = request_payload THEN
      RETURN existing_report;
    END IF;
    RAISE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_own_field_report(
  p_outreach_id uuid,
  p_reporting_period_id uuid,
  p_community_id uuid,
  p_people_group_id uuid,
  p_partner_ministry_id uuid,
  p_outreach_date date,
  p_media_used text,
  p_attendance integer,
  p_reported_conversions integer,
  p_church_planted boolean,
  p_pastor_name text,
  p_pastor_contact text,
  p_details text
)
RETURNS public.outreaches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := (SELECT auth.uid());
  report_row public.outreaches%ROWTYPE;
  request_payload jsonb;
BEGIN
  IF actor_id IS NULL
     OR NOT private.is_active_user()
     OR NOT private.has_permission('field.reports.own_manage') THEN
    RAISE EXCEPTION 'Not authorized to update an own field report.'
      USING ERRCODE = '42501';
  END IF;
  SELECT * INTO report_row
  FROM public.outreaches
  WHERE id = p_outreach_id
  FOR UPDATE;
  IF NOT FOUND
     OR NOT private.field_owns_missionary(report_row.missionary_id)
     OR report_row.status NOT IN ('draft', 'queried') THEN
    RAISE EXCEPTION 'Only an own draft or queried field report may be updated.'
      USING ERRCODE = '42501';
  END IF;
  PERFORM private.field_period_validate(p_reporting_period_id, p_outreach_date);
  IF p_community_id IS NULL
     OR p_attendance IS NULL OR p_attendance < 0
     OR p_reported_conversions IS NULL OR p_reported_conversions < 0
     OR p_church_planted IS NULL THEN
    RAISE EXCEPTION 'A community and valid counts are required.'
      USING ERRCODE = '23514';
  END IF;

  request_payload := jsonb_build_object(
    'reporting_period_id', p_reporting_period_id,
    'community_id', p_community_id,
    'people_group_id', p_people_group_id,
    'partner_ministry_id', p_partner_ministry_id,
    'outreach_date', p_outreach_date,
    'media_used', nullif(btrim(p_media_used), ''),
    'attendance', p_attendance,
    'reported_conversions', p_reported_conversions,
    'church_planted', p_church_planted,
    'pastor_name', nullif(btrim(p_pastor_name), ''),
    'pastor_contact', nullif(btrim(p_pastor_contact), ''),
    'details', nullif(btrim(p_details), '')
  );

  UPDATE public.outreaches
  SET reporting_period_id = p_reporting_period_id,
      community_id = p_community_id,
      people_group_id = p_people_group_id,
      partner_ministry_id = p_partner_ministry_id,
      outreach_date = p_outreach_date,
      media_used = nullif(btrim(p_media_used), ''),
      attendance = p_attendance,
      reported_conversions = p_reported_conversions,
      church_planted = p_church_planted,
      pastor_name = nullif(btrim(p_pastor_name), ''),
      pastor_contact = nullif(btrim(p_pastor_contact), ''),
      details = nullif(btrim(p_details), ''),
      submission_payload = request_payload,
      updated_at = now()
  WHERE id = p_outreach_id
  RETURNING * INTO report_row;

  INSERT INTO public.field_report_audit (
    outreach_id, actor_id, action, previous_status, new_status, payload
  )
  VALUES (
    report_row.id, actor_id, 'updated', report_row.status, report_row.status, request_payload
  );
  RETURN report_row;
END;
$function$;

CREATE OR REPLACE FUNCTION public.submit_own_field_report(p_outreach_id uuid)
RETURNS public.outreaches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := (SELECT auth.uid());
  report_row public.outreaches%ROWTYPE;
  previous_status text;
BEGIN
  IF actor_id IS NULL
     OR NOT private.is_active_user()
     OR NOT private.has_permission('field.reports.own_manage') THEN
    RAISE EXCEPTION 'Not authorized to submit an own field report.'
      USING ERRCODE = '42501';
  END IF;
  SELECT * INTO report_row
  FROM public.outreaches
  WHERE id = p_outreach_id
  FOR UPDATE;
  IF NOT FOUND
     OR NOT private.field_owns_missionary(report_row.missionary_id)
     OR report_row.status NOT IN ('draft', 'queried') THEN
    RAISE EXCEPTION 'Only an own draft or queried field report may be submitted.'
      USING ERRCODE = '42501';
  END IF;
  IF report_row.reporting_period_id IS NULL THEN
    RAISE EXCEPTION 'A 2027+ reporting period is required.'
      USING ERRCODE = '23514';
  END IF;
  PERFORM private.field_period_validate(report_row.reporting_period_id, report_row.outreach_date);
  previous_status := report_row.status;
  UPDATE public.outreaches
  SET status = 'submitted',
      submitted_at = now(),
      cancelled_at = NULL,
      cancelled_by = NULL,
      updated_at = now()
  WHERE id = p_outreach_id
  RETURNING * INTO report_row;
  INSERT INTO public.field_report_audit (
    outreach_id, actor_id, action, previous_status, new_status, payload
  )
  VALUES (
    p_outreach_id, actor_id, 'submitted', previous_status, 'submitted', '{}'::jsonb
  );
  RETURN report_row;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_own_field_report(p_outreach_id uuid)
RETURNS public.outreaches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := (SELECT auth.uid());
  report_row public.outreaches%ROWTYPE;
  previous_status text;
BEGIN
  IF actor_id IS NULL
     OR NOT private.is_active_user()
     OR NOT private.has_permission('field.reports.own_manage') THEN
    RAISE EXCEPTION 'Not authorized to cancel an own field report.'
      USING ERRCODE = '42501';
  END IF;
  SELECT * INTO report_row
  FROM public.outreaches
  WHERE id = p_outreach_id
  FOR UPDATE;
  IF NOT FOUND
     OR NOT private.field_owns_missionary(report_row.missionary_id)
     OR report_row.status NOT IN ('draft', 'submitted', 'queried') THEN
    RAISE EXCEPTION 'Only an own unapproved field report may be cancelled.'
      USING ERRCODE = '42501';
  END IF;
  previous_status := report_row.status;
  UPDATE public.outreaches
  SET status = 'cancelled',
      cancelled_at = now(),
      cancelled_by = actor_id,
      updated_at = now()
  WHERE id = p_outreach_id
  RETURNING * INTO report_row;
  INSERT INTO public.field_report_audit (
    outreach_id, actor_id, action, previous_status, new_status, payload
  )
  VALUES (
    p_outreach_id, actor_id, 'cancelled', previous_status, 'cancelled', '{}'::jsonb
  );
  RETURN report_row;
END;
$function$;

CREATE OR REPLACE FUNCTION public.review_field_report(
  p_outreach_id uuid,
  p_decision text,
  p_comments text
)
RETURNS public.outreaches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := (SELECT auth.uid());
  report_row public.outreaches%ROWTYPE;
  previous_status text;
  next_status text;
  decision_value text;
BEGIN
  IF actor_id IS NULL
     OR NOT private.is_active_user()
     OR NOT private.has_permission('field.reports.review') THEN
    RAISE EXCEPTION 'Not authorized to review field reports.'
      USING ERRCODE = '42501';
  END IF;
  IF p_decision NOT IN ('approve', 'reject', 'request_clarification') THEN
    RAISE EXCEPTION 'A valid field report review decision is required.'
      USING ERRCODE = '23514';
  END IF;
  IF p_decision IN ('reject', 'request_clarification') AND nullif(btrim(p_comments), '') IS NULL THEN
    RAISE EXCEPTION 'Reject or clarification decisions require comments.'
      USING ERRCODE = '23514';
  END IF;
  SELECT * INTO report_row
  FROM public.outreaches
  WHERE id = p_outreach_id
  FOR UPDATE;
  IF NOT FOUND OR report_row.status <> 'submitted' THEN
    RAISE EXCEPTION 'Only submitted field reports may be reviewed.'
      USING ERRCODE = '23514';
  END IF;
  IF report_row.created_by = actor_id THEN
    RAISE EXCEPTION 'You cannot review a field report you submitted.'
      USING ERRCODE = '42501';
  END IF;
  IF report_row.reporting_period_id IS NOT NULL THEN
    PERFORM private.field_period_validate(report_row.reporting_period_id, report_row.outreach_date);
  END IF;

  previous_status := report_row.status;
  next_status := CASE p_decision
    WHEN 'approve' THEN 'approved'
    WHEN 'reject' THEN 'rejected'
    ELSE 'queried'
  END;
  decision_value := CASE p_decision
    WHEN 'request_clarification' THEN 'request_clarification'
    ELSE p_decision
  END;

  INSERT INTO public.outreach_reviews (
    outreach_id, reviewer_id, decision, comments, previous_status, new_status
  )
  VALUES (
    p_outreach_id, actor_id, decision_value, nullif(btrim(p_comments), ''),
    previous_status, next_status
  );
  UPDATE public.outreaches
  SET status = next_status,
      updated_at = now()
  WHERE id = p_outreach_id
  RETURNING * INTO report_row;
  INSERT INTO public.field_report_audit (
    outreach_id, actor_id, action, previous_status, new_status, payload
  )
  VALUES (
    p_outreach_id, actor_id, 'reviewed', previous_status, next_status,
    jsonb_build_object('decision', decision_value, 'comments', nullif(btrim(p_comments), ''))
  );
  RETURN report_row;
END;
$function$;

DROP POLICY IF EXISTS outreaches_field_read ON public.outreaches;
CREATE POLICY outreaches_field_read ON public.outreaches
  FOR SELECT TO authenticated
  USING (
    (SELECT private.is_active_user())
    AND (
      (SELECT private.has_permission('missionaries.read_all'))
      OR (SELECT private.has_permission('field.reports.review'))
      OR (
        (
          (SELECT private.has_permission('field.reports.read'))
          OR (SELECT private.has_permission('field.reports.own_manage'))
        )
        AND private.field_owns_missionary(missionary_id)
      )
    )
  );

DROP POLICY IF EXISTS outreaches_no_direct_write ON public.outreaches;
CREATE POLICY outreaches_no_direct_write ON public.outreaches
  FOR ALL TO authenticated
  USING (false)
  WITH CHECK (false);

DROP POLICY IF EXISTS field_report_audit_field_read ON public.field_report_audit;
CREATE POLICY field_report_audit_field_read ON public.field_report_audit
  FOR SELECT TO authenticated
  USING (
    (SELECT private.is_active_user())
    AND (
      (SELECT private.has_permission('missionaries.read_all'))
      OR (SELECT private.has_permission('field.reports.review'))
      OR (
        (
          (SELECT private.has_permission('field.reports.read'))
          OR (SELECT private.has_permission('field.reports.own_manage'))
        )
        AND EXISTS (
          SELECT 1
          FROM public.outreaches AS report
          WHERE report.id = field_report_audit.outreach_id
            AND private.field_owns_missionary(report.missionary_id)
        )
      )
    )
  );

REVOKE ALL ON FUNCTION private.field_period_validate(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.field_period_validate(uuid, date) TO authenticated;
REVOKE ALL ON FUNCTION private.field_owns_missionary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.field_owns_missionary(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.list_field_report_periods() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_field_report_periods() TO authenticated;
REVOKE ALL ON FUNCTION public.list_field_report_missionaries() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_field_report_missionaries() TO authenticated;
REVOKE ALL ON FUNCTION public.create_own_field_report(uuid, uuid, uuid, uuid, date, text, integer, integer, boolean, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_own_field_report(uuid, uuid, uuid, uuid, date, text, integer, integer, boolean, text, text, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.update_own_field_report(uuid, uuid, uuid, uuid, uuid, date, text, integer, integer, boolean, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_own_field_report(uuid, uuid, uuid, uuid, uuid, date, text, integer, integer, boolean, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.submit_own_field_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_own_field_report(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.cancel_own_field_report(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_own_field_report(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.review_field_report(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_field_report(uuid, text, text) TO authenticated;

-- Stage 3 follow-up: never resolve a disbursement in a pre-2027 reporting period.
CREATE OR REPLACE FUNCTION public.resolve_financial_disbursement(
  p_disbursement_id uuid,
  p_resolution_type text,
  p_notes text,
  p_financial_adjustment_id uuid DEFAULT NULL
)
RETURNS public.disbursement_resolutions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  actor_id uuid := (SELECT auth.uid());
  disbursement_row public.disbursements%ROWTYPE;
  adjustment_row public.financial_adjustments%ROWTYPE;
  previous_state text;
  effective_amount numeric(14,2);
  next_state text;
  resolution public.disbursement_resolutions%ROWTYPE;
  reporting_period_id uuid;
  period_year integer;
BEGIN
  IF actor_id IS NULL
     OR NOT private.is_active_user()
     OR NOT private.has_permission('financial.manage') THEN
    RAISE EXCEPTION 'Only an active Financial Director may resolve a disbursement.'
      USING ERRCODE = '42501';
  END IF;
  IF p_resolution_type IS NULL
     OR p_resolution_type NOT IN ('resolve_dispute', 'settle_short', 'reconcile_overpayment')
     OR nullif(btrim(p_notes), '') IS NULL THEN
    RAISE EXCEPTION 'A valid resolution type and explanatory note are required.'
      USING ERRCODE = '23514';
  END IF;

  SELECT disbursement.reporting_period_id INTO reporting_period_id
  FROM public.disbursements AS disbursement
  WHERE disbursement.id = p_disbursement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Disbursement not found.' USING ERRCODE = '23503';
  END IF;
  SELECT period.year INTO period_year
  FROM public.reporting_periods AS period
  WHERE period.id = reporting_period_id;
  IF NOT FOUND OR period_year < 2027 THEN
    RAISE EXCEPTION 'A 2027+ reporting period is required.'
      USING ERRCODE = '23514';
  END IF;
  PERFORM private.finance_period_lock(reporting_period_id);
  SELECT * INTO disbursement_row
  FROM public.disbursements
  WHERE id = p_disbursement_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Disbursement not found.' USING ERRCODE = '23503';
  END IF;
  IF disbursement_row.created_by = actor_id THEN
    RAISE EXCEPTION 'The disbursement creator cannot approve its resolution.'
      USING ERRCODE = '42501';
  END IF;
  previous_state := disbursement_row.status;

  effective_amount := private.finance_disbursement_effective_native(
    disbursement_row.id,
    disbursement_row.amount_received
  );

  IF p_resolution_type = 'resolve_dispute' THEN
    IF disbursement_row.status <> 'disputed' THEN
      RAISE EXCEPTION 'Only a disputed disbursement can be cleared.'
        USING ERRCODE = '23514';
    END IF;
    next_state := private.finance_refresh_disbursement_status(disbursement_row.id, true);
    IF next_state = 'disputed' THEN
      RAISE EXCEPTION 'Dispute resolution did not produce a valid disbursement state.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF p_resolution_type = 'settle_short' THEN
    IF disbursement_row.status NOT IN ('partially_confirmed', 'disputed')
       OR effective_amount <= 0
       OR effective_amount >= disbursement_row.amount_sent THEN
      RAISE EXCEPTION 'Settled-short requires a positive net receipt below the amount sent.'
        USING ERRCODE = '23514';
    END IF;
    UPDATE public.disbursements
    SET status = 'settled_short',
        effective_amount_received = effective_amount,
        settlement_note = btrim(p_notes),
        settled_short_approved_by = actor_id,
        settled_short_approved_at = now(),
        updated_at = now()
    WHERE id = disbursement_row.id;
    next_state := 'settled_short';
  ELSE
    IF disbursement_row.status <> 'reconciliation_required'
       OR p_financial_adjustment_id IS NULL THEN
      RAISE EXCEPTION 'Overpayment reconciliation requires a reconciliation-required disbursement and linked adjustment.'
        USING ERRCODE = '23514';
    END IF;
    SELECT * INTO adjustment_row
    FROM public.financial_adjustments
    WHERE id = p_financial_adjustment_id
      AND disbursement_id = disbursement_row.id
      AND status = 'approved'
      AND adjustment_type NOT IN ('carry_forward', 'reimbursement');
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The linked adjustment must be approved and belong to this disbursement.'
        USING ERRCODE = '23514';
    END IF;
    next_state := private.finance_refresh_disbursement_status(disbursement_row.id, true);
    IF next_state <> 'confirmed' THEN
      RAISE EXCEPTION 'The approved adjustment does not reconcile the exact amount sent.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  INSERT INTO public.disbursement_resolutions (
    disbursement_id, resolution_type, resolved_by, notes,
    financial_adjustment_id, previous_status, new_status
  )
  VALUES (
    disbursement_row.id, p_resolution_type, actor_id, btrim(p_notes),
    p_financial_adjustment_id, previous_state, next_state
  )
  RETURNING * INTO resolution;

  RETURN resolution;
END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_financial_disbursement(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_financial_disbursement(uuid, text, text, uuid) TO authenticated;

COMMIT;
