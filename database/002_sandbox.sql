-- Apply in a transaction as the schema owner. QA stays off until explicitly enabled on an isolated branch.
BEGIN;

-- statement
DO $$ BEGIN IF current_database() <> 'raspaygana' THEN RAISE EXCEPTION 'Wrong database'; END IF; END $$;

-- statement
ALTER TABLE ryg.launch_gates ADD COLUMN sandbox_enabled boolean NOT NULL DEFAULT false;

-- statement
ALTER TABLE ryg.orders
  ADD COLUMN sandbox boolean NOT NULL DEFAULT false,
  ADD COLUMN commission_bps integer CHECK (commission_bps BETWEEN 0 AND 10000),
  ADD CONSTRAINT orders_test_payment_check CHECK (state <> 'test_paid' OR sandbox),
  DROP CONSTRAINT orders_state_check,
  ADD CHECK (state IN ('created','pending','rejected','cancelled','refunded','test_paid'));

-- statement
ALTER TABLE ryg.cards ADD COLUMN share_expires_at timestamptz;

-- statement
ALTER TABLE ryg.reveals DROP CONSTRAINT reveals_state_check,
  ADD CHECK (state IN ('locked','void','previewed'));

-- statement
ALTER TABLE ryg.referral_events DROP CONSTRAINT referral_events_state_check,
  ADD CHECK (state IN ('pending','rejected','verified_digital'));

-- statement
CREATE FUNCTION ryg.place_sandbox_order(p_buyer uuid, p_product text, p_key text, p_merchant text)
RETURNS TABLE(id uuid, product_code text, total_clp integer, currency text, state text)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE chosen record; existing ryg.orders; shop ryg.merchants;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ryg.launch_gates WHERE sandbox_enabled AND NOT payments_enabled AND NOT awards_enabled) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='sandbox closed';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_-]{16,100}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid idempotency key';
  END IF;
  PERFORM 1 FROM ryg.accounts a WHERE a.id=p_buyer AND a.role='buyer' AND a.email_verified_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='verified buyer required'; END IF;
  SELECT * INTO chosen FROM ryg.products p WHERE p.code=p_product;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='unknown product'; END IF;
  IF p_merchant IS NOT NULL THEN
    SELECT * INTO shop FROM ryg.merchants m WHERE m.active AND m.code=p_merchant AND m.owner_id IS DISTINCT FROM p_buyer;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='unknown merchant'; END IF;
  END IF;
  SELECT * INTO existing FROM ryg.orders o WHERE o.buyer_id=p_buyer AND o.idempotency_key=p_key;
  IF FOUND THEN
    IF NOT existing.sandbox OR existing.product_code<>p_product OR existing.merchant_id IS DISTINCT FROM shop.id THEN
      RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='idempotency key already used';
    END IF;
  ELSE
    INSERT INTO ryg.orders(buyer_id,product_code,merchant_id,total_clp,idempotency_key,sandbox,commission_bps)
      VALUES(p_buyer,p_product,shop.id,chosen.price_clp,p_key,true,shop.commission_bps)
      RETURNING * INTO existing;
    INSERT INTO ryg.audit_events(actor_id,action,entity_type,entity_id)
      VALUES(p_buyer,'sandbox_order_created','order',existing.id::text);
  END IF;
  RETURN QUERY SELECT existing.id, existing.product_code, existing.total_clp, existing.currency, existing.state;
END $$;

