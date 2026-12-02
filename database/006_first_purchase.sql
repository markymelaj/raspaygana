-- Apply as schema owner after 002, 004 and 005. This migration opens no checkout.
BEGIN;
-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
ALTER TABLE ryg.orders DROP CONSTRAINT orders_state_check,
  ADD CONSTRAINT orders_state_check CHECK (state IN ('created','pending','rejected','cancelled','refunded','test_paid','paid','review'));

-- statement
ALTER TABLE ryg.campaigns DROP CONSTRAINT campaigns_status_check,
  ADD CONSTRAINT campaigns_status_check CHECK (status IN ('draft','active','paused','closed'));

-- statement
CREATE TABLE ryg.first_purchase (
  id integer PRIMARY KEY CHECK (id=1),
  buyer_id uuid NOT NULL REFERENCES ryg.accounts(id),
  campaign_id uuid NOT NULL REFERENCES ryg.campaigns(id),
  terms_path text NOT NULL CHECK (terms_path ~ '^/bases/[a-z0-9-]+\.html$'),
  sales_open boolean NOT NULL DEFAULT false,
  checkout_id uuid UNIQUE REFERENCES ryg.checkout_sessions(id)
);

-- statement
CREATE TABLE ryg.draw_entries (
  reveal_id uuid PRIMARY KEY REFERENCES ryg.reveals(id),
  campaign_id uuid NOT NULL REFERENCES ryg.campaigns(id),
  participant_id uuid NOT NULL REFERENCES ryg.accounts(id),
  entered_at timestamptz NOT NULL,
  voided_at timestamptz
);

