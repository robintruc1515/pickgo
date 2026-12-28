-- ============================================================================
-- Migration 205: Tournament Financial Ledger — Planned vs. Actual Budget
-- Additive-only | Backward compatible `amount` | Private bills | Audit UUID
-- ============================================================================

-- 1. Extend `public.financial_ledger` additively
ALTER TABLE public.financial_ledger
  ADD COLUMN IF NOT EXISTS planned_amount NUMERIC(14,0) NOT NULL DEFAULT 0
    CHECK (planned_amount >= 0),
  ADD COLUMN IF NOT EXISTS actual_amount NUMERIC(14,0) DEFAULT NULL
    CHECK (actual_amount IS NULL OR actual_amount >= 0),
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'confirmed', 'paid')),
  ADD COLUMN IF NOT EXISTS actual_paid_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS proof_url TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS note TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Expand category CHECK constraint while keeping all legacy categories intact
ALTER TABLE public.financial_ledger
  DROP CONSTRAINT IF EXISTS financial_ledger_category_check;
ALTER TABLE public.financial_ledger
  ADD CONSTRAINT financial_ledger_category_check CHECK (
    category = ANY (ARRAY[
      'entry_fee',
      'cash_sponsorship',
      'in_kind_sponsorship',
      'court_fee',
      'court_rental',
      'referee_fee',
      'trophy_medal',
      'balls_equipment',
      'water_fruit',
      'printing_backdrop',
      'medical_logistics',
      'prize',
      'cash_prize',
      'gala',
      'gala_party',
      'other'
    ]::text[])
  );

-- 2. Idempotent backfill for legacy completed rows (all existing rows had no status column)
UPDATE public.financial_ledger
SET planned_amount = amount,
    actual_amount = amount,
    status = 'paid',
    actual_paid_at = COALESCE(actual_paid_at, created_at)
WHERE planned_amount = 0
  AND actual_amount IS NULL
  AND amount > 0;

-- 3. Consistency trigger: keep `amount = COALESCE(actual_amount, planned_amount, 0)`
CREATE OR REPLACE FUNCTION public.fn_financial_ledger_sync_amounts()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Backward compatibility for legacy callers that only pass `amount`
  IF NEW.planned_amount = 0 AND NEW.actual_amount IS NULL AND COALESCE(NEW.amount, 0) > 0 THEN
    NEW.planned_amount := NEW.amount;
    IF NEW.status IN ('confirmed', 'paid') THEN
      NEW.actual_amount := NEW.amount;
    END IF;
  END IF;

  NEW.planned_amount := GREATEST(COALESCE(NEW.planned_amount, 0), 0);
  IF NEW.actual_amount IS NOT NULL AND NEW.actual_amount < 0 THEN
    NEW.actual_amount := 0;
  END IF;

  -- Auto timestamps & status transitions
  IF NEW.actual_amount IS NOT NULL THEN
    IF TG_OP = 'INSERT' OR OLD.actual_amount IS NULL THEN
      NEW.actual_paid_at := COALESCE(NEW.actual_paid_at, now());
    END IF;
    IF NEW.status = 'planned' THEN
      NEW.status := 'paid';
    END IF;
  ELSE
    IF NEW.status = 'paid' THEN
      NEW.status := 'planned';
      NEW.actual_paid_at := NULL;
    END IF;
  END IF;

  NEW.amount := COALESCE(NEW.actual_amount, NEW.planned_amount, 0)::bigint;
  NEW.updated_at := now();
  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_financial_ledger_sync_amounts ON public.financial_ledger;
CREATE TRIGGER trg_financial_ledger_sync_amounts
  BEFORE INSERT OR UPDATE ON public.financial_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_financial_ledger_sync_amounts();