-- statement
CREATE FUNCTION ryg.record_sandbox_payment(p_order uuid, p_event text, p_state text, p_total integer, p_currency text)
RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE purchase ryg.orders; event_order uuid; event_state text; commission integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ryg.launch_gates WHERE sandbox_enabled AND NOT payments_enabled AND NOT awards_enabled) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='sandbox closed';
  END IF;
  IF p_event IS NULL OR p_event !~ '^[A-Za-z0-9_-]{8,100}$' OR p_state IS NULL OR
     p_state NOT IN ('pending','rejected','approved','refunded') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid sandbox event';
  END IF;
  SELECT * INTO purchase FROM ryg.orders WHERE id=p_order AND sandbox FOR UPDATE;
  IF NOT FOUND OR p_total IS DISTINCT FROM purchase.total_clp OR p_currency IS DISTINCT FROM purchase.currency THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='sandbox payment mismatch';
  END IF;
  INSERT INTO ryg.payment_events(provider,provider_event_id,order_id,event_type,verified_at)
    VALUES('internal_sandbox',p_event,p_order,p_state,now()) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN
    SELECT e.order_id,e.event_type INTO event_order,event_state FROM ryg.payment_events e
    WHERE e.provider='internal_sandbox' AND e.provider_event_id=p_event;
    IF event_order IS DISTINCT FROM p_order OR event_state IS DISTINCT FROM p_state THEN
      RAISE EXCEPTION USING ERRCODE='23505', MESSAGE='conflicting sandbox event';
    END IF;
    RETURN purchase.state;
  END IF;
  IF purchase.state IN ('refunded','cancelled') OR
     (purchase.state='test_paid' AND p_state<>'refunded') OR
     (purchase.state='rejected' AND p_state='pending') THEN RETURN purchase.state; END IF;

  commission := (purchase.total_clp::bigint * purchase.commission_bps / 10000)::integer;
  IF p_state='approved' THEN
    UPDATE ryg.orders SET state='test_paid' WHERE id=p_order RETURNING * INTO purchase;
    INSERT INTO ryg.cards(order_id,design_code) VALUES(p_order,'navidad');
    INSERT INTO ryg.reveals(order_id,beneficiary) VALUES(p_order,'buyer');
    IF EXISTS (SELECT 1 FROM ryg.products p WHERE p.code=purchase.product_code AND p.recipient_reveals=1) THEN
      INSERT INTO ryg.reveals(order_id,beneficiary) VALUES(p_order,'recipient');
    END IF;
    IF commission>0 THEN
      INSERT INTO ryg.merchant_ledger(merchant_id,order_id,kind,amount_clp)
      VALUES(purchase.merchant_id,p_order,'commission',commission);
    END IF;
  ELSIF p_state='refunded' THEN
    UPDATE ryg.orders SET state='refunded' WHERE id=p_order RETURNING * INTO purchase;
    UPDATE ryg.reveals SET state='void' WHERE order_id=p_order;
    UPDATE ryg.cards SET share_token_hash=NULL, share_expires_at=NULL, disposition='saved' WHERE order_id=p_order;
    INSERT INTO ryg.merchant_ledger(merchant_id,order_id,kind,amount_clp)
      SELECT merchant_id,order_id,'reversal',-amount_clp FROM ryg.merchant_ledger WHERE order_id=p_order AND kind='commission';
  ELSE
    UPDATE ryg.orders SET state=p_state WHERE id=p_order RETURNING * INTO purchase;
  END IF;
  INSERT INTO ryg.audit_events(action,entity_type,entity_id,details)
    VALUES('sandbox_payment_recorded','order',p_order::text,jsonb_build_object('state',purchase.state));
  RETURN purchase.state;
END $$;

-- statement
CREATE FUNCTION ryg.redeem_digital_invite(p_buyer uuid,p_hash text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE invitation ryg.invites;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ryg.launch_gates WHERE sandbox_enabled AND NOT payments_enabled AND NOT awards_enabled) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='sandbox closed';
  END IF;
  PERFORM 1 FROM ryg.accounts a WHERE a.id=p_buyer AND a.role='buyer' AND a.email_verified_at IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='verified buyer required'; END IF;
  SELECT * INTO invitation FROM ryg.invites i WHERE i.token_hash=p_hash AND i.expires_at>now() FOR UPDATE;
  IF NOT FOUND OR invitation.sender_id=p_buyer THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM ryg.referral_events WHERE invite_id=invitation.id AND state='verified_digital') THEN RETURN false; END IF;
  INSERT INTO ryg.referral_events(invite_id,invited_id,verified_at,state)
    VALUES(invitation.id,p_buyer,now(),'verified_digital') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO ryg.audit_events(actor_id,action,entity_type,entity_id)
    VALUES(p_buyer,'sandbox_referral_verified','invite',invitation.id::text);
  RETURN true;
END $$;

-- statement
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA ryg FROM PUBLIC;
COMMIT;