-- statement
CREATE FUNCTION ryg.first_purchase_offer() RETURNS TABLE(terms text, terms_version text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT f.terms_path,c.terms_version FROM ryg.first_purchase f
  JOIN ryg.campaigns c ON c.id=f.campaign_id JOIN ryg.accounts a ON a.id=f.buyer_id
  JOIN ryg.launch_gates g ON g.id=1 AND g.terms_version=c.terms_version
  WHERE f.id=1 AND f.sales_open AND NOT g.sandbox_enabled AND a.role='buyer' AND a.email_verified_at IS NOT NULL
    AND g.funded_at<=now() AND g.legal_approved_at<=now() AND c.funded_clp>=630000
    AND c.status='active' AND c.start_at<=now() AND c.end_at>now()
$$;

-- statement
CREATE FUNCTION ryg.create_first_purchase(p_key text,p_intent text,p_email text,p_card jsonb,p_terms text)
RETURNS TABLE(id uuid,product_code text,total_clp integer,email text,state text,preference_url text,expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sale ryg.first_purchase; session_row ryg.checkout_sessions; cutoff timestamptz;
BEGIN
  SELECT * INTO sale FROM ryg.first_purchase f WHERE f.id=1 FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM ryg.first_purchase_offer() o WHERE o.terms_version=p_terms) THEN RETURN; END IF;
  IF p_email IS NULL OR NOT EXISTS (SELECT 1 FROM ryg.accounts a WHERE a.id=sale.buyer_id AND lower(a.email)=p_email) THEN RETURN; END IF;
  IF sale.checkout_id IS NOT NULL THEN
    SELECT * INTO session_row FROM ryg.checkout_sessions s
      WHERE s.id=sale.checkout_id AND s.key_hash=p_key AND s.intent_hash=p_intent;
    IF NOT FOUND THEN RETURN; END IF;
  ELSE
    SELECT c.end_at INTO cutoff FROM ryg.campaigns c WHERE c.id=sale.campaign_id;
    INSERT INTO ryg.checkout_sessions(key_hash,intent_hash,product_code,total_clp,email,card,expires_at)
      SELECT p_key,p_intent,p.code,p.price_clp,p_email,p_card,LEAST(now()+interval '30 minutes',cutoff)
      FROM ryg.products p WHERE p.code='single' AND p.price_clp=990 AND p.buyer_reveals=1 AND p.recipient_reveals=0
      RETURNING * INTO session_row;
    IF NOT FOUND THEN RETURN; END IF;
    UPDATE ryg.first_purchase f SET checkout_id=session_row.id WHERE f.id=1;
    INSERT INTO ryg.orders(id,buyer_id,product_code,total_clp,idempotency_key)
      VALUES(session_row.id,sale.buyer_id,session_row.product_code,session_row.total_clp,p_key);
    INSERT INTO ryg.audit_events(actor_id,action,entity_type,entity_id,details)
      VALUES(sale.buyer_id,'purchase_terms_accepted','order',session_row.id::text,jsonb_build_object('version',p_terms));
  END IF;
  RETURN QUERY SELECT session_row.id,session_row.product_code,session_row.total_clp,session_row.email,
    session_row.state,session_row.preference_url,session_row.expires_at;
END $$;

-- statement
CREATE FUNCTION ryg.claim_first_purchase_preference(p_order uuid)
RETURNS TABLE(id uuid,product_code text,total_clp integer,email text,expires_at timestamptz,title text)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE ryg.checkout_sessions s SET preference_started_at=now()
  FROM ryg.first_purchase f, ryg.products p
  WHERE f.id=1 AND f.checkout_id=s.id AND p.code=s.product_code AND s.id=p_order
    AND s.state='created' AND s.preference_started_at IS NULL AND s.expires_at>now()
    AND EXISTS (SELECT 1 FROM ryg.first_purchase_offer())
  RETURNING s.id,s.product_code,s.total_clp,s.email,s.expires_at,p.title
$$;

-- statement
CREATE FUNCTION ryg.settle_first_purchase(p_order uuid,p_payment text,p_amount integer,p_state text,
  p_refunded integer,p_updated timestamptz,p_approved timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sale ryg.first_purchase; session_row ryg.checkout_sessions; saved ryg.checkout_payments;
  campaign ryg.campaigns; reveal_id uuid; next_state text;
BEGIN
  SELECT * INTO sale FROM ryg.first_purchase f WHERE f.id=1 AND f.checkout_id=p_order;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  SELECT * INTO session_row FROM ryg.checkout_sessions s WHERE s.id=p_order FOR UPDATE;
  IF p_amount IS DISTINCT FROM session_row.total_clp OR session_row.preference_id IS NULL
    OR p_state IS NULL OR p_state NOT IN ('approved','pending','authorized','in_process','rejected','cancelled','refunded','charged_back','in_mediation')
    OR (p_state='approved' AND (p_approved IS NULL OR p_approved>p_updated)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='checkout payment mismatch';
  END IF;
  INSERT INTO ryg.checkout_payments VALUES(p_payment,p_order,p_state,p_amount,p_refunded,p_updated) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    SELECT * INTO saved FROM ryg.checkout_payments WHERE payment_id=p_payment;
    IF saved.checkout_id<>p_order THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='conflicting payment'; END IF;
    IF saved.provider_updated_at>=p_updated THEN RETURN session_row.state; END IF;
    UPDATE ryg.checkout_payments SET provider_state=p_state,refunded_clp=p_refunded,provider_updated_at=p_updated WHERE payment_id=p_payment;
  END IF;
  IF session_row.state IN ('review','refunded') THEN RETURN session_row.state; END IF;
  IF p_state IN ('refunded','charged_back','in_mediation') OR p_refunded>0 THEN
    IF session_row.primary_payment_id IS NOT NULL AND session_row.primary_payment_id<>p_payment THEN RETURN session_row.state; END IF;
    next_state := CASE WHEN p_state='refunded' OR p_refunded=p_amount THEN 'refunded' ELSE 'review' END;
  ELSIF p_state='approved' AND session_row.primary_payment_id IS DISTINCT FROM p_payment THEN
    next_state := CASE WHEN session_row.primary_payment_id IS NULL THEN 'paid' ELSE 'review' END;
  ELSIF session_row.primary_payment_id IS NULL THEN
    next_state := CASE WHEN p_state IN ('rejected','cancelled') THEN 'rejected' ELSE 'pending' END;
  ELSE
    RETURN session_row.state;
  END IF;

  UPDATE ryg.orders SET state=next_state WHERE id=p_order;
  IF next_state='paid' THEN
    INSERT INTO ryg.cards(order_id,design_code,sender,recipient,message)
      VALUES(p_order,session_row.card->>'design',session_row.card->>'sender',session_row.card->>'recipient',session_row.card->>'message');
    INSERT INTO ryg.reveals(order_id,beneficiary) VALUES(p_order,'buyer') RETURNING id INTO reveal_id;
    SELECT * INTO campaign FROM ryg.campaigns c WHERE c.id=sale.campaign_id;
    IF p_approved>=campaign.start_at AND p_approved<campaign.end_at THEN
      INSERT INTO ryg.draw_entries VALUES(reveal_id,sale.campaign_id,sale.buyer_id,p_approved,NULL);
    END IF;
    UPDATE ryg.checkout_sessions SET state='paid',primary_payment_id=p_payment,issued_scratches=1 WHERE id=p_order;
  ELSE
    UPDATE ryg.checkout_sessions SET state=next_state,issued_scratches=0 WHERE id=p_order;
    IF next_state IN ('review','refunded') THEN
      UPDATE ryg.draw_entries e SET voided_at=now() FROM ryg.reveals r WHERE r.order_id=p_order AND e.reveal_id=r.id AND e.voided_at IS NULL;
      UPDATE ryg.reveals SET state='void' WHERE order_id=p_order;
    END IF;
  END IF;
  INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
    VALUES('mercadopago_payment_reconciled','order',p_order::text,jsonb_build_object('state',next_state,'payment_id',p_payment));
  RETURN next_state;
END $$;

-- statement
CREATE FUNCTION ryg.get_first_purchase(p_order uuid,p_key text)
RETURNS TABLE(id uuid,state text,product_code text,total_clp integer,issued_scratches smallint,card jsonb,entry uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT s.id,s.state,s.product_code,s.total_clp,s.issued_scratches,
    CASE WHEN s.state='paid' AND c.id IS NOT NULL THEN jsonb_build_object('design',c.design_code,'sender',c.sender,'recipient',c.recipient,'message',c.message) END,
    e.reveal_id
  FROM ryg.checkout_sessions s JOIN ryg.first_purchase f ON f.checkout_id=s.id AND f.id=1
  LEFT JOIN ryg.cards c ON c.order_id=s.id
  LEFT JOIN ryg.reveals r ON r.order_id=s.id AND r.beneficiary='buyer'
  LEFT JOIN ryg.draw_entries e ON e.reveal_id=r.id AND e.voided_at IS NULL
  WHERE s.id=p_order AND s.key_hash=p_key
$$;

-- statement
REVOKE ALL ON ryg.first_purchase,ryg.draw_entries FROM PUBLIC;
-- statement
REVOKE ALL ON FUNCTION ryg.first_purchase_offer(), ryg.create_first_purchase(text,text,text,jsonb,text),
  ryg.claim_first_purchase_preference(uuid), ryg.settle_first_purchase(uuid,text,integer,text,integer,timestamptz,timestamptz),
  ryg.get_first_purchase(uuid,text) FROM PUBLIC;
-- statement
GRANT EXECUTE ON FUNCTION ryg.first_purchase_offer(), ryg.create_first_purchase(text,text,text,jsonb,text),
  ryg.claim_first_purchase_preference(uuid), ryg.settle_first_purchase(uuid,text,integer,text,integer,timestamptz,timestamptz),
  ryg.get_first_purchase(uuid,text) TO ryg_checkout_access;
COMMIT;
