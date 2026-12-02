-- Apply in a transaction in Neon QA. This migration accepts test payments only.
BEGIN;

-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
CREATE TABLE ryg.checkout_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash text NOT NULL UNIQUE CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  intent_hash text NOT NULL CHECK (intent_hash ~ '^[0-9a-f]{64}$'),
  product_code text NOT NULL REFERENCES ryg.products(code),
  total_clp integer NOT NULL CHECK (total_clp > 0),
  email text CHECK (length(email) BETWEEN 1 AND 254),
  phone text CHECK (phone ~ '^\+56[2-9][0-9]{8}$'),
  card jsonb NOT NULL CHECK (jsonb_typeof(card) = 'object'),
  state text NOT NULL DEFAULT 'created' CHECK (state IN ('created','pending','rejected','paid','refunded','review')),
  preference_started_at timestamptz,
  preference_id text UNIQUE,
  preference_url text,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '30 minutes',
  primary_payment_id text UNIQUE,
  issued_scratches smallint NOT NULL DEFAULT 0 CHECK (issued_scratches BETWEEN 0 AND 2),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL),
  CHECK ((preference_id IS NULL) = (preference_url IS NULL)),
  CHECK (issued_scratches=0 OR (state='paid' AND primary_payment_id IS NOT NULL))
);

-- statement
CREATE TABLE ryg.checkout_payments (
  payment_id text PRIMARY KEY CHECK (payment_id ~ '^[1-9][0-9]{0,18}$'),
  checkout_id uuid NOT NULL REFERENCES ryg.checkout_sessions(id),
  provider_state text NOT NULL,
  amount_clp integer NOT NULL CHECK (amount_clp>0),
  refunded_clp integer NOT NULL CHECK (refunded_clp BETWEEN 0 AND amount_clp),
  provider_updated_at timestamptz NOT NULL
);

-- statement
CREATE FUNCTION ryg.settle_sandbox_checkout(p_order uuid,p_payment text,p_amount integer,p_state text,p_refunded integer,p_updated timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE session_row ryg.checkout_sessions; saved ryg.checkout_payments; scratch_count smallint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ryg.launch_gates WHERE id=1 AND sandbox_enabled AND NOT payments_enabled AND NOT awards_enabled) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='checkout sandbox closed';
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('approved','pending','authorized','in_process','rejected','cancelled','refunded','charged_back','in_mediation') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='unsupported provider state';
  END IF;
  SELECT * INTO session_row FROM ryg.checkout_sessions WHERE id=p_order FOR UPDATE;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  IF p_amount IS DISTINCT FROM session_row.total_clp OR session_row.preference_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='checkout payment mismatch';
  END IF;
  INSERT INTO ryg.checkout_payments(payment_id,checkout_id,provider_state,amount_clp,refunded_clp,provider_updated_at)
    VALUES(p_payment,p_order,p_state,p_amount,p_refunded,p_updated) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO saved FROM ryg.checkout_payments WHERE payment_id=p_payment FOR UPDATE;
    IF saved.checkout_id<>p_order THEN RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='payment assigned to another checkout'; END IF;
    IF saved.provider_updated_at>=p_updated THEN RETURN session_row.state; END IF;
    UPDATE ryg.checkout_payments SET provider_state=p_state,refunded_clp=p_refunded,provider_updated_at=p_updated WHERE payment_id=p_payment;
  END IF;

  IF session_row.state IN ('review','refunded') THEN RETURN session_row.state; END IF;
  IF session_row.primary_payment_id=p_payment AND (p_state IN ('refunded','charged_back','in_mediation') OR p_refunded>0) THEN
    UPDATE ryg.checkout_sessions SET state=CASE WHEN p_state='refunded' OR p_refunded=p_amount THEN 'refunded' ELSE 'review' END,
      issued_scratches=0 WHERE id=p_order RETURNING state INTO session_row.state;
  ELSIF session_row.primary_payment_id IS NOT NULL AND p_state='approved' AND session_row.primary_payment_id<>p_payment THEN
    UPDATE ryg.checkout_sessions SET state='review',issued_scratches=0 WHERE id=p_order RETURNING state INTO session_row.state;
  ELSIF session_row.primary_payment_id IS NULL AND (p_state IN ('refunded','charged_back','in_mediation') OR p_refunded>0) THEN
    UPDATE ryg.checkout_sessions SET state='review',issued_scratches=0 WHERE id=p_order RETURNING state INTO session_row.state;
  ELSIF session_row.primary_payment_id IS NULL AND p_state='approved' THEN
    SELECT buyer_reveals+recipient_reveals INTO scratch_count FROM ryg.products WHERE code=session_row.product_code;
    UPDATE ryg.checkout_sessions SET state='paid',primary_payment_id=p_payment,issued_scratches=scratch_count
      WHERE id=p_order RETURNING state INTO session_row.state;
  ELSIF session_row.primary_payment_id IS NULL AND p_state IN ('pending','authorized','in_process','rejected','cancelled') THEN
    UPDATE ryg.checkout_sessions SET state=CASE WHEN p_state IN ('rejected','cancelled') THEN 'rejected' ELSE 'pending' END
      WHERE id=p_order RETURNING state INTO session_row.state;
  END IF;
  RETURN session_row.state;
END $$;

-- statement
REVOKE ALL ON ryg.checkout_sessions,ryg.checkout_payments FROM PUBLIC;
-- statement
REVOKE ALL ON FUNCTION ryg.settle_sandbox_checkout(uuid,text,integer,text,integer,timestamptz) FROM PUBLIC;
COMMIT;