-- 4. Audit log trigger (entity_id is UUID)
CREATE OR REPLACE FUNCTION public.fn_financial_ledger_audit_log()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action TEXT;
  v_row public.financial_ledger;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := 'ledger_item_created';
    v_row := NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := 'ledger_item_updated';
    v_row := NEW;
  ELSE
    v_action := 'ledger_item_deleted';
    v_row := OLD;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_row.club_id,
    v_row.tournament_id,
    auth.uid(),
    v_action,
    'financial_ledger',
    v_row.id,
    jsonb_build_object(
      'description', v_row.description,
      'type', v_row.type,
      'category', v_row.category,
      'is_in_kind', v_row.is_in_kind,
      'planned_amount', v_row.planned_amount,
      'actual_amount', v_row.actual_amount,
      'status', v_row.status
    )
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_financial_ledger_audit_log ON public.financial_ledger;
CREATE TRIGGER trg_financial_ledger_audit_log
  AFTER INSERT OR UPDATE OR DELETE ON public.financial_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_financial_ledger_audit_log();

-- 5. Upgrade RLS policies to explicitly cover standalone tournaments + BTC + club staff + Super Admin
DROP POLICY IF EXISTS financial_ledger_select_admin ON public.financial_ledger;
DROP POLICY IF EXISTS financial_ledger_insert_admin ON public.financial_ledger;
DROP POLICY IF EXISTS financial_ledger_update_admin ON public.financial_ledger;
DROP POLICY IF EXISTS financial_ledger_delete_admin ON public.financial_ledger;

