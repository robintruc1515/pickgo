-- ============================================================================
-- Migration 032: PICKGO CLUB MANAGEMENT v1.1 — PHASE 4 FINANCE BASIC
-- Additive-only: 4 canonical finance tables, append-only ledger, dual approval,
-- reversal transactions, MoMo/VietQR linkage, and legacy ledger read-only lock.
-- ============================================================================

-- 1. Lock legacy club_fund_ledger as read-only / historical (ADR-05)
DROP POLICY IF EXISTS "club_fund_ledger_write" ON public.club_fund_ledger;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_fund_ledger FROM anon, authenticated;

-- 2. Finance Categories
CREATE TABLE IF NOT EXISTS public.club_finance_categories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id    UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL,
  direction  TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  is_active  BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (club_id, code)
);

ALTER TABLE public.club_finance_categories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_finance_categories_select" ON public.club_finance_categories;
CREATE POLICY "club_finance_categories_select"
  ON public.club_finance_categories FOR SELECT TO authenticated
  USING (public.is_club_member(club_id));

-- 3. Club Dues (Receivables)
CREATE TABLE IF NOT EXISTS public.club_dues (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id         UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  membership_id   UUID REFERENCES public.club_members(id) ON DELETE SET NULL,
  player_id       UUID REFERENCES public.players(id) ON DELETE SET NULL,
  period_label    TEXT,
  source_type     TEXT NOT NULL DEFAULT 'membership_fee'
    CHECK (source_type IN ('membership_fee', 'activity_fee', 'tournament_fee', 'other')),
  activity_id     UUID REFERENCES public.club_activities(id) ON DELETE SET NULL,
  tournament_id   UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  registration_id UUID REFERENCES public.registrations(id) ON DELETE SET NULL,
  amount_due      NUMERIC(14,0) NOT NULL CHECK (amount_due >= 0),
  amount_paid     NUMERIC(14,0) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  currency        TEXT NOT NULL DEFAULT 'VND',
  due_at          TIMESTAMPTZ,
  status          TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'partial', 'paid', 'overdue', 'waived', 'cancelled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_dues_club_status ON public.club_dues (club_id, status);
CREATE INDEX IF NOT EXISTS idx_club_dues_membership ON public.club_dues (membership_id, status);

ALTER TABLE public.club_dues ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_dues_select" ON public.club_dues;
CREATE POLICY "club_dues_select"
  ON public.club_dues FOR SELECT TO authenticated
  USING (
    public.has_club_role(club_id, ARRAY['owner', 'admin', 'treasurer', 'viewer_auditor'])
    OR EXISTS (
      SELECT 1 FROM public.club_members cm
      WHERE cm.id = club_dues.membership_id
        AND cm.user_id = auth.uid()
        AND cm.status = 'active'
    )
  );

-- 4. Club Finance Transactions
CREATE TABLE IF NOT EXISTS public.club_finance_transactions (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id                    UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  direction                  TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  status                     TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('draft', 'submitted', 'pending_approval', 'approved', 'posted', 'rejected', 'reversed')),
  amount                     NUMERIC(14,0) NOT NULL CHECK (amount > 0),
  currency                   TEXT NOT NULL DEFAULT 'VND',
  category_id                UUID REFERENCES public.club_finance_categories(id) ON DELETE SET NULL,
  payment_channel_id         UUID REFERENCES public.club_payment_channels(id) ON DELETE SET NULL,
  payment_method             TEXT,
  reference_code             TEXT,
  proof_storage_path         TEXT,
  member_id                  UUID REFERENCES public.club_members(id) ON DELETE SET NULL,
  due_id                     UUID REFERENCES public.club_dues(id) ON DELETE SET NULL,
  tournament_id              UUID REFERENCES public.tournaments(id) ON DELETE SET NULL,
  activity_id                UUID REFERENCES public.club_activities(id) ON DELETE SET NULL,
  reversal_of_transaction_id UUID REFERENCES public.club_finance_transactions(id) ON DELETE RESTRICT,
  created_by                 UUID NOT NULL REFERENCES public.profiles(id),
  submitted_at               TIMESTAMPTZ DEFAULT now(),
  approved_by                UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at                TIMESTAMPTZ,
  posted_at                  TIMESTAMPTZ,
  reason                     TEXT,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_club_finance_reversal_once
  ON public.club_finance_transactions (reversal_of_transaction_id)
  WHERE reversal_of_transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_club_finance_tx_club_status
  ON public.club_finance_transactions (club_id, status, created_at DESC);

ALTER TABLE public.club_finance_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "club_finance_transactions_select" ON public.club_finance_transactions;
CREATE POLICY "club_finance_transactions_select"
  ON public.club_finance_transactions FOR SELECT TO authenticated
  USING (
    public.has_club_role(club_id, ARRAY['owner', 'admin', 'treasurer', 'viewer_auditor'])
    OR (
      public.is_club_member(club_id)
      AND EXISTS (
        SELECT 1 FROM public.clubs c
        WHERE c.id = club_finance_transactions.club_id
          AND c.finance_transparency_mode = 'full_ledger'
      )
    )
  );

-- 5. Append-Only Ledger Entries
CREATE TABLE IF NOT EXISTS public.club_finance_ledger_entries (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id        UUID NOT NULL REFERENCES public.clubs(id) ON DELETE CASCADE,
  transaction_id UUID NOT NULL REFERENCES public.club_finance_transactions(id) ON DELETE RESTRICT,
  account_key    TEXT NOT NULL DEFAULT 'club_cash',
  direction      TEXT NOT NULL CHECK (direction IN ('income', 'expense')),
  amount         NUMERIC(14,0) NOT NULL CHECK (amount > 0),
  currency       TEXT NOT NULL DEFAULT 'VND',
  posted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_club_finance_ledger_club_posted
  ON public.club_finance_ledger_entries (club_id, posted_at DESC);

ALTER TABLE public.club_finance_ledger_entries ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.club_finance_ledger_entries FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_fn_club_finance_ledger_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'LEDGER_IS_APPEND_ONLY';
END;
$$;

DROP TRIGGER IF EXISTS trg_club_finance_ledger_immutable ON public.club_finance_ledger_entries;
CREATE TRIGGER trg_club_finance_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.club_finance_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_club_finance_ledger_immutable();

DROP POLICY IF EXISTS "club_finance_ledger_entries_select" ON public.club_finance_ledger_entries;
CREATE POLICY "club_finance_ledger_entries_select"
  ON public.club_finance_ledger_entries FOR SELECT TO authenticated
  USING (
    public.has_club_role(club_id, ARRAY['owner', 'admin', 'treasurer', 'viewer_auditor'])
    OR (
      public.is_club_member(club_id)
      AND EXISTS (
        SELECT 1 FROM public.clubs c
        WHERE c.id = club_finance_ledger_entries.club_id
          AND c.finance_transparency_mode = 'full_ledger'
      )
    )
  );

-- 6. Phase 4 RPCs
CREATE OR REPLACE FUNCTION public.create_club_due(
  p_club_id         UUID,
  p_membership_id   UUID DEFAULT NULL,
  p_player_id       UUID DEFAULT NULL,
  p_source_type     TEXT DEFAULT 'membership_fee',
  p_amount_due      NUMERIC DEFAULT 0,
  p_period_label    TEXT DEFAULT NULL,
  p_due_at          TIMESTAMPTZ DEFAULT NULL,
  p_activity_id     UUID DEFAULT NULL,
  p_tournament_id   UUID DEFAULT NULL,
  p_registration_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_due_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin', 'treasurer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TREASURER_ONLY';
  END IF;

  INSERT INTO public.club_dues (
    club_id, membership_id, player_id, source_type, amount_due,
    period_label, due_at, activity_id, tournament_id, registration_id
  )
  VALUES (
    p_club_id, p_membership_id, p_player_id, p_source_type, p_amount_due,
    p_period_label, p_due_at, p_activity_id, p_tournament_id, p_registration_id
  )
  RETURNING id INTO v_due_id;

  RETURN jsonb_build_object('success', true, 'due_id', v_due_id);
END;
$$;

REVOKE ALL ON FUNCTION public.create_club_due(UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_club_due(UUID, UUID, UUID, TEXT, NUMERIC, TEXT, TIMESTAMPTZ, UUID, UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.submit_finance_transaction(
  p_club_id            UUID,
  p_direction          TEXT,
  p_amount             NUMERIC,
  p_category_id        UUID DEFAULT NULL,
  p_payment_channel_id UUID DEFAULT NULL,
  p_payment_method     TEXT DEFAULT NULL,
  p_reference_code     TEXT DEFAULT NULL,
  p_proof_storage_path TEXT DEFAULT NULL,
  p_member_id          UUID DEFAULT NULL,
  p_due_id             UUID DEFAULT NULL,
  p_reason             TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF NOT public.has_club_role(p_club_id, ARRAY['owner', 'admin', 'treasurer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_TREASURER_ONLY';
  END IF;

  IF p_direction NOT IN ('income', 'expense') THEN
    RAISE EXCEPTION 'INVALID_DIRECTION';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'INVALID_AMOUNT';
  END IF;

  INSERT INTO public.club_finance_transactions (
    club_id, direction, status, amount, category_id, payment_channel_id,
    payment_method, reference_code, proof_storage_path, member_id, due_id,
    created_by, submitted_at, reason
  )
  VALUES (
    p_club_id, p_direction, 'pending_approval', p_amount, p_category_id, p_payment_channel_id,
    p_payment_method, p_reference_code, p_proof_storage_path, p_member_id, p_due_id,
    auth.uid(), now(), p_reason
  )
  RETURNING id INTO v_tx_id;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    p_club_id, auth.uid(), 'submit_finance_transaction', 'club_finance_transactions', v_tx_id,
    jsonb_build_object('direction', p_direction, 'amount', p_amount)
  );

  RETURN jsonb_build_object('success', true, 'transaction_id', v_tx_id, 'status', 'pending_approval');
END;
$$;

REVOKE ALL ON FUNCTION public.submit_finance_transaction(UUID, TEXT, NUMERIC, UUID, UUID, TEXT, TEXT, TEXT, UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_finance_transaction(UUID, TEXT, NUMERIC, UUID, UUID, TEXT, TEXT, TEXT, UUID, UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.approve_and_post_finance_transaction(
  p_transaction_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx            RECORD;
  v_dual_required BOOLEAN;
  v_due           RECORD;
  v_new_paid      NUMERIC(14,0);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_tx
  FROM public.club_finance_transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRANSACTION_NOT_FOUND';
  END IF;

  IF NOT public.has_club_role(v_tx.club_id, ARRAY['owner', 'admin', 'treasurer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_APPROVER_ONLY';
  END IF;

  IF v_tx.status = 'posted' THEN
    RETURN jsonb_build_object('success', true, 'already_posted', true);
  END IF;

  IF v_tx.status NOT IN ('draft', 'submitted', 'pending_approval', 'approved') THEN
    RAISE EXCEPTION 'INVALID_TRANSACTION_STATE';
  END IF;

  SELECT require_dual_approval INTO v_dual_required
  FROM public.clubs WHERE id = v_tx.club_id;

  IF coalesce(v_dual_required, false) AND v_tx.created_by = auth.uid() THEN
    RAISE EXCEPTION 'DUAL_APPROVAL_SELF_FORBIDDEN';
  END IF;

  UPDATE public.club_finance_transactions
  SET
    status = 'posted',
    approved_by = auth.uid(),
    approved_at = now(),
    posted_at = now()
  WHERE id = p_transaction_id;

  INSERT INTO public.club_finance_ledger_entries (
    club_id, transaction_id, account_key, direction, amount, currency, posted_at
  )
  VALUES (
    v_tx.club_id, p_transaction_id, 'club_cash', v_tx.direction, v_tx.amount, v_tx.currency, now()
  );

  IF v_tx.due_id IS NOT NULL AND v_tx.direction = 'income' THEN
    SELECT * INTO v_due FROM public.club_dues WHERE id = v_tx.due_id FOR UPDATE;
    IF FOUND THEN
      v_new_paid := v_due.amount_paid + v_tx.amount;
      UPDATE public.club_dues
      SET
        amount_paid = v_new_paid,
        status = CASE WHEN v_new_paid >= v_due.amount_due THEN 'paid' ELSE 'partial' END,
        updated_at = now()
      WHERE id = v_due.id;
    END IF;
  END IF;

  INSERT INTO public.club_event_outbox (
    event_type, event_version, club_id, aggregate_type, aggregate_id,
    actor_id, source_system, idempotency_key, payload
  )
  VALUES (
    'club.finance.transaction_posted', 1, v_tx.club_id, 'club_finance_transactions', p_transaction_id,
    auth.uid(), 'pickgo_club', 'club:' || v_tx.club_id::text || ':finance_tx:' || p_transaction_id::text || ':posted',
    jsonb_build_object('transaction_id', p_transaction_id, 'direction', v_tx.direction, 'amount', v_tx.amount, 'member_id', v_tx.member_id)
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_tx.club_id, auth.uid(), 'post_finance_transaction', 'club_finance_transactions', p_transaction_id,
    jsonb_build_object('direction', v_tx.direction, 'amount', v_tx.amount)
  );

  RETURN jsonb_build_object('success', true, 'status', 'posted');
END;
$$;

REVOKE ALL ON FUNCTION public.approve_and_post_finance_transaction(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_and_post_finance_transaction(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.reverse_finance_transaction(
  p_transaction_id UUID,
  p_reason         TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx          RECORD;
  v_rev_id      UUID;
  v_opp_dir     TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF trim(coalesce(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'REASON_REQUIRED';
  END IF;

  SELECT * INTO v_tx
  FROM public.club_finance_transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TRANSACTION_NOT_FOUND';
  END IF;

  IF NOT public.has_club_role(v_tx.club_id, ARRAY['owner', 'admin', 'treasurer']) THEN
    RAISE EXCEPTION 'FORBIDDEN_APPROVER_ONLY';
  END IF;

  IF v_tx.status <> 'posted' THEN
    RAISE EXCEPTION 'ONLY_POSTED_CAN_BE_REVERSED';
  END IF;

  v_opp_dir := CASE WHEN v_tx.direction = 'income' THEN 'expense' ELSE 'income' END;

  UPDATE public.club_finance_transactions
  SET status = 'reversed'
  WHERE id = p_transaction_id;

  INSERT INTO public.club_finance_transactions (
    club_id, direction, status, amount, currency, category_id, payment_channel_id,
    member_id, due_id, reversal_of_transaction_id, created_by, approved_by,
    approved_at, posted_at, reason
  )
  VALUES (
    v_tx.club_id, v_opp_dir, 'posted', v_tx.amount, v_tx.currency, v_tx.category_id, v_tx.payment_channel_id,
    v_tx.member_id, v_tx.due_id, p_transaction_id, auth.uid(), auth.uid(),
    now(), now(), trim(p_reason)
  )
  RETURNING id INTO v_rev_id;

  INSERT INTO public.club_finance_ledger_entries (
    club_id, transaction_id, account_key, direction, amount, currency, posted_at
  )
  VALUES (
    v_tx.club_id, v_rev_id, 'club_cash', v_opp_dir, v_tx.amount, v_tx.currency, now()
  );

  INSERT INTO public.club_event_outbox (
    event_type, event_version, club_id, aggregate_type, aggregate_id,
    actor_id, source_system, idempotency_key, payload
  )
  VALUES (
    'club.finance.transaction_reversed', 1, v_tx.club_id, 'club_finance_transactions', p_transaction_id,
    auth.uid(), 'pickgo_club', 'club:' || v_tx.club_id::text || ':finance_tx:' || p_transaction_id::text || ':reversed',
    jsonb_build_object('original_transaction_id', p_transaction_id, 'reversal_transaction_id', v_rev_id, 'amount', v_tx.amount, 'reason', trim(p_reason))
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  INSERT INTO public.audit_logs (club_id, actor_id, action, entity_type, entity_id, details)
  VALUES (
    v_tx.club_id, auth.uid(), 'reverse_finance_transaction', 'club_finance_transactions', p_transaction_id,
    jsonb_build_object('reversal_id', v_rev_id, 'reason', trim(p_reason))
  );

  RETURN jsonb_build_object('success', true, 'reversal_transaction_id', v_rev_id);
END;
$$;

REVOKE ALL ON FUNCTION public.reverse_finance_transaction(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_finance_transaction(UUID, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_club_finance_summary(
  p_club_id UUID
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'posted_income', coalesce((
      SELECT sum(amount) FROM public.club_finance_ledger_entries
      WHERE club_id = p_club_id AND direction = 'income'
    ), 0),
    'posted_expense', coalesce((
      SELECT sum(amount) FROM public.club_finance_ledger_entries
      WHERE club_id = p_club_id AND direction = 'expense'
    ), 0),
    'closing_balance', coalesce((
      SELECT sum(CASE WHEN direction = 'income' THEN amount ELSE -amount END)
      FROM public.club_finance_ledger_entries
      WHERE club_id = p_club_id
    ), 0),
    'my_open_dues_total', coalesce((
      SELECT sum(greatest(0, d.amount_due - d.amount_paid))
      FROM public.club_dues d
      JOIN public.club_members cm ON cm.id = d.membership_id
      WHERE d.club_id = p_club_id
        AND cm.user_id = auth.uid()
        AND d.status IN ('open', 'partial', 'overdue')
    ), 0)
  )
  WHERE public.is_club_member(p_club_id);
$$;

REVOKE ALL ON FUNCTION public.get_club_finance_summary(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_club_finance_summary(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