CREATE POLICY financial_ledger_select_admin ON public.financial_ledger
  FOR SELECT USING (
    public.is_platform_admin()
    OR public.is_tournament_manager(tournament_id)
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

CREATE POLICY financial_ledger_insert_admin ON public.financial_ledger
  FOR INSERT WITH CHECK (
    public.is_platform_admin()
    OR public.is_tournament_manager(tournament_id)
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

CREATE POLICY financial_ledger_update_admin ON public.financial_ledger
  FOR UPDATE USING (
    public.is_platform_admin()
    OR public.is_tournament_manager(tournament_id)
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  )
  WITH CHECK (
    public.is_platform_admin()
    OR public.is_tournament_manager(tournament_id)
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

CREATE POLICY financial_ledger_delete_admin ON public.financial_ledger
  FOR DELETE USING (
    public.is_platform_admin()
    OR public.is_tournament_manager(tournament_id)
    OR public.is_tournament_organizer(tournament_id, ARRAY['director', 'coordinator'])
  );

-- 6. RPC: seed_tournament_budget_template
CREATE OR REPLACE FUNCTION public.seed_tournament_budget_template(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_club_id UUID;
  v_inserted INTEGER := 0;
  v_item RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_platform_admin()
    OR public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator'])
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT club_id INTO v_club_id FROM public.tournaments WHERE id = p_tournament_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  FOR v_item IN
    SELECT * FROM (VALUES
      ('court_rental', 'Thuê sân thi đấu'),
      ('referee_fee', 'Thù lao Trọng tài'),
      ('trophy_medal', 'Cúp, Cờ & Huy chương'),
      ('balls_equipment', 'Bóng thi đấu & Dụng cụ'),
      ('water_fruit', 'Nước uống, Đá & Trái cây'),
      ('printing_backdrop', 'In ấn, Backdrop & Truyền thông'),
      ('cash_prize', 'Tiền thưởng Giải đấu'),
      ('gala_party', 'Tiệc Gala / Liên hoan')
    ) AS t(cat, descr)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.financial_ledger fl
      WHERE fl.tournament_id = p_tournament_id
        AND fl.type = 'expense'
        AND fl.category = v_item.cat
    ) THEN
      INSERT INTO public.financial_ledger (
        club_id, tournament_id, type, category, is_in_kind,
        amount, planned_amount, actual_amount, status, description, created_by
      ) VALUES (
        v_club_id, p_tournament_id, 'expense', v_item.cat, false,
        0, 0, NULL, 'planned', v_item.descr, v_uid
      );
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_club_id, p_tournament_id, v_uid, 'seed_budget_template', 'tournament', p_tournament_id,
    jsonb_build_object('inserted_count', v_inserted)
  );

  RETURN jsonb_build_object('ok', true, 'inserted_count', v_inserted);
END;
$$;

-- 7. RPC: sync_tournament_entry_fee_ledger
CREATE OR REPLACE FUNCTION public.sync_tournament_entry_fee_ledger(p_tournament_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_club_id UUID;
  v_unit_fee NUMERIC := 0;
  v_planned_fee NUMERIC := 0;
  v_actual_fee NUMERIC := 0;
  v_paid_count INTEGER := 0;
  v_total_count INTEGER := 0;
  v_ledger_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_platform_admin()
    OR public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator'])
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT club_id, GREATEST(COALESCE(payment_fee_amount, 0), 0)
  INTO v_club_id, v_unit_fee
  FROM public.tournaments
  WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE r.payment_status = 'paid')::int,
    COALESCE(sum(
      v_unit_fee * CASE
        WHEN r.fee_payment_scope = 'pair_combined'
             AND NULLIF(trim(COALESCE(r.partner_name, '')), '') IS NOT NULL
        THEN 2 ELSE 1
      END
    ), 0),
    COALESCE(sum(
      CASE WHEN r.payment_status = 'paid' THEN
        v_unit_fee * CASE
          WHEN r.fee_payment_scope = 'pair_combined'
               AND NULLIF(trim(COALESCE(r.partner_name, '')), '') IS NOT NULL
          THEN 2 ELSE 1
        END
      ELSE 0 END
    ), 0)
  INTO v_total_count, v_paid_count, v_planned_fee, v_actual_fee
  FROM public.registrations r
  WHERE r.tournament_id = p_tournament_id
    AND r.status::text NOT IN ('rejected', 'cancelled');

  -- Fallback to teams when registrations table has 0 active rows
  IF v_total_count = 0 THEN
    SELECT
      count(*)::int,
      count(*) FILTER (WHERE tm.fee_status = 'paid')::int,
      COALESCE(sum(v_unit_fee), 0),
      COALESCE(sum(
        CASE
          WHEN tm.fee_status = 'paid' THEN COALESCE(NULLIF(tm.fee_paid_amount, 0), v_unit_fee)
          ELSE GREATEST(COALESCE(tm.fee_paid_amount, 0), 0)
        END
      ), 0)
    INTO v_total_count, v_paid_count, v_planned_fee, v_actual_fee
    FROM public.teams tm
    WHERE tm.tournament_id = p_tournament_id
      AND COALESCE(tm.withdrawn, false) = false;
  END IF;

  SELECT fl.id INTO v_ledger_id
  FROM public.financial_ledger fl
  WHERE fl.tournament_id = p_tournament_id
    AND fl.type = 'income'
    AND fl.category = 'entry_fee'
  ORDER BY fl.created_at ASC
  LIMIT 1;

  IF v_ledger_id IS NOT NULL THEN
    UPDATE public.financial_ledger
    SET planned_amount = v_planned_fee,
        actual_amount = v_actual_fee,
        note = format('Đồng bộ tự động: %s/%s lượt đã đóng (đơn giá %sđ)', v_paid_count, v_total_count, v_unit_fee::bigint)
    WHERE id = v_ledger_id;
  ELSE
    INSERT INTO public.financial_ledger (
      club_id, tournament_id, type, category, is_in_kind,
      amount, planned_amount, actual_amount, status, description, note, created_by
    ) VALUES (
      v_club_id, p_tournament_id, 'income', 'entry_fee', false,
      v_actual_fee::bigint, v_planned_fee, v_actual_fee,
      CASE WHEN v_actual_fee > 0 THEN 'paid' ELSE 'planned' END,
      'Lệ phí VĐV tham dự giải',
      format('Đồng bộ tự động: %s/%s lượt đã đóng (đơn giá %sđ)', v_paid_count, v_total_count, v_unit_fee::bigint),
      v_uid
    )
    RETURNING id INTO v_ledger_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'planned_entry_fee', v_planned_fee,
    'actual_entry_fee', v_actual_fee,
    'paid_count', v_paid_count,
    'total_count', v_total_count,
    'unit_fee', v_unit_fee,
    'ledger_id', v_ledger_id
  );
END;
$$;

-- 8. RPC: transfer_tournament_balance_to_club_fund (strictly uses actualBalance)
CREATE OR REPLACE FUNCTION public.transfer_tournament_balance_to_club_fund(
  p_tournament_id UUID,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_club_id UUID;
  v_tour_name TEXT;
  v_actual_income NUMERIC := 0;
  v_actual_expense NUMERIC := 0;
  v_actual_balance NUMERIC := 0;
  v_pending_expense_count INTEGER := 0;
  v_ref TEXT := 'TOUR_SETTLE_' || p_tournament_id::text;
  v_fund_id UUID;
  v_existing_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.is_platform_admin()
    OR public.is_tournament_manager(p_tournament_id)
    OR public.is_tournament_organizer(p_tournament_id, ARRAY['director', 'coordinator'])
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  SELECT club_id, name INTO v_club_id, v_tour_name
  FROM public.tournaments WHERE id = p_tournament_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TOURNAMENT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_club_id IS NULL THEN
    RAISE EXCEPTION 'CLUB_REQUIRED_FOR_FUND_TRANSFER' USING ERRCODE = '22023';
  END IF;

  SELECT
    COALESCE(sum(actual_amount) FILTER (WHERE type = 'income' AND NOT is_in_kind AND actual_amount IS NOT NULL), 0),
    COALESCE(sum(actual_amount) FILTER (WHERE type = 'expense' AND NOT is_in_kind AND actual_amount IS NOT NULL), 0),
    count(*) FILTER (WHERE type = 'expense' AND NOT is_in_kind AND actual_amount IS NULL)::int
  INTO v_actual_income, v_actual_expense, v_pending_expense_count
  FROM public.financial_ledger
  WHERE tournament_id = p_tournament_id;

  v_actual_balance := v_actual_income - v_actual_expense;
  IF v_actual_balance = 0 THEN
    RAISE EXCEPTION 'ZERO_ACTUAL_BALANCE' USING ERRCODE = 'P0001';
  END IF;

  SELECT id INTO v_existing_id
  FROM public.club_fund_ledger
  WHERE club_id = v_club_id AND transaction_ref = v_ref
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.club_fund_ledger
    SET direction = CASE WHEN v_actual_balance >= 0 THEN 'income' ELSE 'expense' END,
        entry_category = CASE WHEN v_actual_balance >= 0 THEN 'tournament_surplus' ELSE 'other' END,
        amount = abs(v_actual_balance),
        title = COALESCE(NULLIF(left(trim(COALESCE(p_note, '')), 180), ''), 'Kết chuyển giải đấu: ' || v_tour_name),
        occurred_at = now()
    WHERE id = v_existing_id
    RETURNING id INTO v_fund_id;
  ELSE
    INSERT INTO public.club_fund_ledger (
      club_id, tournament_id, direction, entry_category, title, amount, transaction_ref, occurred_at, recorded_by
    ) VALUES (
      v_club_id, p_tournament_id,
      CASE WHEN v_actual_balance >= 0 THEN 'income' ELSE 'expense' END,
      CASE WHEN v_actual_balance >= 0 THEN 'tournament_surplus' ELSE 'other' END,
      COALESCE(NULLIF(left(trim(COALESCE(p_note, '')), 180), ''), 'Kết chuyển giải đấu: ' || v_tour_name),
      abs(v_actual_balance),
      v_ref, now(), v_uid
    )
    RETURNING id INTO v_fund_id;
  END IF;

  INSERT INTO public.audit_logs (
    club_id, tournament_id, actor_id, action, entity_type, entity_id, details
  ) VALUES (
    v_club_id, p_tournament_id, v_uid, 'transfer_tournament_balance', 'financial_ledger', v_fund_id,
    jsonb_build_object(
      'actual_balance', v_actual_balance,
      'pending_expense_count', v_pending_expense_count,
      'updated_existing', (v_existing_id IS NOT NULL)
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'fund_entry_id', v_fund_id,
    'actual_balance', v_actual_balance,
    'pending_expense_count', v_pending_expense_count,
    'already_transferred', (v_existing_id IS NOT NULL)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.seed_tournament_budget_template(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.seed_tournament_budget_template(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.sync_tournament_entry_fee_ledger(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.sync_tournament_entry_fee_ledger(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.transfer_tournament_balance_to_club_fund(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.transfer_tournament_balance_to_club_fund(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
